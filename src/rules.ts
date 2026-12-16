import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { parse as parseYaml } from "yaml";
import { z } from "zod";

import { CheckError, errorMessage } from "./errors.js";
import type { EvidenceItem, RuleContext, Scalar, TargetKind } from "./types.js";
import { buildCorpus, redact, snippetAround } from "./text.js";

const KINDS = ["github", "url", "npm", "pypi", "social", "install"] as const;

const scalar = z.union([z.string(), z.number(), z.boolean()]);

export interface RegexCondition {
  regex: { field: string; pattern: string; flags?: string };
}
export interface FactCondition {
  fact: string;
  op: "lt" | "lte" | "gt" | "gte" | "eq" | "neq" | "contains";
  value: Scalar;
}
export interface AllCondition {
  all: Condition[];
}
export interface AnyCondition {
  any: Condition[];
}
export interface NotCondition {
  not: Condition;
}
export type Condition = AllCondition | AnyCondition | NotCondition | RegexCondition | FactCondition;

const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ all: z.array(conditionSchema).min(1) }),
    z.object({ any: z.array(conditionSchema).min(1) }),
    z.object({ not: conditionSchema }),
    z.object({
      regex: z.object({
        field: z.string().min(1),
        pattern: z.string().min(1).max(400),
        flags: z.string().max(8).optional(),
      }),
    }),
    z.object({
      fact: z.string().min(1),
      op: z.enum(["lt", "lte", "gt", "gte", "eq", "neq", "contains"]),
      value: scalar,
    }),
  ]),
);

const ruleSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  signal: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  description: z.string().min(8),
  applies_to: z.array(z.enum(KINDS)).min(1),
  weight: z.number().int().min(0).max(100),
  evidence: z.string().min(1).optional(),
  when: conditionSchema,
  tests: z
    .array(
      z.object({
        name: z.string().min(1),
        expect: z.enum(["match", "no_match"]),
        kind: z.enum(KINDS).optional(),
        facts: z.record(z.string(), scalar).optional(),
        texts: z.record(z.string(), z.string()).optional(),
      }),
    )
    .min(1),
});

export interface RuleTest {
  name: string;
  expect: "match" | "no_match";
  kind?: TargetKind;
  facts?: Record<string, Scalar>;
  texts?: Record<string, string>;
}

export interface Rule {
  id: string;
  signal: string;
  description: string;
  applies_to: TargetKind[];
  weight: number;
  evidence?: string;
  when: Condition;
  tests: RuleTest[];
  file: string;
}

export function normalizeContext(input: {
  kind: TargetKind;
  facts?: Record<string, Scalar>;
  texts?: Record<string, string>;
  primaryUrl?: string;
}): RuleContext {
  const texts = { ...(input.texts ?? {}) };
  texts.corpus = buildCorpus(texts);
  return {
    kind: input.kind,
    facts: input.facts ?? {},
    texts,
    primaryUrl: input.primaryUrl,
  };
}

/** Limits that keep rule loading bounded for any rules directory, not only the shipped one. */
export const MAX_RULE_FILES = 500;
export const MAX_RULE_FILE_BYTES = 256 * 1024;

/**
 * Loads and validates the rules once and freezes them, for callers that check
 * several targets with one rule set (the shell hook). An empty rule set is an
 * error here: screening without rules would quietly weaken every verdict.
 */
