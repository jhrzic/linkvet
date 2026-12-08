import { PRODUCT_NAME } from "./brand.js";
import type { Conclusion } from "./coverage.js";
import type { Report, Verdict } from "./types.js";

/** Human-readable verdict line for terminal output (JSON keeps `verdict` and `verdictLabel` unchanged). */
export function verdictDisplayLine(verdict: Verdict, risk: number, conclusion?: Conclusion): string {
  const riskPart = `risk ${risk}/100`;
  if (conclusion === "inconclusive") {
    return `Inconclusive (coverage incomplete, ${riskPart})`;
  }
  if (verdict === "legit" && risk === 0) {
    return `No risk signals found (${riskPart})`;
  }
  if (verdict === "high") {
    return `BS (${riskPart})`;
  }
  if (verdict === "suspicious") {
    return `Suspicious (${riskPart})`;
  }
  return `Legit (${riskPart})`;
}

export function formatReport(report: Report, color: boolean): string {
  const paint = (text: string, code: string) => (color ? `\u001b[${code}m${text}\u001b[0m` : text);
  const tone = report.conclusion === "block" || report.verdict === "high"
    ? "31"
    : report.conclusion === "inconclusive" || report.conclusion === "caution" || report.verdict === "suspicious"
      ? "33"
      : "32";
  const lines = [
    `${paint(PRODUCT_NAME, "1")} ${report.version}`,
    "",
    `${pad("Target")} ${report.target.url ?? report.input}`,
    `${pad("Kind")} ${report.target.kind}`,
    `${pad("Verdict")} ${paint(verdictDisplayLine(report.verdict, report.risk, report.conclusion), tone)}`,
    ...coverageLines(report),
    "",
    paint("Summary", "1"),
    wrap(report.summary),
    "",
    paint("Evidence", "1"),
  ];
  if (report.evidence.length === 0) lines.push("  No evidence collected.");
  for (const item of report.evidence) {
    const tag = item.level === "risk" ? paint(`risk ${item.weight ?? 0}`, "31") : paint("info", "2");
    lines.push(`  [${tag}] ${item.title}`);
    lines.push(`         ${item.detail}`);
    if (item.url) lines.push(`         ${item.url}`);
  }
  if (report.components && report.components.length > 1) {
    lines.push("", paint("Components", "1"));
    for (const component of report.components) {
      const label = component.conclusion === "inconclusive" ? "coverage incomplete" : component.verdict;
      lines.push(`  - ${component.label}: ${label} (${component.risk}/100, ${component.conclusion})`);
    }
  }
  if (report.notes.length > 0) {
    lines.push("", paint("Notes", "1"));
    for (const note of report.notes) lines.push(`  - ${note}`);
  }
  lines.push("", paint("Heuristic only. Not a guarantee. Not legal advice. The target was not executed.", "2"));
  return lines.join("\n");
}

function coverageLines(report: Report): string[] {
  const coverage = report.coverage;
  if (!coverage) return [];
  const state = coverage.complete ? "complete" : "incomplete";
  const lines = [`${pad("Coverage")} ${state} · payload ${coverage.payloadInspection}`];
  const gaps = coverage.skipped;
  for (const item of gaps) {
    const marker = item.required ? "" : " (optional)";
    lines.push(`           - ${item.id}${marker}: ${item.reason}`);
  }
  return lines;
}

function pad(label: string): string {
  return `${label.padEnd(8)}`;
}

function wrap(text: string): string {
  return `  ${text}`;
}
