import { envVar, PRODUCT_NAME } from "./brand.js";
import { packageArgs, shellWords } from "./parse.js";
import { extractTargetsFromShell, shellSegments } from "./shell.js";
import type { Verdict } from "./types.js";

/**
 * Dispositions the hook uses when deciding to allow or deny.
 *
 * Names match the coverage statuses a parallel change adds to reports
 * (`NOT_COVERED`, `SCAN_FAILED`, and the scored outcomes). This module does
 * not write them onto the public report. A high or suspicious verdict is
 * kept. When the verdict is legit, an explicit `status`, `scanStatus`, or
 * `coverage.status` is used, so either change can land first.
 */
export const SCAN_DISPOSITIONS = [
  "CLEAN_NO_SIGNALS",
  "WARN",
  "HIGH_RISK",
  "UNKNOWN",
  "NOT_COVERED",
  "SCAN_FAILED",
] as const;

export type ScanDisposition = (typeof SCAN_DISPOSITIONS)[number];

export type HookMode = "advisory" | "enforce";
export type BlockThreshold = "high" | "suspicious";

export interface HookPolicy {
  mode: HookMode;
  block: BlockThreshold;
}

/** Fields the decision reads. Extra status keys are optional until the report schema grows them. */
export interface DispositionReport {
  verdict: Verdict;
  risk: number;
  summary: string;
  target: { label: string };
  signals: { id: string; detail: string }[];
  status?: unknown;
  scanStatus?: unknown;
  coverage?: unknown;
}

export interface PolicyEffect {
  deny: boolean;
  /** Empty when there is nothing to tell the agent. */
  text: string;
  signals?: { id: string; detail: string }[];
}

export interface CommandCoverage {
  /** Arguments `checkLink` can screen. */
  targets: string[];
  /** Install or clone text the extractor did not turn into a target. */
  uncovered: string[];
}

const DISPOSITION_SET = new Set<string>(SCAN_DISPOSITIONS);

export function resolveHookPolicy(input: {
  mode?: string;
  block?: string;
  env?: NodeJS.ProcessEnv;
} = {}): { ok: true; policy: HookPolicy } | { ok: false; message: string } {
  const env = input.env ?? {};
  const mode = pick(input.mode, env[envVar("HOOK_MODE")], "advisory");
  const block = pick(input.block, env[envVar("HOOK_BLOCK")], "high");
  if (mode !== "advisory" && mode !== "enforce") {
    return { ok: false, message: `${envVar("HOOK_MODE")} must be advisory or enforce (got ${JSON.stringify(mode)}).` };
  }
  if (block !== "high" && block !== "suspicious") {
    return { ok: false, message: `${envVar("HOOK_BLOCK")} must be high or suspicious (got ${JSON.stringify(block)}).` };
  }
  return { ok: true, policy: { mode, block } };
}

export function dispositionFromReport(report: DispositionReport): ScanDisposition {
  // A finished suspicious or high verdict wins, so a coverage label cannot
  // relabel it clean. Any explicit status is used when the verdict is legit,
  // which is how a later NOT_COVERED or SCAN_FAILED field is picked up.
  if (report.verdict === "high") return "HIGH_RISK";
  if (report.verdict === "suspicious") return "WARN";
  return readExplicitDisposition(report) ?? "CLEAN_NO_SIGNALS";
}

export function blocksDisposition(disposition: ScanDisposition, policy: HookPolicy): boolean {
  if (disposition === "HIGH_RISK") return true;
  if (disposition === "WARN") return policy.block === "suspicious";
  if (disposition === "SCAN_FAILED" || disposition === "NOT_COVERED" || disposition === "UNKNOWN") {
    return policy.mode === "enforce";
  }
  return false;
}

export function classifyCommand(command: string): CommandCoverage {
  const targets = extractTargetsFromShell(command);
  const uncovered: string[] = [];
  for (const segment of shellSegments(command)) {
    if (segmentHasUncoveredInstall(segment)) uncovered.push(segment);
  }
  return { targets, uncovered };
}

/**
 * A screened target in a pipeline must not hide another install in a later
 * stage. `curl | sh` stays covered because the extractor already returns it.
 *
 * `shellSegments` is quote-aware and keeps separators inside `$(...)`,
 * backticks, and parentheses. It splits `&` but not a single `|` or `|&`.
 * A later pipe stage is unscreened only when the extractor did not already
 * return it, so a screened clone cannot hide a following install. `|&` is
 * one operator (bash's `2>&1 |`); the `&` is not part of the next command.
 * Redirects such as `2>&1` stay on their command.
 */
