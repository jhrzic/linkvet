import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { errorMessage } from "./errors.js";
import { binBase, pipeStages, pipInstallArgs, pmInvocation, shellEvalBody, stripWrappers } from "./hook-policy.js";
import { shellWords } from "./parse.js";
import { damerauLevenshtein } from "./levenshtein.js";
import { findTyposquat, POPULAR_NPM, POPULAR_PYPI } from "./popular.js";
import { normalizeShell, shellSegments } from "./shell.js";

/**
 * Screens the packages a project already lists. `npm ci` and
 * `pip install -r requirements.txt` name no package, so the hook reads the
 * dependency files they install from. Files are only read: nothing is
 * installed, and no request is made here. Names close to a popular package are
 * returned so the caller can run the normal registry check on them, which is
 * what keeps an old package with a similar name from being reported.
 */

/** A larger dependency file is reported as a failed check. */
export const MAX_MANIFEST_BYTES = 20_000_000;
/** Names sent to the registry check for one command. */
export const MAX_FLAGGED_NAMES = 25;
const MAX_REQUIREMENT_FILES = 20;
const MAX_WORKSPACES = 1_000;
/** Longer workspace patterns are reported, not read: matching them could take minutes. */
const MAX_WORKSPACE_PATTERN = 1_000;
const MAX_SHELL_DEPTH = 5;
/** Time for reading files, well inside the hook's 90 s limit: a hook that runs into that limit does not block. */
const SCAN_BUDGET_MS = 10_000;

/** Called in every loop whose length the project decides. Throws once the time is used up. */
type Budget = () => void;
class BudgetSpent extends Error {}

/** `host`: a registry other than the public one, named in the command. */
export type ManifestInstall =
  /** `walkUp`: the manager looks for the project in parent folders too. */
  | { kind: "npm"; directory: string; walkUp: boolean; update: boolean; host?: string }
  | { kind: "pypi"; files: string[]; host?: string };

export interface ManifestScan {
  /** Install commands `checkLink` can screen, with the file that lists the package. */
  targets: { target: string; file: string }[];
  /** Lookalike names that come from a registry this product does not query. */
  unscreened: { name: string; host: string; file: string }[];
  /** Files that exist and could not be read in full. */
  failures: { file: string; message: string }[];
}

interface Dependency {
  kind: "npm" | "pypi";
  name: string;
  /** Exact version, when the file gives one. */
  version?: string;
  /** The version or range as `package.json` writes it. */
  range?: string;
  /** A lockfile entry that the project itself resolves the name to, not a nested copy. */
  pinned?: boolean;
  /** Host of the registry it comes from, when that is not the public one. */
  host?: string;
  file: string;
}

