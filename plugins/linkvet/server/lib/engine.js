import { PRODUCT_NAME } from "./brand.js";
import { inspectGithub } from "./checks/github.js";
import { inspectNpm } from "./checks/npm.js";
import { inspectPypi } from "./checks/pypi.js";
import { lookupSocial } from "./checks/social.js";
import { inspectUrl } from "./checks/url.js";
import { defaultDeps } from "./deps.js";
import { CheckError } from "./errors.js";
import { lookupIntel } from "./intel.js";
import { maybeSummarize } from "./llm.js";
import { githubSpecToUrl, parseTarget, splitNpmSpec, splitPySpec } from "./parse.js";
import { applyRules, loadRules, normalizeContext } from "./rules.js";
import { deterministicSummary, scoreEvidence, verdictLabel } from "./score.js";
import { BASE_LIMITATIONS, notCheckedText, redact, unique } from "./text.js";
import { SCHEMA_VERSION } from "./types.js";
import { VERSION } from "./version.js";
const MAX_SPECS = 8;
const MAX_LINKS = 3;
/** Packages or addresses that were not checked and are named in the report. */
const MAX_SHOWN_SKIPPED = 5;
export async function checkLink(input, overrides = {}, options = {}) {
    const deps = defaultDeps(overrides);
    const rules = options.rules ?? loadRules(deps.rulesDir);
    const report = await inspect(input, deps, rules, 0);
    return applySummary(report, deps);
}
async function applySummary(report, deps) {
    const llm = await maybeSummarize(report, deps);
    if (!llm)
        return report;
    const failed = llm.text === report.summary;
    return {
        ...report,
        // The fallback text already has the count. A model may leave it out.
        summary: !failed && report.notChecked ? `${llm.text} ${notCheckedText(report.notChecked, report.target.kind)}.` : llm.text,
        summarySource: failed ? "deterministic" : "llm",
        notes: unique([...report.notes, llm.note]),
    };
}
async function inspect(input, deps, rules, depth) {
    const parsed = parseTarget(input);
    const report = await inspectTarget(input, parsed.target, deps, rules, depth);
    if (parsed.preamble.length === 0)
        return report;
    return rescore(report, [...report.evidence, ...parsed.preamble], report.notes, report.limitations);
}
async function inspectTarget(input, target, deps, rules, depth) {
    switch (target.kind) {
        case "github":
            return finalize(input, await inspectGithub(target, deps), rules, deps, true);
        case "url":
            return finalize(input, await inspectUrl(target.url, deps), rules, deps, true);
        case "npm":
            return inspectNpmSpecs(input, target.specs, deps, rules, depth);
        case "pypi":
            return inspectPypiSpecs(input, target.specs, deps, rules);
        case "install":
            return inspectInstall(input, target.command, target.urls, deps, rules, depth);
        case "social":
            return inspectSocial(input, target.url, target.network, deps, rules, depth);
        default:
            throw new CheckError("Unsupported target.", 2, "usage");
    }
}
async function inspectNpmSpecs(input, specs, deps, rules, depth) {
    const all = unique(specs);
    const chosen = all.slice(0, MAX_SPECS);
    const skipped = all.slice(MAX_SPECS);
    const reports = [];
    for (const spec of chosen) {
        const githubUrl = githubSpecToUrl(spec);
        if (githubUrl) {
            reports.push(await inspect(githubUrl, deps, rules, depth + 1));
            continue;
        }
        const { name, version } = splitNpmSpec(spec);
        reports.push(await finalize(spec, await inspectNpm(name, version, deps), rules, deps, false));
    }
    if (reports.length === 1)
        return { ...reports[0], input };
    const notes = skippedNotes(skipped.map(shownSpec), "npm", all.length, MAX_SPECS);
    return withNotChecked(mergeReports(input, reports, { kind: "npm", label: chosen.join(", ") }, [], notes, []), skipped.length);
}
async function inspectPypiSpecs(input, specs, deps, rules) {
    const all = unique(specs);
    const chosen = all.slice(0, MAX_SPECS);
    const skipped = all.slice(MAX_SPECS);
    const reports = [];
    for (const spec of chosen) {
        const { name } = splitPySpec(spec);
        reports.push(await finalize(spec, await inspectPypi(name, deps), rules, deps, false));
    }
    if (reports.length === 1)
        return { ...reports[0], input };
    const notes = skippedNotes(skipped.map(shownSpec), "pypi", all.length, MAX_SPECS);
    return withNotChecked(mergeReports(input, reports, { kind: "pypi", label: chosen.join(", ") }, [], notes, []), skipped.length);
}
async function inspectInstall(input, command, urls, deps, rules, depth) {
    const pipe = {
        id: "install.curl-pipe",
        level: "risk",
        title: "Remote script is piped into a shell",
        detail: `The command downloads a script and pipes it to a shell. ${PRODUCT_NAME} fetched the text and did not run it.`,
        url: urls[0],
        weight: 30,
        source: "builtin",
    };
    if (urls.length === 0) {
        const partial = {
            target: { kind: "install", label: "piped installer", url: undefined },
            evidence: [{
                    id: "install.unparsed-pipe",
                    level: "risk",
                    title: "Piped installer had no URL",
                    detail: "The command pipes a download into a shell, but no http(s) URL could be parsed from it.",
                    weight: 35,
                    source: "builtin",
                }],
            notes: [],
            limitations: ["The installer text was not fetched because no URL was found."],
            context: { kind: "install", facts: {}, texts: { description: command.slice(0, 2000) } },
        };
        return finalize(input, partial, rules, deps, false);
    }
    const all = unique(urls);
    // An address that cannot be read must not stop the check of the others.
    const readable = all.filter((url) => URL.canParse(url));
    const chosen = readable.length > 0 ? readable.slice(0, MAX_LINKS) : all.slice(0, 1);
    const skipped = all.filter((url) => !chosen.includes(url));
    const reports = [];
    for (const url of chosen)
        reports.push(await inspect(url, deps, rules, depth + 1));
    const notes = skippedNotes(skipped.map(shownAddress), "install", all.length, readable.length > MAX_LINKS ? MAX_LINKS : undefined);
    const merged = mergeReports(input, reports, { kind: "install", label: "piped installer", url: urls[0] }, [pipe], notes, [
        "The script was downloaded as text for static checks. It was not passed to a shell.",
    ]);
    return withNotChecked(merged, skipped.length);
}
async function inspectSocial(input, url, network, deps, rules, depth) {
    const metadata = await lookupSocial(url, deps);
    const partial = {
        target: { kind: "social", label: `${network} video`, url },
        evidence: [
            {
                id: "social.metadata",
                level: "info",
                title: `${metadata.provider} public metadata`,
                detail: metadata.title
                    ? `Title: ${metadata.title}${metadata.authorName ? ` — ${metadata.authorName}` : ""}.`
                    : "No public title was available.",
                url: metadata.authorUrl ?? url,
                source: "builtin",
            },
        ],
        notes: metadata.notes,
        limitations: metadata.limitations,
        context: {
            kind: "social",
            facts: { linkCount: metadata.childLinks.length },
            primaryUrl: url,
            texts: {
                description: [metadata.title, metadata.caption, metadata.authorName].filter(Boolean).join("\n"),
                pageText: [metadata.title, metadata.caption].filter(Boolean).join("\n"),
            },
        },
    };
    const own = await finalize(input, partial, rules, deps, true);
    if (depth >= 1 || metadata.childLinks.length === 0)
        return own;
    const children = [];
    for (const link of metadata.childLinks.slice(0, MAX_LINKS)) {
        try {
            children.push(await inspect(link, deps, rules, depth + 1));
        }
        catch (err) {
            if (err instanceof CheckError) {
                own.notes.push(`${link}: ${err.message}`);
                continue;
            }
            throw err;
        }
    }
    if (children.length === 0)
        return own;
    return mergeReports(input, [own, ...children], own.target, [], [], metadata.limitations);
}
async function finalize(input, partial, rules, deps, intel) {
    const context = normalizeContext(partial.context);
    const evidence = [...partial.evidence, ...applyRules(rules, context)];
    const notes = [...partial.notes];
    if (intel && partial.target.url && partial.target.kind !== "npm" && partial.target.kind !== "pypi") {
        const looked = await lookupIntel(partial.target.url, deps);
        evidence.push(...looked.evidence);
        notes.push(...looked.notes);
    }
    return buildReport(input, partial.target, evidence, partial.context.facts, notes, partial.limitations, deps);
}
function mergeReports(input, reports, target, extra, notes, limitations) {
    const worst = [...reports].sort((a, b) => b.risk - a.risk)[0];
    const components = reports.map((report) => ({
        input: report.input,
        label: report.target.label,
        verdict: report.verdict,
        risk: report.risk,
    }));
    const merged = buildReport(input, target, [...reports.flatMap((report) => report.evidence), ...extra], worst?.facts ?? {}, [...reports.flatMap((report) => report.notes), ...notes], [...reports.flatMap((report) => report.limitations), ...limitations], { now: () => new Date(reports[0]?.checkedAt ?? Date.now()) });
    return { ...merged, components };
}
function rescore(report, evidence, notes, limitations) {
    const rebuilt = buildReport(report.input, report.target, evidence, report.facts, notes, limitations, {
        now: () => new Date(report.checkedAt),
    });
    return withNotChecked({ ...rebuilt, components: report.components }, report.notChecked ?? 0);
}
/** Adds the count, also to the summary, because some clients show nothing else. */
function withNotChecked(report, count) {
    if (count === 0)
        return report;
    return { ...report, notChecked: count, summary: `${report.summary} ${notCheckedText(count, report.target.kind)}.` };
}
/** Says how many were left out and names the first few. `limit` is given when that is the reason. */
function skippedNotes(skipped, kind, total, limit) {
    if (skipped.length === 0)
        return [];
    const why = limit === undefined ? "" : `, because one check reads at most ${limit}`;
    const more = skipped.length > MAX_SHOWN_SKIPPED ? ` and ${skipped.length - MAX_SHOWN_SKIPPED} more` : "";
    return [`${notCheckedText(skipped.length, kind, total)}${why}: ${skipped.slice(0, MAX_SHOWN_SKIPPED).join(", ")}${more}`];
}
/** A package for a note. It can be a URL (`git+https://user:token@host/x.git`), so leave out what may be secret. */
function shownSpec(spec) {
    const shown = spec.includes("://") ? spec.replace(/:\/\/[^\s/]*@/g, "://").replace(/[?#].*$/s, "") : spec;
    return redact(shown).slice(0, 200);
}
/** An address for a note, without the password or query string that may be in it. */
function shownAddress(address) {
    if (!URL.canParse(address))
        return "an address that could not be read";
    const { origin, pathname } = new URL(address);
    return redact(`${origin}${pathname}`).slice(0, 200);
}
function buildReport(input, target, evidence, facts, notes, limitations, clock) {
    const sorted = sortEvidence(dedupe(evidence));
    const scored = scoreEvidence(sorted);
    const verdict = scored.verdict;
    return {
        schemaVersion: SCHEMA_VERSION,
        tool: PRODUCT_NAME,
        version: VERSION,
        input,
        checkedAt: clock.now().toISOString(),
        target,
        verdict,
        verdictLabel: verdictLabel(verdict),
        risk: scored.risk,
        exitCode: verdict === "high" ? 1 : 0,
        summary: deterministicSummary({ label: target.label, risk: scored.risk, verdict, signals: scored.signals }),
        summarySource: "deterministic",
        evidence: sorted,
        signals: scored.signals,
        facts,
        notes: unique(notes),
        limitations: unique([...BASE_LIMITATIONS, ...limitations]),
    };
}
function dedupe(items) {
    const map = new Map();
    for (const item of items) {
        const key = `${item.id}\n${item.detail}`;
        const existing = map.get(key);
        if (!existing || (item.weight ?? 0) > (existing.weight ?? 0))
            map.set(key, item);
    }
    return [...map.values()];
}
function sortEvidence(items) {
    return [...items].sort((a, b) => {
        if (a.level !== b.level)
            return a.level === "risk" ? -1 : 1;
        return (b.weight ?? 0) - (a.weight ?? 0) || a.id.localeCompare(b.id);
    });
}
