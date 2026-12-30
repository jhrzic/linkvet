import { describe, expect, it } from "vitest";

import { PRODUCT_NAME } from "../src/brand.js";
import type { HookMode } from "../src/hook-policy.js";
import { runHook } from "../src/hook.js";
import { rows, type Expected } from "./coverage-rows.js";
import { testDeps } from "./helpers.js";

/**
 * What the hook must answer for every row of the coverage matrix, in every mode.
 *
 * The network always fails here, so a screened target ends as SCAN_FAILED. That
 * shows the check was attempted: a clean verdict says nothing, just like a
 * command the hook ignores. Verdicts are covered in hook-policy.test.ts.
 */
interface Answer {
  exit: 0 | 2;
  /** Status that must be reported, or null when the hook must stay silent. */
  status: "NOT_COVERED" | "SCAN_FAILED" | null;
  /** `block`: exit 2, reason on stderr only. `warn`: systemMessage only. */
  decision: "block" | "ask" | "warn" | "none";
}

const SILENT: Answer = { exit: 0, status: null, decision: "none" };

const contract: Record<Expected, Record<HookMode, Answer>> = {
  screened: {
    audit: { exit: 0, status: "SCAN_FAILED", decision: "warn" },
    advisory: { exit: 0, status: "SCAN_FAILED", decision: "warn" },
    enforce: { exit: 2, status: "SCAN_FAILED", decision: "block" },
  },
  not_covered: {
    audit: { exit: 0, status: "NOT_COVERED", decision: "warn" },
    advisory: { exit: 0, status: "NOT_COVERED", decision: "ask" },
    enforce: { exit: 2, status: "NOT_COVERED", decision: "block" },
  },
  ignored: { audit: SILENT, advisory: SILENT, enforce: SILENT },
};

const offline = testDeps({
  fetch: async () => {
    throw new Error("offline");
  },
  resolveHost: async () => {
    throw new Error("offline");
  },
  inspectTls: async () => {
    throw new Error("offline");
  },
});

async function answer(command: string, mode: HookMode): Promise<Answer> {
  let stdout = "";
  let stderr = "";
  const exit = await runHook(JSON.stringify({ tool_input: { command } }), {
    deps: offline,
    env: {},
    policy: { mode },
    stdout: (chunk) => { stdout += chunk; },
    stderr: (chunk) => { stderr += chunk; },
  });
  // The user sees stdout when the command may run, and stderr when it is blocked.
  const shown = exit === 2 || stdout === "" ? stderr : (JSON.parse(stdout) as { systemMessage?: string }).systemMessage ?? "";
  const statuses = [...shown.matchAll(new RegExp(`^${PRODUCT_NAME} status: (\\w+)$`, "gm"))].map((match) => match[1]);
  // A command can have a screened and an unscreened part. The unscreened part decides.
  const status = statuses.includes("NOT_COVERED") ? "NOT_COVERED" : statuses[0] ?? null;
  return { exit, status, decision: decisionOf(exit, stdout, stderr) } as Answer;
}

function decisionOf(exit: number, stdout: string, stderr: string): string {
  if (exit === 2) return stdout === "" && stderr !== "" ? "block" : `exit 2 with stdout ${stdout}`;
  if (stdout === "") return stderr === "" ? "none" : `nothing on stdout, but stderr says ${stderr}`;
  const body = JSON.parse(stdout) as { systemMessage?: string; hookSpecificOutput?: { hookEventName?: string; permissionDecision?: string; permissionDecisionReason?: string } };
  if (!body.systemMessage) return `no systemMessage: ${stdout}`;
  const output = body.hookSpecificOutput;
  if (!output) return "warn";
  return output.hookEventName === "PreToolUse" && output.permissionDecisionReason ? output.permissionDecision ?? "none" : `incomplete decision: ${stdout}`;
}

describe("hook contract for every coverage row", () => {
  for (const mode of ["audit", "advisory", "enforce"] as const) {
    describe(mode, () => {
      for (const row of rows) {
        it(`${row.expected}: ${row.command}`, async () => {
          expect(await answer(row.command, mode)).toEqual(contract[row.expected][mode]);
        });
      }
    });
  }
});
