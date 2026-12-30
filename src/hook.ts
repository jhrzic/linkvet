import { setMaxListeners } from "node:events";
import path from "node:path";

import { envVar } from "./brand.js";
import { defaultDeps, type Deps } from "./deps.js";
import { checkLink } from "./engine.js";
import { errorMessage } from "./errors.js";
import {
  classifyCommand,
  failureAction,
  invalidPolicyAction,
  isTimeoutError,
  malformedAction,
  resolveHookPolicy,
  uncoveredAction,
  verdictAction,
  withStatus,
  type PolicyEffect,
} from "./hook-policy.js";
import { manifestInstalls, scanManifests, type ManifestScan } from "./manifest.js";
import { loadRuleSet, type Rule } from "./rules.js";

export interface HookOptions {
  deps?: Partial<Deps>;
  stderr?: (chunk: string) => void;
  stdout?: (chunk: string) => void;
  /**
   * Hook policy. Set values override the environment. Omitted values fall
   * through to `LINKVET_HOOK_MODE` / `LINKVET_HOOK_BLOCK`, then the defaults
   * (advisory, high).
   */
  policy?: { mode?: string; block?: string };
  env?: NodeJS.ProcessEnv;
  /**
   * Total time, in milliseconds, that every target of one command shares.
   * Overrides `LINKVET_HOOK_DEADLINE_MS`. Defaults to 60 000, and must stay
   * at or below 80 000 so the hook decides before the plugin's 90 s timeout.
   */
  deadlineMs?: number;
}

/** Default aggregate screening budget for one hook call. */
export const DEFAULT_HOOK_DEADLINE_MS = 60_000;
/**
 * Upper bound for the aggregate budget. The plugin registers the hook with a
 * 90 s timeout, and Claude Code treats a timed-out PreToolUse hook as a
 * non-blocking error, so the hook must answer well before then.
 */
export const MAX_HOOK_DEADLINE_MS = 80_000;
const SCREEN_CONCURRENCY = 4;

/** Raised when the shared screening budget runs out before a target's check finishes. */
export class HookDeadlineError extends Error {
  constructor(deadlineMs: number) {
    super(`The hook's screening deadline of ${formatSeconds(deadlineMs)} ran out before this check finished.`);
    // isTimeoutError() keys on this name, so a deadline counts as a timeout.
    this.name = "TimeoutError";
  }
}

export function resolveHookDeadline(explicit: number | undefined, env: NodeJS.ProcessEnv): { ok: true; deadlineMs: number } | { ok: false; message: string } {
  const name = envVar("HOOK_DEADLINE_MS");
  const raw = explicit !== undefined ? String(explicit) : env[name];
  if (raw === undefined || raw.trim() === "") return { ok: true, deadlineMs: DEFAULT_HOOK_DEADLINE_MS };
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value < 1 || value > MAX_HOOK_DEADLINE_MS) {
    return { ok: false, message: `${name} must be a whole number of milliseconds from 1 to ${MAX_HOOK_DEADLINE_MS} (got ${JSON.stringify(raw)}).` };
  }
  return { ok: true, deadlineMs: value };
}

interface PayloadRead {
  format: "claude" | "cursor" | "vscode";
  command: string;
  malformed: "json" | "command" | null;
  /** Folder the command runs in, when the agent sends an absolute one. */
  cwd?: string;
}

/**
 * Claude Code, Cursor or VS Code (GitHub Copilot) shell hook.
 *
 * Advisory mode (the default) denies when a screened target reaches the
 * block threshold and asks the user to approve an install or clone it cannot
 * screen. Enforce mode also denies a recognised install or clone when the
 * check fails, times out, or cannot be screened, and denies a malformed
 * payload. Audit mode reports and never denies or asks. An invalid setting
 * denies in every mode. Commands that are not installs or clones are allowed.
 *
 * Claude Code: exit 2 blocks and the reason is written to stderr. Otherwise,
 * when there is something to say, stdout is one JSON object:
 * `{"systemMessage": "..."}` for warnings and reports, plus
 * `hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "ask",
 * permissionDecisionReason: "..."}` for an approval request. Cursor: stdout is
 * one JSON object, `{"permission":"allow"}`, `{"permission":"ask", ...}` or
 * `{"permission":"deny","user_message":"...","agent_message":"..."}`. VS Code:
 * stdout is one JSON object, `{"permissionDecision":"deny" | "ask",
 * "permissionDecisionReason":"..."}`, or `{}` for no decision. It never says
 * "allow", because that would skip VS Code's own approval prompt.
 */