const NPM_INSTALL_VERBS = new Set(["install", "i", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall", "add", "ci", "clean-install", "ic", "install-clean", "install-test", "it", "install-ci-test", "cit", "update", "up", "upgrade"]);
const PIP_INDEX_OPTIONS = ["-i", "--index-url", "--extra-index-url", "--index", "--default-index"];
const PUBLIC_NPM_HOSTS = new Set(["registry.npmjs.org", "registry.yarnpkg.com"]);
const PUBLIC_PYPI_HOSTS = new Set(["pypi.org"]);
const NPM_UPDATE_VERBS = new Set(["update", "up", "upgrade"]);
const NPM_FOLDER_OPTIONS = ["--prefix", "-C", "--dir", "--cwd"];

/** Installs in `command` that read a dependency file. `cwd` is the folder the command starts in. */
export function manifestInstalls(command: string, cwd: string | undefined): ManifestInstall[] {
  const found: ManifestInstall[] = [];
  collect(command, cwd, 0, found);
  return found;
}

/** `cwd` is undefined once the folder cannot be known, for example after `cd $DIR`. Returns the folder the command ends in. */
function collect(command: string, start: string | undefined, depth: number, found: ManifestInstall[]): string | undefined {
  if (depth > MAX_SHELL_DEPTH) return undefined;
  let cwd = start;
  for (const segment of shellSegments(normalizeShell(command))) {
    if (segment.startsWith("(") && segment.endsWith(")")) {
      // A subshell: its `cd` does not change the folder of later commands.
      collect(segment.slice(1, -1), cwd, depth + 1, found);
      continue;
    }
    const stages = pipeStages(segment);
    for (const stage of stages) {
      const folders: string[] = [];
      const words = stripWrappers(shellWords(stage), folders);
      // `env -C app npm ci`: the folder applies to this command only.
      const here = folders.reduce(resolveFolder, cwd);
      const base = binBase(words[0] ?? "");
      if (base === "cd" || base === "pushd" || base === "popd") {
        // In a pipeline `cd` runs in a subshell.
        if (stages.length === 1) cwd = base === "popd" ? undefined : resolveFolder(cwd, words.slice(1).find((word) => !word.startsWith("-")));
        continue;
      }
      const body = shellEvalBody(words);
      if (body !== null) {
        const end = collect(body, here, depth + 1, found);
        // `eval` runs in this shell, so its `cd` stays. The others start a new one.
        if (base === "eval" && stages.length === 1) cwd = end;
        continue;
      }
      collectInstall(base, words.slice(1), here, found);
    }
  }
  return cwd;
}

function resolveFolder(cwd: string | undefined, folder: string | undefined): string | undefined {
  // The shell fills in `$X`, `~`, globs and substitutions, so the folder is not known.
  if (!folder || /[$`~*?]/.test(folder)) return undefined;
  if (path.isAbsolute(folder)) return path.normalize(folder);
  return cwd === undefined ? undefined : path.resolve(cwd, folder);
}

function collectInstall(base: string, rest: string[], cwd: string | undefined, found: ManifestInstall[]): void {
  if (base === "npm" || base === "pnpm" || base === "yarn" || base === "bun") {
    const { sub } = pmInvocation(base, rest, NPM_INSTALL_VERBS);
    // `yarn` alone installs the project. `yarn --version` does not.
    const bareYarn = base === "yarn" && sub === undefined && !rest.some((word) => ["-v", "--version", "-h", "--help"].includes(word));
    if (!bareYarn && !NPM_INSTALL_VERBS.has(sub ?? "")) return;
    if (rest.some((word) => word === "-g" || word === "--global" || word === "--location=global")
      || optionValues(rest, ["--location"]).includes("global")) return;
    const folder = optionValues(rest, NPM_FOLDER_OPTIONS).at(-1);
    const directory = folder === undefined ? cwd : resolveFolder(cwd, folder);
    const host = otherHost(optionValues(rest, ["--registry"]), PUBLIC_NPM_HOSTS);
    if (directory !== undefined) found.push({ kind: "npm", directory, walkUp: folder === undefined, update: NPM_UPDATE_VERBS.has(sub ?? ""), host });
    return;
  }
  const args = pipInstallArgs(base, rest);
  if (!args) return;
  const files: string[] = [];
  const folder = base === "uv" ? optionValues(rest, ["--directory"]).reduce(resolveFolder, cwd) : cwd;
  for (const value of requirementFiles(args)) {
    const file = resolveFolder(folder, value);
    if (file !== undefined) files.push(file);
  }
  if (files.length > 0) found.push({ kind: "pypi", files, host: otherHost(optionValues(args, PIP_INDEX_OPTIONS, true), PUBLIC_PYPI_HOSTS) });
}

/** Local files named by `-r`, also when it is joined to flags as in `-qr`. */
function requirementFiles(words: string[]): string[] {
  const separate = words.map((word) => word.replace(/^-[qvUI]+r/, "-r"));
  return optionValues(separate, ["-r", "--requirement"], true).filter((value) => value && !/^https?:\/\//i.test(value));
}

/** The first of `urls` that is not a public registry. uv also writes an index as `name=url`. */
function otherHost(urls: string[], known: ReadonlySet<string>): string | undefined {
  return urls.map((url) => hostOf(url.replace(/^[\w.-]+=/, "")) ?? "another registry").find((host) => !known.has(host));
}

/** Values of an option written as `--name value`, `--name=value` and, when `attached`, `-nvalue`. */
function optionValues(words: string[], names: string[], attached = false): string[] {
  const values: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    if (names.includes(word)) {
      const value = words[i + 1];
      if (value !== undefined) values.push(value);
      i += 1;
      continue;
    }
    for (const name of names) {
      if (name.startsWith("--") && word.startsWith(`${name}=`)) values.push(word.slice(name.length + 1));
      else if (attached && !name.startsWith("--") && word.startsWith(name)) values.push(word.slice(name.length));
    }
  }
  return values;
}

/** Reads the dependency files of `installs` and picks out the names that need a check. */
export function scanManifests(installs: readonly ManifestInstall[], budgetMs = SCAN_BUDGET_MS): ManifestScan {
  const scan: ManifestScan = { targets: [], unscreened: [], failures: [] };
  const dependencies: Dependency[] = [];
  const deadline = Date.now() + budgetMs;
  const budget: Budget = () => {
    if (Date.now() > deadline) throw new BudgetSpent();
  };
  try {
    for (const install of installs) {
      budget();
      const found: Dependency[] = [];
      // Per install, because the same file can be installed from two registries.
      const read = new Set<string>();
      let host = install.host;
      if (install.kind === "npm") readProject(install, read, found, scan, budget);
      else host = readRequirements(install.files, read, found, scan, budget) ?? host;
      for (const dependency of found) dependencies.push(host === undefined ? dependency : { ...dependency, host });
    }
    pickLookalikes(dependencies, scan, budget);
  } catch (error) {
    if (!(error instanceof BudgetSpent)) throw error;
    scan.failures.push({ file: "the project's dependency files", message: "they took too long to read, so some were not checked" });
  }
  return scan;
}

/**
 * True when `version` is known to be in `range`. Reads exact versions, `^`, `~`
 * and shorter forms such as `1.x`. Anything else is false, which only adds a check.
 */
function satisfies(range: string, version: string): boolean {
  if (range === "" || range === "*" || range === version) return true;
  const have = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
  const want = /^([\^~]?)(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/.exec(range);
  if (!have || !want) return false;
  const [major, minor, patch] = want.slice(2).map((part) => (part === undefined || !/^\d+$/.test(part) ? undefined : Number(part)));
  const [haveMajor, haveMinor, havePatch] = have as [number, number, number];
  if (haveMajor !== major) return false;
  if (minor === undefined) return true;
  if (want[1] === "^" && major > 0 && haveMinor > minor) return true;
  if (haveMinor !== minor) return false;
  if (patch === undefined) return true;
  return want[1] === "" || (want[1] === "^" && major === 0 && minor === 0) ? havePatch === patch : havePatch >= patch;
}

function readProject(install: { directory: string; walkUp: boolean; update: boolean }, read: Set<string>, out: Dependency[], scan: ManifestScan, budget: Budget): void {
  const found: Dependency[] = [];
  const folders = projectFolders(install.directory, install.walkUp);
  for (const folder of folders) {
    for (const name of ["package.json", "package-lock.json", "npm-shrinkwrap.json"]) readNpmFile(path.join(folder, name), read, found, scan);
  }
  // An install at the workspace root installs every workspace, and `--workspace` picks one of them.
  if (folders.length === 1) readWorkspaces(folders[0]!, read, found, scan, budget);
  const pinned = new Map<string, string>();
  for (const { name, version, pinned: top } of found) if (top && version !== undefined) pinned.set(name, version);
  for (const dependency of found) {
    const { name, version, range } = dependency;
    const locked = pinned.get(name);
    // The locked version is what gets installed, so the range needs no check of its own. `npm update` moves past it.
    if (!install.update && version === undefined && range !== undefined && locked !== undefined && satisfies(range, locked)) continue;
    out.push(dependency);
  }
}

function readWorkspaces(root: string, read: Set<string>, out: Dependency[], scan: ManifestScan, budget: Budget): void {
  const { workspaces, problems } = workspaceFolders(root, budget);
  for (const message of problems) scan.failures.push({ file: "package.json", message });
  const listed: Dependency[] = [];
  const local = new Map<string, string>();
  for (const folder of workspaces) {
    budget();
    const file = path.join(folder, "package.json");
    const json = packageJson(file);
    if (typeof json?.name === "string") local.set(json.name.toLowerCase(), typeof json.version === "string" ? json.version : "");
    readNpmFile(file, read, listed, scan);
  }
  for (const dependency of listed) {
    // A workspace that depends on another one uses the local folder when its version fits.
    const version = local.get(dependency.name);
    if (version === undefined || !satisfies(dependency.range ?? "", version)) out.push(dependency);
  }
}

/**
 * Folders that the `workspaces` patterns of `root` name. Braces, `*` and `**` are
 * followed. `?`, `[ab]` and `{1..3}` are read as `*`, which can only read a folder too many.
 */
function workspaceFolders(root: string, budget: Budget): { workspaces: string[]; problems: Set<string> } {
  const field = packageJson(path.join(root, "package.json"))?.workspaces;
  const list = Array.isArray(field) ? field : asRecord(field)?.packages;
  const patterns = (Array.isArray(list) ? list : []).filter((entry): entry is string => typeof entry === "string");
  const matches = (wanted: string[], problems: Set<string>): Set<string> => {
    const found = new Set<string>();
    for (const pattern of wanted) {
      let folders = [root];
      for (const part of pattern.split("/").filter((entry) => entry && entry !== ".")) {
        folders = limited(folders.flatMap((folder) => expandPart(folder, part, problems, budget)), problems);
      }
      for (const folder of folders) if (folder !== root) found.add(folder);
    }
    return found;
  };
  const problems = new Set<string>();
  const wanted: string[] = [];
  const unwanted: string[] = [];
  for (const pattern of patterns) {
    budget();
    const exclude = pattern.startsWith("!");
    if (pattern.length > MAX_WORKSPACE_PATTERN) {
      if (!exclude) problems.add("it has a workspace pattern LinkVet does not read");
      continue;
    }
    const text = exclude ? pattern.slice(1) : pattern.replace(/\{[^{},]*\.\.[^{},]*\}/g, "*");
    for (const plain of expandBraces(text, problems, budget)) {
      budget();
      // An exclusion that is not read exactly could hide a folder, so it is skipped.
      if (!/[?[\]{}()]/.test(plain)) (exclude ? unwanted : wanted).push(plain);
      else if (!exclude && /[()]/.test(plain)) problems.add("it has a workspace pattern LinkVet does not read");
      else if (!exclude) wanted.push(plain.replace(/\[[^\]/]*\]|[?[\]{}]/g, "*"));
    }
  }
  const included = matches(wanted, problems);
  // A problem here only leaves more folders to read, so it is not reported.
  const excluded = matches(unwanted, new Set());
  return { workspaces: limited([...included].filter((folder) => !excluded.has(folder)), problems), problems };
}

/** `packages/{a,b}` is `packages/a` and `packages/b`. The innermost braces go first. */
function expandBraces(pattern: string, problems: Set<string>, budget: Budget): string[] {
  const done: string[] = [];
  const pending = [pattern];
  while (pending.length > 0) {
    budget();
    if (done.length + pending.length > MAX_WORKSPACES) {
      problems.add(`it has more than ${MAX_WORKSPACES} workspace folders`);
      return done;
    }
    const next = pending.pop()!;
    const braces = /\{([^{}]*,[^{}]*)\}/.exec(next);
    if (!braces) done.push(next);
    else for (const choice of braces[1]!.split(",").slice(0, MAX_WORKSPACES + 1)) pending.push(next.slice(0, braces.index) + choice + next.slice(braces.index + braces[0].length));
  }
  return done;
}

function limited(folders: string[], problems: Set<string>): string[] {
  if (folders.length > MAX_WORKSPACES) problems.add(`it has more than ${MAX_WORKSPACES} workspace folders`);
  return folders.slice(0, MAX_WORKSPACES);
}

function expandPart(folder: string, part: string, problems: Set<string>, budget: Budget): string[] {
  budget();
  if (part === "**") {
    const all = [folder];
    for (let i = 0; i < all.length && all.length <= MAX_WORKSPACES; i += 1) {
      budget();
      all.push(...subfolders(all[i]!, problems));
    }
    return all;
  }
  if (!part.includes("*")) return [path.join(folder, part)];
  return subfolders(folder, problems).filter((child) => matchesStars(path.basename(child), part));
}

/** `*` matches any text. Not a regular expression: many stars in one would backtrack for minutes. */
function matchesStars(name: string, pattern: string): boolean {
  const parts = pattern.split("*");
  const first = parts[0]!;
  const last = parts.at(-1)!;
  if (name.length < first.length + last.length || !name.startsWith(first) || !name.endsWith(last)) return false;
  let at = first.length;
  for (const middle of parts.slice(1, -1)) {
    const found = name.indexOf(middle, at);
    if (found < 0) return false;
    at = found + middle.length;
  }
  return at <= name.length - last.length;
}

function subfolders(folder: string, problems: Set<string>): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== "node_modules" && !entry.name.startsWith("."))
      .map((entry) => path.join(folder, entry.name));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") problems.add(`its workspace folder ${shownName(folder)} could not be read (${code ?? errorMessage(error)})`);
    return [];
  }
}

/** The nearest folder with a package.json or npm lockfile, and the workspace root above it. */
function projectFolders(start: string, walkUp: boolean): string[] {
  if (!walkUp) return [start];
  const folders: string[] = [];
  for (let folder = start; ; folder = path.dirname(folder)) {
    if (folders.length === 0) {
      if (["package.json", "package-lock.json", "npm-shrinkwrap.json"].some((name) => exists(path.join(folder, name)))) folders.push(folder);
    } else if (declaresWorkspaces(path.join(folder, "package.json"))) {
      folders.push(folder);
      break;
    }
    if (path.dirname(folder) === folder) break;
  }
  return folders;
}

function exists(file: string): boolean {
  try {
    return readText(file) !== null;
  } catch {
    return true;
  }
}

function declaresWorkspaces(file: string): boolean {
  return packageJson(file)?.workspaces !== undefined;
}

function packageJson(file: string): Record<string, unknown> | null {
  try {
    const text = readText(file);
    return text === null ? null : asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

/** File text, or null when there is no such file. Throws a plain-English reason when it cannot be read. */
function readText(file: string): string | null {
  let fd: number;
  try {
    // O_NONBLOCK: opening a FIFO without it waits for a writer.
    fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw new Error(`it could not be opened (${code ?? errorMessage(error)})`, { cause: error });
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("it is not a regular file");
    if (stat.size > MAX_MANIFEST_BYTES) throw new Error(`it is ${stat.size} bytes (limit ${MAX_MANIFEST_BYTES})`);
    const text = readFileSync(fd, "utf8").replace(/^\ufeff/, "");
    if (text.includes("\0") || text.includes("\ufffd")) throw new Error("it is not UTF-8 text");
    return text;
  } finally {
    closeSync(fd);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** The file's name for a message. A name on disk can hold control characters. */
function shownName(file: string): string {
   
  return path.basename(file).replace(/[\u0000-\u001f\u007f-\u009f]/g, "?").slice(0, 100);
}

function readNpmFile(file: string, read: Set<string>, out: Dependency[], scan: ManifestScan): void {
  if (read.has(file)) return;
  read.add(file);
  const shown = shownName(file);
  let record: Record<string, unknown> | null;
  try {
    const text = readText(file);
    if (text === null) return;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new Error("it is not valid JSON", { cause: error });
    }
    record = asRecord(json);
    if (!record) throw new Error("it is not a JSON object");
  } catch (error) {
    scan.failures.push({ file: shown, message: errorMessage(error) });
    return;
  }
  if (shown === "package.json") readPackageJson(record, shown, out);
  else readLockfile(record, shown, out);
}

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9_][a-z0-9._-]*$/i;
const EXACT_VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.+-]+)?$/;
/** Local folders, git and URL dependencies: the name is not looked up in a registry. */
const NON_REGISTRY_SPEC = /^(?:(?:file|link|portal|workspace|patch|https?|github|gitlab|bitbucket|gist|ssh|git(?:\+[a-z]+)?):|\.{1,2}\/|\/|~\/|[\w.-]+\/[\w.-]+(?:#.*)?$|git@)/i;

function addNpm(out: Dependency[], rawName: string, version: string | undefined, file: string, more: Pick<Dependency, "host" | "range" | "pinned"> = {}): void {
  if (!NPM_NAME.test(rawName) || rawName.length > 214) return;
  out.push({ kind: "npm", name: rawName.toLowerCase(), version: version && EXACT_VERSION.test(version) ? version : undefined, ...more, file });
}

/** `npm:lodash@4.17.21` installs lodash whatever the dependency is called. */
function aliasTarget(spec: string): { name: string; version?: string } | null {
  if (!spec.startsWith("npm:")) return null;
  const real = spec.slice(4);
  const at = real.lastIndexOf("@");
  return at > 0 ? { name: real.slice(0, at), version: real.slice(at + 1) } : { name: real };
}

function readPackageJson(record: Record<string, unknown>, file: string, out: Dependency[]): void {
  for (const group of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, value] of Object.entries(asRecord(record[group]) ?? {})) {
      const spec = typeof value === "string" ? value.trim() : "";
      const alias = aliasTarget(spec);
      if (alias) addNpm(out, alias.name, alias.version, file, { range: alias.version ?? "" });
      else if (!NON_REGISTRY_SPEC.test(spec)) addNpm(out, name, spec, file, { range: spec });
    }
  }
}

function readLockfile(record: Record<string, unknown>, file: string, out: Dependency[]): void {
  const packages = asRecord(record.packages);
  if (packages) {
    // Lockfile v2 and v3: one entry per installed folder. The root and workspace folders are not dependencies.
    for (const [key, value] of Object.entries(packages)) {
      const at = key.lastIndexOf("node_modules/");
      const entry = asRecord(value);
      if (at < 0 || !entry || entry.link === true) continue;
      const name = typeof entry.name === "string" ? entry.name : key.slice(at + "node_modules/".length);
      addLocked(out, name, entry, file, key.indexOf("node_modules/") === at);
    }
    return;
  }
  // Lockfile v1: a tree. A stack, not recursion, so a deep tree cannot overflow.
  const top = asRecord(record.dependencies);
  const stack = [top];
  while (stack.length > 0) {
    const level = stack.pop();
    for (const [name, value] of Object.entries(level ?? {})) {
      const entry = asRecord(value);
      if (!entry) continue;
      addLocked(out, name, entry, file, level === top);
      const nested = asRecord(entry.dependencies);
      if (nested) stack.push(nested);
    }
  }
}

function addLocked(out: Dependency[], name: string, entry: Record<string, unknown>, file: string, pinned: boolean): void {
  const version = typeof entry.version === "string" ? entry.version : undefined;
  const alias = version === undefined ? null : aliasTarget(version);
  const source = typeof entry.resolved === "string" ? entry.resolved : "";
  if (/^file:/i.test(source) || (!alias && version !== undefined && NON_REGISTRY_SPEC.test(version))) return;
  const host = hostOf(source);
  addNpm(out, alias?.name ?? name, alias?.version ?? version, file, { pinned, host: host && !PUBLIC_NPM_HOSTS.has(host) ? host : undefined });
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reads the files and those they include. Returns the host of another index when
 * one is set: pip uses an index set in any of the files for every package, and
 * the names may be private, so they are not sent to PyPI.
 */
function readRequirements(files: string[], read: Set<string>, out: Dependency[], scan: ManifestScan, budget: Budget): string | undefined {
  const queue = [...files];
  let host: string | undefined;
  let count = 0;
  while (queue.length > 0) {
    budget();
    const file = queue.shift()!;
    if (read.has(file)) continue;
    read.add(file);
    const shown = shownName(file);
    count += 1;
    if (count > MAX_REQUIREMENT_FILES) {
      scan.failures.push({ file: shown, message: `more than ${MAX_REQUIREMENT_FILES} requirements files are linked together` });
      return host;
    }
    let text: string | null;
    try {
      text = readText(file);
    } catch (error) {
      scan.failures.push({ file: shown, message: errorMessage(error) });
      continue;
    }
    if (text === null) continue;
    for (const raw of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
      const line = raw.replace(/(?:^|\s)#.*$/, "").trim();
      if (!line) continue;
      if (line.startsWith("-")) {
        const words = shellWords(line);
        for (const nested of requirementFiles(words)) queue.push(path.resolve(path.dirname(file), nested));
        host ??= otherHost(optionValues(words, PIP_INDEX_OPTIONS, true), PUBLIC_PYPI_HOSTS);
        continue;
      }
      const match = /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(?:\[[^\]]*\])?\s*(.*)$/.exec(line);
      if (!match) continue;
      const rest = match[2]!;
      // `name @ https://…` and a path or URL are not PyPI names.
      if (!/^(?:$|[=<>!~;(]|--)/.test(rest)) continue;
      const version = /^={2,3}\s*([0-9][0-9A-Za-z.!+_-]*)\s*(?:$|;|\s--)/.exec(rest)?.[1];
      out.push({ kind: "pypi", name: match[1]!.toLowerCase(), version, file: shown });
    }
  }
  return host;
}

const POPULAR_SCOPED = POPULAR_NPM.filter((name) => name.includes("/"));

/**
 * Stricter than the check for a package someone typed. A project lists hundreds
 * of names, so a two-edit match (`commondir` and `commander`) or a scoped name
 * whose last part is close (`@pinojs/redact` and `react`) is nearly always
 * ordinary. A scoped name counts when the whole name is one edit from a popular one.
 */
function isLookalike(kind: "npm" | "pypi", name: string): boolean {
  if (name.startsWith("@")) return !POPULAR_NPM.includes(name) && POPULAR_SCOPED.some((popular) => damerauLevenshtein(name, popular, 1) === 1);
  return findTyposquat(name, kind === "npm" ? POPULAR_NPM : POPULAR_PYPI)?.distance === 1;
}

function pickLookalikes(dependencies: readonly Dependency[], scan: ManifestScan, budget: Budget): void {
  const elsewhere = new Set<string>();
  const verdicts = new Map<string, boolean>();
  const flagged = dependencies.filter((dependency) => {
    const key = `${dependency.kind} ${dependency.name}`;
    let hit = verdicts.get(key);
    if (hit === undefined) {
      budget();
      hit = isLookalike(dependency.kind, dependency.name);
      verdicts.set(key, hit);
    }
    return hit;
  });
  for (const { kind, name, host, file } of flagged) {
    const key = `${kind} ${name}`;
    if (host === undefined || elsewhere.has(key)) continue;
    elsewhere.add(key);
    scan.unscreened.push({ name, host, file });
  }
  const targets = new Map<string, { target: string; file: string }>();
  for (const { kind, name, version, host, file } of flagged) {
    const key = `${kind} ${name}`;
    // package.json gives no source, so the lockfile's answer decides.
    if (host !== undefined || (elsewhere.has(key) && file === "package.json")) continue;
    const spec = version === undefined ? name : `${name}${kind === "npm" ? "@" : "=="}${version}`;
    const target = `${kind === "npm" ? "npm" : "pip"} install ${spec}`;
    if (!targets.has(target)) targets.set(target, { target, file });
  }
  const all = [...targets.values()];
  scan.targets.push(...all.slice(0, MAX_FLAGGED_NAMES));
  const left = all.length - MAX_FLAGGED_NAMES;
  if (left > 0) scan.failures.push({ file: all[MAX_FLAGGED_NAMES]!.file, message: `it lists more than ${MAX_FLAGGED_NAMES} lookalike names, and ${left} more were not checked` });
}
