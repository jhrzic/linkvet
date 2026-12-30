import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";

import { errorMessage } from "./errors.js";
import { binBase, pipeStages, pmInvocation, shellEvalBody, stripWrappers } from "./hook-policy.js";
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
const MAX_SHELL_DEPTH = 5;

export type ManifestInstall =
  /** `walkUp`: the manager looks for the project in parent folders too. */
  | { kind: "npm"; directory: string; walkUp: boolean }
  | { kind: "pypi"; file: string };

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
    if (rest.some((word) => word === "-g" || word === "--global" || word === "--location=global")) return;
    const folder = optionValues(rest, NPM_FOLDER_OPTIONS).at(-1);
    const directory = folder === undefined ? cwd : resolveFolder(cwd, folder);
    if (directory !== undefined) found.push({ kind: "npm", directory, walkUp: folder === undefined });
    return;
  }
  const args = pipInstallArgs(base, rest);
  if (!args) return;
  for (const value of optionValues(args, ["-r", "--requirement"], true)) {
    if (/^https?:\/\//i.test(value)) continue;
    const file = resolveFolder(cwd, value);
    if (file !== undefined) found.push({ kind: "pypi", file });
  }
}

/** Words after `pip install`, `python -m pip install` or `uv pip install`. */
function pipInstallArgs(base: string, rest: string[]): string[] | null {
  let words: string[];
  if (/^pip[0-9.]*$/.test(base)) words = rest;
  else if (/^python[0-9.]*$/.test(base) && rest[0] === "-m" && rest[1] === "pip") words = rest.slice(2);
  else if (base === "uv" && rest[0] === "pip") words = rest.slice(1);
  else return null;
  const at = words.findIndex((word) => !word.startsWith("-"));
  return at >= 0 && words[at] === "install" ? words.slice(at + 1) : null;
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
  const read = new Set<string>();
  for (const install of installs) {
    if (install.kind === "npm") {
      for (const folder of projectFolders(install.directory, install.walkUp)) {
        for (const name of ["package.json", "package-lock.json", "npm-shrinkwrap.json"]) {
          readNpmFile(path.join(folder, name), read, dependencies, scan);
        }
      }
    } else {
      readRequirements(install.file, read, dependencies, scan);
    }
  }
  pickLookalikes(dependencies, scan);
  return scan;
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
  try {
    const text = readText(file);
    return text !== null && asRecord(JSON.parse(text))?.workspaces !== undefined;
  } catch {
    return false;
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
const PUBLIC_NPM_HOSTS = new Set(["registry.npmjs.org", "registry.yarnpkg.com"]);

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

function readRequirements(first: string, read: Set<string>, out: Dependency[], scan: ManifestScan): void {
  const queue = [first];
  let count = 0;
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (read.has(file)) continue;
    read.add(file);
    const shown = shownName(file);
    count += 1;
    if (count > MAX_REQUIREMENT_FILES) {
      scan.failures.push({ file: shown, message: `more than ${MAX_REQUIREMENT_FILES} requirements files are linked together` });
      return;
    }
    let text: string | null;
    try {
      text = readText(file);
    } catch (error) {
      scan.failures.push({ file: shown, message: errorMessage(error) });
      continue;
    }
    if (text === null) continue;
    const names: Dependency[] = [];
    let host: string | undefined;
    for (const raw of text.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
      const line = raw.replace(/(?:^|\s)#.*$/, "").trim();
      if (!line) continue;
      if (line.startsWith("-")) {
        const words = line.split(/\s+/);
        for (const nested of optionValues(words, ["-r", "--requirement"], true)) {
          if (nested && !/^https?:\/\//i.test(nested)) queue.push(path.resolve(path.dirname(file), nested));
        }
        const index = optionValues(words, ["-i", "--index-url"]).at(-1);
        // Names in a file with its own index may be private, so they are not sent to PyPI.
        if (index !== undefined) host = hostOf(index) ?? "another index";
        continue;
      }
      const match = /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(?:\[[^\]]*\])?\s*(.*)$/.exec(line);
      if (!match) continue;
      const rest = match[2]!;
      // `name @ https://…` and a path or URL are not PyPI names.
      if (!/^(?:$|[=<>!~;(]|--)/.test(rest)) continue;
      const version = /^={2,3}\s*([0-9][0-9A-Za-z.!+_-]*)\s*(?:$|;|\s--)/.exec(rest)?.[1];
      names.push({ kind: "pypi", name: match[1]!.toLowerCase(), version, file: shown });
    }
    const other = host !== undefined && host !== "pypi.org" ? host : undefined;
    for (const dependency of names) out.push({ ...dependency, host: other });
  }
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
