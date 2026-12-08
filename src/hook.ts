import { checkLink } from "./engine.js";
import type { Deps } from "./deps.js";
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
  const resolved = resolveHookPolicy({
    mode: options.policy?.mode,
    block: options.policy?.block,
    env: options.env ?? process.env,
  });
  const reasons: string[] = [];
  const note = (effect: PolicyEffect): void => {
    if (effect.text) stderr(`${effect.text}\n`);
    if (!effect.deny) return;
    reasons.push(effect.text);
    for (const signal of effect.signals?.slice(0, 8) ?? []) stderr(`- ${signal.id}: ${signal.detail}\n`);
  };
  const finish = (code: number): number => {
    if (payload.cursor) {
      const response = code === 2
        ? { permission: "deny", user_message: reasons.join("\n"), agent_message: reasons.join("\n") }
        : { permission: "allow" };
      stdout(`${JSON.stringify(response)}\n`);
    }
    return code;
  };

  if (!resolved.ok) {
    note(invalidPolicyAction(resolved.message));
    return finish(2);
  }
  const policy = resolved.policy;
  if (payload.malformed) {
    const effect = malformedAction(policy, payload.malformed);
    note(effect);
    return finish(effect.deny ? 2 : 0);
  }

  const coverage = classifyCommand(payload.command);
  for (const segment of coverage.uncovered) note(uncoveredAction(policy, segment));
  for (const target of coverage.targets) {
    try {
      const report = await checkLink(target, options.deps);
      note(verdictAction(policy, report));
    } catch (err) {
      note(failureAction(policy, target, errorMessage(err), isTimeoutError(err)));
    }
  }
  return finish(reasons.length > 0 ? 2 : 0);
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
