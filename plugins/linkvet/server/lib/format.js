import { PRODUCT_NAME } from "./brand.js";
/** Human-readable verdict line for terminal output. An inconclusive check does not use the score label. */
export function verdictDisplayLine(verdict, risk, conclusion) {
    if (conclusion === "inconclusive" && verdict !== "high")
        return "Inconclusive";
    const riskPart = `risk ${risk}/100`;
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
export function formatReport(report, color) {
    const paint = (text, code) => (color ? `\u001b[${code}m${text}\u001b[0m` : text);
    const inconclusive = report.conclusion === "inconclusive" && report.verdict !== "high";
    const tone = inconclusive ? "1;35" : report.verdict === "high" ? "31" : report.verdict === "suspicious" ? "33" : "32";
    const lines = [
        `${paint(PRODUCT_NAME, "1")} ${report.version}`,
        "",
        `${pad("Target")} ${report.target.url ?? report.input}`,
        `${pad("Kind")} ${report.target.kind}`,
        `${pad("Verdict")} ${paint(verdictDisplayLine(report.verdict, report.risk, report.conclusion), tone)}`,
        "",
        paint("Summary", "1"),
        wrap(report.summary),
        "",
        paint("Evidence", "1"),
    ];
    if (report.evidence.length === 0)
        lines.push("  No evidence collected.");
    for (const item of report.evidence) {
        const tag = item.level === "risk" ? paint(`risk ${item.weight ?? 0}`, "31") : paint("info", "2");
        lines.push(`  [${tag}] ${item.title}`);
        lines.push(`         ${item.detail}`);
        if (item.url)
            lines.push(`         ${item.url}`);
    }
    if (report.components && report.components.length > 1) {
        lines.push("", paint("Components", "1"));
        for (const component of report.components) {
            const label = component.conclusion === "inconclusive" ? "inconclusive" : component.verdict;
            lines.push(`  - ${component.label}: ${label} (${component.risk}/100)`);
        }
    }
    if (report.notes.length > 0) {
        lines.push("", paint("Notes", "1"));
        for (const note of report.notes)
            lines.push(`  - ${note}`);
    }
    lines.push("", paint("Heuristic only. Not a guarantee. Not legal advice. The target was not executed.", "2"));
    return lines.join("\n");
}
function pad(label) {
    return `${label.padEnd(8)}`;
}
function wrap(text) {
    return `  ${text}`;
}
