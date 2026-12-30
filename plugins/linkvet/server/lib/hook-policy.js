import { envVar, PRODUCT_NAME } from "./brand.js";
import { packageArgs, shellWords, substitutionMatcher } from "./parse.js";
import { NPX_FLAG_OPTIONS, NPX_VALUE_OPTIONS, npxOptions, npxUnscreened } from "./npx.js";
import { extractTargetsFromShell, normalizeShell, otherReadings, shellSegments } from "./shell.js";
import { notCheckedText } from "./text.js";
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
];
const DISPOSITION_SET = new Set(SCAN_DISPOSITIONS);
export function resolveHookPolicy(input = {}) {
    const env = input.env ?? {};
    const mode = pick(input.mode, env[envVar("HOOK_MODE")], "advisory");
    const block = pick(input.block, env[envVar("HOOK_BLOCK")], "high");
    if (mode !== "audit" && mode !== "advisory" && mode !== "enforce") {
        return { ok: false, message: `${envVar("HOOK_MODE")} must be audit, advisory or enforce (got ${JSON.stringify(mode)}).` };
    }
    if (block !== "high" && block !== "suspicious") {
        return { ok: false, message: `${envVar("HOOK_BLOCK")} must be high or suspicious (got ${JSON.stringify(block)}).` };
    }
    return { ok: true, policy: { mode, block } };
}
export function dispositionFromReport(report) {
    // A finished suspicious or high verdict wins, so a coverage label cannot
    // relabel it clean. Any explicit status is used when the verdict is legit,
    // which is how a later NOT_COVERED or SCAN_FAILED field is picked up.
    if (report.verdict === "high")
        return "HIGH_RISK";
    if (report.verdict === "suspicious")
        return "WARN";
    return readExplicitDisposition(report) ?? "CLEAN_NO_SIGNALS";
}
export function blocksDisposition(disposition, policy) {
    if (policy.mode === "audit")
        return false;
    if (disposition === "HIGH_RISK")
        return true;
    if (disposition === "WARN")
        return policy.block === "suspicious";
    if (disposition === "SCAN_FAILED" || disposition === "NOT_COVERED" || disposition === "UNKNOWN") {
        return policy.mode === "enforce";
    }
    return false;
}
/** A `$VAR`, `${...}`, `$(...)` or backtick: text the shell fills in at run time. */
const DYNAMIC_TEXT = /\$[({A-Za-z_0-9@*#?!-]|`/;
export function classifyCommand(command) {
    const normalized = normalizeShell(command);
    const coverage = classifySegments(shellSegments(normalized));
    const readings = otherReadings(command);
    if (normalized === command && readings.length === 0)
        return coverage;
    // The rewrite can misread text, so nothing it makes disappear may pass in silence: an install
    // that only the original text shows is reported as not screened.
    const key = (text) => JSON.stringify(shellWords(text));
    const known = new Set([...coverage.targets, ...coverage.uncovered].map(key));
    const joined = command.replace(/(\\\\)|\\\n/g, (_, escaped) => escaped ?? "");
    const raw = classifySegments(shellSegments(joined).flatMap((segment) => shellSegments(normalizeShell(segment))));
    const others = [raw, ...readings.map((reading) => classifySegments(shellSegments(reading)))];
    const missed = others.flatMap(({ targets, uncovered }) => [...targets, ...uncovered]).filter((text) => !known.has(key(text)));
    return missed.length > 0 ? { targets: coverage.targets, uncovered: [...new Set([...coverage.uncovered, ...missed])] } : coverage;
}
function classifySegments(segments) {
    const targets = [];
    const uncovered = [];
    // A target whose package or URL is filled in by the shell cannot be screened:
    // the hook would check the literal text "$P", not what npm receives.
    for (const segment of segments) {
        const found = extractTargetsFromShell(segment);
        if (found.length === 0)
            continue;
        if (installArgsAreDynamic(segment))
            uncovered.push(segment);
        else
            targets.push(...found);
    }
    for (const segment of segments) {
        if (segmentHasUncoveredInstall(segment) || pipeStages(segment).some(runsNpxCall))
            uncovered.push(segment);
    }
    for (const segment of downloadThenRun(segments)) {
        if (!uncovered.includes(segment))
            uncovered.push(segment);
    }
    return { targets, uncovered: [...new Set(uncovered)] };
}
/**
 * True when an install or download stage of `segment` has a word the shell
 * expands: `$X`, `${X}`, `$(...)` or a backtick outside single quotes. Script
 * arguments after `| bash -s --` and redirect targets do not count, and
 * `'...$x...'` is literal text.
 */
const LEADING_ASSIGNMENTS = /^\s*(?:[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|[^\s'"])*\s+)+/;
function installArgsAreDynamic(segment) {
    return pipeStages(segment).some((stage) => {
        const extracted = extractTargetsFromShell(stage).length > 0;
        // A receiving shell (`| bash -s -- $X`) is not an install; `python3 -m pip install "$PKG"` is.
        if (PIPE_SHELLS.has(commandBase(stage)) && !extracted)
            return false;
        const relevant = extracted || DOWNLOAD_WORDS.includes(commandBase(stage));
        // `FOO=$X npm install lodash`: an expansion in a leading assignment does not change the package,
        // but a command substitution there (`FOO="$(npm install evil)" npm install lodash`) runs a command.
        const assignments = stage.match(LEADING_ASSIGNMENTS)?.[0] ?? "";
        if (relevant && /`|\$\(/.test(assignments.replace(/'[^']*'/g, "")))
            return true;
        return relevant && expandingWords(stage.replace(LEADING_ASSIGNMENTS, ""));
    });
}
function expandingWords(stage) {
    const words = [];
    let text = "";
    let dynamic = false;
    let quote = null;
    const flush = () => {
        if (text)
            words.push({ text, dynamic });
        text = "";
        dynamic = false;
    };
    for (let i = 0; i < stage.length; i += 1) {
        const char = stage[i];
        if (quote === "'") {
            if (char === "'")
                quote = null;
            else
                text += char;
            continue;
        }
        if (char === "\\" && i + 1 < stage.length) {
            text += stage[i + 1];
            i += 1;
            continue;
        }
        if (quote === '"' && char === '"') {
            quote = null;
            continue;
        }
        if (!quote && (char === "'" || char === '"')) {
            quote = char;
            continue;
        }
        if (!quote && /\s/.test(char)) {
            flush();
            continue;
        }
        if (char === "`" || (char === "$" && /[({A-Za-z_0-9@*#?!-]/.test(stage[i + 1] ?? "")))
            dynamic = true;
        text += char;
    }
    flush();
    for (let i = 0; i < words.length; i += 1) {
        const word = words[i];
        if (/^[0-9]*(?:>>?|<)$/.test(word.text) || word.text === "&>") {
            i += 1;
            continue;
        }
        if (/^[0-9]*(?:>>?|<|&>)/.test(word.text))
            continue;
        if (word.dynamic)
            return true;
    }
    return false;
}
/**
 * `curl -o i.sh URL && sh i.sh`: a later command runs a file an earlier one
 * downloaded. Returns the segments that run it. Only file names the download
 * names (`-o`, `-O`, `--output`, wget's default, `> file`) are matched.
 * Commands inside `bash -c '...'` count, on either side.
 */
function downloadThenRun(segments) {
    const downloaded = new Set();
    // Base names of files saved or run while the working folder was not known (after `cd $X`).
    const unknownNames = new Set();
    // The working folder relative to where the command started; undefined once it cannot be known.
    let cwd = "";
    const resolve = (path) => {
        if (path.replace(/\\/g, "/").startsWith("/"))
            return normalizePath(path);
        return cwd === undefined ? undefined : normalizePath(cwd === "" ? path : `${cwd}/${path}`);
    };
    const baseName = (path) => path.replace(/\\/g, "/").split("/").pop() ?? path;
    /** True when `segment` runs a downloaded file. Records what it downloads and where it changes folder. */
    const visit = (segment, depth) => {
        let pipeDownloaded = false;
        for (const stage of pipeStages(segment)) {
            const words = stripWrappers(shellWords(stage));
            const base = binBase(words[0] ?? "");
            if (base === "cd" || base === "pushd" || base === "popd") {
                const dir = words.slice(1).find((word) => !word.startsWith("-"));
                // `cd /tmp` and `cd sub` are followed; `cd`, `cd -`, `cd ~`, `cd $X` and `popd` are not.
                cwd = base !== "popd" && dir && !/[$`~*?]/.test(dir) ? resolve(dir) : undefined;
                continue;
            }
            const body = depth > 3 ? null : shellEvalBody(words);
            if (body !== null) {
                // The inner shell starts in this folder, and its own `cd` ends with it. `eval` runs in this shell.
                const outer = cwd;
                const hit = shellSegments(normalizeShell(body)).filter((inner) => visit(inner, depth + 1)).length > 0;
                if (base !== "eval")
                    cwd = outer;
                if (hit)
                    return true;
                continue;
            }
            for (const ran of runsFiles(words)) {
                const path = resolve(ran);
                const hit = path === undefined
                    ? [...downloaded].some((file) => baseName(file) === baseName(ran)) || unknownNames.has(baseName(ran))
                    : downloaded.has(path) || unknownNames.has(baseName(ran)) || [...downloaded].some((file) => samePathMaybe(file, path));
                if (hit)
                    return true;
            }
            if (base === "curl" || base === "wget") {
                pipeDownloaded = true;
                for (const file of downloadOutputs(base, words.slice(1))) {
                    const path = resolve(file);
                    if (path === undefined)
                        unknownNames.add(baseName(file));
                    else
                        downloaded.add(path);
                }
            }
            else if (pipeDownloaded && base === "tee") {
                for (const file of words.slice(1).filter((word) => word && word !== "-" && !word.startsWith("-"))) {
                    const path = resolve(file);
                    if (path === undefined)
                        unknownNames.add(baseName(file));
                    else
                        downloaded.add(path);
                }
            }
        }
        return false;
    };
    return segments.filter((segment) => visit(segment, 0));
}
/**
 * The starting folder is not known, so a relative path and an absolute one may
 * name the same file: `curl -o i.sh … && sh /tmp/i.sh` run from /tmp. Treat them
 * as the same when the absolute path ends with the relative one.
 */
function samePathMaybe(a, b) {
    const absA = a.startsWith("/");
    if (absA === b.startsWith("/"))
        return false;
    const [abs, rel] = absA ? [a, b] : [b, a];
    if (rel.startsWith(".."))
        return abs.split("/").pop() === rel.split("/").pop();
    return abs.endsWith(`/${rel}`);
}
const SCRIPT_RUNNERS = new Set([...["bash", "sh", "zsh", "dash", "ash", "ksh"], "source", ".", "python", "python3", "node", "perl", "ruby", "pwsh", "powershell"]);
/** Files this command may run: itself when it is a path, and the script given to a shell (`/bin/sh i.sh`). */
function runsFiles(words) {
    const first = words[0] ?? "";
    const files = /^\.{0,2}\//.test(first) && !first.endsWith("/") ? [first] : [];
    const script = SCRIPT_RUNNERS.has(binBase(first)) ? scriptArgument(words) : undefined;
    return script === undefined ? files : [...files, script];
}
function scriptArgument(words) {
    // `bash < a.sh` and `bash 0< a.sh` read the script from a redirect.
    const args = words.slice(1);
    for (let i = 0; i < args.length; i += 1) {
        const word = args[i];
        if (/^[0-9]*<$/.test(word))
            return args[i + 1];
        if (/^[0-9]*</.test(word) && !word.startsWith("<<") && !word.startsWith("<("))
            return word.replace(/^[0-9]*</, "");
        if (!word.startsWith("-"))
            return word;
    }
    return undefined;
}
function downloadOutputs(base, args) {
    const files = [];
    const urls = args.filter((arg) => /^https?:\/\//i.test(arg));
    let wantRemote = false;
    const remoteName = () => {
        wantRemote = true;
    };
    let explicit = false;
    for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        if (arg === ">" || arg === ">>") {
            if (args[i + 1])
                files.push(args[i + 1]);
            explicit = true;
            continue;
        }
        if (base === "curl") {
            if (arg === "--output") {
                if (args[i + 1])
                    files.push(args[i + 1]);
                explicit = true;
                continue;
            }
            if (arg.startsWith("--output=")) {
                files.push(arg.slice(9));
                explicit = true;
                continue;
            }
            if (arg === "--remote-name" || arg === "--remote-name-all") {
                remoteName();
                explicit = true;
                continue;
            }
            if (/^-[A-Za-z]/.test(arg)) {
                // A cluster such as -fsSLo or -o/tmp/i.sh: the value starts after the "o".
                for (let j = 1; j < arg.length; j += 1) {
                    const letter = arg[j];
                    if (letter === "O") {
                        remoteName();
                        explicit = true;
                        continue;
                    }
                    if (letter === "o") {
                        files.push(arg.slice(j + 1) || args[i + 1] || "");
                        explicit = true;
                        break;
                    }
                    if (!/[A-Za-z]/.test(letter))
                        break;
                }
            }
        }
        else {
            if (arg === "--output-document") {
                if (args[i + 1])
                    files.push(args[i + 1]);
                explicit = true;
                continue;
            }
            if (arg.startsWith("--output-document=")) {
                files.push(arg.slice(18));
                explicit = true;
                continue;
            }
            if (/^-[A-Za-z]*O/.test(arg)) {
                const rest = arg.slice(arg.indexOf("O") + 1);
                files.push(rest || args[i + 1] || "");
                explicit = true;
            }
        }
    }
    // wget saves to the URL's file name by default; curl writes to stdout.
    if (!explicit && base === "wget")
        remoteName();
    if (wantRemote) {
        for (const url of urls) {
            const name = url.split(/[?#]/)[0].split("/").pop();
            if (name)
                files.push(name);
        }
    }
    return files.filter((file) => file && file !== "-");
}
/** `./i.sh` and `i.sh` are the same file; `/tmp/i.sh` and `./scripts/i.sh` are not. */
function normalizePath(path) {
    const absolute = path.replace(/\\/g, "/").startsWith("/");
    const parts = [];
    for (const part of path.replace(/\\/g, "/").split("/")) {
        if (part === "" || part === ".")
            continue;
        // `a/../i.sh` is `i.sh`; a leading `..` is kept, since it leaves the working folder.
        if (part === ".." && parts.length > 0 && parts.at(-1) !== "..")
            parts.pop();
        else if (!(part === ".." && absolute))
            parts.push(part);
    }
    return (absolute ? "/" : "") + parts.join("/");
}
/**
 * `npx -c '<command>'` runs a shell command the hook does not screen, even when `-p` packages are
 * screened; npx options the hook cannot read safely are treated the same way.
 */
function runsNpxCall(segment) {
    const words = stripWrappers(shellWords(segment));
    const base = binBase(words[0] ?? "");
    return (base === "npx" || base === "pnpx") && npxUnscreened(words.slice(1));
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
function segmentHasUncoveredInstall(segment) {
    const extracted = extractTargetsFromShell(segment);
    if (extracted.length === 0 && hidesInstall(segment, 0))
        return true;
    const stages = pipeStages(segment);
    if (stages.length <= 1)
        return false;
    return stages.some((stage) => {
        const stageTargets = extractTargetsFromShell(stage);
        if (stageTargets.length > 0)
            return extracted.length === 0;
        return hidesInstall(stage, 0);
    });
}
export function pipeStages(segment) {
    const stages = [];
    let start = 0;
    let quote = null;
    const matchSubstitution = substitutionMatcher(segment);
    for (let i = 0; i < segment.length; i += 1) {
        const char = segment[i];
        if (quote) {
            // Inside double quotes a backslash escapes the next character (POSIX: " \\ $ ` and newline),
            // so an escaped quote does not end the string.
            if (quote === '"' && char === "\\" && i + 1 < segment.length) {
                i += 1;
                continue;
            }
            if (quote === '"' && char === "$" && segment[i + 1] === "(") {
                const end = matchSubstitution(i + 2);
                if (end >= 0) {
                    i = end;
                }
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
        if (char === "\\" && i + 1 < segment.length) {
            i += 1;
            continue;
        }
        if (char === "|" && segment[i + 1] !== "|" && segment[i - 1] !== "|") {
            const stage = segment.slice(start, i).trim();
            if (stage)
                stages.push(stage);
            if (segment[i + 1] === "&")
                i += 1;
            start = i + 1;
        }
    }
    const tail = segment.slice(start).trim();
    if (tail)
        stages.push(tail);
    return stages;
}
export function isTimeoutError(err) {
    const seen = new Set();
    let current = err;
    while (current && typeof current === "object" && !seen.has(current)) {
        seen.add(current);
        const name = "name" in current ? String(current.name) : "";
        const message = "message" in current ? String(current.message) : "";
        if (name === "TimeoutError" || name === "AbortError")
            return true;
        if (/timed out|aborted due to timeout|etimedout/i.test(message))
            return true;
        current = "cause" in current ? current.cause : undefined;
    }
    return false;
}
/** Adds the scan status as a final line, so every message names its status. */
export function withStatus(effect) {
    if (!effect.text || !effect.status)
        return effect;
    return { ...effect, text: `${effect.text}\n${PRODUCT_NAME} status: ${effect.status}` };
}
export function invalidPolicyAction(message) {
    return {
        deny: true,
        status: "UNKNOWN",
        text: `${PRODUCT_NAME} blocked the command because the hook policy is invalid. ${message}`,
    };
}
export function malformedAction(policy, kind) {
    if (policy.mode !== "enforce") {
        if (kind === "json")
            return { deny: false, status: "UNKNOWN", text: `${PRODUCT_NAME} hook: could not parse stdin, allowing the command` };
        return { deny: false, status: "UNKNOWN", text: `${PRODUCT_NAME} hook: the command field was missing or not a string, allowing the command` };
    }
    const detail = kind === "json" ? "The payload is not valid JSON." : "The command field was missing or not a string.";
    return {
        deny: true,
        status: "UNKNOWN",
        text: `${PRODUCT_NAME} blocked the command because the hook payload could not be read and hook mode is enforce. ${detail} The command was not treated as safe.`,
    };
}
const NOT_ASSESSED = `This does not mean it is malicious: ${PRODUCT_NAME} cannot assess it, so it was not verified as safe.`;
const MAX_SHOWN_SEGMENT = 200;
/** The start of a command for a message; a pathological command can be megabytes long. */
function shownSegment(segment) {
    return segment.length > MAX_SHOWN_SEGMENT ? `${segment.slice(0, MAX_SHOWN_SEGMENT)}...` : segment;
}
export function uncoveredAction(policy, command) {
    const segment = shownSegment(command);
    if (policy.mode === "enforce") {
        return {
            deny: true,
            status: "NOT_COVERED",
            text: `${PRODUCT_NAME} blocked an install or clone because hook mode is enforce and the command could not be screened: ${segment}\n${NOT_ASSESSED}`,
        };
    }
    if (policy.mode === "advisory") {
        return {
            deny: false,
            ask: true,
            status: "NOT_COVERED",
            text: `${PRODUCT_NAME}: this install or clone could not be screened, so it needs your approval: ${segment}\n${NOT_ASSESSED} Approve only if you trust the source.`,
        };
    }
    return {
        deny: false,
        status: "NOT_COVERED",
        text: `${PRODUCT_NAME} audit: an install or clone could not be screened and ran unscanned: ${segment}`,
    };
}
export function failureAction(policy, target, message, timedOut) {
    if (policy.mode === "enforce") {
        const why = timedOut ? "timed out" : "failed";
        return {
            deny: true,
            status: "SCAN_FAILED",
            text: `${PRODUCT_NAME} blocked ${target} because the check ${why} and hook mode is enforce. ${message} The command was not treated as safe.\n${NOT_ASSESSED}`,
        };
    }
    return {
        deny: false,
        status: "SCAN_FAILED",
        text: `${PRODUCT_NAME} hook could not check ${target}: ${message}\nAllowing the command because the check did not finish. Re-run \`${PRODUCT_NAME}\` yourself if this should block.`,
    };
}
/**
 * What to do about a finished report. A package or address that was not checked could be anything, so the
 * command counts as not covered, whatever the checked ones look like. A block for high risk still wins.
 */
export function verdictAction(policy, report) {
    const effect = assessedAction(policy, report);
    const count = report.notChecked ?? 0;
    if (count === 0)
        return effect;
    const skipped = notCheckedText(count, report.target.kind);
    const withEffect = (text) => (effect.text ? `${effect.text}\n${text}` : text);
    if (effect.deny)
        return { ...effect, text: withEffect(`Also, ${skipped}.`) };
    if (policy.mode === "enforce") {
        return { ...effect, deny: true, status: "NOT_COVERED", text: `${PRODUCT_NAME} blocked ${report.target.label} because ${skipped} and hook mode is enforce. ${report.summary}\n${NOT_ASSESSED}` };
    }
    if (policy.mode === "advisory") {
        return { ...effect, ask: true, status: "NOT_COVERED", text: withEffect(`${PRODUCT_NAME}: ${skipped} in ${report.target.label}, so it needs your approval.\n${NOT_ASSESSED} Approve only if you trust the source.`) };
    }
    const status = effect.status === "HIGH_RISK" || effect.status === "WARN" ? effect.status : "NOT_COVERED";
    return { ...effect, status, text: withEffect(`${PRODUCT_NAME} audit: ${skipped} in ${report.target.label}.`) };
}
function assessedAction(policy, report) {
    const disposition = dispositionFromReport(report);
    if (disposition === "NOT_COVERED" || disposition === "SCAN_FAILED" || disposition === "UNKNOWN") {
        const status = disposition;
        if (policy.mode === "enforce") {
            return {
                deny: true,
                status,
                text: `${PRODUCT_NAME} blocked ${report.target.label} because the scan status is ${status} and hook mode is enforce. ${report.summary}\n${NOT_ASSESSED}`,
            };
        }
        if (policy.mode === "advisory" && status === "NOT_COVERED") {
            return {
                deny: false,
                ask: true,
                status,
                text: `${PRODUCT_NAME} could not assess ${report.target.label}, so it needs your approval. ${report.summary}\n${NOT_ASSESSED}`,
            };
        }
        return {
            deny: false,
            status,
            text: `${PRODUCT_NAME} warning: ${report.target.label} finished with scan status ${status}. Allowing the command because hook mode is advisory. ${report.summary}`,
        };
    }
    if (blocksDisposition(disposition, policy)) {
        const tier = disposition === "HIGH_RISK" ? "high-risk" : "suspicious";
        const threshold = disposition === "WARN" ? " The hook block threshold is suspicious." : "";
        return {
            deny: true,
            status: disposition,
            text: `${PRODUCT_NAME} blocked a ${tier} target (${report.risk}/100): ${report.target.label}\n${report.summary}${threshold}`,
            signals: report.signals,
        };
    }
    if (disposition === "HIGH_RISK") {
        return {
            deny: false,
            status: disposition,
            text: `${PRODUCT_NAME} audit: ${report.target.label} is high-risk (${report.risk}/100) and was not blocked because hook mode is audit. ${report.summary}`,
            signals: report.signals,
        };
    }
    if (disposition === "WARN") {
        return {
            deny: false,
            status: "WARN",
            text: `${PRODUCT_NAME} warning: ${report.target.label} is suspicious (${report.risk}/100). ${report.summary}`,
        };
    }
    return { deny: false, status: disposition, text: "" };
}
function pick(explicit, fromEnv, fallback) {
    const chosen = explicit !== undefined ? explicit : fromEnv;
    if (chosen === undefined)
        return fallback;
    return chosen.trim().toLowerCase();
}
function readExplicitDisposition(report) {
    const direct = parseDisposition(report.status) ?? parseDisposition(report.scanStatus);
    if (direct)
        return direct;
    const coverage = report.coverage;
    if (typeof coverage === "string")
        return parseDisposition(coverage);
    if (!coverage || typeof coverage !== "object")
        return undefined;
    const record = coverage;
    return parseDisposition(record.status) ?? parseDisposition(record.scanStatus) ?? parseDisposition(record.grade);
}
function parseDisposition(value) {
    if (typeof value !== "string")
        return undefined;
    const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, "_");
    return DISPOSITION_SET.has(normalized) ? normalized : undefined;
}
const SHELL_BINS = new Set(["bash", "sh", "zsh", "dash", "ash", "ksh"]);
/**
 * True when `text` runs an install or clone the extractor did not return.
 * Local project installs with no package argument (`npm install`, `npm ci`)
 * are not included. Past the depth limit the wrapper is treated as unscreened.
 */
function hidesInstall(text, depth, tryOthers = true) {
    if (depth > 3)
        return true;
    // Once per depth, so the two readings cannot call each other forever.
    if (tryOthers && otherReadings(text).some((reading) => hidesInstall(reading, depth, false)))
        return true;
    // A nested script can hold several commands: `bash -c 'ls && brew install x'`. Look at each one.
    const segments = shellSegments(normalizeShell(text));
    // Reading a here-document that never closes can make the text longer. Only a shorter part stays at this
    // depth, so this always ends.
    const inside = (part) => hidesInstall(part, part.length < text.length ? depth : depth + 1, tryOthers);
    if (segments.length > 1)
        return segments.some(inside) || downloadThenRun(segments).length > 0;
    const segment = segments[0] ?? "";
    const stages = pipeStages(segment);
    if (stages.length > 1 && stages.some(inside))
        return true;
    if (extractTargetsFromShell(segment).length > 0)
        return true;
    if (pipedInstallerMissed(segment, depth))
        return true;
    const words = stripWrappers(shellWords(segment));
    const body = shellEvalBody(words);
    if (body !== null) {
        if (hidesInstall(body, depth + 1) || substitutionDownloads(body, depth))
            return true;
        // Without quotes, `sh -c $(curl URL)` is split at the spaces, so look for its end in the whole command.
        return /`|\$\(/.test(body) && substitutionDownloads(segment, depth);
    }
    if (runsDownloadedProcessSubstitution(words, segment, depth))
        return true;
    if (dynamicInstallCommand(words))
        return true;
    if (inlineCodeInstalls(words, depth))
        return true;
    if (xargsInstall(words))
        return true;
    if (aliasHidesInstall(words, depth))
        return true;
    for (const inner of substitutionBodies(segment)) {
        if (hidesInstall(inner, depth + 1))
            return true;
    }
    for (const inner of parenBodies(segment)) {
        if (hidesInstall(inner, depth + 1))
            return true;
    }
    return directRemoteInstall(words);
}
/** `sh -c "$(curl -fsSL URL)"`: the shell runs whatever the download returns. */
function substitutionDownloads(body, depth) {
    return substitutionBodies(body).some((inner) => pipeStages(inner).some((stage) => stageDownloads(stage, depth + 1)));
}
/** `bash <(curl URL)`, `source <(wget -qO- URL)`, or `bash <(echo 'npm i x')`. */
function runsDownloadedProcessSubstitution(words, segment, depth) {
    if (!SCRIPT_RUNNERS.has(binBase(words[0] ?? "")))
        return false;
    return wrappedBodies(segment, "<(", ")").some((inner) => hidesInstall(inner, depth + 1) || pipeStages(inner).some((stage) => stageDownloads(stage, depth + 1) || feedsScript(stage, depth + 1) || producesOpaqueScript(stage)));
}
const INSTALL_VERBS = new Set(["install", "i", "add", "clone", "exec", "x", "dlx", "create", "init", "run"]);
/** `$(echo npm) install x` or `$PM add x`: the command itself is filled in at run time. */
function dynamicInstallCommand(words) {
    // shellWords splits "$(echo npm) install" into "$(echo", "npm)", "install", and options can
    // come before the verb, so look at every later word.
    return DYNAMIC_TEXT.test(words[0] ?? "") && words.slice(1).some((word) => INSTALL_VERBS.has(word.toLowerCase()));
}
const INLINE_CODE_FLAGS = {
    python: ["-c"],
    python3: ["-c"],
    node: ["-e", "--eval", "-p", "--print"],
    perl: ["-e", "-E"],
    ruby: ["-e"],
    php: ["-r"],
};
/** `python -c "os.system('pip install x')"`: an install inside a string of inline code. */
function inlineCodeInstalls(words, depth) {
    const base = binBase(words[0] ?? "");
    const flags = Object.hasOwn(INLINE_CODE_FLAGS, base) ? INLINE_CODE_FLAGS[base] : undefined;
    if (!flags)
        return false;
    let code;
    for (let i = 1; i < words.length; i += 1) {
        const word = words[i];
        if (flags.includes(word)) {
            code = words[i + 1];
            break;
        }
        const longFlag = flags.find((flag) => flag.startsWith("--") && word.startsWith(`${flag}=`));
        if (longFlag) {
            code = word.slice(longFlag.length + 1);
            break;
        }
        const shortFlag = flags.find((flag) => flag.length === 2 && flag.startsWith("-") && word.startsWith(flag) && word.length > 2);
        if (shortFlag) {
            code = word.slice(2);
            break;
        }
    }
    if (!code)
        return false;
    for (const match of code.matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)) {
        const literal = (match[1] ?? match[2] ?? match[3] ?? "").trim();
        if (literal && hidesInstall(literal, depth + 1))
            return true;
    }
    return false;
}
const XARGS_VALUE_OPTIONS = new Set(["-I", "-i", "-n", "-P", "-L", "-l", "-d", "-E", "-e", "-s", "-a", "--arg-file", "--delimiter", "--max-args", "--max-procs", "--replace"]);
/** `cat list | xargs npm install`: the packages come from stdin, so none can be screened. */
function xargsInstall(words) {
    if (binBase(words[0] ?? "") !== "xargs")
        return false;
    const inner = words.slice(1);
    skipOptions(inner, XARGS_VALUE_OPTIONS);
    if (inner.length === 0)
        return false;
    // With a stand-in package argument, would this be a remote install?
    return directRemoteInstall([...stripWrappers(inner), "placeholder-package"]);
}
const DOWNLOAD_WORDS = ["curl", "wget", "iwr", "irm"];
/** Commands whose output is not readable from the command line, such as decoded or reversed text. */
const OPAQUE_PRODUCERS = new Set(["base64", "base32", "xxd", "od", "openssl", "gzip", "gunzip", "zcat", "bzcat", "bunzip2", "xzcat", "unxz", "zstdcat", "uudecode", "rev", "tr", "sed", "awk", "perl", "python", "python3", "node", "ruby"]);
const PIPE_SHELLS = new Set(["sh", "bash", "zsh", "dash", "python", "python3", "node", "perl", "ruby", "pwsh", "powershell", "iex"]);
/**
 * A downloader piped into a shell or interpreter that the extractor did not
 * return. Quoted text is data, not a command: `echo "curl" |& bash` is not an
 * installer. A quoted command word is still a command, so
 * `"curl" https://x | bash` counts, and so does a download inside `$(...)` or
 * backticks. Text that a stage feeds to a later shell is script, so
 * `echo "curl https://x | bash" | bash` is screened as a command.
 */
function pipedInstallerMissed(segment, depth) {
    if (extractTargetsFromShell(segment).length > 0)
        return false;
    const stages = pipeStages(segment);
    for (let i = 1; i < stages.length; i += 1) {
        // `| (bash)`: a group reads the same stdin.
        const receiver = withoutGroup(stages[i]);
        if (!PIPE_SHELLS.has(commandBase(receiver)))
            continue;
        if (!runsStdin(receiver))
            continue;
        if (stages.slice(0, i).some((stage) => stageDownloads(stage, depth) || feedsScript(stage, depth) || producesOpaqueScript(stage)))
            return true;
    }
    return false;
}
/** `(bash)` without its parentheses. A loop, because a regex is quadratic on a long run of spaces. */
function withoutGroup(stage) {
    let start = 0;
    let end = stage.length;
    while (start < end && /[(\s]/.test(stage[start]))
        start += 1;
    while (end > start && /[)\s]/.test(stage[end - 1]))
        end -= 1;
    return stage.slice(start, end);
}
/**
 * True when the receiving shell or interpreter takes its program from stdin.
 * `python3 summarize.py`, `python3 -m json.tool` and `bash -c '...'` read their
 * code elsewhere, so piped data is only data. `sh`, `bash -s`, `python3 -` read stdin.
 */
function runsStdin(stage) {
    const words = stripWrappers(shellWords(stage));
    const base = binBase(words[0] ?? "");
    if (base === "iex")
        return true;
    const args = words.slice(1);
    for (let i = 0; i < args.length; i += 1) {
        const word = args[i];
        if (word === "-")
            return true;
        // Only shells read the program from stdin with -s; for python, ruby or perl -s is an unrelated flag.
        if (word === "-s" && SHELL_BINS.has(base))
            return true;
        // After --, the next word is the program file; with nothing after it, the program comes from stdin.
        if (word === "--")
            return i === args.length - 1;
        if (/^[0-9]*[<>]/.test(word)) {
            if (/^[0-9]*(?:>>?|<)$/.test(word))
                i += 1;
            continue;
        }
        // An option that takes a value (`python3 -W ignore`, `node -r mod`, `bash -o pipefail`): skip the value.
        if (optionTakesValue(base, word)) {
            i += 1;
            continue;
        }
        // Inline-code and module flags differ by interpreter: `bash -e` (errexit), `python3 -E` and
        // `perl -p` still run the program from stdin, while `bash -c`, `python3 -m` or `perl -E` do not.
        const codeFlags = CODE_FLAGS[interpreterFamily(base)];
        if (codeFlags ? codeFlags.includes(word) : ALL_CODE_FLAGS.includes(word))
            return false;
        if (/^-[A-Za-z]*c$/.test(word) && SHELL_BINS.has(base))
            return false;
        // `+o` style options exist only for shells; `python3 +summarize.py` names a script file.
        if (!word.startsWith("-") && !(word.startsWith("+") && SHELL_BINS.has(base)))
            return false;
    }
    return true;
}
const VALUE_OPTIONS = {
    python: ["-W", "-X", "-Q"],
    node: ["-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions", "--input-type", "--title"],
    ruby: ["-r", "-I", "-C", "-E", "--encoding"],
    perl: ["-I"],
    shell: ["-o", "+o", "-O", "+O"],
};
function interpreterFamily(base) {
    return /^python[0-9.]*$/.test(base) ? "python"
        : base === "node" || base === "nodejs" ? "node"
            : base === "ruby" ? "ruby"
                : base === "perl" ? "perl"
                    : base === "php" ? "php"
                        : base === "pwsh" || base === "powershell" ? "pwsh"
                            : SHELL_BINS.has(base) ? "shell" : "";
}
const CODE_FLAGS = {
    shell: ["-c"],
    python: ["-c", "-m"],
    node: ["-e", "-p", "--eval", "--print"],
    ruby: ["-e"],
    perl: ["-e", "-E"],
    php: ["-r"],
    pwsh: ["-Command", "-File", "-command", "-file", "-c"],
};
// For an interpreter with no table, any of these flags may name the program, as before.
const ALL_CODE_FLAGS = ["-c", "-e", "-E", "-m", "-r", "-p", "--eval", "--print", "-Command", "-File", "-command", "-file"];
function optionTakesValue(base, word) {
    const family = interpreterFamily(base);
    return VALUE_OPTIONS[family]?.includes(word) ?? false;
}
function commandBase(stage) {
    return binBase(stripWrappers(shellWords(stage))[0] ?? "");
}
function stageDownloads(stage, depth) {
    if (depth > 3)
        return true;
    if (DOWNLOAD_WORDS.includes(commandBase(stage)))
        return true;
    if (hasAnyWord(unquotedText(stage), DOWNLOAD_WORDS))
        return true;
    return substitutionBodies(stage).some((body) => pipeStages(body).some((inner) => stageDownloads(inner, depth + 1)));
}
/**
 * `echo <base64> | base64 -d | sh` or `printf '\\x6e\\x70\\x6d ...' | sh`: the script a shell
 * receives is decoded or generated, so the hook cannot read it.
 */
function producesOpaqueScript(stage) {
    const words = stripWrappers(shellWords(stage));
    const base = binBase(words[0] ?? "");
    if (OPAQUE_PRODUCERS.has(base))
        return true;
    if (base === "printf")
        return words.slice(1).some((word) => /\\[0-7xXuU]/.test(word));
    if (base === "echo")
        return words.slice(1).some((word) => /^-[a-zA-Z]*e/.test(word)) && /\\/.test(stage);
    return false;
}
/** The arguments of a stage piped into a shell are script for that shell. */
function feedsScript(stage, depth) {
    const args = stripWrappers(shellWords(stage)).slice(1);
    if (args.some((arg) => hidesInstall(arg, depth + 1)))
        return true;
    return args.length > 1 && hidesInstall(args.join(" "), depth + 1);
}
function hasAnyWord(input, words) {
    const lower = input.toLowerCase();
    return words.some((word) => wordAt(lower, word) >= 0);
}
/** The input with every quoted span, quotes included, replaced by spaces. */
function unquotedText(input) {
    let out = "";
    let quote = null;
    const matchSubstitution = substitutionMatcher(input);
    for (let i = 0; i < input.length; i += 1) {
        const char = input[i];
        if (quote) {
            // Inside double quotes a backslash escapes the next character (POSIX: " \\ $ ` and newline),
            // so an escaped quote does not end the string.
            if (quote === '"' && char === "\\" && i + 1 < input.length) {
                out += "  ";
                i += 1;
                continue;
            }
            if (quote === '"' && char === "$" && input[i + 1] === "(") {
                const end = matchSubstitution(i + 2);
                if (end >= 0) {
                    out += " ".repeat(end - i + 1);
                    i = end;
                }
                continue;
            }
            if (char === quote)
                quote = null;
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
function wordAt(input, word) {
    let from = 0;
    while (from < input.length) {
        const at = input.indexOf(word, from);
        if (at < 0)
            return -1;
        if (isWordAt(input, at, word))
            return at;
        from = at + word.length;
    }
    return -1;
}
function isWordAt(input, index, word) {
    if (!input.startsWith(word, index))
        return false;
    const before = index === 0 || !isWordChar(input[index - 1]);
    const end = index + word.length;
    return before && (end >= input.length || !isWordChar(input[end]));
}
function isWordChar(char) {
    const code = char.charCodeAt(0);
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}
export function shellEvalBody(words) {
    const base = binBase(words[0] ?? "");
    if (base === "eval") {
        const body = words.slice(1).join(" ").trim();
        return body || null;
    }
    if (base === "su" || base === "runuser" || base === "script") {
        // `su -c 'cmd'`, `script -qc 'cmd' /dev/null`: a short-option cluster ending in c takes the command.
        const flag = words.findIndex((word, i) => i > 0 && (word === "--command" || word.startsWith("--command=") || /^-[A-Za-z]*c$/.test(word)));
        if (flag < 0)
            return null;
        const word = words[flag];
        const body = word.startsWith("--command=") ? word.slice("--command=".length) : words[flag + 1];
        return body || null;
    }
    if (!SHELL_BINS.has(base))
        return null;
    const flag = words.findIndex((word, i) => i > 0 && /^-[A-Za-z]*c$/.test(word));
    if (flag < 0)
        return null;
    const next = words[flag + 1];
    const body = next === "--" ? words[flag + 2] : next;
    return body || null;
}
/** Commands an install could hide behind once it is renamed by an alias. */
const INSTALLER_BINS = new Set(["npm", "pnpm", "yarn", "bun", "npx", "pnpx", "bunx", "uvx", "pip", "pip3", "pipx", "uv", "poetry", "gem", "cargo", "go", "brew", "git", "gh", "curl", "wget", "apt", "apt-get", "yum", "dnf", "apk", "pacman", "conda", "composer", "dotnet", "deno", "docker", "podman", "mvn", "mvnw", "mvnd"]);
/** `alias ni='npm install'`: a later `ni lodash` would install something the hook never sees by name. */
function aliasHidesInstall(words, depth) {
    if (binBase(words[0] ?? "") !== "alias")
        return false;
    for (const word of words.slice(1)) {
        const eq = word.indexOf("=");
        if (eq <= 0)
            continue;
        const value = word.slice(eq + 1).trim();
        if (!value)
            continue;
        if (hidesInstall(value, depth + 1))
            return true;
        const inner = stripWrappers(shellWords(value));
        if (INSTALLER_BINS.has(binBase(inner[0] ?? "")))
            return true;
    }
    return false;
}
function substitutionBodies(segment) {
    return [...wrappedBodies(segment, "$(", ")"), ...wrappedBodies(segment, "`", "`")];
}
/** Top-level `(...)` groups, excluding `$(...)`, which substitutionBodies owns. */
function parenBodies(input) {
    const bodies = [];
    let quote = null;
    let depth = 0;
    let start = -1;
    const matchSubstitution = substitutionMatcher(input);
    for (let i = 0; i < input.length; i += 1) {
        const char = input[i];
        if (quote) {
            // Inside double quotes a backslash escapes the next character (POSIX: " \\ $ ` and newline),
            // so an escaped quote does not end the string.
            if (quote === '"' && char === "\\" && i + 1 < input.length) {
                i += 1;
                continue;
            }
            if (quote === '"' && char === "$" && input[i + 1] === "(") {
                const end = matchSubstitution(i + 2);
                if (end >= 0) {
                    i = end;
                }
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
        if (char === "(" && depth === 0 && input[i - 1] === "$")
            continue;
        if (char === "(") {
            if (depth === 0)
                start = i + 1;
            depth += 1;
            continue;
        }
        if (char === ")" && depth > 0) {
            depth -= 1;
            if (depth === 0 && start >= 0) {
                const body = input.slice(start, i).trim();
                if (body)
                    bodies.push(body);
                start = -1;
            }
        }
    }
    return bodies;
}
/** Linear scan. A quantified match of `$(...)` is polynomial on a long run of `$(`. */
function wrappedBodies(input, open, close) {
    if (open === "$(")
        return activeSubstitutionBodies(input);
    if (open === "`" && close === "`")
        return activeBacktickBodies(input);
    const bodies = [];
    let from = 0;
    while (from < input.length) {
        const start = input.indexOf(open, from);
        if (start < 0)
            break;
        const bodyStart = start + open.length;
        const end = input.indexOf(close, bodyStart);
        if (end < 0)
            break;
        const body = input.slice(bodyStart, end);
        if (body.trim())
            bodies.push(body);
        from = end + close.length;
    }
    return bodies;
}
/**
 * Bodies of `$(...)` that the shell runs: unquoted or inside double quotes, not inside single
 * quotes. Each body is matched with its own quoting, so a quoted `)` does not end it. Once one
 * opener has no matching `)` the rest fall back to the next `)`, so unclosed openers cost one
 * scan in total rather than one each.
 */
function activeSubstitutionBodies(input) {
    const bodies = [];
    // Track both quote kinds: an apostrophe inside double quotes is literal and must not hide a
    // later `$(` that the shell runs.
    let quote = null;
    const matchSubstitution = substitutionMatcher(input);
    for (let i = 0; i < input.length; i += 1) {
        const char = input[i];
        if (quote === "'") {
            if (char === "'")
                quote = null;
            continue;
        }
        if (char === "\\") {
            i += 1;
            continue;
        }
        if (quote === '"' && char === '"') {
            quote = null;
            continue;
        }
        if (quote === null && (char === "'" || char === '"')) {
            quote = char;
            continue;
        }
        if (char !== "$" || input[i + 1] !== "(")
            continue;
        const bodyStart = i + 2;
        let end = matchSubstitution(bodyStart);
        if (end < 0)
            end = input.indexOf(")", bodyStart);
        if (end < 0)
            break;
        const body = input.slice(bodyStart, end);
        if (body.trim())
            bodies.push(body);
        i = end;
    }
    return bodies;
}
/** POSIX backtick bodies unescape `\``, `\$`, and `\\` before the inner command runs. */
function unescapeBacktickBody(body) {
    let out = "";
    for (let i = 0; i < body.length; i += 1) {
        const char = body[i];
        if (char === "\\" && i + 1 < body.length) {
            const next = body[i + 1];
            if (next === "`" || next === "$" || next === "\\") {
                out += next;
                i += 1;
                continue;
            }
        }
        out += char;
    }
    return out;
}
/**
 * Bodies of backtick command substitutions that the shell runs: unquoted or inside
 * double quotes, not inside single quotes. Nested substitutions such as
 * `` echo `echo \`npm install x\`` `` are unescaped and collected recursively.
 */
function activeBacktickBodies(input) {
    const bodies = [];
    collectActiveBacktickBodies(input, bodies, 0);
    return bodies;
}
function collectActiveBacktickBodies(input, bodies, depth) {
    if (depth > 3) {
        if (input.includes("`") && input.trim())
            bodies.push(input);
        return;
    }
    let quote = null;
    for (let i = 0; i < input.length; i += 1) {
        const char = input[i];
        if (quote === "'") {
            if (char === "'")
                quote = null;
            continue;
        }
        if (char === "\\" && i + 1 < input.length) {
            i += 1;
            continue;
        }
        if (quote === '"' && char === '"') {
            quote = null;
            continue;
        }
        if (quote === null && (char === "'" || char === '"')) {
            quote = char;
            continue;
        }
        if (char !== "`")
            continue;
        const bodyStart = i + 1;
        let end = -1;
        for (let j = bodyStart; j < input.length; j += 1) {
            if (input[j] === "\\" && j + 1 < input.length) {
                j += 1;
                continue;
            }
            if (input[j] === "`") {
                end = j;
                break;
            }
        }
        if (end < 0)
            break;
        const body = unescapeBacktickBody(input.slice(bodyStart, end));
        if (body.trim()) {
            bodies.push(body);
            collectActiveBacktickBodies(body, bodies, depth + 1);
        }
        i = end;
    }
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
/** `docker` and `podman` global options that take the next word as their value. */
const CONTAINER_VALUE_OPTIONS = new Set(["--context", "-c", "--host", "-H", "--config", "--log-level", "-l", "--tlscacert", "--tlscert", "--tlskey", "--connection", "--url", "--identity", "--root", "--runroot", "--storage-driver", "--storage-opt", "--runtime", "--runtime-flag", "--cgroup-manager", "--conmon", "--events-backend", "--hooks-dir", "--imagestore", "--module", "--network-cmd-path", "--network-config-dir", "--network-backend", "--cni-config-dir", "--db-backend", "--volumepath", "--registries-conf", "--signature-policy", "--out", "--ssh", "--tmpdir"]);
/** `docker` and `podman` global options known to take no value. Any other option without `=` is ambiguous. */
const CONTAINER_FLAG_OPTIONS = new Set(["-D", "--debug", "--tls", "--tlsverify", "-v", "--version", "-h", "--help", "--remote", "-r", "--syslog", "--transient-store", "--noout", "--log-driver-debug"]);
/** Container subcommands that fetch or build an image or plugin. */
const CONTAINER_FETCH_SUBS = new Set(["pull", "run", "create", "build", "image pull", "image build", "container run", "container create", "plugin install", "service create", "buildx build", "buildx bake", "buildx create"]);
/** Compose subcommands that fetch or build images even without a positional service argument. */
const COMPOSE_FETCH_SUBS = new Set(["up", "build", "pull", "run", "create"]);
const COMPOSE_VALUE_OPTIONS = new Set(["-f", "--file", "-p", "--project-name", "--env-file", "--profile", "--project-directory", "--ansi", "--progress", "--parallel"]);
function composeFetches(rest) {
    const { sub } = invocationAfterOptions(rest, COMPOSE_VALUE_OPTIONS);
    return sub !== undefined && COMPOSE_FETCH_SUBS.has(sub);
}
/**
 * Every subcommand an argument list could mean. A global option this file does not know may or may not
 * take a value, so both readings are tried: `podman --new-opt /tmp pull nginx` must not read `/tmp` as
 * the subcommand and let the pull through. The first result reads unknown options as flags.
 */
function possibleInvocations(rest, valueOptions, flagOptions, start = 0) {
    // Every position a subcommand could start at, explored once each, so the work is linear in the
    // number of words and no reading is dropped however many unknown options come first.
    const results = [];
    const seen = new Set();
    const pending = [start];
    while (pending.length > 0) {
        const index = pending.pop();
        if (seen.has(index))
            continue;
        seen.add(index);
        if (index >= rest.length) {
            results.push({ after: index });
            continue;
        }
        const word = rest[index];
        if (word === "--") {
            results.push({ sub: rest[index + 1], after: index + 2 });
            continue;
        }
        if (!word.startsWith("-")) {
            results.push({ sub: word, after: index + 1 });
            continue;
        }
        const name = word.split("=")[0] ?? word;
        if (word.includes("=") || flagOptions.has(name))
            pending.push(index + 1);
        else if (valueOptions.has(name))
            pending.push(index + 2);
        // Unknown option: it may or may not take the next word as its value. Try both readings.
        else
            pending.push(index + 2, index + 1);
    }
    return results;
}
function containerInvocations(rest, start = 0) {
    return possibleInvocations(rest, CONTAINER_VALUE_OPTIONS, CONTAINER_FLAG_OPTIONS, start);
}
/** pip global options that take the next word as their value, and those known to take none. */
const PIP_VALUE_OPTIONS = new Set(["--python", "--log", "--keyring-provider", "--proxy", "--retries", "--timeout", "--exists-action", "--trusted-host", "--cert", "--client-cert", "--cache-dir", "--use-feature", "--use-deprecated", "--resume-retries"]);
const PIP_FLAG_OPTIONS = new Set(["-h", "--help", "--debug", "--isolated", "--require-virtualenv", "-v", "-vv", "-vvv", "--verbose", "-V", "--version", "-q", "-qq", "-qqq", "--quiet", "--no-input", "--no-cache-dir", "--disable-pip-version-check", "--no-color"]);
const UV_VALUE_OPTIONS = new Set(["--cache-dir", "--config-file", "--directory", "--project", "--python", "-p", "--color", "--allow-insecure-host"]);
const UV_FLAG_OPTIONS = new Set(["-q", "-qq", "--quiet", "-v", "-vv", "--verbose", "-n", "--no-cache", "--offline", "--no-config", "--no-progress", "--native-tls", "--system-certs", "--managed-python", "--no-managed-python", "--no-python-downloads", "-h", "--help", "-V", "--version"]);
/** Words after `install` in `pip install`, `python -m pip install` or `uv pip install`, with options allowed before each verb. Null for anything else. */
export function pipInstallArgs(base, rest) {
    let words = null;
    if (/^pip[0-9.]*$/.test(base))
        words = rest;
    else if (/^python[0-9.]*$/.test(base))
        words = pythonPipWords(rest);
    else if (base === "uv") {
        const uv = possibleInvocations(rest, UV_VALUE_OPTIONS, UV_FLAG_OPTIONS).find(({ sub }) => sub === "pip");
        words = uv ? rest.slice(uv.after) : null;
    }
    if (!words)
        return null;
    const install = possibleInvocations(words, PIP_VALUE_OPTIONS, PIP_FLAG_OPTIONS).find(({ sub }) => sub === "install");
    return install ? words.slice(install.after) : null;
}
/** Words after `-m pip`. Interpreter options can come first, also joined to `-m` as in `-Im`. */
function pythonPipWords(rest) {
    for (let i = 0; i < rest.length; i += 1) {
        const word = rest[i];
        if (/^-[A-Za-z]*mpip$/.test(word))
            return rest.slice(i + 1);
        if (/^-[A-Za-z]*m$/.test(word))
            return rest[i + 1] === "pip" ? rest.slice(i + 2) : null;
        // A script, `-c code` or stdin: later words belong to that program.
        if (!word.startsWith("-") || word === "-" || word === "--" || /^-[A-Za-z]*c/.test(word))
            return null;
        if (word === "-W" || word === "-X" || word === "--check-hash-based-pycs")
            i += 1;
    }
    return null;
}
/** Maven options that take the next word as their value. */
const MAVEN_VALUE_OPTIONS = new Set(["-f", "--file", "-s", "--settings", "-gs", "--global-settings", "-t", "--toolchains", "-gt", "--global-toolchains", "-l", "--log-file", "-pl", "--projects", "-rf", "--resume-from", "-P", "--activate-profiles", "-T", "--threads", "-b", "--builder", "-D", "--define"]);
/** The words of a Maven command line that are goals or phases, not options or option values. */
function mavenGoals(rest) {
    const goals = [];
    for (let i = 0; i < rest.length; i += 1) {
        const word = rest[i];
        if (word.startsWith("-")) {
            if (MAVEN_VALUE_OPTIONS.has(word))
                i += 1;
            continue;
        }
        goals.push(word);
    }
    return goals;
}
/** Git subcommand after global options. `git log --grep clone` is `log`, not `clone`. */
function gitInvocation(rest) {
    return invocationAfterOptions(rest, GIT_VALUE_OPTIONS);
}
/** Verbs after which npm, pnpm, yarn or bun can fetch a package. */
const PM_FETCH_VERBS = new Set(["install", "i", "add", "ci", "dlx", "exec", "x", "create", "init", "global"]);
/**
 * npm, pnpm, yarn, and bun accept options before `install` or `add`. An option
 * the hook does not know may take the next word as its value. When the plain
 * reading is not one of `verbs` but another reading is, that one wins.
 */
export function pmInvocation(base, rest, verbs = PM_FETCH_VERBS) {
    const options = new Set([...PM_VALUE_OPTIONS, ...NPX_VALUE_OPTIONS]);
    // `-w` takes a workspace name in npm. In pnpm and yarn it is a flag.
    if (base !== "npm")
        options.delete("-w");
    const plain = invocationAfterOptions(rest, options);
    const found = verbs.has(plain.sub ?? "")
        ? plain
        : possibleInvocations(rest, options, NPX_FLAG_OPTIONS).find(({ sub }) => verbs.has(sub ?? "")) ?? plain;
    return { sub: found.sub, args: rest.slice(found.after) };
}
function invocationAfterOptions(rest, valueOptions) {
    let index = 0;
    while (index < rest.length) {
        const word = rest[index];
        if (word === "--")
            return { sub: rest[index + 1], after: index + 2 };
        if (!word.startsWith("-"))
            return { sub: word, after: index + 1 };
        const name = word.split("=")[0] ?? word;
        index += 1;
        if (!word.includes("=") && valueOptions.has(name))
            index += 1;
    }
    return { after: index };
}
function directRemoteInstall(words) {
    const base = binBase(words[0] ?? "");
    const rest = words.slice(1);
    if (!base)
        return false;
    if (base === "git") {
        const git = gitInvocation(rest);
        if (git.sub === "clone")
            return true;
        return git.sub === "submodule" && rest[git.after] === "add";
    }
    if (base === "gh")
        return rest[0] === "repo" && rest[1] === "clone";
    if (base === "npm" || base === "pnpm" || base === "yarn" || base === "bun") {
        const pm = pmInvocation(base, rest);
        if (pm.sub === "dlx" && (base === "pnpm" || base === "yarn"))
            return packageArgs(pm.args).length > 0;
        if (!pm.sub || !["install", "i", "add"].includes(pm.sub))
            return unsupportedManagerInstall(base, rest);
        return packageArgs(pm.args).length > 0;
    }
    if (base === "npx" || base === "pnpx" || base === "bunx" || base === "uvx") {
        // `npx -c '<command>'` / `--call` runs a shell command the hook does not screen.
        if (base === "npx" || base === "pnpx") {
            if (npxUnscreened(rest))
                return true;
            const options = npxOptions(rest);
            if (options.packages.some((spec) => spec !== PRODUCT_NAME))
                return true;
            return options.commandAt !== undefined && remotePackages(rest.slice(options.commandAt)).length > 0;
        }
        return remotePackages(rest).length > 0;
    }
    const pipArgs = pipInstallArgs(base, rest);
    if (pipArgs)
        return packageArgs(pipArgs).length > 0;
    if (base === "pipx") {
        if (rest[0] === "install")
            return packageArgs(rest.slice(1)).length > 0;
        if (rest[0] === "run")
            return remotePackages(rest.slice(1)).length > 0;
        return false;
    }
    if (base === "uv") {
        if (rest[0] === "add")
            return packageArgs(rest.slice(1)).length > 0;
        return false;
    }
    if (base === "poetry" || base === "gem" || base === "cargo" || base === "brew") {
        if (rest[0] !== "install" && rest[0] !== "add")
            return false;
        return packageArgs(rest.slice(1)).length > 0;
    }
    if (base === "go" && rest[0] === "install")
        return packageArgs(rest.slice(1)).length > 0;
    return unsupportedManagerInstall(base, rest);
}
/**
 * Installs through package managers and forms LinkVet does not screen. They
 * are reported as NOT_COVERED, so enforce mode blocks them instead of letting
 * them through as if they had been checked.
 */
function unsupportedManagerInstall(base, rest) {
    const args = (from) => rest.slice(from).filter((word) => !word.startsWith("-")).length > 0;
    const verb = rest[0];
    // `apt-get -y install x`: options can come before the verb.
    const hasVerb = (verbs) => {
        const at = rest.findIndex((word) => verbs.includes(word));
        return at >= 0 && args(at + 1);
    };
    switch (base) {
        case "npm":
        case "pnpm":
        case "yarn":
        case "bun": {
            const pm = pmInvocation(base, rest);
            if (["exec", "x", "create", "init"].includes(pm.sub ?? ""))
                return packageArgs(pm.args).length > 0;
            if (base === "yarn" && pm.sub === "global" && pm.args[0] === "add")
                return packageArgs(pm.args.slice(1)).length > 0;
            return false;
        }
        case "deno":
            return ["run", "install", "add", "x"].includes(verb ?? "") && rest.slice(1).some((word) => /^(?:npm:|jsr:|https?:\/\/)/i.test(word));
        case "apt":
        case "apt-get":
        case "aptitude":
        case "yum":
        case "dnf":
        case "zypper":
        case "port":
        case "snap":
        case "flatpak":
        case "choco":
        case "winget":
        case "scoop":
        case "nuget":
        case "conda":
        case "mamba":
        case "micromamba":
            return hasVerb(["install", "in"]);
        case "apk":
            return hasVerb(["add"]);
        case "pacman":
        case "yay":
        case "paru":
            return /^-S[a-z]*$/.test(verb ?? "") && args(1);
        case "composer":
            if (hasVerb(["require"]))
                return true;
            return verb === "global" && rest[1] === "require" && args(2);
        case "docker":
        case "podman": {
            // `docker --context x pull nginx`, `docker build .`, `docker buildx build .`,
            // `docker compose up`, `docker image pull|build`, `docker container run|create`,
            // `docker plugin install vendor/plugin`, `docker service create nginx`.
            return containerInvocations(rest).some((first) => {
                if (first.sub === "compose")
                    return composeFetches(rest.slice(first.after));
                if (first.sub === "buildx") {
                    return containerInvocations(rest, first.after).some((inner) => {
                        const key = `${first.sub} ${inner.sub}`;
                        if (key === "buildx bake")
                            return true;
                        return CONTAINER_FETCH_SUBS.has(key) && args(inner.after);
                    });
                }
                if (first.sub === "image" || first.sub === "container" || first.sub === "plugin" || first.sub === "service") {
                    return containerInvocations(rest, first.after).some((inner) => CONTAINER_FETCH_SUBS.has(`${first.sub} ${inner.sub}`) && args(inner.after));
                }
                return CONTAINER_FETCH_SUBS.has(first.sub ?? "") && args(first.after);
            });
        }
        case "docker-compose":
        case "podman-compose":
            return composeFetches(rest);
        case "mvn":
        case "mvnw":
        case "mvnd":
            // `mvn dependency:get -Dartifact=...` resolves an artifact from a remote repository. `copy` and
            // `unpack` do the same for the artifact named in -Dartifact. `resolve` and `copy-dependencies`
            // read the project's own pom, like a bare `npm install`, and are not matched. A goal may carry an
            // execution id: `dependency:get@fetch`, and the plugin prefix can carry a version: `dependency:3.6.0:get`.
            // Options and their values (`-Dartifact=org:dependency:get`, `-f dependency:get`) are not goals.
            // An execution id may hold any character, even a quoted space: `'dependency:get@fetch one'`.
            return mavenGoals(rest).some((word) => /(?:^|:)dependency(?::[\w.-]+)?:(?:get|copy|unpack)(?:@.+)?$|maven-dependency-plugin(?::[\w.-]+)?:(?:get|copy|unpack)(?:@.+)?$/s.test(word));
        case "dotnet":
            return (verb === "add" && rest.includes("package") && args(rest.indexOf("package") + 1)) || (verb === "tool" && rest[1] === "install" && args(2));
        default:
            return false;
    }
}
function remotePackages(words) {
    return packageArgs(words).filter((spec) => spec !== PRODUCT_NAME && spec !== "-y" && spec !== "--yes");
}
/** Wrapper options that take the next word as their value, such as `sudo -u root`. */
const WRAPPER_VALUE_OPTIONS = {
    sudo: new Set(["-u", "--user", "-g", "--group", "-C", "--close-from", "-D", "--chdir", "-h", "--host", "-p", "--prompt", "-r", "--role", "-t", "--type", "-T", "--command-timeout", "-U", "--other-user"]),
    time: new Set(["-f", "--format", "-o", "--output"]),
    nice: new Set(["-n", "--adjustment"]),
};
const ENV_VALUE_OPTIONS = new Set(["-u", "--unset", "-C", "--chdir"]);
/** The command string of `env -S` / `--split-string`, which env splits into words and runs. */
function envSplitString(option, rest) {
    if (option.startsWith("--")) {
        const eq = option.indexOf("=");
        const name = option.slice(2, eq < 0 ? undefined : eq);
        // GNU getopt accepts any unambiguous prefix; only --split-string starts with "s".
        if (name.length === 0 || !"split-string".startsWith(name))
            return null;
        return eq < 0 ? rest.shift() ?? "" : option.slice(eq + 1);
    }
    if (/^-[^-]*S/.test(option))
        return option.slice(option.indexOf("S") + 1) || (rest.shift() ?? "");
    return null;
}
/** `env -u NAME`, `--unset NAME`, `-C DIR`, `--chdir DIR`, including GNU long-option prefixes such as `--un`. */
function envTakesValue(option) {
    if (ENV_VALUE_OPTIONS.has(option))
        return true;
    if (!option.startsWith("--") || option.includes("=") || option.length < 3)
        return false;
    const name = option.slice(2);
    return "unset".startsWith(name) || "chdir".startsWith(name);
}
/** `folders` collects the values of the options in `folderOptions`. */
function skipOptions(words, valueOptions, folders = [], folderOptions = []) {
    while (words[0]?.startsWith("-")) {
        const option = words.shift();
        if (option === "--")
            return;
        const long = folderOptions.find((name) => option.startsWith(`${name}=`));
        if (long)
            folders.push(option.slice(long.length + 1));
        const value = valueOptions?.has(option) || folderOptions.includes(option) ? words.shift() : undefined;
        if (value !== undefined && folderOptions.includes(option))
            folders.push(value);
    }
}
/** Shell syntax that only groups or introduces the real command: `{ cmd; }`, `f() { cmd; }`, `if x; then cmd`. */
const GROUPING_WORDS = new Set(["{", "}", "(", ")", "!", "then", "do", "else", "elif", "exec", "builtin"]);
const TIMEOUT_VALUE_OPTIONS = new Set(["-k", "--kill-after", "-s", "--signal"]);
const DOAS_VALUE_OPTIONS = new Set(["-u", "-C"]);
const IONICE_VALUE_OPTIONS = new Set(["-c", "--class", "-n", "--classdata", "-p", "--pid", "-P", "--pgid", "-u", "--uid"]);
const STDBUF_VALUE_OPTIONS = new Set(["-i", "-o", "-e"]);
/** The command behind `sudo`, `env` and similar. `folders` collects the folders they run it in, in order. */
export function stripWrappers(words, folders = []) {
    const out = [...words];
    for (let guard = 0; guard < 12 && out.length > 0; guard += 1) {
        const first = out[0] ?? "";
        if (GROUPING_WORDS.has(first)) {
            out.shift();
            if (first === "exec")
                skipOptions(out, new Set(["-a"]));
            continue;
        }
        // `f() {` or `function f {`: the body that follows is what runs.
        if (/^[A-Za-z_][\w.-]*\(\)$/.test(first)) {
            out.shift();
            continue;
        }
        if (first === "function" && out.length > 1) {
            out.splice(0, 2);
            if (out[0] === "()")
                out.shift();
            continue;
        }
        const base = binBase(first);
        if (base === "doas" || base === "ionice" || base === "stdbuf") {
            out.shift();
            skipOptions(out, base === "doas" ? DOAS_VALUE_OPTIONS : base === "ionice" ? IONICE_VALUE_OPTIONS : STDBUF_VALUE_OPTIONS);
            continue;
        }
        if (base === "timeout") {
            out.shift();
            skipOptions(out, TIMEOUT_VALUE_OPTIONS);
            if (out[0] && /^[0-9.]+[smhd]?$/.test(out[0]))
                out.shift();
            continue;
        }
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(out[0] ?? "")) {
            out.shift();
            continue;
        }
        if (base === "sudo" || base === "command" || base === "time" || base === "nohup" || base === "nice") {
            out.shift();
            skipOptions(out, WRAPPER_VALUE_OPTIONS[base], folders, base === "sudo" ? ["-D", "--chdir"] : []);
            continue;
        }
        if (base === "env") {
            out.shift();
            let options = true;
            while (out[0] && ((options && out[0].startsWith("-")) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(out[0]))) {
                const option = out.shift();
                if (option === "--") {
                    options = false;
                    continue;
                }
                if (!options)
                    continue;
                const split = envSplitString(option, out);
                if (split !== null) {
                    out.unshift(...shellWords(split));
                    continue;
                }
                const joined = /^(?:--chdir=|-C)(.+)$/.exec(option)?.[1];
                if (joined !== undefined)
                    folders.push(joined);
                const value = envTakesValue(option) ? out.shift() : undefined;
                if (value !== undefined && (option === "-C" || option === "--chdir"))
                    folders.push(value);
            }
            continue;
        }
        break;
    }
    return out;
}
export function binBase(word) {
    const file = word.split(/[/\\]/).pop() ?? word;
    return file.replace(/\.(?:cmd|exe|bat)$/i, "").toLowerCase();
}
