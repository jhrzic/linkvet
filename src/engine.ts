import { PRODUCT_NAME } from "./brand.js";
import { inspectGithub } from "./checks/github.js";
import { inspectNpm } from "./checks/npm.js";
import { inspectPypi } from "./checks/pypi.js";
import { lookupSocial } from "./checks/social.js";
import { inspectUrl } from "./checks/url.js";
import { conclude, fragment, fragmentFromCoverage, INCOMPLETE_COVERAGE_NOTE_PREFIX, incompleteCoverageNote, mergeCoverage, type CoverageFragment } from "./coverage.js";
import type { Deps } from "./deps.js";
import { defaultDeps } from "./deps.js";
import { CheckError } from "./errors.js";
import { lookupIntel } from "./intel.js";
import { maybeSummarize } from "./llm.js";
import { githubSpecToUrl, parseTarget, splitNpmSpec, splitPySpec, type Target } from "./parse.js";
import { applyRules, loadRules, normalizeContext, type Rule } from "./rules.js";
import { deterministicSummary, scoreEvidence, verdictLabel } from "./score.js";
import { BASE_LIMITATIONS, unique } from "./text.js";
import { SCHEMA_VERSION, type CheckPartial, type EvidenceItem, type Report, type ReportComponent, type TargetInfo } from "./types.js";
import { VERSION } from "./version.js";

const MAX_SPECS = 8;
const MAX_LINKS = 3;

export async function checkLink(input: string, overrides: Partial<Deps> = {}): Promise<Report> {
  const deps = defaultDeps(overrides);
  const rules = loadRules(deps.rulesDir);
  const report = await inspect(input, deps, rules, 0);
  return applySummary(report, deps);
}

async function applySummary(report: Report, deps: Deps): Promise<Report> {
  if (report.conclusion === "inconclusive" && (deps.env.ANTHROPIC_API_KEY || deps.env.OPENAI_API_KEY)) {
    return {
      ...report,
      notes: unique([...report.notes, "LLM summary skipped because coverage was incomplete. The deterministic summary was kept."]),
    };
  }
  const llm = await maybeSummarize(report, deps);
  if (!llm) return report;
  const failed = llm.text === report.summary;
  const gap = incompleteCoverageNote(report.coverage);
  const summary = !failed && gap && !llm.text.includes(INCOMPLETE_COVERAGE_NOTE_PREFIX) ? `${llm.text} ${gap}` : llm.text;
  return {
    ...report,
    summary,
    summarySource: failed ? "deterministic" : "llm",
    notes: unique([...report.notes, llm.note]),
  };
}

async function inspect(input: string, deps: Deps, rules: Rule[], depth: number): Promise<Report> {
  const parsed = parseTarget(input);
  const report = await inspectTarget(input, parsed.target, deps, rules, depth);
  if (parsed.preamble.length === 0) return report;
  return rescore(report, [...report.evidence, ...parsed.preamble], report.notes, report.limitations);
}

