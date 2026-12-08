import { PRODUCT_NAME } from "./brand.js";
import { checkLink } from "./engine.js";
import { CheckError, errorMessage } from "./errors.js";
import { extractTargetsFromShell } from "./shell.js";
import type { Deps } from "./deps.js";

export interface HookOptions {
  deps?: Partial<Deps>;
  stderr?: (chunk: string) => void;
  stdout?: (chunk: string) => void;
}

function isCursorShellPayload(stdin: string): boolean {
  return /"command"\s*:/.test(stdin) && !/"tool_input"\s*:/.test(stdin);
}

/** Claude Code or Cursor shell hook. Exit 2 blocks a high-risk clone or install. Transport errors do not block. */
export async function runHook(stdin: string, options: HookOptions = {}): Promise<number> {
  const stderr = options.stderr ?? ((chunk) => process.stderr.write(chunk));
  const stdout = options.stdout ?? ((chunk) => process.stdout.write(chunk));
  let command = "";
  let cursor = false;
  try {
    const parsed: unknown = stdin.trim() ? JSON.parse(stdin) : {};
    const payload = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? parsed as { command?: unknown; tool_input?: { command?: unknown; cmd?: unknown } }
      : {};
    const claudeCommand = [payload.tool_input?.command, payload.tool_input?.cmd]
      .find((value): value is string => typeof value === "string" && value !== "");
    command = claudeCommand || (typeof payload.command === "string" ? payload.command : "");
    // Cursor always needs a permission object. Only a top-level command field counts, including non-text values.
    cursor = !claudeCommand && Object.hasOwn(payload, "command");
  } catch {
    stderr(`${PRODUCT_NAME} hook: could not parse stdin, allowing the command\n`);
    if (isCursorShellPayload(stdin)) {
      stdout(`${JSON.stringify({ permission: "allow" })}\n`);
    }
    return 0;
  }
  const blockedReasons: string[] = [];
  const finish = (code: number): number => {
    if (cursor) {
      const response = code === 2
        ? { permission: "deny", user_message: blockedReasons.join("\n") }
        : { permission: "allow" };
      stdout(`${JSON.stringify(response)}\n`);
    }
    return code;
  };
  const targets = extractTargetsFromShell(command);
  if (targets.length === 0) return finish(0);
  for (const target of targets) {
    try {
      const report = await checkLink(target, options.deps);
      if (report.verdict === "high") {
        const reason = `${PRODUCT_NAME} blocked a high-risk target (${report.risk}/100): ${report.target.label}\n${report.summary}`;
        blockedReasons.push(reason);
        stderr(`${reason}\n`);
        for (const signal of report.signals.slice(0, 8)) stderr(`- ${signal.id}: ${signal.detail}\n`);
      } else if (report.verdict === "suspicious") {
        stderr(`${PRODUCT_NAME} warning: ${report.target.label} is suspicious (${report.risk}/100). ${report.summary}\n`);
      }
    } catch (err) {
      const message = err instanceof CheckError ? err.message : errorMessage(err);
      stderr(`${PRODUCT_NAME} hook could not check ${target}: ${message}\nAllowing the command because the check did not finish. Re-run \`${PRODUCT_NAME}\` yourself if this should block.\n`);
    }
  }
  return finish(blockedReasons.length ? 2 : 0);
}
