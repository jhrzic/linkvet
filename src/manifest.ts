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
const MAX_SHELL_DEPTH = 5;

/** `host`: a registry other than the public one, named in the command. */
export type ManifestInstall =
  /** `walkUp`: the manager looks for the project in parent folders too. */
  | { kind: "npm"; directory: string; walkUp: boolean; host?: string }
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
  /** Host of the registry it comes from, when that is not the public one. */
  host?: string;
  file: string;
}

const NPM_INSTALL_VERBS = new Set(["install", "i", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall", "add", "ci", "clean-install", "ic", "install-clean", "install-test", "it", "install-ci-test", "cit", "update", "up", "upgrade"]);
const PIP_INDEX_OPTIONS = ["-i", "--index-url", "--extra-index-url", "--index", "--default-index"];
const PUBLIC_NPM_HOSTS = new Set(["registry.npmjs.org", "registry.yarnpkg.com"]);
const PUBLIC_PYPI_HOSTS = new Set(["pypi.org"]);
const NPM_FOLDER_OPTIONS = ["--prefix", "-C", "--dir", "--cwd"];

/** Installs in `command` that read a dependency file. `cwd` is the folder the command starts in. */
export function manifestInstalls(command: string, cwd: string | undefined): ManifestInstall[] {
  const found: ManifestInstall[] = [];
  collect(command, cwd, 0, found);
  return found;
}

/** `cwd` is undefined once the folder cannot be known, for example after `cd $DIR`. */
function collect(command: string, start: string | undefined, depth: number, found: ManifestInstall[]): void {
  if (depth > MAX_SHELL_DEPTH) return;
  let cwd = start;
  for (const segment of shellSegments(normalizeShell(command))) {
    if (segment.startsWith("(") && segment.endsWith(")")) {
      // A subshell: its `cd` does not change the folder of later commands.
      collect(segment.slice(1, -1), cwd, depth + 1, found);
      continue;
    }
    const stages = pipeStages(segment);
    for (const stage of stages) {
      const words = stripWrappers(shellWords(stage));
      const base = binBase(words[0] ?? "");
      if (base === "cd" || base === "pushd" || base === "popd") {
        // In a pipeline `cd` runs in a subshell.
        if (stages.length === 1) cwd = base === "popd" ? undefined : resolveFolder(cwd, words.slice(1).find((word) => !word.startsWith("-")));
        continue;
      }
      const body = shellEvalBody(words);
      if (body !== null) {
        collect(body, cwd, depth + 1, found);
        continue;
      }
      collectInstall(base, words.slice(1), cwd, found);
    }
  }
}

function resolveFolder(cwd: string | undefined, folder: string | undefined): string | undefined {
  // The shell fills in `$X`, `~`, globs and substitutions, so the folder is not known.
  if (!folder || /[$`~*?]/.test(folder)) return undefined;
  if (path.isAbsolute(folder)) return path.normalize(folder);
  return cwd === undefined ? undefined : path.resolve(cwd, folder);
}

function collectInstall(base: string, rest: string[], cwd: string | undefined, found: ManifestInstall[]): void {
  if (base === "npm" || base === "pnpm" || base === "yarn" || base === "bun") {
    const { sub } = pmInvocation(base, rest);
    // `yarn` alone installs the project. `yarn --version` does not.
    const bareYarn = base === "yarn" && sub === undefined && !rest.some((word) => ["-v", "--version", "-h", "--help"].includes(word));
    if (!bareYarn && !NPM_INSTALL_VERBS.has(sub ?? "")) return;
    if (rest.some((word) => word === "-g" || word === "--global" || word === "--location=global")
      || optionValues(rest, ["--location"]).includes("global")) return;
    const folder = optionValues(rest, NPM_FOLDER_OPTIONS).at(-1);
    const directory = folder === undefined ? cwd : resolveFolder(cwd, folder);
    const host = otherHost(optionValues(rest, ["--registry"]), PUBLIC_NPM_HOSTS);
    if (directory !== undefined) found.push({ kind: "npm", directory, walkUp: folder === undefined, host });
    return;
  }
  const args = pipInstallArgs(base, rest);
  if (!args) return;
  const files: string[] = [];
  for (const value of requirementFiles(args)) {
    const file = resolveFolder(cwd, value);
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
export function scanManifests(installs: readonly ManifestInstall[]): ManifestScan {
  const scan: ManifestScan = { targets: [], unscreened: [], failures: [] };
  const dependencies: Dependency[] = [];
  for (const install of installs) {
    const found: Dependency[] = [];
    // Per install, because the same file can be installed from two registries.
    const read = new Set<string>();
    let host = install.host;
    if (install.kind === "npm") readProject(install.directory, install.walkUp, read, found, scan);
    else host = readRequirements(install.files, read, found, scan) ?? host;
    for (const dependency of found) dependencies.push(host === undefined ? dependency : { ...dependency, host });
  }
  pickLookalikes(dependencies, scan);
  return scan;
}

function readProject(directory: string, walkUp: boolean, read: Set<string>, out: Dependency[], scan: ManifestScan): void {
  const folders = projectFolders(directory, walkUp);
  for (const folder of folders) {
    for (const name of ["package.json", "package-lock.json", "npm-shrinkwrap.json"]) readNpmFile(path.join(folder, name), read, out, scan);
  }
  // An install at the workspace root installs every workspace, and `--workspace` picks one of them.
  const [root] = folders;
  if (root === undefined || folders.length > 1) return;
  const { workspaces, problems } = workspaceFolders(root);
  for (const message of problems) scan.failures.push({ file: "package.json", message });
  if (workspaces.length === 0) return;
  const listed: Dependency[] = [];
  const local = new Set<string>();
  for (const folder of workspaces) {
    const file = path.join(folder, "package.json");
    const name = packageJson(file)?.name;
    if (typeof name === "string") local.add(name.toLowerCase());
    readNpmFile(file, read, listed, scan);
  }
  // A workspace that depends on another one uses the local folder, not the registry.
  out.push(...listed.filter((dependency) => !local.has(dependency.name)));
}

/** Folders that the `workspaces` patterns of `root` name: literal parts, `*` inside a part, and `**`. */
function workspaceFolders(root: string): { workspaces: string[]; problems: Set<string> } {
  const field = packageJson(path.join(root, "package.json"))?.workspaces;
  const list = Array.isArray(field) ? field : asRecord(field)?.packages;
  const patterns = (Array.isArray(list) ? list : []).filter((entry): entry is string => typeof entry === "string");
  const matches = (wanted: string[], problems: Set<string>): Set<string> => {
    const found = new Set<string>();
    for (const pattern of wanted) {
      let folders = [root];
      for (const part of pattern.split("/").filter((entry) => entry && entry !== ".")) {
        folders = limited(folders.flatMap((folder) => expandPart(folder, part, problems)), problems);
      }
      for (const folder of folders) if (folder !== root) found.add(folder);
    }
    return found;
  };
  const problems = new Set<string>();
  const included = matches(patterns.filter((entry) => !entry.startsWith("!")), problems);
  // A problem here only leaves more folders to read, so it is not reported.
  const excluded = matches(patterns.filter((entry) => entry.startsWith("!")).map((entry) => entry.slice(1)), new Set());
  return { workspaces: limited([...included].filter((folder) => !excluded.has(folder)), problems), problems };
}

function limited(folders: string[], problems: Set<string>): string[] {
  if (folders.length > MAX_WORKSPACES) problems.add(`it has more than ${MAX_WORKSPACES} workspace folders`);
  return folders.slice(0, MAX_WORKSPACES);
}

function expandPart(folder: string, part: string, problems: Set<string>): string[] {
  if (part === "**") {
    const all = [folder];
    for (let i = 0; i < all.length && all.length <= MAX_WORKSPACES; i += 1) all.push(...subfolders(all[i]!, problems));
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

function addNpm(out: Dependency[], rawName: string, version: string | undefined, file: string, host?: string): void {
  if (!NPM_NAME.test(rawName) || rawName.length > 214) return;
  out.push({ kind: "npm", name: rawName.toLowerCase(), version: version && EXACT_VERSION.test(version) ? version : undefined, host, file });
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
      if (alias) addNpm(out, alias.name, alias.version, file);
      else if (!NON_REGISTRY_SPEC.test(spec)) addNpm(out, name, spec, file);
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
      addLocked(out, name, entry, file);
    }
    return;
  }
  // Lockfile v1: a tree. A stack, not recursion, so a deep tree cannot overflow.
  const stack = [asRecord(record.dependencies)];
  while (stack.length > 0) {
    for (const [name, value] of Object.entries(stack.pop() ?? {})) {
      const entry = asRecord(value);
      if (!entry) continue;
      addLocked(out, name, entry, file);
      const nested = asRecord(entry.dependencies);
      if (nested) stack.push(nested);
    }
  }
}

function addLocked(out: Dependency[], name: string, entry: Record<string, unknown>, file: string): void {
  const version = typeof entry.version === "string" ? entry.version : undefined;
  const alias = version === undefined ? null : aliasTarget(version);
  const source = typeof entry.resolved === "string" ? entry.resolved : "";
  if (/^file:/i.test(source) || (!alias && version !== undefined && NON_REGISTRY_SPEC.test(version))) return;
  const host = hostOf(source);
  addNpm(out, alias?.name ?? name, alias?.version ?? version, file, host && !PUBLIC_NPM_HOSTS.has(host) ? host : undefined);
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
function readRequirements(files: string[], read: Set<string>, out: Dependency[], scan: ManifestScan): string | undefined {
  const queue = [...files];
  let host: string | undefined;
  let count = 0;
  while (queue.length > 0) {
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
        const words = line.split(/\s+/);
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

function pickLookalikes(dependencies: readonly Dependency[], scan: ManifestScan): void {
  const elsewhere = new Set<string>();
  const verdicts = new Map<string, boolean>();
  const flagged = dependencies.filter((dependency) => {
    const key = `${dependency.kind} ${dependency.name}`;
    let hit = verdicts.get(key);
    if (hit === undefined) {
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
  const targets = new Map<string, { target: string; file: string; key: string; exact: boolean }>();
  for (const { kind, name, version, host, file } of flagged) {
    const key = `${kind} ${name}`;
    // package.json gives no source, so the lockfile's answer decides.
    if (host !== undefined || (elsewhere.has(key) && file === "package.json")) continue;
    const spec = version === undefined ? name : `${name}${kind === "npm" ? "@" : "=="}${version}`;
    const target = `${kind === "npm" ? "npm" : "pip"} install ${spec}`;
    if (!targets.has(target)) targets.set(target, { target, file, key, exact: version !== undefined });
  }
  // A name with an exact version is checked at that version, not a second time without one.
  const exact = new Set([...targets.values()].filter((entry) => entry.exact).map((entry) => entry.key));
  const all = [...targets.values()].filter((entry) => entry.exact || !exact.has(entry.key));
  scan.targets.push(...all.slice(0, MAX_FLAGGED_NAMES).map(({ target, file }) => ({ target, file })));
  const left = all.length - MAX_FLAGGED_NAMES;
  if (left > 0) scan.failures.push({ file: all[MAX_FLAGGED_NAMES]!.file, message: `it lists more than ${MAX_FLAGGED_NAMES} lookalike names, and ${left} more were not checked` });
}