export function loadRuleSet(dir: string): readonly Rule[] {
  const rules = loadRules(dir);
  if (rules.length === 0) throw new CheckError(`No rules found in ${dir}`, 2, "bad-rules");
  return Object.freeze(rules.map((rule) => deepFreeze(rule)));
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

export function loadRules(dir: string): Rule[] {
  let names: string[];
  try {
    if (!statSync(dir).isDirectory()) {
      throw new CheckError(`Rules path is not a directory: ${dir}`, 2, "bad-rules");
    }
    names = readdirSync(dir).filter((name) => name.endsWith(".yaml") || name.endsWith(".yml")).sort();
    if (names.length > MAX_RULE_FILES) {
      throw new CheckError(`Too many rule files in ${dir}: ${names.length} (limit ${MAX_RULE_FILES})`, 2, "bad-rules");
    }
  } catch (err) {
    if (err instanceof CheckError) throw err;
    throw new CheckError(`Could not read rules from ${dir}: ${errorMessage(err)}`, 2, "bad-rules");
  }
  const rules: Rule[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const file = path.join(dir, name);
    let raw: unknown;
    try {
      const stat = statSync(file);
      // A FIFO or device named *.yaml would block the synchronous read below.
      if (!stat.isFile()) throw new Error("not a regular file");
      const size = stat.size;
      if (size > MAX_RULE_FILE_BYTES) throw new Error(`file is ${size} bytes (limit ${MAX_RULE_FILE_BYTES})`);
      raw = parseYaml(readFileSync(file, "utf8"), { maxAliasCount: 0, schema: "core" });
    } catch (err) {
      throw new CheckError(`Could not parse ${name}: ${errorMessage(err)}`, 2, "bad-rules");
    }
    const parsed = ruleSchema.safeParse(raw);
    if (!parsed.success) {
      throw new CheckError(`Rule ${name} is invalid: ${parsed.error.issues.map((issue) => issue.message).join("; ")}`, 2, "bad-rules");
    }
    const rule: Rule = { ...parsed.data, file };
    if (seen.has(rule.id) || seen.has(`signal:${rule.signal}`)) {
      throw new CheckError(`Duplicate rule id or signal in ${name}: ${rule.id} / ${rule.signal}`, 2, "bad-rules");
    }
    seen.add(rule.id);
    seen.add(`signal:${rule.signal}`);
    validateCondition(rule, rule.when);
    for (const test of rule.tests) {
      const kind = test.kind ?? rule.applies_to[0];
      if (!kind || !rule.applies_to.includes(kind)) {
        throw new CheckError(`Rule ${rule.id} test “${test.name}” uses kind ${kind}, which is not in applies_to`, 2, "bad-rules");
      }
    }
    rules.push(rule);
  }
  return rules;
}

function validateCondition(rule: Rule, condition: Condition): void {
  if ("all" in condition) return condition.all.forEach((item) => validateCondition(rule, item));
  if ("any" in condition) return condition.any.forEach((item) => validateCondition(rule, item));
  if ("not" in condition) return validateCondition(rule, condition.not);
  if ("regex" in condition) {
    try {
      new RegExp(condition.regex.pattern, sanitizeFlags(condition.regex.flags));
    } catch (err) {
      throw new CheckError(`Rule ${rule.id} has an invalid regex: ${errorMessage(err)}`, 2, "bad-rules");
    }
  }
}

function sanitizeFlags(flags: string | undefined): string {
  return (flags ?? "").replace(/[^ims]/g, "");
}

export function conditionMatches(condition: Condition, context: RuleContext): { ok: boolean; match?: RegExpExecArray; field?: string } {
  if ("all" in condition) {
    for (const item of condition.all) {
      const result = conditionMatches(item, context);
      if (!result.ok) return { ok: false };
    }
    return { ok: true };
  }
  if ("any" in condition) {
    for (const item of condition.any) {
      const result = conditionMatches(item, context);
      if (result.ok) return result;
    }
    return { ok: false };
  }
  if ("not" in condition) return { ok: !conditionMatches(condition.not, context).ok };
  if ("regex" in condition) {
    const text = context.texts[condition.regex.field] ?? "";
    if (!text) return { ok: false };
    const expression = new RegExp(condition.regex.pattern, sanitizeFlags(condition.regex.flags));
    const match = expression.exec(text.slice(0, 200_000));
    return match ? { ok: true, match, field: condition.regex.field } : { ok: false };
  }
  const actual = context.facts[condition.fact];
  if (actual === undefined) return { ok: false };
  const expected = condition.value;
  switch (condition.op) {
    case "lt":
      return { ok: Number(actual) < Number(expected) };
    case "lte":
      return { ok: Number(actual) <= Number(expected) };
    case "gt":
      return { ok: Number(actual) > Number(expected) };
    case "gte":
      return { ok: Number(actual) >= Number(expected) };
    case "eq":
      return { ok: actual === expected || String(actual) === String(expected) };
    case "neq":
      return { ok: String(actual) !== String(expected) };
    case "contains":
      return { ok: String(actual).toLowerCase().includes(String(expected).toLowerCase()) };
    default:
      return { ok: false };
  }
}

export function applyRules(rules: readonly Rule[], context: RuleContext): EvidenceItem[] {
  const evidence: EvidenceItem[] = [];
  for (const rule of rules) {
    if (!rule.applies_to.includes(context.kind) || rule.weight <= 0) continue;
    const result = conditionMatches(rule.when, context);
    if (!result.ok) continue;
    const template = interpolate(rule.evidence ?? rule.description, context.facts);
    const snippet =
      result.match && result.field
        ? ` Match: ${snippetAround(context.texts[result.field] ?? "", result.match.index, result.match[0].length)}`
        : "";
    evidence.push({
      id: rule.signal,
      level: "risk",
      title: rule.description,
      detail: redact(`${template}${snippet}`),
      url: context.primaryUrl,
      weight: rule.weight,
      source: "rule",
    });
  }
  return evidence;
}

function interpolate(template: string, facts: Record<string, Scalar>): string {
  return template.replace(/\{\{facts\.([A-Za-z0-9_]+)\}\}/g, (_all, key: string) => {
    const value = facts[key];
    return value === undefined ? "unknown" : String(value);
  });
}

export interface RuleTestResult {
  ruleId: string;
  name: string;
  passed: boolean;
  message: string;
}

export function runRuleTests(rules: readonly Rule[]): RuleTestResult[] {
  const results: RuleTestResult[] = [];
  for (const rule of rules) {
    for (const test of rule.tests) {
      const kind = test.kind ?? rule.applies_to[0]!;
      const context = normalizeContext({
        kind,
        facts: test.facts,
        texts: test.texts,
        primaryUrl: "https://example.test/rule-fixture",
      });
      const matched = conditionMatches(rule.when, context).ok && rule.applies_to.includes(kind);
      const passed = test.expect === "match" ? matched : !matched;
      results.push({
        ruleId: rule.id,
        name: test.name,
        passed,
        message: passed ? "ok" : `expected ${test.expect} but the rule ${matched ? "matched" : "did not match"}`,
      });
    }
  }
  return results;
}
