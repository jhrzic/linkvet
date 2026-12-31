import { PRODUCT_NAME } from "./brand.js";
import { CheckError } from "./errors.js";
const GITHUB_OWNER = /^[A-Za-z0-9_.-]+$/;
const RESERVED_OWNERS = new Set([
    "settings",
    "topics",
    "marketplace",
    "features",
    "orgs",
    "collections",
    "sponsors",
    "apps",
    "notifications",
    "pulls",
    "issues",
    "search",
    "new",
    "login",
    "signup",
    "explore",
    "trending",
    "events",
    "codespaces",
    "account",
    "organizations",
    "about",
    "pricing",
    "customer-stories",
    "readme",
    "security",
]);
const SOCIAL_HOSTS = {
    "youtube.com": "youtube",
    "www.youtube.com": "youtube",
    "m.youtube.com": "youtube",
    "music.youtube.com": "youtube",
    "youtu.be": "youtube",
    "www.youtu.be": "youtube",
    "youtube-nocookie.com": "youtube",
    "tiktok.com": "tiktok",
    "www.tiktok.com": "tiktok",
    "vm.tiktok.com": "tiktok",
    "m.tiktok.com": "tiktok",
    "instagram.com": "instagram",
    "www.instagram.com": "instagram",
};
export function parseTarget(input) {
    const trimmed = withoutOuterQuotes(input.trim());
    if (!trimmed)
        throw new CheckError("Pass a link, package, or install command.", 2, "usage");
    if (trimmed.length > 20_000)
        throw new CheckError("That input is too long.", 2, "usage");
    const clone = /^(?:sudo\s+)?git\s+clone\s+(.+)$/i.exec(trimmed);
    if (clone?.[1])
        return parseTarget(firstCloneUrl(clone[1]) ?? clone[1]);
    const installUrls = pipedInstallerUrls(trimmed);
    if (installUrls) {
        return { target: { kind: "install", command: trimmed, urls: installUrls }, preamble: [] };
    }
    const npm = npmSpecs(trimmed);
    if (npm)
        return { target: { kind: "npm", specs: npm, raw: trimmed }, preamble: [] };
    const pypi = pypiSpecs(trimmed);
    if (pypi)
        return { target: { kind: "pypi", specs: pypi, raw: trimmed }, preamble: [] };
    const scp = /^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(trimmed);
    if (scp?.[1] && scp[2])
        return github(scp[1], scp[2]);
    const ssh = /^ssh:\/\/git@github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/.exec(trimmed);
    if (ssh?.[1] && ssh[2])
        return github(ssh[1], ssh[2]);
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
        const [owner, repo] = trimmed.split("/");
        if (!RESERVED_OWNERS.has(owner))
            return github(owner, repo.replace(/\.git$/, ""));
    }
    if (/^@[A-Za-z0-9-~][A-Za-z0-9-._~]*\/[A-Za-z0-9-~][A-Za-z0-9-._~]*$/.test(trimmed) || /^[a-z0-9-~][a-z0-9-._~]*$/.test(trimmed)) {
        throw new CheckError(`“${trimmed}” looks like a package name. Try “npm install ${trimmed}” or “pip install ${trimmed}”.`, 2, "usage");
    }
    let url;
    try {
        url = new URL(trimmed);
    }
    catch {
        throw new CheckError(`Could not tell what “${trimmed}” is. Pass an http(s) URL, a GitHub repo, or an install command.`, 2, "usage");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new CheckError(`Only http and https links can be checked (got ${url.protocol}).`, 2, "usage");
    }
    const preamble = credentialEvidence(url);
    const clean = stripUserinfo(url);
    const social = SOCIAL_HOSTS[clean.hostname.toLowerCase()];
    if (social)
        return { target: { kind: "social", url: clean.toString(), network: social }, preamble };
    const repo = githubFromUrl(clean);
    if (repo)
        return { target: repo, preamble };
    const npmUrl = /^\/package\/((?:@[^/]+\/)?[^/]+)\/?$/.exec(clean.pathname);
    if (npmUrl?.[1] && (clean.hostname === "npmjs.com" || clean.hostname === "www.npmjs.com")) {
        return { target: { kind: "npm", specs: [decodeURIComponent(npmUrl[1])], raw: trimmed }, preamble };
    }
    const pypiUrl = /^\/project\/([^/]+)\/?$/.exec(clean.pathname);
    if (pypiUrl?.[1] && (clean.hostname === "pypi.org" || clean.hostname === "www.pypi.org")) {
        return { target: { kind: "pypi", specs: [decodeURIComponent(pypiUrl[1])], raw: trimmed }, preamble };
    }
    return { target: { kind: "url", url: clean.toString() }, preamble };
}
/** Drops quotes around the whole input. In `"curl" https://… | bash` they belong to one word, so they stay. */
function withoutOuterQuotes(text) {
    const closing = /^['"]/.test(text) ? text.indexOf(text[0], 1) : -1;
    if (closing > 0 && closing < text.length - 1)
        return text;
    return text.replace(/^['"]|['"]$/g, "");
}
function github(owner, repo) {
    if (!GITHUB_OWNER.test(owner) || !GITHUB_OWNER.test(repo) || owner === "." || repo === "." || repo === "..") {
        throw new CheckError(`“${owner}/${repo}” is not a GitHub owner and repository.`, 2, "usage");
    }
    if (RESERVED_OWNERS.has(owner.toLowerCase())) {
        throw new CheckError(`https://github.com/${owner}/${repo} is not a repository URL.`, 2, "usage");
    }
    return {
        target: {
            kind: "github",
            owner,
            repo,
            url: `https://github.com/${owner}/${repo}`,
        },
        preamble: [],
    };
}
function githubFromUrl(url) {
    if (url.hostname.toLowerCase() !== "github.com" && url.hostname.toLowerCase() !== "www.github.com")
        return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 2)
        return null;
    const owner = parts[0] ?? "";
    const repo = (parts[1] ?? "").replace(/\.git$/, "");
    if (!GITHUB_OWNER.test(owner) || !GITHUB_OWNER.test(repo) || RESERVED_OWNERS.has(owner.toLowerCase()))
        return null;
    return { kind: "github", owner, repo, url: `https://github.com/${owner}/${repo}` };
}
export function githubSpecToUrl(spec) {
    const githubPrefix = /^github:([^/\s]+)\/([^/\s#]+)/i.exec(spec);
    if (githubPrefix?.[1] && githubPrefix[2])
        return `https://github.com/${githubPrefix[1]}/${githubPrefix[2].replace(/\.git$/, "")}`;
    const cleaned = spec.replace(/^git\+/, "");
    try {
        const url = new URL(cleaned);
        const repo = githubFromUrl(url);
        return repo?.kind === "github" ? repo.url : null;
    }
    catch {
        return null;
    }
}
function credentialEvidence(url) {
    if (!url.username && !url.password)
        return [];
    return [
        {
            id: "url.embedded-credentials",
            level: "risk",
            title: "URL hides the real host behind credentials",
            detail: `The URL has userinfo before @. The host that would actually be contacted is ${url.hostname}.`,
            url: `${url.protocol}//${url.hostname}${url.pathname}`,
            weight: 60,
            source: "builtin",
        },
    ];
}
function stripUserinfo(url) {
    const clean = new URL(url.toString());
    clean.username = "";
    clean.password = "";
    return clean;
}
function pipedInstallerUrls(command) {
    if (!commandPipesToShell(command))
        return null;
    // Read the URL from the words the shell sees: `https://a.exa"mple.com/x"` is one URL, not `https://a.exa`.
    // A quote, `)` or space left in such a word is part of the URL, also after an option name (`--url=https://…`).
    return shellWords(command).flatMap((word) => {
        const trim = (url) => url.replace(/[),.;]+$/, "");
        if (!/^[^\s'"()]*?https?:\/\/\S/i.test(word))
            return [...word.matchAll(/https?:\/\/[^\s'")]+/gi)].map((match) => trim(match[0]));
        const whole = trim(word.slice(word.search(/https?:\/\//i)));
        if (!/\shttps?:\/\//i.test(word))
            return [whole];
        // `echo "URL1 URL2" | xargs curl` holds several URLs in one word. With other text between them,
        // wget may read the word as one URL with another host, so check that reading too.
        const parts = (word.match(/https?:\/\/\S+/gi) ?? []).map(trim);
        const onlyUrls = word.trim().split(/\s+/).every((part) => /^https?:\/\//i.test(part));
        return onlyUrls ? parts : [whole, ...parts];
    });
}
const PIPED_SHELLS = new Set(["sh", "bash", "zsh"]);
/**
 * Index of the `)` that closes a `$(` command substitution whose body starts at `from`,
 * or -1 when it is not closed. Quotes inside the body start fresh (POSIX), so a quote or
 * `)` inside a quoted string in the body neither ends the body nor the surrounding string.
 * Nested `$(`, `(`, single quotes, double quotes (with backslash escapes) and backslashes
 * outside quotes are followed. Linear in the input length from `from`.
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
 * `substitutionEnd` for repeated calls on one input. Once an opener is unclosed, later calls
 * return -1 without scanning, so a run of unclosed `$(` costs one scan in total, not one each.
 * Bash rejects an unclosed `$(` as a syntax error, so treating the rest as unmatched only
 * affects how the scanners skip text, not whether a command that runs is screened.
 */
export function substitutionMatcher(input) {
    let unclosed = false;
    return (from) => {
        if (unclosed)
            return -1;
        const end = substitutionEnd(input, from);
        if (end < 0)
            unclosed = true;
        return end;
    };
}
/**
 * True when curl or wget is piped to sh, bash, or zsh, including a path
 * (`/bin/sh`), bash's `|&`, and an optional sudo. Quoted text is ignored,
 * except in a command name (`"curl" … | ba"sh"`), which is still a command.
 * Linear in the command length.
 */
export function commandPipesToShell(command) {
    const lower = command.toLowerCase();
    const matchSubstitution = substitutionMatcher(lower);
    let quote = null;
    let sawDownload = isDownloader(shellBaseAfter(lower, 0));
    let sawShell = false;
    for (let i = 0; i < lower.length; i += 1) {
        const char = lower[i];
        if (quote) {
            // Inside double quotes a backslash escapes the next character (POSIX: " \\ $ ` and newline),
            // so an escaped quote does not end the string.
            if (quote === '"' && char === "\\" && i + 1 < lower.length) {
                i += 1;
                continue;
            }
            // A `$(...)` inside double quotes has its own quoting; skip it whole so a quote in it
            // does not end the outer string.
            if (quote === '"' && char === "$" && lower[i + 1] === "(") {
                const end = matchSubstitution(i + 2);
                if (end >= 0) {
                    i = end;
                    continue;
                }
            }
            if (char === quote)
                quote = null;
            continue;
        }
        if (char === "'" || char === '"') {
            quote = char;
            continue;
        }
        if (char === "\\" && i + 1 < lower.length) {
            i += 1;
            continue;
        }
        if (isShellWord(lower, i, "curl") || isShellWord(lower, i, "wget"))
            sawDownload = true;
        if (char === "|" && lower[i + 1] !== "|" && lower[i - 1] !== "|") {
            const after = lower[i + 1] === "&" ? i + 2 : i + 1;
            const shell = shellBaseAfter(lower, after);
            if (shell && PIPED_SHELLS.has(shell))
                sawShell = true;
            if (isDownloader(shell))
                sawDownload = true;
        }
    }
    return sawDownload && sawShell;
}
function isDownloader(base) {
    return base === "curl" || base === "wget";
}
/** Name of the command that starts at `index`, without its folder or quotes. */
function shellBaseAfter(input, index) {
    let cursor = index;
    while (cursor < input.length && isScanSpace(input[cursor]))
        cursor += 1;
    if (isShellWord(input, cursor, "sudo")) {
        const after = cursor + 4;
        if (after >= input.length || isScanSpace(input[after])) {
            cursor = after;
            while (cursor < input.length && isScanSpace(input[cursor]))
                cursor += 1;
        }
    }
    if (cursor >= input.length || isScanSpace(input[cursor]))
        return null;
    let end = cursor;
    while (end < input.length && !isScanSpace(input[end]))
        end += 1;
    const token = input.slice(cursor, end).replace(/['"\\]/g, "");
    const slash = token.lastIndexOf("/");
    const base = slash >= 0 ? token.slice(slash + 1) : token;
    return base || null;
}
function isShellWord(input, index, word) {
    if (!input.startsWith(word, index))
        return false;
    const before = index === 0 || !isScanWord(input[index - 1]);
    const end = index + word.length;
    return before && (end >= input.length || !isScanWord(input[end]));
}
function isScanWord(char) {
    const code = char.charCodeAt(0);
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}
function isScanSpace(char) {
    return char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f" || char === "\v";
}
export function shellWords(input) {
    const words = [];
    let current = "";
    let quoted = false;
    let quote = null;
    const flush = () => {
        if (current)
            words.push(current);
        current = "";
        quoted = false;
    };
    for (let i = 0; i < input.length; i += 1) {
        const char = input[i];
        if (quote) {
            // Inside double quotes a backslash escapes only " \\ $ ` and newline; before any other
            // character it stays literal. An escaped quote does not end the string.
            if (quote === '"' && char === "\\" && i + 1 < input.length) {
                const next = input[i + 1];
                if (next === "\n") {
                    // Line continuation: both characters disappear.
                }
                else if ('"\\$`'.includes(next))
                    current += next;
                else
                    current += char + next;
                i += 1;
                continue;
            }
            if (char === quote)
                quote = null;
            else
                current += char;
            continue;
        }
        if (char === "'" || char === '"') {
            quote = char;
            quoted = true;
            continue;
        }
        if (char === "\\" && i + 1 < input.length) {
            current += input[i + 1];
            quoted = true;
            i += 1;
            continue;
        }
        if (/\s/.test(char)) {
            flush();
            continue;
        }
        const operator = readShellOperator(input, i, current, quoted);
        if (operator) {
            if (!operator.absorbCurrent && current)
                words.push(current);
            current = "";
            quoted = false;
            words.push(operator.text);
            i += operator.length - 1;
            continue;
        }
        current += char;
    }
    flush();
    return words;
}
function readShellOperator(input, index, current, quoted) {
    // Most characters are not operators. Copying the rest of the text for each one is slow on long commands.
    if (!"&|;<>".includes(input[index]))
        return null;
    const rest = input.slice(index);
    const fd = !quoted && /^[0-9]+$/.test(current) ? current : "";
    if (rest.startsWith("&>")) {
        const match = /^&>>?/.exec(rest);
        if (match)
            return { text: match[0], length: match[0].length, absorbCurrent: false };
    }
    if (rest[0] === ">") {
        const match = /^>>?&[0-9-]+|^>>?/.exec(rest);
        if (match)
            return { text: `${fd}${match[0]}`, length: match[0].length, absorbCurrent: fd.length > 0 };
    }
    if (rest[0] === "<") {
        const match = /^<<<|^<<|^<&[0-9-]+|^<>|^</.exec(rest);
        if (match)
            return { text: `${fd}${match[0]}`, length: match[0].length, absorbCurrent: fd.length > 0 };
    }
    if (rest.startsWith("&&") || rest.startsWith("||") || rest.startsWith("|&")) {
        return { text: rest.slice(0, 2), length: 2, absorbCurrent: false };
    }
    const control = rest[0];
    if (control === "|" || control === "&" || control === ";") {
        return { text: control, length: 1, absorbCurrent: false };
    }
    return null;
}
function isCommandSeparator(word) {
    return /^(?:&&|\|\||\|&|[|&;])$/.test(word);
}
export function isRedirect(word) {
    return /^(?:&>>?|[0-9]*>>?&[0-9-]+|[0-9]*>>?|[0-9]*<<<|[0-9]*<<|[0-9]*<>|[0-9]*<&[0-9-]+|[0-9]*<)$/.test(word);
}
/** `2>&1` and `<&0` already include the destination. `>` and `2>` take the next word. */
export function redirectIncludesTarget(word) {
    return /^(?:[0-9]*>>?&[0-9-]+|[0-9]*<&[0-9-]+)$/.test(word);
}
const FLAG_WITH_VALUE = new Set([
    "--prefix",
    "--registry",
    "--cwd",
    "--cache",
    "--userconfig",
    "--target",
    "--index-url",
    "--extra-index-url",
    "--requirement",
    "--constraint",
    "--find-links",
    "-i",
    "-r",
    "-c",
    "-f",
    "-C",
]);
export function packageArgs(words) {
    const out = [];
    for (let i = 0; i < words.length; i += 1) {
        const word = words[i];
        if (isCommandSeparator(word))
            break;
        if (isRedirect(word)) {
            if (!redirectIncludesTarget(word))
                i += 1;
            continue;
        }
        if (word === "--") {
            for (let j = i + 1; j < words.length; j += 1) {
                const rest = words[j];
                if (isCommandSeparator(rest))
                    break;
                if (isRedirect(rest)) {
                    if (!redirectIncludesTarget(rest))
                        j += 1;
                    continue;
                }
                if (isPackageToken(rest))
                    out.push(rest);
            }
            break;
        }
        if (word.startsWith("-")) {
            const name = word.split("=")[0] ?? word;
            if (FLAG_WITH_VALUE.has(name) && !word.includes("=")) {
                // The shell takes redirects out first: `--registry 2>log https://…` still gives the option its value.
                let at = i + 1;
                while (at < words.length && isRedirect(words[at]))
                    at += redirectIncludesTarget(words[at]) ? 1 : 2;
                const value = words[at];
                if (value === undefined || isCommandSeparator(value))
                    break;
                i = at;
            }
            continue;
        }
        if (isPackageToken(word))
            out.push(word);
    }
    return out;
}
function isPackageToken(word) {
    if (!word || word === "." || word === "..")
        return false;
    if (word.startsWith("./") || word.startsWith("../") || word.startsWith("/") || word.startsWith("~/"))
        return false;
    if (/^[A-Za-z]:[\\/]/.test(word))
        return false;
    return true;
}
function commandSpecs(input, bins, subs) {
    const words = shellWords(input);
    while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))
        words.shift();
    if (words[0] === "sudo")
        words.shift();
    const bin = words[0];
    const sub = words[1];
    if (!bin || !sub || !bins.includes(bin) || !subs.includes(sub))
        return null;
    const specs = packageArgs(words.slice(2));
    return specs.length > 0 ? specs : null;
}
function npmSpecs(input) {
    const direct = commandSpecs(input, ["npm", "pnpm", "yarn"], ["install", "i", "add"]);
    if (direct)
        return direct;
    const words = shellWords(input);
    while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))
        words.shift();
    if (words[0] !== "npx" && words[0] !== "pnpx")
        return null;
    const specs = packageArgs(words.slice(1)).filter((spec) => spec !== PRODUCT_NAME && spec !== "--yes" && spec !== "-y");
    return specs.length > 0 ? [specs[0]] : null;
}
function pypiSpecs(input) {
    const direct = commandSpecs(input, ["pip", "pip3"], ["install"]);
    if (direct)
        return direct;
    const words = shellWords(input);
    while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))
        words.shift();
    if ((words[0] === "python" || words[0] === "python3") && words[1] === "-m" && words[2] === "pip" && words[3] === "install") {
        const specs = packageArgs(words.slice(4));
        return specs.length > 0 ? specs : null;
    }
    return null;
}
function firstCloneUrl(rest) {
    const words = shellWords(rest);
    const args = [];
    for (let i = 0; i < words.length; i += 1) {
        const word = words[i];
        if (word === "--") {
            args.push(...words.slice(i + 1));
            break;
        }
        if (word.startsWith("-")) {
            if (["--branch", "-b", "--depth", "--origin"].includes(word))
                i += 1;
            continue;
        }
        args.push(word);
    }
    return args[0] ?? null;
}
export function splitNpmSpec(spec) {
    if (spec.startsWith("@")) {
        const at = spec.lastIndexOf("@");
        if (at > 0)
            return { name: spec.slice(0, at), version: spec.slice(at + 1) };
        return { name: spec };
    }
    const at = spec.indexOf("@");
    if (at > 0)
        return { name: spec.slice(0, at), version: spec.slice(at + 1) };
    return { name: spec };
}
export function splitPySpec(spec) {
    const withoutExtras = spec.replace(/\[[^\]]*\]/g, "");
    const [name, version] = withoutExtras.split(/==|>=|<=|~=|!=|>|<|=/);
    return { name: name ?? spec, version };
}
