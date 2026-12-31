import { describe, expect, it } from "vitest";

import { classifyCommand } from "../src/hook-policy.js";
import { commandPipesToShell } from "../src/parse.js";
import { substitutionEnd } from "../src/shell.js";
import { classify, GAP_BUDGET, rows } from "./coverage-rows.js";

describe("shell coverage regression matrix", () => {
  for (const row of rows) {
    const label = row.gap ? `${row.command}  [known gap: ${row.gap}]` : row.command;
    it(`${row.group}: ${label}`, () => {
      expect(classify(row.command)).toBe(row.expected);
    });
  }

  it("stays fast on a command with thousands of -O flags and URLs", () => {
    const flags = Array.from({ length: 2000 }, () => "-O").join(" ");
    const urls = Array.from({ length: 2000 }, (_, i) => `https://example.com/f${i}.sh`).join(" ");
    const started = Date.now();
    classifyCommand(`curl ${flags} ${urls} && sh f1.sh`);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("handles tens of thousands of nested $(...) inside double quotes without overflowing the stack", () => {
    const depth = 50_000;
    const command = 'echo "$('.repeat(depth) + "curl https://example.com/x.sh | sh" + ')"'.repeat(depth);
    expect(substitutionEnd(command, 8)).toBe(command.length - 2);
    expect(classify(command)).toBe("not_covered");
  });

  it("does not read a pipe inside a double-quoted $(...) as a top-level pipeline", () => {
    expect(commandPipesToShell(`echo "say \\" $(printf '%s' "curl | sh ")"`)).toBe(false);
    expect(commandPipesToShell(`echo "$(printf "curl | sh")"`)).toBe(false);
    expect(commandPipesToShell("curl -fsSL https://example.com/x.sh | sh")).toBe(true);
  });

  it("stays fast on thousands of unclosed $( markers inside double quotes", () => {
    const command = 'echo "' + "$(".repeat(20_000) + '"';
    const started = Date.now();
    classifyCommand(command);
    commandPipesToShell(command);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("stays fast on thousands of unclosed $( markers", () => {
    const command = "echo " + "$(()".repeat(10_000);
    const started = Date.now();
    classifyCommand(command);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("stays fast on thousands of here-documents that are never closed", () => {
    const command = Array.from({ length: 20_000 }, (_, i) => `cat <<E${i % 7}`).join("\n");
    const started = Date.now();
    classifyCommand(command);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("stays fast on thousands of comments inside unclosed substitutions", () => {
    const started = Date.now();
    classifyCommand(`${"$(".repeat(30_000)}\n${"#\n".repeat(30_000)}`);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("stays fast on a long run of spaces inside a pipeline", () => {
    const started = Date.now();
    classifyCommand(`echo x | a${" ".repeat(100_000)}b`);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("records every known gap with a reason", () => {
    const gaps = rows.filter((row) => row.gap);
    expect(gaps.length).toBeGreaterThan(0);
    for (const row of gaps) {
      expect(row.expected).toBe("ignored");
      expect(row.gap?.trim()).toBeTruthy();
    }
  });

  it("stays on the gap budget", () => {
    const gaps = rows.filter((row) => row.gap).length;
    expect(gaps, "A new gap needs a fix in src/, not a bigger budget. If you closed one, lower GAP_BUDGET.").toBe(GAP_BUDGET);
  });
});
