#!/usr/bin/env node
// Must stay the first import: see zod-jitless.ts.
import "./zod-jitless.js";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { envVar, PRODUCT_NAME, REPORT_DIR } from "./brand.js";
import { defaultDeps, defaultRulesDir, type Deps } from "./deps.js";
import { checkLink } from "./engine.js";
import { CheckError, errorMessage } from "./errors.js";
import { formatReport } from "./format.js";
import { runHook } from "./hook.js";
import { startMcp } from "./mcp.js";
import { loadRules } from "./rules.js";
import { writeEvidencePacket } from "./report.js";
import { VERSION } from "./version.js";

export interface CliIo {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  color?: boolean;
  deps?: Partial<Deps>;
  /** When set, `hook` reads this instead of stdin. */
  stdin?: string;
  /** Environment for the hook policy. Defaults to process.env. */
  env?: NodeJS.ProcessEnv;
  /** When set, overrides a TTY check. Tests pass false so a prompt cannot hang. */
  interactive?: boolean;
  /** Answers the inconclusive prompt. Defaults to reading a line from stdin. */
  confirm?: (prompt: string) => boolean | Promise<boolean>;
  /** Stdin for the inconclusive prompt. Defaults to process.stdin. */
  promptIn?: NodeJS.ReadableStream;
}

