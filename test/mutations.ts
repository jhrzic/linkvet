/**
 * Rewrites of a shell command that still run the same install. Used by
 * mutation.test.ts to look for spellings the hook lets through in silence.
 */
export type Random = () => number;

export interface Mutator {
  name: string;
  /**
   * `spelling`: the shell sees the same words, so the hook must answer the same.
   * `wrapping`: the command runs through something else, so the hook may stop
   * screening it, but then it has to say so.
   */
  kind: "spelling" | "wrapping";
  /** Returns null when the rewrite does not apply to this command. */
  apply: (command: string, random: Random) => string | null;
}

/** mulberry32: small, seeded, and the same on every platform. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function pick<T>(items: readonly T[], random: Random): T {
  return items[Math.floor(random() * items.length)]!;
}

interface Word {
  start: number;
  end: number;
  text: string;
  /** First word of a simple command. */
  command: boolean;
}

/**
 * Words outside quotes, parentheses and backticks. A word with any of those in it is kept whole.
 * Comments, here-document bodies and the words that name their end are left out.
 */
function topLevelWords(input: string): Word[] {
  const words: Word[] = [];
  let start = -1;
  let command = true;
  let redirect = false;
  let quote = "";
  let depth = 0;
  let heredoc = false;
  let delimiters: string[] = [];
  const flush = (end: number): void => {
    if (start < 0) return;
    if (heredoc) delimiters.push(input.slice(start, end).replace(/['"\\]/g, ""));
    else words.push({ start, end, text: input.slice(start, end), command: command && !redirect });
    if (!redirect) command = false;
    redirect = false;
    heredoc = false;
    start = -1;
  };
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i]!;
    if (quote) {
      if (char === "\\" && quote !== "'") i += 1;
      else if (char === quote.at(-1)) quote = "";
      continue;
    }
    // A line continuation between words is not a word, and a comment can follow it.
    if (start < 0 && input.startsWith("\\\n", i)) {
      i += 1;
      continue;
    }
    if (depth === 0 && start < 0 && char === "#") {
      const newline = input.indexOf("\n", i);
      i = (newline < 0 ? input.length : newline) - 1;
      continue;
    }
    if (depth === 0 && input.startsWith("<<", i)) {
      flush(i);
      heredoc = true;
      redirect = true;
      i += input[i + 2] === "-" ? 2 : 1;
      continue;
    }
    if (depth === 0 && /[\s|;&<>]/.test(char)) {
      const joinsRedirect = char === "&" && (input[i - 1] === ">" || input[i + 1] === ">");
      if (char === ">" || char === "<" || joinsRedirect) {
        if (start >= 0 && /^[0-9]+$/.test(input.slice(start, i))) start = -1;
        flush(i);
        redirect = true;
        continue;
      }
      flush(i);
      if (/[|;&\n]/.test(char)) {
        command = true;
        redirect = false;
      }
      if (char === "\n") {
        for (const delimiter of delimiters) {
          const lines = input.slice(i + 1).split("\n");
          const closing = lines.findIndex((line) => line.replace(/^\t+/, "") === delimiter);
          i = closing < 0 ? input.length : i + lines.slice(0, closing + 1).join("\n").length + (closing === lines.length - 1 ? 1 : 0);
          if (closing >= 0 && closing < lines.length - 1) i += 1;
        }
        delimiters = [];
      }
      continue;
    }
    if (start < 0) start = i;
    if (char === "\\") i += 1;
    // `$'...'` has backslash escapes, unlike `'...'`.
    else if (char === "'" && input[i - 1] === "$") quote = "$'";
    else if (char === "'" || char === '"' || char === "`") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      // A comment can follow `(...)` and `((...))` directly, but not `$(...)`.
      if (depth === 0 && input[start] === "(") flush(i + 1);
    }
  }
  flush(input.length);
  return words;
}

/** Words that only mean something to the shell itself. Quoting or wrapping them changes the command. */
const SHELL_WORDS = new Set(["if", "then", "else", "elif", "fi", "do", "done", "function", "{", "}", "!", "alias", "eval", "exec", "builtin", "command", "time", "source", ".", "cd", "true", "i", "f", "constructor"]);

const PLAIN = /^[A-Za-z0-9_./@:+-][A-Za-z0-9_./@:=+-]*$/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

function quotable(input: string): Word[] {
  if (/^function\b/.test(input)) return [];
  return topLevelWords(input).filter(({ text }) => text.length > 1 && PLAIN.test(text) && !ASSIGNMENT.test(text) && !SHELL_WORDS.has(text));
}

/** Command names that are programs, so `env`, `sudo` or a path can go in front of them. */
function programs(input: string): Word[] {
  return topLevelWords(input).filter(({ command, text }) => command && PLAIN.test(text) && !ASSIGNMENT.test(text) && !SHELL_WORDS.has(text));
}

function rewriteWord(find: (input: string) => Word[], rewrite: (text: string, random: Random) => string): Mutator["apply"] {
  return (command, random) => {
    const words = find(command);
    if (words.length === 0) return null;
    const word = pick(words, random);
    return command.slice(0, word.start) + rewrite(word.text, random) + command.slice(word.end);
  };
}