async function inspectTarget(input: string, target: Target, deps: Deps, rules: Rule[], depth: number): Promise<Report> {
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

async function inspectNpmSpecs(input: string, specs: string[], deps: Deps, rules: Rule[], depth: number): Promise<Report> {
  const chosen = specs.slice(0, MAX_SPECS);
  const reports: Report[] = [];
  const notes: string[] = [];
  if (specs.length > chosen.length) notes.push(`Checked the first ${MAX_SPECS} packages of ${specs.length}.`);
  for (const spec of chosen) {
    const githubUrl = githubSpecToUrl(spec);
    if (githubUrl) {
      reports.push(await inspect(githubUrl, deps, rules, depth + 1));
      continue;
    }
    const { name, version } = splitNpmSpec(spec);
    reports.push(await finalize(spec, await inspectNpm(name, version, deps), rules, deps, false));
  }
  if (reports.length === 1 && notes.length === 0) return { ...reports[0]!, input };
  return mergeReports(input, reports, { kind: "npm", label: chosen.join(", ") }, [], notes, [], batchFragment(specs.length, chosen.length));
}

async function inspectPypiSpecs(input: string, specs: string[], deps: Deps, rules: Rule[]): Promise<Report> {
  const chosen = specs.slice(0, MAX_SPECS);
  const reports: Report[] = [];
  const notes: string[] = [];
  if (specs.length > chosen.length) notes.push(`Checked the first ${MAX_SPECS} packages of ${specs.length}.`);
  for (const spec of chosen) {
    const { name } = splitPySpec(spec);
    reports.push(await finalize(spec, await inspectPypi(name, deps), rules, deps, false));
  }
  if (reports.length === 1 && notes.length === 0) return { ...reports[0]!, input };
  return mergeReports(input, reports, { kind: "pypi", label: chosen.join(", ") }, [], notes, [], batchFragment(specs.length, chosen.length));
}

async function inspectInstall(
  input: string,
  command: string,
  urls: string[],
  deps: Deps,
  rules: Rule[],
  depth: number,
): Promise<Report> {
  const pipe: EvidenceItem = {
    id: "install.curl-pipe",
    level: "risk",
    title: "Remote script is piped into a shell",
    detail: `The command downloads a script and pipes it to a shell. ${PRODUCT_NAME} fetched the text and did not run it.`,
    url: urls[0],
    weight: 30,
    source: "builtin",
  };
  if (urls.length === 0) {
    const partial: CheckPartial = {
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
      coverage: fragment({
        attempted: ["install.url"],
        skipped: [{ id: "install.url", reason: "The command pipes a download into a shell, but no http(s) URL could be parsed from it.", required: true }],
        payloadInspection: "NONE",
      }),
    };
    return finalize(input, partial, rules, deps, false);
  }
  const reports: Report[] = [];
  const chosenUrls = urls.slice(0, MAX_LINKS);
  for (const url of chosenUrls) reports.push(await inspect(url, deps, rules, depth + 1));
  const omitted = urls.length - chosenUrls.length;
  const extra = omitted > 0 ? [fragment({
    attempted: ["install.urls"],
    skipped: [{ id: "install.urls", reason: `Checked the first ${MAX_LINKS} installer URLs of ${urls.length}.`, required: true }],
    payloadInspection: "NONE",
  })] : [];
  return mergeReports(input, reports, { kind: "install", label: "piped installer", url: urls[0] }, [pipe], [], [
    "The script was downloaded as text for static checks. It was not passed to a shell.",
  ], extra);
}

function batchFragment(total: number, chosen: number): CoverageFragment[] {
  if (total <= chosen) return [];
  return [fragment({
    attempted: ["batch.limit"],
    skipped: [{ id: "batch.limit", reason: `Checked the first ${MAX_SPECS} packages of ${total}.`, required: true }],
    payloadInspection: "METADATA_ONLY",
  })];
}

async function inspectSocial(
  input: string,
  url: string,
  network: string,
  deps: Deps,
  rules: Rule[],
  depth: number,
): Promise<Report> {
  const metadata = await lookupSocial(url, deps);
  const partial: CheckPartial = {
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
    coverage: socialCoverage(metadata),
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
  if (depth >= 1 || metadata.childLinks.length === 0) return own;
  const children: Report[] = [];
  for (const link of metadata.childLinks.slice(0, MAX_LINKS)) {
    try {
      children.push(await inspect(link, deps, rules, depth + 1));
    } catch (err) {
      if (err instanceof CheckError) {
        own.notes.push(`${link}: ${err.message}`);
        continue;
      }
      throw err;
    }
  }
  const extra: CoverageFragment[] = [];
  if (metadata.childLinks.length > MAX_LINKS) {
    extra.push(fragment({
      attempted: ["social.links"],
      skipped: [{ id: "social.links", reason: `Checked the first ${MAX_LINKS} links of ${metadata.childLinks.length}.`, required: true }],
      payloadInspection: "METADATA_ONLY",
    }));
  }
  if (children.length === 0 && extra.length === 0) return own;
  return mergeReports(input, [own, ...children], own.target, [], [], metadata.limitations, extra);
}

async function finalize(input: string, partial: CheckPartial, rules: Rule[], deps: Deps, intel: boolean): Promise<Report> {
  const context = normalizeContext(partial.context);
  const evidence = [...partial.evidence, ...applyRules(rules, context)];
  const notes = [...partial.notes];
  const fragments = [partial.coverage];
  if (intel && partial.target.url && partial.target.kind !== "npm" && partial.target.kind !== "pypi") {
    const looked = await lookupIntel(partial.target.url, deps);
    evidence.push(...looked.evidence);
    notes.push(...looked.notes);
    fragments.push(looked.coverage);
  }
  return buildReport(input, partial.target, evidence, partial.context.facts, notes, partial.limitations, deps, fragments);
}

function mergeReports(
  input: string,
  reports: Report[],
  target: TargetInfo,
  extra: EvidenceItem[],
  notes: string[],
  limitations: string[],
  extraCoverage: CoverageFragment[] = [],
): Report {
  const worst = [...reports].sort((a, b) => b.risk - a.risk)[0];
  const components: ReportComponent[] = reports.map((report) => ({
    input: report.input,
    label: report.target.label,
    verdict: report.verdict,
    conclusion: report.conclusion,
    risk: report.risk,
  }));
  const merged = buildReport(
    input,
    target,
    [...reports.flatMap((report) => report.evidence), ...extra],
    worst?.facts ?? {},
    [...reports.flatMap((report) => report.notes.filter((note) => !note.startsWith(INCOMPLETE_COVERAGE_NOTE_PREFIX))), ...notes],
    [...reports.flatMap((report) => report.limitations), ...limitations],
    { now: () => new Date(reports[0]?.checkedAt ?? Date.now()) },
    [...reports.map((report) => fragmentFromCoverage(report.coverage)), ...extraCoverage],
  );
  return { ...merged, components };
}

function rescore(report: Report, evidence: EvidenceItem[], notes: string[], limitations: string[]): Report {
  const rebuilt = buildReport(report.input, report.target, evidence, report.facts, notes, limitations, {
    now: () => new Date(report.checkedAt),
  }, [fragmentFromCoverage(report.coverage)]);
  return { ...rebuilt, components: report.components };
}

function buildReport(
  input: string,
  target: TargetInfo,
  evidence: EvidenceItem[],
  facts: Report["facts"],
  notes: string[],
  limitations: string[],
  clock: { now: () => Date },
  fragments: CoverageFragment[],
): Report {
  const sorted = sortEvidence(dedupe(evidence));
  const scored = scoreEvidence(sorted);
  const verdict = scored.verdict;
  const checkedAt = clock.now().toISOString();
  const coverage = mergeCoverage(fragments, checkedAt);
  const conclusion = conclude(verdict, coverage);
  const coverageNote = incompleteCoverageNote(coverage);
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: PRODUCT_NAME,
    version: VERSION,
    input,
    checkedAt,
    target,
    verdict,
    verdictLabel: verdictLabel(verdict),
    conclusion,
    risk: scored.risk,
    exitCode: verdict === "high" ? 1 : 0,
    summary: deterministicSummary({
      label: target.label,
      risk: scored.risk,
      verdict,
      conclusion,
      coverageComplete: coverage.complete,
      signals: scored.signals,
    }),
    summarySource: "deterministic",
    evidence: sorted,
    signals: scored.signals,
    facts,
    notes: unique(coverageNote ? [...notes, coverageNote] : notes),
    limitations: unique([...BASE_LIMITATIONS, ...limitations]),
    coverage,
  };
}

function socialCoverage(metadata: { provider: string; notes: string[] }): CoverageFragment {
  const failed = metadata.notes.some((note) => /failed|returned HTTP|No public social provider/i.test(note));
  if (failed) {
    return fragment({
      attempted: ["social.metadata"],
      skipped: [{ id: "social.metadata", reason: metadata.notes[0] ?? "Social metadata was not loaded.", required: true }],
      payloadInspection: "NONE",
    });
  }
  const reason = metadata.provider === "Instagram"
    ? "Instagram content is not fetched. Only URLs already present in the pasted link are considered."
    : `${metadata.provider} check uses public metadata only. The media file was not downloaded.`;
  return fragment({
    attempted: ["social.metadata", "social.media"],
    completed: ["social.metadata"],
    skipped: [{ id: "social.media", reason, required: true }],
    payloadInspection: "METADATA_ONLY",
  });
}

function dedupe(items: EvidenceItem[]): EvidenceItem[] {
  const map = new Map<string, EvidenceItem>();
  for (const item of items) {
    const key = `${item.id}\n${item.detail}`;
    const existing = map.get(key);
    if (!existing || (item.weight ?? 0) > (existing.weight ?? 0)) map.set(key, item);
  }
  return [...map.values()];
}

function sortEvidence(items: EvidenceItem[]): EvidenceItem[] {
  return [...items].sort((a, b) => {
    if (a.level !== b.level) return a.level === "risk" ? -1 : 1;
    return (b.weight ?? 0) - (a.weight ?? 0) || a.id.localeCompare(b.id);
  });
}
