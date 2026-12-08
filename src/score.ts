import type { Conclusion } from "./coverage.js";
import type { EvidenceItem, Verdict } from "./types.js";

export const SUSPICIOUS_AT = 25;
export const HIGH_AT = 60;

export function verdictFor(risk: number): Verdict {
  if (risk >= HIGH_AT) return "high";
  if (risk >= SUSPICIOUS_AT) return "suspicious";
  return "legit";
}

export function verdictLabel(verdict: Verdict): "Legit" | "Suspicious" | "BS" {
  if (verdict === "high") return "BS";
  if (verdict === "suspicious") return "Suspicious";
  return "Legit";
}

export function scoreEvidence(evidence: EvidenceItem[]): { risk: number; verdict: Verdict; signals: EvidenceItem[] } {
  const signals = evidence
    .filter((item) => item.level === "risk" && (item.weight ?? 0) > 0)
    .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || a.id.localeCompare(b.id));
  const raw = signals.reduce((sum, item) => sum + (item.weight ?? 0), 0);
  const risk = Math.max(0, Math.min(100, Math.round(raw)));
  return { risk, verdict: verdictFor(risk), signals };
}

export function deterministicSummary(input: {
  label: string;
  risk: number;
  verdict: Verdict;
  conclusion: Conclusion;
  coverageComplete: boolean;
  signals: EvidenceItem[];
}): string {
  const caveat = "This is a heuristic, not a guarantee.";
  if (input.conclusion === "inconclusive") {
    if (input.signals.length === 0) {
      return `${input.label}: no risk signals found (${input.risk}/100), but the check is inconclusive because coverage was incomplete. ${caveat}`;
    }
    const top = input.signals[0];
    return `${input.label}: inconclusive (${input.risk}/100). ${input.signals.length} risk signal(s); strongest is ${top?.id} (${top?.weight}): ${top?.detail} Coverage was incomplete, so this is not a clean result. ${caveat}`;
  }
  if (input.signals.length === 0) {
    return `${input.label}: no risk signals found (${input.risk}/100). ${caveat}`;
  }
  const band = input.verdict === "high" ? "BS" : input.verdict === "suspicious" ? "Suspicious" : "Low risk";
  const top = input.signals[0];
  const advice =
    input.verdict === "high"
      ? "Do not clone, install, or enter credentials until a person has reviewed it."
      : input.verdict === "suspicious"
        ? "Review the evidence before trusting it."
        : "No strong risk signals.";
  const gap = input.coverageComplete ? "" : " Coverage was incomplete.";
  return `${input.label} scored ${input.risk}/100 (${band}). ${input.signals.length} risk signal(s); strongest is ${top?.id} (${top?.weight}): ${top?.detail} ${advice}${gap} ${caveat}`;
}