export async function runHook(stdin: string, options: HookOptions = {}): Promise<number> {
  const stderr = options.stderr ?? ((chunk) => process.stderr.write(chunk));
  const stdout = options.stdout ?? ((chunk) => process.stdout.write(chunk));
  const payload = readPayload(stdin);
  const env = options.env ?? process.env;
  const resolved = resolveHookPolicy({
    mode: options.policy?.mode,
    block: options.policy?.block,
    env,
  });
  const deadline = resolveHookDeadline(options.deadlineMs, env);
  const reasons: string[] = [];
  const asks: string[] = [];
  const warnings: string[] = [];
  const note = (effect: PolicyEffect): void => {
    if (!effect.text) return;
    // Text, then any signals, then the status line last.
    const signals = (effect.signals?.slice(0, 8) ?? []).map((signal) => `- ${signal.id}: ${signal.detail}`);
    const message = withStatus({ ...effect, text: [effect.text, ...signals].join("\n") }).text;
    stderr(`${message}\n`);
    if (effect.deny) reasons.push(message);
    else if (effect.ask) asks.push(message);
    else warnings.push(message);
  };
  const finish = (code: number): number => {
    if (payload.format === "vscode") {
      const response = code === 2
        ? { permissionDecision: "deny", permissionDecisionReason: reasons.join("\n") }
        : asks.length > 0
          ? { permissionDecision: "ask", permissionDecisionReason: [...asks, ...warnings].join("\n") }
          : {};
      stdout(`${JSON.stringify(response)}\n`);
    } else if (payload.format === "cursor") {
      const response = code === 2
        ? { permission: "deny", user_message: reasons.join("\n"), agent_message: reasons.join("\n") }
        : asks.length > 0
          ? { permission: "ask", user_message: [...asks, ...warnings].join("\n"), agent_message: [...asks, ...warnings].join("\n") }
          : { permission: "allow" };
      stdout(`${JSON.stringify(response)}\n`);
    } else if (code !== 2 && (asks.length > 0 || warnings.length > 0)) {
      // Claude Code does not show stderr from a hook that exits 0, so a warning or an
      // approval request goes in the JSON it reads: systemMessage for the user, and
      // permissionDecision "ask" so the user must approve an unscreened install.
      const response: Record<string, unknown> = { systemMessage: [...asks, ...warnings].join("\n") };
      if (asks.length > 0) {
        response.hookSpecificOutput = {
          hookEventName: "PreToolUse",
          permissionDecision: "ask",
          permissionDecisionReason: asks.join("\n"),
        };
      }
      stdout(`${JSON.stringify(response)}\n`);
    }
    return code;
  };

  if (!resolved.ok) {
    note(invalidPolicyAction(resolved.message));
    return finish(2);
  }
  const policy = resolved.policy;
  if (!deadline.ok) {
    note(invalidPolicyAction(deadline.message));
    return finish(2);
  }
  if (payload.malformed) {
    const effect = malformedAction(policy, payload.malformed);
    note(effect);
    return finish(effect.deny ? 2 : 0);
  }

  // A scanner failure (for example a stack overflow on pathological input) must not
  // escape as exit 4, which Claude Code treats as non-blocking. Treat it as unscreened.
  let coverage: ReturnType<typeof classifyCommand>;
  try {
    coverage = classifyCommand(payload.command);
  } catch {
    note(uncoveredAction(policy, payload.command));
    return finish(reasons.length > 0 ? 2 : 0);
  }
  for (const segment of coverage.uncovered) note(uncoveredAction(policy, segment));
  // `npm ci` and `pip install -r` name no package: read the files they install from.
  let manifests: ManifestScan;
  try {
    manifests = scanManifests(manifestInstalls(payload.command, payload.cwd));
  } catch (error) {
    manifests = { targets: [], unscreened: [], failures: [{ file: "the project's dependency files", message: errorMessage(error) }] };
  }
  for (const { file, message } of manifests.failures) note(failureAction(policy, file, `The dependencies could not be read: ${message}.`, false));
  for (const { name, host, file } of manifests.unscreened) note(uncoveredAction(policy, `${name}, listed in ${file} and fetched from ${host}`));
  const listedIn = new Map(manifests.targets.filter(({ target }) => !coverage.targets.includes(target)).map(({ target, file }) => [target, file]));
  const targets = [...coverage.targets, ...listedIn.keys()];
  if (targets.length === 0) return finish(reasons.length > 0 ? 2 : 0);
  // Rules are read, validated and frozen once for every target of this call. A
  // missing, unreadable, malformed or empty rule set is a scan failure for each
  // target, so enforce mode blocks rather than screening without rules.
  let rules: readonly Rule[];
  try {
    rules = loadRuleSet(defaultDeps(options.deps ?? {}).rulesDir);
  } catch (error) {
    for (const target of targets) note(failureAction(policy, target, `The rules could not be loaded: ${errorMessage(error)}`, false));
    return finish(reasons.length > 0 ? 2 : 0);
  }
  const outcomes = await screenTargets(targets, options.deps, deadline.deadlineMs, rules);
  targets.forEach((target, index) => {
    const outcome = outcomes[index]!;
    const effect = outcome.ok
      ? verdictAction(policy, outcome.report)
      : failureAction(policy, target, errorMessage(outcome.error), isTimeoutError(outcome.error));
    const file = listedIn.get(target);
    note(effect.text && file !== undefined ? { ...effect, text: `${effect.text}\nListed in ${file}, which this command installs.` } : effect);
  });
  return finish(reasons.length > 0 ? 2 : 0);
}

