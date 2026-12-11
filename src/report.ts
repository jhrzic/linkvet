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
- Verdict: ${report.verdictLabel}${report.conclusion ? `\n- Conclusion: ${report.conclusion}` : ""}
- Risk: ${report.risk}/100

This packet was generated locally. ${PRODUCT_NAME} did not submit it to a registrar, host, Google Safe Browsing, or a platform.

## Summary

${report.summary}

## Evidence

${report.evidence.map((item) => `### ${item.level === "risk" ? "RISK" : "INFO"} ${item.id}${item.weight ? ` (${item.weight})` : ""}

${item.title}

${item.detail}

${item.url ? `Link: ${item.url}` : ""}
`).join("\n")}

## Notes

${report.notes.map((note) => `- ${note}`).join("\n") || "- (none)"}

## Limitations

${report.limitations.map((note) => `- ${note}`).join("\n")}

${draftSection(report, signals)}

## Machine-readable report

See the sibling JSON file.
`;
}

function draftSection(report: Report, signals: Report["signals"]): string {
  const url = report.target.url ?? report.input;
  if (report.conclusion === "inconclusive" && signals.length === 0) {
    return `## Not an abuse report

This check is inconclusive. Public metadata could not be verified because the lookup was refused, and that address was not fetched. A refusal is not a finding that the link is abusive. Check it again on a normal network, without a VPN or proxy, before deciding whether to report it.

- URL: ${url}
- Checked at: ${report.checkedAt}
- Reporter tool: ${PRODUCT_NAME} ${report.version} (${REPO_URL})`;
  }
  return `## Draft abuse report

I am reporting the URL below because a static check flagged it. I have not asked ${PRODUCT_NAME} to submit this report. Please review the evidence and act if it violates your policies.

- URL: ${url}
- First observed by this reporter: ${report.checkedAt}
- Reporter tool: ${PRODUCT_NAME} ${report.version} (${REPO_URL})
- Verdict: ${report.verdictLabel} (${report.risk}/100)
- Strongest signals:
${signals.map((signal) => `  - ${signal.id}: ${signal.detail}`).join("\n") || "  - (none)"}

Send this packet yourself, if you choose to:

- the domain registrar or hosting provider abuse contact
- Google Safe Browsing: https://safebrowsing.google.com/safebrowsing/report_badware/
- the platform where the link was promoted (GitHub, npm, PyPI, YouTube, TikTok, Instagram)`;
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