function segmentHasUncoveredInstall(segment: string): boolean {
  const extracted = extractTargetsFromShell(segment);
  if (extracted.length === 0 && hidesInstall(segment, 0)) return true;
  const stages = pipeStages(segment);
  if (stages.length <= 1) return false;
  return stages.some((stage) => {
    const stageTargets = extractTargetsFromShell(stage);
    if (stageTargets.length > 0) return extracted.length === 0;
    return hidesInstall(stage, 0);
  });
}

function pipeStages(segment: string): string[] {
  const stages: string[] = [];
  let start = 0;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const char = segment[i]!;
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "\\" && i + 1 < segment.length) {
      i += 1;
      continue;
    }
    if (char === "|" && segment[i + 1] !== "|" && segment[i - 1] !== "|") {
      const stage = segment.slice(start, i).trim();
      if (stage) stages.push(stage);
      if (segment[i + 1] === "&") i += 1;
      start = i + 1;
    }
  }
  const tail = segment.slice(start).trim();
  if (tail) stages.push(tail);
  return stages;
}

export function isTimeoutError(err: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = err;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const name = "name" in current ? String(current.name) : "";
    const message = "message" in current ? String(current.message) : "";
    if (name === "TimeoutError" || name === "AbortError") return true;
    if (/timed out|aborted due to timeout|etimedout/i.test(message)) return true;
    current = "cause" in current ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

export function invalidPolicyAction(message: string): PolicyEffect {
  return {
    deny: true,
    text: `${PRODUCT_NAME} blocked the command because the hook policy is invalid. ${message}`,
  };
}

export function malformedAction(policy: HookPolicy, kind: "json" | "command"): PolicyEffect {
  if (policy.mode !== "enforce") {
    if (kind === "json") return { deny: false, text: `${PRODUCT_NAME} hook: could not parse stdin, allowing the command` };
    return { deny: false, text: "" };
  }
  const detail = kind === "json" ? "The payload is not valid JSON." : "The command field was missing or not a string.";
  return {
    deny: true,
    text: `${PRODUCT_NAME} blocked the command because the hook payload could not be read and hook mode is enforce. ${detail} The command was not treated as safe.`,
  };
}

export function uncoveredAction(policy: HookPolicy, segment: string): PolicyEffect {
  if (policy.mode === "enforce") {
    return {
      deny: true,
      text: `${PRODUCT_NAME} blocked an install or clone because hook mode is enforce and the command could not be screened: ${segment}`,
    };
  }
  return {
    deny: false,
    text: `${PRODUCT_NAME} warning: an install or clone could not be screened. Allowing it because hook mode is advisory: ${segment}`,
  };
}

export function failureAction(policy: HookPolicy, target: string, message: string, timedOut: boolean): PolicyEffect {
  if (policy.mode === "enforce") {
    const why = timedOut ? "timed out" : "failed";
    return {
      deny: true,
      text: `${PRODUCT_NAME} blocked ${target} because the check ${why} and hook mode is enforce. ${message} The command was not treated as safe.`,
    };
  }
  return {
    deny: false,
    text: `${PRODUCT_NAME} hook could not check ${target}: ${message}\nAllowing the command because the check did not finish. Re-run \`${PRODUCT_NAME}\` yourself if this should block.`,
  };
}

export function verdictAction(policy: HookPolicy, report: DispositionReport): PolicyEffect {
  const disposition = dispositionFromReport(report);
  if (disposition === "NOT_COVERED" || disposition === "SCAN_FAILED" || disposition === "UNKNOWN") {
    const status = disposition;
    if (policy.mode === "enforce") {
      return {
        deny: true,
        text: `${PRODUCT_NAME} blocked ${report.target.label} because the scan status is ${status} and hook mode is enforce. ${report.summary}`,
      };
    }
    return {
      deny: false,
      text: `${PRODUCT_NAME} warning: ${report.target.label} finished with scan status ${status}. Allowing the command because hook mode is advisory. ${report.summary}`,
    };
  }
  if (blocksDisposition(disposition, policy)) {
    const tier = disposition === "HIGH_RISK" ? "high-risk" : "suspicious";
    const threshold = disposition === "WARN" ? " The hook block threshold is suspicious." : "";
    return {
      deny: true,
      text: `${PRODUCT_NAME} blocked a ${tier} target (${report.risk}/100): ${report.target.label}\n${report.summary}${threshold}`,
      signals: report.signals,
    };
  }
  if (disposition === "WARN") {
    return {
      deny: false,
      text: `${PRODUCT_NAME} warning: ${report.target.label} is suspicious (${report.risk}/100). ${report.summary}`,
    };
  }
  return { deny: false, text: "" };
}

function pick(explicit: string | undefined, fromEnv: string | undefined, fallback: string): string {
  const chosen = explicit !== undefined ? explicit : fromEnv;
  if (chosen === undefined) return fallback;
  return chosen.trim().toLowerCase();
}

function readExplicitDisposition(report: DispositionReport): ScanDisposition | undefined {
  const direct = parseDisposition(report.status) ?? parseDisposition(report.scanStatus);
  if (direct) return direct;
  const coverage = report.coverage;
  if (typeof coverage === "string") return parseDisposition(coverage);
  if (!coverage || typeof coverage !== "object") return undefined;
  const record = coverage as { status?: unknown; scanStatus?: unknown; grade?: unknown };
  return parseDisposition(record.status) ?? parseDisposition(record.scanStatus) ?? parseDisposition(record.grade);
}

function parseDisposition(value: unknown): ScanDisposition | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, "_");
  return DISPOSITION_SET.has(normalized) ? normalized as ScanDisposition : undefined;
}