type ScreenOutcome = { ok: true; report: Awaited<ReturnType<typeof checkLink>> } | { ok: false; error: unknown };

/**
 * Checks every target against one shared deadline. Targets run a few at a
 * time, and each one races the same budget, so ten slow targets cannot use
 * ten budgets. When the budget runs out, one abort signal cancels outbound
 * requests and TLS probes (their sockets are destroyed) and rejects pending
 * lookups. A dependency that ignores the signal still loses the race against
 * the deadline. A system DNS lookup cannot be cancelled: its result is
 * dropped, and the hook process exits once it has answered (the CLI and the
 * plugin entry point both exit explicitly). Each result is recorded once, and
 * the array is frozen before it is returned, so a late answer cannot change a
 * settled verdict. Results keep the order of `targets`.
 */
export async function screenTargets(
  targets: string[],
  deps: Partial<Deps> | undefined,
  deadlineMs: number,
  rules?: readonly Rule[],
): Promise<readonly ScreenOutcome[]> {
  if (targets.length === 0) return [];
  const ruleSet = rules ?? loadRuleSet(defaultDeps(deps ?? {}).rulesDir);
  const controller = new AbortController();
  // Every request of every target listens on this one signal.
  setMaxListeners(0, controller.signal);
  const timer = setTimeout(() => controller.abort(new HookDeadlineError(deadlineMs)), deadlineMs);
  const expired = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
  });
  expired.catch(() => undefined);
  const bounded = boundedDeps(defaultDeps(deps ?? {}), controller.signal, expired);
  const outcomes: ScreenOutcome[] = new Array<ScreenOutcome>(targets.length);
  const record = (index: number, outcome: ScreenOutcome): void => {
    if (outcomes[index] === undefined) outcomes[index] = outcome;
  };
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < targets.length) {
      const index = next;
      next += 1;
      try {
        if (controller.signal.aborted) throw controller.signal.reason;
        const report = await Promise.race([checkLink(targets[index]!, bounded, { rules: ruleSet }), expired]);
        // A check that finishes in the same turn as the deadline still counts as timed out.
        record(index, controller.signal.aborted ? { ok: false, error: controller.signal.reason } : { ok: true, report });
      } catch (error) {
        // Once the budget is gone, report the deadline rather than whatever the
        // aborted request happened to throw.
        record(index, { ok: false, error: controller.signal.aborted ? controller.signal.reason : error });
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(SCREEN_CONCURRENCY, targets.length) }, worker));
  } finally {
    clearTimeout(timer);
    // Release anything still listening (pending lookups, TLS probes) now that the verdict is settled.
    if (!controller.signal.aborted) controller.abort(new HookDeadlineError(deadlineMs));
  }
  return Object.freeze(outcomes);
}

function boundedDeps(base: Deps, signal: AbortSignal, expired: Promise<never>): Deps {
  return {
    ...base,
    fetch: (input, init) => base.fetch(input, { ...init, signal: anySignal(init?.signal, signal) }),
    resolveHost: (host) => Promise.race([base.resolveHost(host, signal), expired]),
    inspectTls: (host) => Promise.race([base.inspectTls(host, signal), expired]),
  };
}

