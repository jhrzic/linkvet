export const SUSPICIOUS_AT = 25;
export const HIGH_AT = 60;
export function verdictFor(risk) {
    if (risk >= HIGH_AT)
        return "high";
    if (risk >= SUSPICIOUS_AT)
        return "suspicious";
    return "legit";
}
export function verdictLabel(verdict) {
    if (verdict === "high")
        return "BS";
    if (verdict === "suspicious")
        return "Suspicious";
    return "Legit";
}
export function scoreEvidence(evidence) {
    const signals = evidence
        .filter((item) => item.level === "risk" && (item.weight ?? 0) > 0)
        .sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || a.id.localeCompare(b.id));
    const raw = signals.reduce((sum, item) => sum + (item.weight ?? 0), 0);
    const risk = Math.max(0, Math.min(100, Math.round(raw)));
    return { risk, verdict: verdictFor(risk), signals };
}
export function deterministicSummary(input) {
    const label = verdictLabel(input.verdict);
    if (input.signals.length === 0) {
        return `${input.label} looks ${label.toLowerCase()} (${input.risk}/100). No risk signals fired. This is a heuristic, not a guarantee.`;
    }
    const top = input.signals[0];
    const advice = input.verdict === "high"
        ? "Do not clone, install, or enter credentials until a person has reviewed it."
        : input.verdict === "suspicious"
            ? "Review the evidence before trusting it."
            : "No strong risk signals.";
    return `${input.label} scored ${input.risk}/100 (${label}). ${input.signals.length} risk signal(s); strongest is ${top?.id} (${top?.weight}): ${top?.detail} ${advice}`;
}