/** Rewrites every matching word, last one first so the offsets stay right. */
function rewriteAll(find: (input: string) => Word[], rewrite: (text: string, random: Random) => string): Mutator["apply"] {
  return (command, random) => {
    const words = find(command);
    if (words.length === 0) return null;
    return words.reverse().reduce((text, word) => text.slice(0, word.start) + rewrite(word.text, random) + text.slice(word.end), command);
  };
}

/** Replaces one run of spaces between two words. */
function rewriteGap(gap: (random: Random) => string): Mutator["apply"] {
  return (command, random) => {
    const words = topLevelWords(command);
    const gaps = words.slice(1).flatMap((word, i) => {
      const from = words[i]!.end;
      return /^ +$/.test(command.slice(from, word.start)) ? [{ from, to: word.start }] : [];
    });
    if (gaps.length === 0) return null;
    const { from, to } = pick(gaps, random);
    return command.slice(0, from) + gap(random) + command.slice(to);
  };
}

export function singleQuoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

export function doubleQuoted(text: string): string {
  return `"${text.replace(/[\\"$`]/g, "\\$&")}"`;
}

function splitAt(text: string, random: Random): [string, string] {
  const at = 1 + Math.floor(random() * (text.length - 1));
  return [text.slice(0, at), text.slice(at)];
}

/** Comments and here-documents, where a quote or parenthesis is only text. */
const HARMLESS = [
  "# don't worry\n",
  "ls # it's \"fine\n",
  "echo $'it\\'s'\n",
  "cat <<EOF > a.txt\ndon't (stop\nEOF\n",
  "git commit -m \"$(cat <<'EOF'\nDon't stop\nEOF\n)\" && ",
];

const spelling = (name: string, apply: Mutator["apply"]): Mutator => ({ name, kind: "spelling", apply });
const wrapping = (name: string, apply: Mutator["apply"]): Mutator => ({ name, kind: "wrapping", apply });
const prefixes = (name: string, options: readonly string[]): Mutator =>
  wrapping(name, rewriteWord(programs, (text, random) => `${pick(options, random)} ${text}`));
const nested = (name: string, options: readonly string[], quote: (text: string) => string): Mutator =>
  wrapping(name, (command, random) => `${pick(options, random)} ${quote(command)}`);

export const mutators: readonly Mutator[] = [
  spelling("single quotes around a word", rewriteWord(quotable, (text) => `'${text}'`)),
  spelling("double quotes around a word", rewriteWord(quotable, (text) => `"${text}"`)),
  spelling("double quotes around every word", rewriteAll(quotable, (text) => `"${text}"`)),
  spelling("quotes inside a word", rewriteWord(quotable, (text, random) => {
    const [head, tail] = splitAt(text, random);
    return random() < 0.5 ? `${head}"${tail}"` : `'${head}'${tail}`;
  })),
  spelling("empty quotes in a word", rewriteWord(quotable, (text, random) => {
    const [head, tail] = splitAt(text, random);
    return `${head}${pick(["''", '""'], random)}${tail}`;
  })),
  spelling("backslash in a word", rewriteWord(quotable, (text, random) => splitAt(text, random).join("\\"))),
  spelling("spaces and tabs between words", rewriteGap((random) => pick(["  ", "\t", " \t ", "     "], random))),
  spelling("spaces around the command", (command) => `  ${command}\t `),
  spelling("line continuation between words", rewriteGap((random) => pick([" \\\n", " \\\n  ", "\\\n "], random))),
  spelling("line continuation in a word", rewriteWord(quotable, (text, random) => splitAt(text, random).join("\\\n"))),
  spelling("$'...' around a word", rewriteWord(quotable, (text) => `$'${text}'`)),
  spelling("$'...' with escapes", rewriteWord(quotable, (text, random) => {
    const [head, tail] = splitAt(text, random);
    const code = tail.charCodeAt(0);
    const escaped = pick([`\\x${code.toString(16)}`, `\\${code.toString(8).padStart(3, "0")}`, `\\u${code.toString(16).padStart(4, "0")}`], random);
    return `$'${head}${escaped}${tail.slice(1)}'`;
  })),
  spelling("$\"...\" around a word", rewriteWord(quotable, (text) => `$"${text}"`)),
  spelling("harmless text in front", (command, random) => pick(HARMLESS, random) + command),
  wrapping("absolute path", rewriteWord((input) => programs(input).filter(({ text }) => !text.includes("/")), (text, random) => `${pick(["/usr/bin/", "/opt/homebrew/bin/", "/usr/local/bin/"], random)}${text}`)),
  prefixes("env", ["env", "env FOO=1", "env -i", "env -u HOME", "/usr/bin/env", "env -- "]),
  prefixes("sudo", ["sudo", "sudo -n", "sudo -E", "sudo -u root", "/usr/bin/sudo", "sudo --", "sudo --user=root", "sudo FOO=1"]),
  prefixes("timeout", ["timeout 60", "timeout 1.5m", "timeout -k 5 60", "timeout -s KILL 60", "timeout --signal=KILL 60", "/usr/bin/timeout 60", "timeout --foreground 60"]),
  nested("shell -c '...'", ["bash -c", "sh -c", "zsh -c", "/bin/bash -c", "bash -lc", "bash -e -c", "bash -o pipefail -c", "sudo bash -c", "env bash -c"], singleQuoted),
  nested("shell -c \"...\"", ["bash -c", "sh -c", "/bin/sh -c", "bash -ec", "timeout 60 bash -c"], doubleQuoted),
];
