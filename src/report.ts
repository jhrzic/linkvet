import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PRODUCT_NAME, REPO_URL } from "./brand.js";
import type { Report } from "./types.js";

export function renderEvidencePacket(report: Report): string {
  const signals = report.signals.slice(0, 8);
  return `# ${PRODUCT_NAME} evidence packet

- Tool: ${PRODUCT_NAME} ${report.version}
- Checked at: ${report.checkedAt}
- Input: ${report.input}
- Target: ${report.target.label}
- URL: ${report.target.url ?? "(none)"}
- Score verdict: ${report.verdictLabel} (${report.risk}/100)
- Conclusion: ${report.conclusion}
- Coverage: ${report.coverage.complete ? "complete" : "incomplete"} · payload ${report.coverage.payloadInspection}

This packet was generated locally. ${PRODUCT_NAME} did not submit it to a registrar, host, Google Safe Browsing, or a platform.

## Summary

${report.summary}

## Evidence

${report.evidence.map((item) => `### ${item.level === "risk" ? "RISK" : "INFO"} ${item.id}${item.weight ? ` (${item.weight})` : ""}

${item.title}

${item.detail}

${item.url ? `Link: ${item.url}` : ""}
`).join("\n")}

## Coverage

- Checked at: ${report.coverage.checkedAt}
- Attempted: ${report.coverage.attempted.join(", ") || "(none)"}
- Completed: ${report.coverage.completed.join(", ") || "(none)"}
- Skipped:
${report.coverage.skipped.map((item) => `- ${item.id}${item.required ? "" : " (optional)"}: ${item.reason}`).join("\n") || "- (none)"}

## Notes

${report.notes.map((note) => `- ${note}`).join("\n") || "- (none)"}

## Limitations

${report.limitations.map((note) => `- ${note}`).join("\n")}

## Draft abuse report

${draftIntro(report)}

- URL: ${report.target.url ?? report.input}
- First observed by this reporter: ${report.checkedAt}
- Reporter tool: ${PRODUCT_NAME} ${report.version} (${REPO_URL})
- Score verdict: ${report.verdictLabel} (${report.risk}/100)
- Conclusion: ${report.conclusion}${report.conclusion === "inconclusive" ? " (coverage was incomplete; this is not a clean result)" : ""}
- Strongest signals:
${signals.map((signal) => `  - ${signal.id}: ${signal.detail}`).join("\n") || "  - (none)"}

Send this packet yourself, if you choose to:

- the domain registrar or hosting provider abuse contact
- Google Safe Browsing: https://safebrowsing.google.com/safebrowsing/report_badware/
- the platform where the link was promoted (GitHub, npm, PyPI, YouTube, TikTok, Instagram)

## Machine-readable report

See the sibling JSON file.
`;
}

function draftIntro(report: Report): string {
  const held = `I have not asked ${PRODUCT_NAME} to submit this report.`;
  if (report.conclusion === "block" || report.conclusion === "caution") {
    return `I am reporting the URL below because a static check flagged it. ${held} Please review the evidence and act if it violates your policies.`;
  }
  if (report.conclusion === "inconclusive") {
    return `This packet is not an abuse report. The check was inconclusive, so it did not clear the URL. ${held}`;
  }
  return `This packet is not an abuse report. The check did not flag the URL. ${held}`;
}

export function writeEvidencePacket(report: Report, directory: string): { markdownPath: string; jsonPath: string } {
  mkdirSync(directory, { recursive: true });
  const slug = (report.target.label || "report").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "report";
  const stamp = report.checkedAt.replace(/[:.]/g, "-");
  const markdownPath = path.join(directory, `${slug}-${stamp}.md`);
  const jsonPath = path.join(directory, `${slug}-${stamp}.json`);
  writeFileSync(markdownPath, renderEvidencePacket(report));
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  return { markdownPath, jsonPath };
}
