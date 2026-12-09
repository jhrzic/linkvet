import { PRODUCT_NAME } from "./brand.js";
import { commandPipesToShell, packageArgs, shellWords } from "./parse.js";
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
    for (const listItem of splitShell(command, "list")) {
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
        const specs = packageArgs(words.slice(1)).filter((spec) => spec !== PRODUCT_NAME);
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
 * Index of the `)` that closes a `$(` command substitution whose body starts at `from`,
 * or -1 when it is not closed. Quotes inside the body start fresh (POSIX), so a quote or
 * `)` inside a quoted string in the body neither ends the body nor the surrounding string.
 * Nested `$(`, `(`, single quotes, double quotes (with backslash escapes) and backslashes
 * outside quotes are followed. Linear in the input length.
 */
export function substitutionEnd(input, from) {
    // One frame per open `$(`. Iterative, so deep nesting cannot overflow the call stack.
    const frames = [{ depth: 1, quote: null }];
    for (let i = from; i < input.length; i += 1) {
        const frame = frames[frames.length - 1];
        const char = input[i];
        if (frame.quote === "'") {
            if (char === "'")
                frame.quote = null;
            continue;
        }
        if (char === "\\" && i + 1 < input.length) {
            i += 1;
            continue;
        }
        if (frame.quote === '"') {
            if (char === '"')
                frame.quote = null;
            else if (char === "$" && input[i + 1] === "(") {
                frames.push({ depth: 1, quote: null });
                i += 1;
            }
            continue;
        }
        if (char === "'" || char === '"') {
            frame.quote = char;
            continue;
        }
        if (char === "(")
            frame.depth += 1;
        else if (char === ")") {
            frame.depth -= 1;
            if (frame.depth === 0) {
                frames.pop();
                if (frames.length === 0)
                    return i;
            }
        }
    }
    return -1;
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
                const end = substitutionEnd(input, i + 2);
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