const SHELL_BINS = new Set(["bash", "sh", "zsh", "dash", "ash", "ksh"]);

/**
 * True when `segment` runs an install or clone the extractor did not return.
 * Local project installs with no package argument (`npm install`, `npm ci`)
 * are not included. Past the depth limit the wrapper is treated as unscreened.
 */
function hidesInstall(segment: string, depth: number): boolean {
  if (depth > 3) return true;
  if (extractTargetsFromShell(segment).length > 0) return true;
  if (pipedInstallerMissed(segment, depth)) return true;
  const words = stripWrappers(shellWords(segment));
  const body = shellEvalBody(words);
  if (body !== null) return hidesInstall(body, depth + 1);
  for (const inner of substitutionBodies(segment)) {
    if (hidesInstall(inner, depth + 1)) return true;
  }
  for (const inner of parenBodies(segment)) {
    if (hidesInstall(inner, depth + 1)) return true;
  }
  return directRemoteInstall(words);
}

const DOWNLOAD_WORDS = ["curl", "wget", "iwr", "irm"];
const PIPE_SHELLS = new Set(["sh", "bash", "zsh", "dash", "python", "python3", "node", "perl", "ruby", "pwsh", "powershell", "iex"]);

/**
 * A downloader piped into a shell or interpreter that the extractor did not
 * return. Quoted text is data, not a command: `echo "curl" |& bash` is not an
 * installer. A quoted command word is still a command, so
 * `"curl" https://x | bash` counts, and so does a download inside `$(...)` or
 * backticks. Text that a stage feeds to a later shell is script, so
 * `echo "curl https://x | bash" | bash` is screened as a command.
 */
function pipedInstallerMissed(segment: string, depth: number): boolean {
  if (extractTargetsFromShell(segment).length > 0) return false;
  const stages = pipeStages(segment);
  for (let i = 1; i < stages.length; i += 1) {
    if (!PIPE_SHELLS.has(commandBase(stages[i]!))) continue;
    if (stages.slice(0, i).some((stage) => stageDownloads(stage, depth) || feedsScript(stage, depth))) return true;
  }
  return false;
}

function commandBase(stage: string): string {
  return binBase(stripWrappers(shellWords(stage))[0] ?? "");
}

function stageDownloads(stage: string, depth: number): boolean {
  if (depth > 3) return true;
  if (DOWNLOAD_WORDS.includes(commandBase(stage))) return true;
  if (hasAnyWord(unquotedText(stage), DOWNLOAD_WORDS)) return true;
  return substitutionBodies(stage).some((body) => pipeStages(body).some((inner) => stageDownloads(inner, depth + 1)));
}

/** The arguments of a stage piped into a shell are script for that shell. */
function feedsScript(stage: string, depth: number): boolean {
  const args = stripWrappers(shellWords(stage)).slice(1);
  if (args.some((arg) => hidesInstall(arg, depth + 1))) return true;
  return args.length > 1 && hidesInstall(args.join(" "), depth + 1);
}

function hasAnyWord(input: string, words: readonly string[]): boolean {
  const lower = input.toLowerCase();
  return words.some((word) => wordAt(lower, word) >= 0);
}

/** The input with every quoted span, quotes included, replaced by spaces. */
function unquotedText(input: string): string {
  let out = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quote) {
      if (char === quote) quote = null;
      out += " ";
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      out += " ";
      continue;
    }
    if (char === "\\" && i + 1 < input.length) {
      out += input[i + 1];
      i += 1;
      continue;
    }
    out += char;
  }
  return out;
}