/** AbortSignal.any() needs Node 20.3; this works on every Node 20. */
function anySignal(first: AbortSignal | null | undefined, second: AbortSignal): AbortSignal {
  if (!first) return second;
  if (first.aborted) return first;
  if (second.aborted) return second;
  const controller = new AbortController();
  const forward = (source: AbortSignal) => () => controller.abort(source.reason);
  first.addEventListener("abort", forward(first), { once: true });
  second.addEventListener("abort", forward(second), { once: true });
  return controller.signal;
}

function formatSeconds(ms: number): string {
  return `${Number((ms / 1000).toFixed(3))} s`;
}

/** Copilot's tools that pass text to a shell. The `write_` ones type into a running shell. */
const VSCODE_SHELL_TOOLS = new Set(["bash", "powershell", "write_bash", "write_powershell"]);

/**
 * VS Code `preToolUse`: `{"toolName":"bash","toolArgs":{"command":"..."}}`.
 * `toolArgs` can also arrive as a JSON string. The hook may run for every tool
 * when the config has no matcher, so a tool without a command, such as `view`,
 * is only unreadable when it is a shell.
 */
function readVsCodePayload(toolName: unknown, toolArgs: unknown): PayloadRead {
  let args = toolArgs;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args) as unknown;
    } catch {
      args = undefined;
    }
  }
  const command = args && typeof args === "object" && !Array.isArray(args)
    ? (args as { command?: unknown }).command
    : undefined;
  if (typeof command === "string") return { format: "vscode", command, malformed: null };
  const otherTool = command === undefined && typeof toolName === "string" && toolName !== "" && !VSCODE_SHELL_TOOLS.has(toolName);
  return { format: "vscode", command: "", malformed: otherTool ? null : "command" };
}

function readPayload(stdin: string): PayloadRead {
  const payload = readCommand(stdin);
  if (payload.malformed || payload.command === "") return payload;
  const { cwd } = JSON.parse(stdin) as { cwd?: unknown };
  return typeof cwd === "string" && path.isAbsolute(cwd) ? { ...payload, cwd } : payload;
}

function readCommand(stdin: string): PayloadRead {
  const claudeShaped = /"tool_input"\s*:/.test(stdin);
  const vscodeShaped = /"tool(?:Name|Args)"\s*:/.test(stdin);
  const cursorShaped = /"command"\s*:/.test(stdin);
  const shape = claudeShaped ? "claude" : vscodeShaped ? "vscode" : cursorShaped ? "cursor" : "claude";
  try {
    const parsed: unknown = stdin.trim() ? JSON.parse(stdin) as unknown : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { format: shape, command: "", malformed: "json" };
    }
    const record = parsed as { command?: unknown; tool_input?: unknown; toolName?: unknown; toolArgs?: unknown };
    const tool = record.tool_input;
    const toolRecord = tool && typeof tool === "object" && !Array.isArray(tool)
      ? tool as { command?: unknown; cmd?: unknown }
      : undefined;
    const claudeValues = [toolRecord?.command, toolRecord?.cmd].filter((value) => value !== undefined);
    const claudeCommand = claudeValues.find((value): value is string => typeof value === "string" && value !== "");
    if (claudeCommand) return { format: "claude", command: claudeCommand, malformed: null };
    if (typeof record.command === "string" && record.command !== "") {
      return { format: "cursor", command: record.command, malformed: null };
    }
    if (claudeValues.some((value) => typeof value !== "string")) return { format: "claude", command: "", malformed: "command" };
    if ("command" in record && typeof record.command !== "string") return { format: "cursor", command: "", malformed: "command" };
    if (claudeValues.some((value) => value === "") || record.command === "") {
      const cursor = record.command === "" && !claudeValues.some((value) => value === "");
      return { format: cursor ? "cursor" : "claude", command: "", malformed: null };
    }
    if (!("tool_input" in record) && ("toolName" in record || "toolArgs" in record)) {
      return readVsCodePayload(record.toolName, record.toolArgs);
    }
    // A nested "command" key is not a Cursor payload. Only a top-level field counts.
    return { format: "claude", command: "", malformed: "command" };
  } catch {
    return { format: shape, command: "", malformed: "json" };
  }
}
