/** Report schema version. Bump when JSON fields change in a breaking way. */
export const SCHEMA_VERSION = 1 as const;

export type TargetKind = "github" | "url" | "npm" | "pypi" | "social" | "install";

export type Verdict = "legit" | "suspicious" | "high";

/**
 * Outcome separate from the score band. Omitted when the check finished.
 * `inconclusive` matches the conclusion value in the unmerged coverage schema
 * (PR #62) without adopting that schema's version or coverage object.
 */
export type Conclusion = "inconclusive";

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
  risk: number;
  conclusion?: Conclusion;
}

export interface Report {
  schemaVersion: typeof SCHEMA_VERSION;
  tool: string;
  version: string;
  input: string;
  checkedAt: string;
  target: TargetInfo;
  verdict: Verdict;
  /** Score-band label, or `Inconclusive` when `conclusion` is `inconclusive`. */
  verdictLabel: "Legit" | "Suspicious" | "BS" | "Inconclusive";
  risk: number;
  /**
   * 1 when the verdict is high, otherwise 0. This is the score exit, not the
   * process exit. An inconclusive check still exits 5 unless the user accepts it.
   */
  exitCode: number;
  /** Set when a metadata fetch was refused and the score is not a finished verdict. */
  conclusion?: Conclusion;
  summary: string;
  summarySource: "deterministic" | "llm";
  evidence: EvidenceItem[];
  /** Risk evidence only, highest weight first. */
  signals: EvidenceItem[];
  facts: Record<string, Scalar>;
  notes: string[];
  limitations: string[];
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
}
