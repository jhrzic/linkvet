import type { Conclusion, Coverage, CoverageFragment } from "./coverage.js";

/**
 * Report schema version.
 * 1 had the score verdict only.
 * 2 adds `conclusion` and `coverage`. `verdict` and `verdictLabel` are unchanged.
 */
export const SCHEMA_VERSION = 2 as const;

export type TargetKind = "github" | "url" | "npm" | "pypi" | "social" | "install";

/** Score band. Kept stable for existing JSON consumers and the hook. */
export type Verdict = "legit" | "suspicious" | "high";

export type { Conclusion, Coverage, CoverageFragment, PayloadInspection, SkippedCheck } from "./coverage.js";

export type Scalar = string | number | boolean;

export type EvidenceSource = "builtin" | "rule" | "intel";

export interface EvidenceItem {
  id: string;
  level: "info" | "risk";
  title: string;
  detail: string;
  url?: string;
  weight?: number;
  source: EvidenceSource;
}

export interface TargetInfo {
  kind: TargetKind;
  label: string;
  url?: string;
}

export interface ReportComponent {
  input: string;
  label: string;
  verdict: Verdict;
  conclusion: Conclusion;
  risk: number;
}

export interface Report {
  schemaVersion: typeof SCHEMA_VERSION;
  tool: string;
  version: string;
  input: string;
  checkedAt: string;
  target: TargetInfo;
  /** Score band: legit (0–24), suspicious (25–59), high (60–100). Not a coverage status. */
  verdict: Verdict;
  verdictLabel: "Legit" | "Suspicious" | "BS";
  /**
   * What to tell a person. `inconclusive` when the score is still in the legit band
   * but coverage is incomplete. High and suspicious scores stay `block` and `caution`.
   */
  conclusion: Conclusion;
  risk: number;
  /** 1 when the verdict is high, otherwise 0. This field ignores `--fail-on`. The process exit uses `--fail-on`, which defaults to the score verdict. */
  exitCode: number;
  summary: string;
  summarySource: "deterministic" | "llm";
  evidence: EvidenceItem[];
  /** Risk evidence only, highest weight first. */
  signals: EvidenceItem[];
  facts: Record<string, Scalar>;
  notes: string[];
  limitations: string[];
  /** Checks attempted, completed, and skipped, plus whether a payload was read. */
  coverage: Coverage;
  components?: ReportComponent[];
}

export interface RuleContext {
  kind: TargetKind;
  facts: Record<string, Scalar>;
  texts: Record<string, string>;
  primaryUrl?: string;
}

export interface CheckPartial {
  context: RuleContext;
  evidence: EvidenceItem[];
  notes: string[];
  limitations: string[];
  target: TargetInfo;
  coverage: CoverageFragment;
}
