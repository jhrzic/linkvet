/** Option parsing for `npx` and `pnpx` that both the target extractor and the hook policy need. */

import { isRedirect, redirectIncludesTarget } from "./parse.js";

/** npm options that take a separate value (`--cache /tmp/x`), so the value is not the command name. */
export const NPX_VALUE_OPTIONS = new Set([
  "--cache",
  "--loglevel",
  "--registry",
  "--userconfig",
  "--globalconfig",
  "--prefix",
  "-C",
  "--workspace",
  "-w",
  "--node-options",
  "--script-shell",
  "--shell",
  "--tag",
  "--before",
  "--scope",
  "--otp",
  "--location",
  "--cafile",
  "--proxy",
  "--https-proxy",
  "--noproxy",
  "--fetch-retries",
  "--fetch-timeout",
]);

/** npm options known to take no value. Any other option without `=` may take one. */
export const NPX_FLAG_OPTIONS = new Set([
  "-y",
  "--yes",
  "--no",
  "--no-yes",
  "-q",
  "--quiet",
  "-s",
  "--silent",
  "-d",
  "-dd",
  "-ddd",
  "--verbose",
  "--offline",
  "--prefer-offline",
  "--prefer-online",
  "--ignore-existing",
  "--no-install",
  "--workspaces",
  "-ws",
  "--include-workspace-root",
  "-g",
  "--global",
  "-f",
  "--force",
  "--no-color",
  "--color",
]);

interface NpxOptions {
  /** `-c`, `-c=…`, `--call`, `--call=…` or a short cluster with `c` (`-yc`): npx runs a shell command. */
  calls: boolean;
  /** Values of `--package`/`-p`, including `-p=x`, which npx rewrites to `--package=x`. */
  packages: string[];
  /**
   * An option the hook cannot read safely came before the command name: an unknown option (it may
   * take the next word as its value), an attached `-pX` (npm does not read it as a package), or an
   * unknown short cluster. The command is reported as not screened, and the positional word is
   * still screened as a package.
   */
  ambiguous: boolean;
  /**
   * When `ambiguous`, the first two positional words, read with npx's own option rules (an unknown
   * option may have taken the first as its value, so the second may be the command name).
   * Values of `--package`/`-p` between them are added to `packages`. Empty otherwise.
   */
  positionals: string[];
  /** Index in `words` of the command name (or of `--`). Undefined when `ambiguous` or when there is none. */
  commandAt?: number;
}

/** Single-letter npm flags that take no value and may be grouped (`-yq`). */
const SHORT_FLAGS = new Set(["y", "q", "s", "d", "g", "f"]);

function isCall(word: string): boolean {
  if (word === "--call" || word.startsWith("--call=") || word.startsWith("-c=")) return true;
  // `-c`, or `c` inside a cluster of single-letter options (`-yc`, `-qyc`).
  // A cluster with any other letter (`-xc`) is ambiguous instead.
  return /^-[A-Za-z]+$/.test(word) && word.includes("c") && [...word.slice(1)].every((letter) => letter === "c" || SHORT_FLAGS.has(letter));
}

/**
 * Index of the value word for the option at `words[i]`. Shell redirects and their targets are
 * skipped (`--cache > /tmp/log /tmp/cache`), because the shell removes them before npx runs.
 */
function valueIndex(words: string[], i: number): number {
  let j = i + 1;
  while (j < words.length && isRedirect(words[j]!)) j += redirectIncludesTarget(words[j]!) ? 1 : 2;
  return j;
}

/** Reads one npx option at `words[i]`; returns how many extra words it consumed. */
function readOption(words: string[], i: number, out: NpxOptions): number {
  const word = words[i]!;
  if (isCall(word)) {
    out.calls = true;
    // `-c cmd` and `--call cmd` take the next word; a cluster ending in `c` does too.
    if (word.includes("=") || !(word.endsWith("c") || word === "--call")) return 0;
    const j = valueIndex(words, i);
    // If the next word is itself an option (`-c --package=evil cowsay`), read it as one, so a
    // package it names is still screened. The command stays NOT_COVERED either way.
    return words[j]?.startsWith("-") ? j - 1 - i : j - i;
  }
  if (word.startsWith("--package=") || word.startsWith("-p=")) {
    const value = word.slice(word.indexOf("=") + 1);
    if (value) out.packages.push(value);
    else out.ambiguous = true;
    return 0;
  }
  if (word === "--package" || word === "-p") {
    const j = valueIndex(words, i);
    const value = words[j];
    if (value !== undefined && !value.startsWith("-")) {
      out.packages.push(value);
      return j - i;
    }
    // A missing value, or another option (`-p --package=evil cowsay`): read that word as an option.
    out.ambiguous = true;
    return j - 1 - i;
  }
  if (NPX_VALUE_OPTIONS.has(word)) return valueIndex(words, i) - i;
  if (NPX_FLAG_OPTIONS.has(word)) return 0;
  if (/^-[A-Za-z]+$/.test(word) && [...word.slice(1)].every((letter) => SHORT_FLAGS.has(letter))) return 0;
  if (/^--[^=]+=/.test(word) && !word.startsWith("--package=")) {
    // `--registry=url` and the like carry their own value.
    return 0;
  }
  // An unknown option, `-pX`, or an unknown short cluster: npm may read it differently.
  out.ambiguous = true;
  return 0;
}

/**
 * The `-c`/`--call` and `--package`/`-p` options of an npx command line (`words` excludes `npx`).
 * Options end at the command name or `--`; later words belong to the command. Shell redirects and
 * their targets are skipped, so options after them are still read.
 */
export function npxOptions(words: string[]): NpxOptions {
  const out: NpxOptions = { calls: false, packages: [], ambiguous: false, positionals: [] };
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    if (isRedirect(word)) {
      if (!redirectIncludesTarget(word)) i += 1;
      continue;
    }
    if (word === "--") {
      if (!out.ambiguous) out.commandAt = i;
      break;
    }
    if (!word.startsWith("-")) {
      if (!out.ambiguous) {
        out.commandAt = i;
        break;
      }
      out.positionals.push(word);
      if (out.positionals.length === 2) break;
      continue;
    }
    i += readOption(words, i, out);
  }
  return out;
}

/** `npx -c cmd`, `--call cmd` or `--call=cmd` before the command name. */
export function npxCallsCommand(words: string[]): boolean {
  return npxOptions(words).calls;
}

/** npx runs something the hook cannot screen: a shell command, or options it cannot read safely. */
export function npxUnscreened(words: string[]): boolean {
  const options = npxOptions(words);
  return options.calls || options.ambiguous;
}

/** Values of npx's `--package`/`-p` options (`--package=x`, `--package x`, `-p x`, `-p=x`). */
export function npxPackageOptions(words: string[]): string[] {
  return npxOptions(words).packages;
}
