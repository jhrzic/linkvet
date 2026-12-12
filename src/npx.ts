/** Option parsing for `npx` and `pnpx` that both the target extractor and the hook policy need. */

/** npm options that take a separate value (`--cache /tmp/x`), so the value is not the command name. */
const NPX_VALUE_OPTIONS = new Set([
  "--cache",
  "--loglevel",
  "--registry",
  "--userconfig",
  "--globalconfig",
  "--prefix",
  "--cwd",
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
const NPX_FLAG_OPTIONS = new Set([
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
  /** `-c`, `-c=…`, `--call` or `--call=…`: npx runs a shell command the hook does not screen. */
  calls: boolean;
  /** Values of `--package`/`-p`. */
  packages: string[];
  /**
   * Index of the command name in `words`, or `words.length` when every word was an option.
   * Known valued options have already been skipped. After an unknown option this is that
   * option's value, which may be the package name.
   */
  commandAt: number;
  /** An option before the command was not in the known flag or value lists. */
  unknown: boolean;
}

function isCall(word: string): boolean {
  return word === "-c" || word.startsWith("-c=") || word === "--call" || word.startsWith("--call=");
}

/** Reads one npx option at `words[i]`; returns how many extra words it consumed. */
function readOption(words: string[], i: number, out: NpxOptions): number {
  const word = words[i]!;
  if (isCall(word)) {
    out.calls = true;
    return word.includes("=") ? 0 : 1;
  }
  if (word.startsWith("--package=")) {
    if (word.length > "--package=".length) out.packages.push(word.slice("--package=".length));
    return 0;
  }
  if (word === "--package" || word === "-p") {
    const value = words[i + 1];
    if (value !== undefined && !value.startsWith("-")) out.packages.push(value);
    return 1;
  }
  if (word.startsWith("-p") && !word.startsWith("--") && word.length > 2) {
    out.packages.push(word.slice(2).replace(/^=/, ""));
    return 0;
  }
  if (NPX_VALUE_OPTIONS.has(word)) return 1;
  return 0;
}

/**
 * The `-c`/`--call` and `--package`/`-p` options of an npx command line (`words` excludes `npx`).
 * Options end at the command name or `--` (`commandAt`); later words belong to the command.
 * A known valued option (`--registry https://r`, `--cache /tmp`, `--workspace`/`-w`, …) does not
 * end the scan: its value is skipped, so a later `-c`/`--call`/`--call=` is still seen.
 * When an option the hook does not know comes before the command name, it may have taken the next
 * word as its value, so the rest of the line is also searched (failing closed: a later `-c` is
 * still reported, rather than guessing that the unknown option took no value). `unknown` stays
 * set so the caller screens every later package name, not only that value.
 */
export function npxOptions(words: string[]): NpxOptions {
  const out: NpxOptions = { calls: false, packages: [], commandAt: words.length, unknown: false };
  let unknown = false;
  let i = 0;
  while (i < words.length) {
    const word = words[i]!;
    if (word === "--" || !word.startsWith("-")) break;
    const consumed = readOption(words, i, out);
    if (consumed === 0 && !word.includes("=") && !NPX_FLAG_OPTIONS.has(word) && !isCall(word) && !/^-p./.test(word)) {
      unknown = true;
    }
    // Step over the option and, for a valued option, the separate value that follows it.
    i += 1 + consumed;
  }
  out.commandAt = i;
  out.unknown = unknown;
  if (unknown) {
    while (i < words.length) {
      const word = words[i]!;
      if (word === "--") break;
      if (!word.startsWith("-")) {
        i += 1;
        continue;
      }
      i += 1 + readOption(words, i, out);
    }
  }
  return out;
}

/** `npx -c cmd`, `--call cmd` or `--call=cmd` before the command name. */
export function npxCallsCommand(words: string[]): boolean {
  return npxOptions(words).calls;
}

/** Values of npx's `--package`/`-p` options (`--package=x`, `--package x`, `-p x`, `-px`). */
export function npxPackageOptions(words: string[]): string[] {
  return npxOptions(words).packages;
}