function wordAt(input: string, word: string): number {
  let from = 0;
  while (from < input.length) {
    const at = input.indexOf(word, from);
    if (at < 0) return -1;
    if (isWordAt(input, at, word)) return at;
    from = at + word.length;
  }
  return -1;
}

function isWordAt(input: string, index: number, word: string): boolean {
  if (!input.startsWith(word, index)) return false;
  const before = index === 0 || !isWordChar(input[index - 1]!);
  const end = index + word.length;
  return before && (end >= input.length || !isWordChar(input[end]!));
}

function isWordChar(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function shellEvalBody(words: string[]): string | null {
  const base = binBase(words[0] ?? "");
  if (base === "eval") {
    const body = words.slice(1).join(" ").trim();
    return body || null;
  }
  if (!SHELL_BINS.has(base)) return null;
  const flag = words.indexOf("-c");
  const body = flag >= 0 ? words[flag + 1] : undefined;
  return body || null;
}

function substitutionBodies(segment: string): string[] {
  return [...wrappedBodies(segment, "$(", ")"), ...wrappedBodies(segment, "`", "`")];
}

/** Top-level `(...)` groups, excluding `$(...)`, which substitutionBodies owns. */
function parenBodies(input: string): string[] {
  const bodies: string[] = [];
  let quote: "'" | '"' | null = null;
  let depth = 0;
  let start = -1;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "\\" && i + 1 < input.length) {
      i += 1;
      continue;
    }
    if (char === "(" && depth === 0 && input[i - 1] === "$") continue;
    if (char === "(") {
      if (depth === 0) start = i + 1;
      depth += 1;
      continue;
    }
    if (char === ")" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const body = input.slice(start, i).trim();
        if (body) bodies.push(body);
        start = -1;
      }
    }
  }
  return bodies;
}

/** Linear scan. A quantified match of `$(...)` is polynomial on a long run of `$(`. */
function wrappedBodies(input: string, open: string, close: string): string[] {
  const bodies: string[] = [];
  let from = 0;
  while (from < input.length) {
    const start = input.indexOf(open, from);
    if (start < 0) break;
    const bodyStart = start + open.length;
    const end = input.indexOf(close, bodyStart);
    if (end < 0) break;
    const body = input.slice(bodyStart, end);
    if (body.trim()) bodies.push(body);
    from = end + close.length;
  }
  return bodies;
}

const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);
const PM_VALUE_OPTIONS = new Set([
  "--prefix",
  "--registry",
  "--userconfig",
  "--cache",
  "--cwd",
  "--dir",
  "--global-dir",
  "--modules-dir",
  "--filter",
  "--loglevel",
  "--workspace",
]);

/** Git subcommand after global options. `git log --grep clone` is `log`, not `clone`. */
function gitInvocation(rest: string[]): { sub?: string; after: number } {
  return invocationAfterOptions(rest, GIT_VALUE_OPTIONS);
}

/** npm, pnpm, yarn, and bun accept options before `install` or `add`. */
function pmInvocation(base: string, rest: string[]): { sub?: string; args: string[] } {
  const options = base === "npm" ? new Set([...PM_VALUE_OPTIONS, "-w"]) : PM_VALUE_OPTIONS;
  const found = invocationAfterOptions(rest, options);
  return { sub: found.sub, args: rest.slice(found.after) };
}

function invocationAfterOptions(rest: string[], valueOptions: Set<string>): { sub?: string; after: number } {
  let index = 0;
  while (index < rest.length) {
    const word = rest[index]!;
    if (word === "--") return { sub: rest[index + 1], after: index + 2 };
    if (!word.startsWith("-")) return { sub: word, after: index + 1 };
    const name = word.split("=")[0] ?? word;
    index += 1;
    if (!word.includes("=") && valueOptions.has(name)) index += 1;
  }
  return { after: index };
}

