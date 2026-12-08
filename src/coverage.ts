import type { Verdict } from "./types.js";

/** Coverage object schema. Independent of the report schemaVersion. */
export const COVERAGE_SCHEMA = "linkvet.coverage.v1" as const;

/**
 * How far the check got past names and headers.
 * METADATA_ONLY is the package and social default: registry or oEmbed metadata, no artifact.
 * PARTIAL means some body was read after a planned read did not finish.
 * INSPECTED means every planned body read for this target kind finished.
 * NONE means no metadata body and no page or file body was read.
 */
export type PayloadInspection = "NONE" | "METADATA_ONLY" | "PARTIAL" | "INSPECTED";

/** Separated from the score band so a low score can still be inconclusive. */
export type Conclusion = "pass" | "caution" | "block" | "inconclusive";

export interface SkippedCheck {
  id: string;
  reason: string;
  /** When true, this gap blocks a clean pass. Optional gaps stay visible and do not. */
  required: boolean;
}

export interface CoverageFragment {
  attempted: string[];
  completed: string[];
  skipped: SkippedCheck[];
  payloadInspection?: PayloadInspection;
}

export interface Coverage {
  schema: typeof COVERAGE_SCHEMA;
  checkedAt: string;
  attempted: string[];
  completed: string[];
  skipped: SkippedCheck[];
  payloadInspection: PayloadInspection;
  /** True only when every required check finished and a planned body was read. */
  complete: boolean;
}

const INSPECTION_RANK: Record<PayloadInspection, number> = {
  NONE: 0,
  METADATA_ONLY: 1,
  PARTIAL: 2,
  INSPECTED: 3,
};

/** Registry metadata was read. The package or media payload was not. */
export function metadataOnlyCoverage(registryId: string, artifactId: string, reason: string): CoverageFragment {
  return fragment({
    attempted: [registryId, artifactId],
    completed: [registryId],
    skipped: [{ id: artifactId, reason, required: true }],
    payloadInspection: "METADATA_ONLY",
  });
}

export function fragment(input: {
  attempted: string[];
  completed?: string[];
  skipped?: SkippedCheck[];
  payloadInspection: PayloadInspection;
}): CoverageFragment {
  return {
    attempted: input.attempted,
    completed: input.completed ?? [],
    skipped: input.skipped ?? [],
    payloadInspection: input.payloadInspection,
  };
}

export function mergeCoverage(fragments: CoverageFragment[], checkedAt: string): Coverage {
  const attempted = new Set<string>();
  const completed = new Set<string>();
  const skipped = new Map<string, SkippedCheck>();
  const inspections: PayloadInspection[] = [];
  for (const part of fragments) {
    for (const id of part.attempted) attempted.add(id);
    for (const id of part.completed) completed.add(id);
    for (const item of part.skipped) {
      const existing = skipped.get(item.id);
      if (!existing || (item.required && !existing.required)) skipped.set(item.id, item);
    }
    if (part.payloadInspection) inspections.push(part.payloadInspection);
  }
  for (const [id, item] of skipped) {
    attempted.add(id);
    if (!item.required && completed.has(id)) {
      skipped.delete(id);
      continue;
    }
    if (item.required) completed.delete(id);
  }
  const payloadInspection = inspections.length === 0 ? "NONE" : leastInspection(inspections);
  const coverage: Coverage = {
    schema: COVERAGE_SCHEMA,
    checkedAt,
    attempted: [...attempted].sort(),
    completed: [...completed].sort(),
    skipped: [...skipped.values()].sort((a, b) => a.id.localeCompare(b.id) || a.reason.localeCompare(b.reason)),
    payloadInspection,
    complete: false,
  };
  coverage.complete = isCoverageComplete(coverage);
  return coverage;
}

export function fragmentFromCoverage(coverage: Coverage): CoverageFragment {
  return {
    attempted: coverage.attempted,
    completed: coverage.completed,
    skipped: coverage.skipped,
    payloadInspection: coverage.payloadInspection,
  };
}

export function isCoverageComplete(coverage: Pick<Coverage, "attempted" | "completed" | "skipped" | "payloadInspection">): boolean {
  if (coverage.payloadInspection !== "INSPECTED") return false;
  if (coverage.skipped.some((item) => item.required)) return false;
  const satisfied = new Set(coverage.completed);
  for (const item of coverage.skipped) {
    if (!item.required) satisfied.add(item.id);
  }
  return coverage.attempted.every((id) => satisfied.has(id));
}

/** Score band stays on `verdict`. Conclusion is what a person should act on. */
export function conclude(verdict: Verdict, coverage: Pick<Coverage, "complete">): Conclusion {
  if (verdict === "high") return "block";
  if (verdict === "suspicious") return "caution";
  if (!coverage.complete) return "inconclusive";
  return "pass";
}

/** Shared with report merging so a reworded note still strips the child copies. */
export const INCOMPLETE_COVERAGE_NOTE_PREFIX = "Coverage was incomplete.";

export function incompleteCoverageNote(coverage: Coverage): string | null {
  if (coverage.complete) return null;
  const required = coverage.skipped.filter((item) => item.required);
  const skipped = required.length > 0 ? ` Skipped: ${required.map((item) => `${item.id}: ${item.reason}`).join(" ")}` : "";
  return `${INCOMPLETE_COVERAGE_NOTE_PREFIX} Payload inspection is ${coverage.payloadInspection}.${skipped} This is not a clean result.`;
}

function leastInspection(values: PayloadInspection[]): PayloadInspection {
  return values.reduce((worst, value) => (INSPECTION_RANK[value] < INSPECTION_RANK[worst] ? value : worst));
}
