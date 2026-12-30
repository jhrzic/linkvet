import { describe, expect, it } from "vitest";

import { classifyCommand } from "../src/hook-policy.js";
import { parseTarget } from "../src/parse.js";
import { rows, type Row } from "./coverage-rows.js";
import { mutators, pick, seededRandom, type Mutator } from "./mutations.js";

/**
 * Rewrites every row the hook reports into spellings that run the same install.
 *
 * - A rewritten command is never ignored.
 * - A command that had an unscreened part still has one.
 * - A target is never screened under another name. When a rewrite hides a target,
 *   the command is reported as unscreened.
 *
 * The seed is fixed, so a failure repeats. When a rewrite passes in silence, fix
 * src/ and add the command to coverage-rows.ts.
 */
const SEED = 20_261_230;
const TRIES_PER_ROW = 6;
const STACKED_PER_ROW = 40;

const reported = rows.filter((row) => row.expected !== "ignored");

/** What each target resolves to, so `'lodash'` and `lodash` compare equal. */
function names(targets: readonly string[]): string[] {
  const found = targets.flatMap((text) => {
    const { target } = parseTarget(text);
    if (target.kind === "npm" || target.kind === "pypi") return target.specs.map((spec) => `${target.kind}:${spec}`);
    if (target.kind === "install") return target.urls.map((url) => `run:${url}`);
    return [target.url];
  });
  return [...new Set(found)].sort();
}

/** Why the rewrite is a miss, or null when the hook handled it. */
function problem(row: Row, mutant: string, kind: Mutator["kind"]): string | null {
  const before = classifyCommand(row.command);
  let after: ReturnType<typeof classifyCommand>;
  let found: string[];
  try {
    after = classifyCommand(mutant);
    found = names(after.targets);
  } catch (error) {
    return `throws ${String(error)}`;
  }
  if (after.targets.length === 0 && after.uncovered.length === 0) return "ignored";
  if (before.uncovered.length > 0 && after.uncovered.length === 0) return "the unscreened part is no longer reported";
  const expected = names(before.targets);
  const wrong = found.filter((name) => !expected.includes(name));
  if (wrong.length > 0) return `screens ${wrong.join(", ")} instead of ${expected.join(", ") || "nothing"}`;
  const lost = expected.filter((name) => !found.includes(name));
  if (lost.length > 0 && (kind === "spelling" || after.uncovered.length === 0)) return `no longer screens ${lost.join(", ")}`;
  if (kind === "spelling" && before.uncovered.length === 0 && after.uncovered.length > 0) return "is no longer screened";
  return null;
}

function report(misses: Map<string, string>): string {
  const shown = [...misses].slice(0, 25).map(([mutant, why]) => `${JSON.stringify(mutant)}: ${why}`);
  return [`${misses.size} rewritten command(s) got past the hook:`, ...shown].join("\n");
}

describe("rewritten installs never pass in silence", () => {
  mutators.forEach((mutator, index) => {
    it(mutator.name, () => {
      const random = seededRandom(SEED + index);
      const misses = new Map<string, string>();
      let tried = 0;
      for (const row of reported) {
        for (let i = 0; i < TRIES_PER_ROW; i += 1) {
          const mutant = mutator.apply(row.command, random);
          if (mutant === null) break;
          if (mutant !== row.command) tried += 1;
          const why = problem(row, mutant, mutator.kind);
          if (why) misses.set(mutant, why);
        }
      }
      expect(tried).toBeGreaterThan(reported.length);
      expect(misses.size, report(misses)).toBe(0);
    });
  });

  it("two or three rewrites at once", () => {
    const random = seededRandom(SEED);
    const misses = new Map<string, string>();
    for (const row of reported) {
      for (let i = 0; i < STACKED_PER_ROW; i += 1) {
        let mutant = row.command;
        let kind: Mutator["kind"] = "spelling";
        const count = random() < 0.5 ? 2 : 3;
        for (let applied = 0; applied < count;) {
          const mutator = pick(mutators, random);
          const next = mutator.apply(mutant, random);
          // Some rewrites do not fit this command. Others always do, so this ends.
          if (next === null || next === mutant) continue;
          applied += 1;
          mutant = next;
          if (mutator.kind === "wrapping") kind = "wrapping";
        }
        const why = problem(row, mutant, kind);
        if (why) misses.set(mutant, why);
      }
    }
    expect(misses.size, report(misses)).toBe(0);
  }, 30_000);

  it("gives the same commands on every run", () => {
    const run = (): (string | null)[] => {
      const random = seededRandom(SEED);
      return mutators.map((mutator) => mutator.apply("npm install lodash", random));
    };
    expect(run()).toEqual(run());
  });
});
