import { setMaxListeners } from "node:events";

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
  cursor: boolean;
  command: string;
  malformed: "json" | "command" | null;
}

/**
 * Claude Code or Cursor shell hook.
 *
 * Advisory mode (the default) denies only when a screened target reaches the
 * block threshold. Enforce mode also denies a recognised install or clone
 * when the check fails, times out, or cannot be screened, and denies a
 * malformed payload. Commands that are not installs or clones are allowed
 * in both modes.
 *
 * Claude Code: exit 2 blocks and the reason is written to stderr. Stdout is
 * left empty. Cursor: stdout is one JSON object, `{"permission":"allow"}` or
 * `{"permission":"deny","user_message":"...","agent_message":"..."}`.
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
    if (payload.cursor) {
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

  const coverage = classifyCommand(payload.command);
  for (const segment of coverage.uncovered) note(uncoveredAction(policy, segment));
  const outcomes = await screenTargets(coverage.targets, options.deps, deadline.deadlineMs);
  coverage.targets.forEach((target, index) => {
    const outcome = outcomes[index]!;
    if (outcome.ok) note(verdictAction(policy, outcome.report));
    else note(failureAction(policy, target, errorMessage(outcome.error), isTimeoutError(outcome.error)));
  });
  return finish(reasons.length > 0 ? 2 : 0);
}

type ScreenOutcome = { ok: true; report: Awaited<ReturnType<typeof checkLink>> } | { ok: false; error: unknown };

/**
 * Checks every target against one shared deadline. Targets run a few at a
 * time, and each one races the same budget, so ten slow targets cannot use
 * ten budgets. Outbound requests are aborted when the budget runs out. A DNS
 * lookup or TLS probe still in flight cannot be cancelled from here; it is
 * abandoned, and the hook process exits once it has answered (the CLI and
 * the plugin entry point both exit explicitly). Any target still running is
 * reported as timed out. Results keep the order of `targets`.
 */
export async function screenTargets(targets: string[], deps: Partial<Deps> | undefined, deadlineMs: number): Promise<ScreenOutcome[]> {
  if (targets.length === 0) return [];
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
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < targets.length) {
      const index = next;
      next += 1;
      try {
        if (controller.signal.aborted) throw controller.signal.reason;
        const report = await Promise.race([checkLink(targets[index]!, bounded), expired]);
        outcomes[index] = { ok: true, report };
      } catch (error) {
        // Once the budget is gone, report the deadline rather than whatever the
        // aborted request happened to throw.
        outcomes[index] = { ok: false, error: controller.signal.aborted ? controller.signal.reason : error };
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(SCREEN_CONCURRENCY, targets.length) }, worker));
  } finally {
    clearTimeout(timer);
  }
  return outcomes;
}

function boundedDeps(base: Deps, signal: AbortSignal, expired: Promise<never>): Deps {
  return {
    ...base,
    fetch: (input, init) => base.fetch(input, { ...init, signal: anySignal(init?.signal, signal) }),
    resolveHost: (host) => Promise.race([base.resolveHost(host), expired]),
    inspectTls: (host) => Promise.race([base.inspectTls(host), expired]),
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

function readPayload(stdin: string): PayloadRead {
  const cursorShaped = /"command"\s*:/.test(stdin) && !/"tool_input"\s*:/.test(stdin);
  try {
    const parsed: unknown = stdin.trim() ? JSON.parse(stdin) as unknown : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { cursor: cursorShaped, command: "", malformed: "json" };
    }
    const record = parsed as { command?: unknown; tool_input?: unknown };
    const tool = record.tool_input;
    const toolRecord = tool && typeof tool === "object" && !Array.isArray(tool)
      ? tool as { command?: unknown; cmd?: unknown }
      : undefined;
    const claudeValues = [toolRecord?.command, toolRecord?.cmd].filter((value) => value !== undefined);
    const claudeCommand = claudeValues.find((value): value is string => typeof value === "string" && value !== "");
    if (claudeCommand) return { cursor: false, command: claudeCommand, malformed: null };
    if (typeof record.command === "string" && record.command !== "") {
      return { cursor: true, command: record.command, malformed: null };
    }
    if (claudeValues.some((value) => typeof value !== "string")) return { cursor: false, command: "", malformed: "command" };
    if ("command" in record && typeof record.command !== "string") return { cursor: true, command: "", malformed: "command" };
    if (claudeValues.some((value) => value === "") || record.command === "") {
      return { cursor: record.command === "" && !claudeValues.some((value) => value === ""), command: "", malformed: null };
    }
    // A nested "command" key is not a Cursor payload. Only a top-level field counts.
    return { cursor: false, command: "", malformed: "command" };
  } catch {
    return { cursor: cursorShaped, command: "", malformed: "json" };
  }
}
