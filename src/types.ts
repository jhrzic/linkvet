/** Report schema version. Bump when JSON fields change in a breaking way. */
export const SCHEMA_VERSION = 1 as const;

export type TargetKind = "github" | "url" | "npm" | "pypi" | "social" | "install";

export type Verdict = "legit" | "suspicious" | "high";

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
}

export interface Report {
  schemaVersion: typeof SCHEMA_VERSION;
  tool: string;
  version: string;
  input: string;
  checkedAt: string;
  target: TargetInfo;
  verdict: Verdict;
  verdictLabel: "Legit" | "Suspicious" | "BS";
  risk: number;
  /** 1 when the verdict is high, otherwise 0. The process exit code follows `--fail-on`. */
  exitCode: number;
  summary: string;
  summarySource: "deterministic" | "llm";
  evidence: EvidenceItem[];
  /** Risk evidence only, highest weight first. */
  signals: EvidenceItem[];
  facts: Record<string, Scalar>;
  notes: string[];
  limitations: string[];
  components?: ReportComponent[];
  /** How many packages of an install, or addresses of a piped installer, were left out. Absent when all were checked. */
  notChecked?: number;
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
