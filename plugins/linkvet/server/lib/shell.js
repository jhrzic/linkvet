import { PRODUCT_NAME } from "./brand.js";
import { commandPipesToShell, packageArgs, shellWords, substitutionEnd, substitutionMatcher } from "./parse.js";
import { npxOptions } from "./npx.js";
export { substitutionEnd };
const ANSI_ESCAPES = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
/**
 * Rewrites shell text that the scanners in this product would misread, without
 * changing what the shell runs:
 *
 * - a backslash before a newline joins two lines, so both characters go;
 * - `$'...'` becomes a plain single-quoted string with its escapes decoded, and
 *   `$"..."` a plain double-quoted one;
 * - an apostrophe, quote or parenthesis that is only text in a comment or a
 *   here-document is dropped when it would otherwise look like an open quote and
 *   hide every later command.
 *
 * Runs in linear time, and running it twice gives the same text.
 */
export function normalizeShell(input) {
    if (!/\\\n|\$['"]|#|<</.test(input))
        return input;
    let out = "";
    // One frame per open `$(`, because quoting starts fresh inside it.
    const frames = [{ quoted: false, depth: 0 }];
    let heredocs = [];
    let lastLines;
    for (let i = 0; i < input.length; i += 1) {
        const frame = frames[frames.length - 1];
        const char = input[i];
        const next = input[i + 1];
        if (char === "\\" && next !== undefined) {
            if (next !== "\n")
                out += char + next;
            i += 1;
            continue;
        }
        if (char === "$" && next === "(") {
            frames.push({ quoted: false, depth: 1 });
            out += "$(";
            i += 1;
            continue;
        }
        if (char === '"') {
            frame.quoted = !frame.quoted;
            out += char;
            continue;
        }
        if (frame.quoted) {
            out += char;
            continue;
        }
        if (char === "$" && next === "$") {
            out += "$$";
            i += 1;
            continue;
        }
        if (char === "$" && next === '"')
            continue;
        if (char === "$" && next === "'") {
            const string = ansiString(input, i + 2);
            if (string) {
                out += `'${string.text.replaceAll("'", `'\\''`)}'`;
                i = string.end;
                continue;
            }
        }
        if (char === "'") {
            const end = input.indexOf("'", i + 1);
            const stop = end < 0 ? input.length : end + 1;
            out += input.slice(i, stop);
            i = stop - 1;
            continue;
        }
        if (char === "(")
            frame.depth += 1;
        else if (char === ")" && frame.depth > 0) {
            frame.depth -= 1;
            if (frame.depth === 0 && frames.length > 1)
                frames.pop();
        }
        else if (char === "#" && (i === 0 || /[\s;&|(]/.test(input[i - 1]))) {
            const newline = input.indexOf("\n", i);
            const end = newline < 0 ? input.length : newline;
            out += closedText(input.slice(i, end));
            i = end - 1;
            continue;
        }
        else if (char === "<" && next === "<") {
            if (input[i + 2] === "<") {
                out += "<<<";
                i += 2;
                continue;
            }
            const open = /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;&|<>()'"\\])+)/.exec(input.slice(i, i + 200));
            if (open) {
                heredocs.push({ delimiter: open[2].replace(/['"\\]/g, ""), tabs: open[1] === "-" });
                out += open[0];
                i += open[0].length - 1;
                continue;
            }
        }
        else if (char === "\n" && heredocs.length > 0) {
            out += char;
            lastLines ??= lastLineStarts(input);
            for (const { delimiter, tabs } of heredocs) {
                // Skips the search when no such line is left, so many unclosed here-documents stay cheap.
                const closes = (lastLines.get(tabs ? `\t${delimiter}` : delimiter) ?? -1) > i;
                const body = closes ? heredocBody(input, i + 1, delimiter, tabs) : null;
                // No closing line: this was not a here-document (`$((1<<2))`), so read on as usual.
                if (!body)
                    break;
                out += closedText(normalizeShell(input.slice(i + 1, body.end))) + input.slice(body.end, body.after);
                i = body.after - 1;
            }
            heredocs = [];
            continue;
        }
        out += char;
    }
    return out;
}
/** Decodes the body of a `$'...'` string that starts at `from`. `end` is its closing quote. */
function ansiString(input, from) {
    let text = "";
    for (let i = from; i < input.length; i += 1) {
        const char = input[i];
        if (char === "'")
            return { text, end: i };
        if (char !== "\\" || i + 1 >= input.length) {
            text += char;
            continue;
        }
        const code = /^(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))/.exec(input.slice(i + 1, i + 10));
        if (code) {
            const value = code[4] !== undefined ? parseInt(code[4], 8) & 0xff : parseInt((code[1] ?? code[2] ?? code[3]), 16);
            text += value <= 0x10ffff ? String.fromCodePoint(value) : "";
            i += code[0].length;
            continue;
        }
        const next = input[i + 1];
        text += Object.hasOwn(ANSI_ESCAPES, next) ? ANSI_ESCAPES[next] : /['"\\?]/.test(next) ? next : char + next;
        i += 1;
    }
    return null;
}
/** Start of the last line with each text. A second key, `\t` plus the text, ignores leading tabs (`<<-`). */
function lastLineStarts(input) {
    const starts = new Map();
    let start = 0;
    for (const line of input.split("\n")) {
        starts.set(line, start);
        starts.set(`\t${line.replace(/^\t+/, "")}`, start);
        start += line.length + 1;
    }
    return starts;
}
/** Where a here-document body that starts at `from` ends, and where the text after its closing line starts. */
function heredocBody(input, from, delimiter, tabs) {
    for (let start = from; start <= input.length;) {
        const newline = input.indexOf("\n", start);
        const stop = newline < 0 ? input.length : newline;
        const line = input.slice(start, stop);
        if ((tabs ? line.replace(/^\t+/, "") : line) === delimiter)
            return { end: start, after: stop };
        if (newline < 0)
            return null;
        start = newline + 1;
    }
    return null;
}
/** `text`, without its quotes and parentheses when they would leave something open after it. */
function closedText(text) {
    let quote = "";
    let depth = 0;
    let open = false;
    for (let i = 0; i < text.length && !open; i += 1) {
        const char = text[i];
        if (char === "\\" && quote !== "'") {
            i += 1;
            open = i >= text.length;
        }
        else if (quote) {
            if (char === quote)
                quote = "";
        }
        else if (char === "'" || char === '"' || char === "`")
            quote = char;
        else if (char === "(")
            depth += 1;
        else if (char === ")") {
            depth -= 1;
            open = depth < 0;
        }
    }
    return open || quote || depth > 0 ? text.replace(/['"`\\()]/g, "") : text;
}
/**
 * Split a command on unquoted `&&`, `||`, `&`, `;`, and newlines.
 * Quotes, backticks, `$(...)`, and parentheses stay intact, so a separator
 * inside them is not a new command. A single `|` stays in the segment.
 */
export function shellSegments(command) {
    return splitShell(command, "list").map((part) => part.trim()).filter((part) => part.length > 0);
}
/** Pull clone, install, and piped-shell targets out of a shell command. Returns strings `parseTarget` understands. */
export function extractTargetsFromShell(command) {
    const targets = [];
    for (const listItem of splitShell(normalizeShell(command), "list")) {
        const trimmed = listItem.trim();
        if (!trimmed)
            continue;
        if (commandPipesToShell(trimmed)) {
            targets.push(trimmed);
            continue;
        }
        for (const stage of splitShell(trimmed, "pipe"))
            collectCommand(stage.trim(), targets);
    }
    return [...new Set(targets)];
}
function collectCommand(trimmed, targets) {
    if (!trimmed)
        return;
    const words = shellWords(trimmed);
    while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))
        words.shift();
    if (words[0] === "sudo")
        words.shift();
    const bin = words[0];
    const sub = words[1];
    if (!bin)
        return;
    if (bin === "git" && sub === "clone") {
        const url = firstRepoArg(words.slice(2));
        if (url)
            targets.push(url);
        return;
    }
    if ((bin === "npm" || bin === "pnpm" || bin === "yarn") && sub && ["install", "i", "add"].includes(sub)) {
        const specs = packageArgs(words.slice(2));
        if (specs.length > 0)
            targets.push(`${bin} ${sub} ${specs.map(shellSpec).join(" ")}`);
        return;
    }
    if ((bin === "npx" || bin === "pnpx") && words.length > 1) {
        // `npx --package=evil cmd` installs `evil` and runs `cmd` from it: screen every --package/-p
        // value, not the command name.
        // `npx -c '<command>'` runs a shell command the hook cannot screen; the policy reports it as
        // NOT_COVERED, and any --package value is still screened.
        const options = npxOptions(words.slice(1));
        if (options.ambiguous) {
            // The policy reports this command as not screened; still screen everything that may be installed.
            // An unknown option may have taken the first positional word as its value, so the first two
            // positional words are screened.
            const specs = [...options.packages, ...options.positionals];
            for (const spec of new Set(specs.filter((value) => value !== PRODUCT_NAME)))
                targets.push(`npx ${shellSpec(spec)}`);
            return;
        }
        if (options.packages.length > 0 || options.calls) {
            for (const spec of options.packages.filter((value) => value !== PRODUCT_NAME))
                targets.push(`npx ${shellSpec(spec)}`);
            return;
        }
        // Start at the command name npxOptions found, so the value of an option such as
        // `--loglevel silent` is not taken for the package.
        if (options.commandAt === undefined)
            return;
        const specs = packageArgs(words.slice(1 + options.commandAt)).filter((spec) => spec !== PRODUCT_NAME);
        if (specs[0])
            targets.push(`npx ${shellSpec(specs[0])}`);
        return;
    }
    if ((bin === "python" || bin === "python3") && words[1] === "-m" && words[2] === "pip" && words[3] === "install") {
        const specs = packageArgs(words.slice(4));
        if (specs.length > 0)
            targets.push(`${bin} -m pip install ${specs.map(shellSpec).join(" ")}`);
        return;
    }
    if ((bin === "pip" || bin === "pip3") && sub === "install") {
        const specs = packageArgs(words.slice(2));
        if (specs.length > 0)
            targets.push(`${bin} install ${specs.map(shellSpec).join(" ")}`);
    }
}
/** Quote a package spec that contains shell syntax so `parseTarget` keeps it as one word. */
function shellSpec(spec) {
    if (/^[A-Za-z0-9._~@/=:+-]+$/.test(spec))
        return spec;
    if (!spec.includes("'"))
        return `'${spec}'`;
    return `"${spec.replace(/["\\]/g, "\\$1")}"`;
}
/**
 * Split a command on unquoted separators. List mode breaks on `&&`, `||`, `&`, `;`, and newlines.
 * Pipe mode breaks on `|` and `|&`. Redirects, including `2>&1` and `&>`, stay on the command.
 * Separators inside quotes, backticks, `$(...)`, or parentheses are not breaks.
 */
function splitShell(input, mode) {
    const parts = [];
    let start = 0;
    let quote = null;
    let backtick = false;
    let depth = 0;
    const matchSubstitution = substitutionMatcher(input);
    for (let i = 0; i < input.length; i += 1) {
        const char = input[i];
        const next = input[i + 1];
        if (quote) {
            // Inside double quotes a backslash escapes the next character (POSIX: " \ $ ` and newline),
            // so an escaped quote does not end the string.
            if (quote === '"' && char === "\\" && i + 1 < input.length) {
                i += 1;
                continue;
            }
            // A `$(...)` inside double quotes has its own quoting; skip it whole.
            if (quote === '"' && char === "$" && next === "(") {
                const end = matchSubstitution(i + 2);
                if (end >= 0)
                    i = end;
                continue;
            }
            if (char === quote)
                quote = null;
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
        if (char === "`") {
            backtick = !backtick;
            continue;
        }
        if (backtick)
            continue;
        if (char === "$" && next === "(") {
            depth += 1;
            i += 1;
            continue;
        }
        if (char === "(") {
            depth += 1;
            continue;
        }
        if (char === ")") {
            if (depth > 0)
                depth -= 1;
            continue;
        }
        if (depth > 0)
            continue;
        const span = operatorSpan(input.slice(i), mode);
        if (span.kind === "none")
            continue;
        if (span.kind === "split")
            parts.push(input.slice(start, i));
        i += span.length - 1;
        if (span.kind === "split")
            start = i + 1;
    }
    parts.push(input.slice(start));
    return parts;
}
function operatorSpan(rest, mode) {
    const redirect = redirectLength(rest);
    if (redirect > 0)
        return { kind: "keep", length: redirect };
    if (mode === "list") {
        if (rest.startsWith("&&") || rest.startsWith("||"))
            return { kind: "split", length: 2 };
        if (rest.startsWith("|&"))
            return { kind: "keep", length: 2 };
        if (rest[0] === "&" || rest[0] === ";" || rest[0] === "\n")
            return { kind: "split", length: 1 };
        return { kind: "none", length: 0 };
    }
    if (rest.startsWith("||"))
        return { kind: "keep", length: 2 };
    if (rest.startsWith("|&"))
        return { kind: "split", length: 2 };
    if (rest[0] === "|")
        return { kind: "split", length: 1 };
    return { kind: "none", length: 0 };
}
function redirectLength(rest) {
    if (rest.startsWith("&>"))
        return /^&>>?/.exec(rest)?.[0].length ?? 0;
    if (rest[0] === ">")
        return /^>>?&[0-9-]+|^>>?/.exec(rest)?.[0].length ?? 0;
    if (rest[0] === "<")
        return /^<<<|^<<|^<&[0-9-]+|^<>|^</.exec(rest)?.[0].length ?? 0;
    return 0;
}
function firstRepoArg(words) {
    const args = [];
    for (let i = 0; i < words.length; i += 1) {
        const word = words[i];
        if (word.startsWith("-")) {
            if (["--branch", "-b", "--depth", "--origin"].includes(word))
                i += 1;
            continue;
        }
        args.push(word);
    }
    return args[0] ?? null;
}