export async function runCli(argv: string[], io: CliIo = {}): Promise<number> {
  const stdout = io.stdout ?? ((chunk) => process.stdout.write(`${chunk}\n`));
  const stderr = io.stderr ?? ((chunk) => process.stderr.write(`${chunk}\n`));
  let values: {
    json?: boolean;
    help?: boolean;
    version?: boolean;
    report?: boolean;
    "report-dir"?: string;
    "fail-on"?: string;
    "accept-inconclusive"?: boolean;
    rules?: string;
    timeout?: string;
    mode?: string;
    block?: string;
  };
  let positionals: string[];
  try {
    const parsed = parseArgs({
      args: argv.slice(2),
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", default: false },
        report: { type: "boolean", default: false },
        "report-dir": { type: "string" },
        "fail-on": { type: "string", default: "high" },
        "accept-inconclusive": { type: "boolean", default: false },
        rules: { type: "string" },
        timeout: { type: "string" },
        mode: { type: "string" },
        block: { type: "string" },
      },
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (err) {
    stderr(errorMessage(err));
    stderr(`Run ${PRODUCT_NAME} --help`);
    return 2;
  }

  if (values.help) {
    stdout(helpText());
    return 0;
  }
  if (values.version) {
    stdout(VERSION);
    return 0;
  }
  const command = positionals[0];
  const deps = depsFromFlags(values, io.deps);
  if (command !== "hook" && (values.mode !== undefined || values.block !== undefined)) {
    stderr("--mode and --block apply to the hook subcommand.");
    stderr(`Run ${PRODUCT_NAME} --help`);
    return 2;
  }
  if (command === "mcp") {
    await startMcp(deps);
    return 0;
  }
  if (command === "hook") {
    const stdin = io.stdin !== undefined ? io.stdin : await readStdin();
    return runHook(stdin, {
      deps,
      env: io.env ?? process.env,
      policy: { mode: values.mode, block: values.block },
      stderr: (chunk) => stderr(chunk.replace(/\n$/, "")),
      stdout: (chunk) => stdout(chunk.replace(/\n$/, "")),
    });
  }
  if (command === "rules") {
    try {
      const rules = loadRules(deps.rulesDir ?? defaultRulesDir());
      for (const rule of rules) stdout(`${rule.id}\t${rule.weight}\t${rule.applies_to.join(",")}\t${rule.description}`);
      return 0;
    } catch (err) {
      stderr(err instanceof CheckError ? err.message : errorMessage(err));
      return err instanceof CheckError ? err.exitCode : 2;
    }
  }
  if (!command || positionals.length !== 1) {
    stderr("Pass one link, or a subcommand: mcp, hook, rules.");
    stderr(`Run ${PRODUCT_NAME} --help`);
    return 2;
  }
  const failOn = values["fail-on"] ?? "high";
  if (!["high", "suspicious", "never"].includes(failOn)) {
    stderr("--fail-on must be high, suspicious, or never.");
    return 2;
  }
  try {
    const report = await checkLink(command, deps);
    if (values.json) stdout(JSON.stringify(report, null, 2));
    else stdout(formatReport(report, io.color ?? (Boolean(process.stdout.isTTY) && !process.env.NO_COLOR)));
    if (values.report || values["report-dir"]) {
      const written = writeEvidencePacket(report, values["report-dir"] ?? REPORT_DIR);
      stderr(`Wrote ${written.markdownPath}`);
      stderr(`Wrote ${written.jsonPath}`);
    }
    if (report.conclusion === "inconclusive" && !values["accept-inconclusive"]) {
      const accepted = await confirmInconclusive(report.summary, io);
      if (!accepted) return INCONCLUSIVE_EXIT;
    }
    if (failOn === "never") return 0;
    if (failOn === "suspicious") return report.verdict === "legit" ? 0 : 1;
    return report.verdict === "high" ? 1 : 0;
  } catch (err) {
    stderr(err instanceof CheckError ? err.message : `${PRODUCT_NAME}: ${errorMessage(err)}`);
    return err instanceof CheckError ? err.exitCode : 4;
  }
}

function depsFromFlags(values: { rules?: string; timeout?: string }, base: Partial<Deps> | undefined): Partial<Deps> {
  const deps: Partial<Deps> = { ...(base ?? {}) };
  if (values.rules) deps.rulesDir = values.rules;
  if (values.timeout) {
    const timeout = Number(values.timeout);
    if (Number.isFinite(timeout) && timeout > 0) deps.timeoutMs = timeout;
  }
  return deps;
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function helpText(): string {
  return `${PRODUCT_NAME} ${VERSION}
Check a link before you clone, install, or trust it.

Usage
  ${PRODUCT_NAME} <link>
  ${PRODUCT_NAME} mcp
  ${PRODUCT_NAME} hook [--mode audit|advisory|enforce] [--block high|suspicious]
  ${PRODUCT_NAME} rules

Examples
  ${PRODUCT_NAME} https://github.com/sindresorhus/is
  ${PRODUCT_NAME} --json "npm install lodash"
  ${PRODUCT_NAME} "pip install requests"
  ${PRODUCT_NAME} "curl -fsSL https://example.com/install.sh | bash"

Options
  --json                 Print the machine-readable report
  --fail-on <level>      Exit 1 at high (default), suspicious, or never
  --accept-inconclusive  Treat an inconclusive metadata check as OK. Without it, a non-interactive run exits 5. An interactive run asks first and defaults to no.
  --report               Write a markdown and JSON evidence packet
  --report-dir <dir>     Packet directory (default ${REPORT_DIR})
  --rules <dir>          Rules directory (default: the shipped pack)
  --timeout <ms>         Per-request timeout
  --mode <mode>          Hook only. audit, advisory (default) or enforce
  --block <level>        Hook only. Block at high (default) or suspicious
  -h, --help             Show this help
  --version              Print the version

Hook
  advisory (default) blocks a screened target at the block threshold, asks
  the user to approve an install or clone it cannot screen, and warns and
  allows when the payload cannot be read or the check errors or times out.
  enforce denies a recognised install or clone in all of those cases, and
  denies a malformed payload. audit reports findings and does not block or
  ask; an invalid setting still blocks in every mode. A block
  for an unscreened install means LinkVet could not assess it, not that it
  is malicious. Other commands are allowed in every mode.
  ${envVar("HOOK_MODE")} and ${envVar("HOOK_BLOCK")} set the same values. Flags win.
  All targets in one command share one screening deadline, 60 s by default
  (${envVar("HOOK_DEADLINE_MS")}, at most 80000). A target still running when it
  runs out counts as a failed check: allowed in advisory, denied in enforce.
  Each message ends with a status line: HIGH_RISK, WARN, INCONCLUSIVE,
  SCAN_FAILED, NOT_COVERED or UNKNOWN. An inconclusive metadata check asks
  for approval in advisory mode and is denied in enforce mode.

Exit codes
  0  below the --fail-on threshold
  1  risk is at or above the threshold
  2  usage or rules error
  3  target not found
  4  network or upstream failure (not a clean bill of health)
  5  inconclusive metadata check, unless --accept-inconclusive or an interactive yes

  The JSON report's exitCode stays the score exit (0 or 1). Exit 5 is the process exit.

  The hook uses 0 to allow and 2 to block. That is separate from the codes above.

The target is never executed. A low score is not a guarantee.
`;
}

const INCONCLUSIVE_EXIT = 5;

/** Explicit yes only. Empty, no, and anything else decline. */
export function inconclusiveAccepted(answer: string): boolean {
  return /^(y|yes)$/i.test(answer.trim());
}

async function confirmInconclusive(summary: string, io: CliIo): Promise<boolean> {
  const interactive = io.interactive ?? Boolean(process.stdin.isTTY);
  if (!interactive) return false;
  const prompt = `${summary}\nTreat this inconclusive result as OK? [y/N] `;
  if (io.confirm) return io.confirm(prompt);
  const rl = createInterface({ input: io.promptIn ?? process.stdin, output: promptOutput(io) });
  const answer = await new Promise<string>((resolve) => {
    let settled = false;
    const finish = (line: string) => {
      if (settled) return;
      settled = true;
      rl.close();
      resolve(line);
    };
    // EOF with no newline never calls the question callback. Treat that as no.
    rl.once("close", () => finish(""));
    rl.question(prompt, (line) => finish(line));
  });
  return inconclusiveAccepted(answer);
}

/** The prompt uses the same stderr sink as the rest of the CLI when one was injected. */
function promptOutput(io: CliIo): NodeJS.WritableStream {
  if (!io.stderr) return process.stderr;
  const write = io.stderr;
  return new Writable({
    write(chunk, _encoding, callback) {
      write(typeof chunk === "string" ? chunk : chunk.toString());
      callback();
    },
  });
}

/**
 * True when this file is the program Node was started with. Compares real paths, because a
 * global npm bin, `npm link`, or a macOS path under /var or /tmp reaches this file through a
 * symlink, and a plain URL comparison then skipped the CLI and exited 0 without checking anything.
 */
function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const real = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  return real(entry) === real(fileURLToPath(import.meta.url));
}

if (isDirectRun()) {
  runCli(process.argv)
    .then((code) => process.exit(code))
    .catch((err: unknown) => {
      process.stderr.write(`${PRODUCT_NAME}: ${errorMessage(err)}\n`);
      process.exit(4);
    });
}

export { defaultDeps };
