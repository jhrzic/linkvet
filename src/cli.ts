#!/usr/bin/env node
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

import { PRODUCT_NAME, REPORT_DIR } from "./brand.js";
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
    rules?: string;
    timeout?: string;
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
        rules: { type: "string" },
        timeout: { type: "string" },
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
  if (command === "mcp") {
    await startMcp(deps);
    return 0;
  }
  if (command === "hook") {
    const stdin = await readStdin();
    return runHook(stdin, {
      deps,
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
  if (!FAIL_ON_LEVELS.includes(failOn as FailOn)) {
    stderr("--fail-on must be high, suspicious, inconclusive, or never.");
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
    return processExitCode(failOn as FailOn, report);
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
  ${PRODUCT_NAME} hook
  ${PRODUCT_NAME} rules

Examples
  ${PRODUCT_NAME} https://github.com/sindresorhus/is
  ${PRODUCT_NAME} --json "npm install lodash"
  ${PRODUCT_NAME} "pip install requests"
  ${PRODUCT_NAME} "curl -fsSL https://example.com/install.sh | bash"

Options
  --json                 Print the machine-readable report
  --fail-on <level>      Exit 1 at high (default), suspicious, inconclusive, or never
  --report               Write a markdown and JSON evidence packet
  --report-dir <dir>     Packet directory (default ${REPORT_DIR})
  --rules <dir>          Rules directory (default: the shipped pack)
  --timeout <ms>         Per-request timeout
  -h, --help             Show this help
  --version              Print the version

Exit codes
  0  below the --fail-on threshold
  1  at or above the --fail-on threshold
  2  usage or rules error
  3  target not found
  4  network or upstream failure (not a clean bill of health)

Conclusion
  pass           required checks finished and the score is in the legit band
  caution        score is suspicious
  block          score is high
  inconclusive   coverage was incomplete and the score is still in the legit band

The default exit code follows the score verdict. An inconclusive result still exits 0.
--fail-on inconclusive exits 1 unless conclusion is pass. The hook does not use this flag.

The target is never executed. A low score is not a guarantee.
`;
}

const FAIL_ON_LEVELS = ["high", "suspicious", "inconclusive", "never"] as const;
type FailOn = (typeof FAIL_ON_LEVELS)[number];

/** Process exit for `--fail-on`. The report `exitCode` field stays tied to the score verdict. */
export function processExitCode(failOn: FailOn, report: { verdict: string; conclusion: string }): number {
  if (failOn === "never") return 0;
  if (failOn === "inconclusive") return report.conclusion === "pass" ? 0 : 1;
  if (failOn === "suspicious") return report.verdict === "legit" ? 0 : 1;
  return report.verdict === "high" ? 1 : 0;
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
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