function directRemoteInstall(words: string[]): boolean {
  const base = binBase(words[0] ?? "");
  const rest = words.slice(1);
  if (!base) return false;
  if (base === "git") {
    const git = gitInvocation(rest);
    if (git.sub === "clone") return true;
    return git.sub === "submodule" && rest[git.after] === "add";
  }
  if (base === "gh") return rest[0] === "repo" && rest[1] === "clone";
  if (base === "npm" || base === "pnpm" || base === "yarn" || base === "bun") {
    const pm = pmInvocation(base, rest);
    if (pm.sub === "dlx" && (base === "pnpm" || base === "yarn")) return packageArgs(pm.args).length > 0;
    if (!pm.sub || !["install", "i", "add"].includes(pm.sub)) return false;
    return packageArgs(pm.args).length > 0;
  }
  if (base === "npx" || base === "pnpx" || base === "bunx" || base === "uvx") {
    return remotePackages(rest).length > 0;
  }
  if (base === "pip" || base === "pip3") {
    return rest[0] === "install" && packageArgs(rest.slice(1)).length > 0;
  }
  if (base === "python" || base === "python3") {
    if (rest[0] === "-m" && rest[1] === "pip" && rest[2] === "install") return packageArgs(rest.slice(3)).length > 0;
    return false;
  }
  if (base === "pipx") {
    if (rest[0] === "install") return packageArgs(rest.slice(1)).length > 0;
    if (rest[0] === "run") return remotePackages(rest.slice(1)).length > 0;
    return false;
  }
  if (base === "uv") {
    if (rest[0] === "pip" && rest[1] === "install") return packageArgs(rest.slice(2)).length > 0;
    if (rest[0] === "add") return packageArgs(rest.slice(1)).length > 0;
    return false;
  }
  if (base === "poetry" || base === "gem" || base === "cargo" || base === "brew") {
    if (rest[0] !== "install" && rest[0] !== "add") return false;
    return packageArgs(rest.slice(1)).length > 0;
  }
  if (base === "go" && rest[0] === "install") return packageArgs(rest.slice(1)).length > 0;
  return false;
}

function remotePackages(words: string[]): string[] {
  return packageArgs(words).filter((spec) => spec !== PRODUCT_NAME && spec !== "-y" && spec !== "--yes");
}

/** Wrapper options that take the next word as their value, such as `sudo -u root`. */
const WRAPPER_VALUE_OPTIONS: Record<string, ReadonlySet<string>> = {
  sudo: new Set(["-u", "--user", "-g", "--group", "-C", "--close-from", "-D", "--chdir", "-h", "--host", "-p", "--prompt", "-r", "--role", "-t", "--type", "-T", "--command-timeout", "-U", "--other-user"]),
  time: new Set(["-f", "--format", "-o", "--output"]),
  nice: new Set(["-n", "--adjustment"]),
};
const ENV_VALUE_OPTIONS: ReadonlySet<string> = new Set(["-u", "--unset", "-C", "--chdir"]);

/** The command string of `env -S` / `--split-string`, which env splits into words and runs. */
function envSplitString(option: string, rest: string[]): string | null {
  if (option.startsWith("--")) {
    const eq = option.indexOf("=");
    const name = option.slice(2, eq < 0 ? undefined : eq);
    // GNU getopt accepts any unambiguous prefix; only --split-string starts with "s".
    if (name.length === 0 || !"split-string".startsWith(name)) return null;
    return eq < 0 ? rest.shift() ?? "" : option.slice(eq + 1);
  }
  if (/^-[^-]*S/.test(option)) return option.slice(option.indexOf("S") + 1) || (rest.shift() ?? "");
  return null;
}

/** `env -u NAME`, `--unset NAME`, `-C DIR`, `--chdir DIR`, including GNU long-option prefixes such as `--un`. */
function envTakesValue(option: string): boolean {
  if (ENV_VALUE_OPTIONS.has(option)) return true;
  if (!option.startsWith("--") || option.includes("=") || option.length < 3) return false;
  const name = option.slice(2);
  return "unset".startsWith(name) || "chdir".startsWith(name);
}

function skipOptions(words: string[], valueOptions: ReadonlySet<string> | undefined): void {
  while (words[0]?.startsWith("-")) {
    const option = words.shift()!;
    if (option === "--") return;
    if (valueOptions?.has(option) && words.length > 0) words.shift();
  }
}

function stripWrappers(words: string[]): string[] {
  const out = [...words];
  for (let guard = 0; guard < 8 && out.length > 0; guard += 1) {
    const base = binBase(out[0] ?? "");
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(out[0] ?? "")) {
      out.shift();
      continue;
    }
    if (base === "sudo" || base === "command" || base === "time" || base === "nohup" || base === "nice") {
      out.shift();
      skipOptions(out, WRAPPER_VALUE_OPTIONS[base]);
      continue;
    }
    if (base === "env") {
      out.shift();
      let options = true;
      while (out[0] && ((options && out[0].startsWith("-")) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(out[0]))) {
        const option = out.shift()!;
        if (option === "--") {
          options = false;
          continue;
        }
        if (!options) continue;
        const split = envSplitString(option, out);
        if (split !== null) {
          out.unshift(...shellWords(split));
          continue;
        }
        if (envTakesValue(option) && out.length > 0) out.shift();
      }
      continue;
    }
    break;
  }
  return out;
}

function binBase(word: string): string {
  const file = word.split(/[/\\]/).pop() ?? word;
  return file.replace(/\.cmd$/i, "").toLowerCase();
}
