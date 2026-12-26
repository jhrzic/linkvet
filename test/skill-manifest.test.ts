import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseFrontmatter(markdown: string): Record<string, unknown> {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!match) {
    throw new Error("Missing YAML frontmatter");
  }
  return parse(match[1]) as Record<string, unknown>;
}

describe("SkillEvaluator Tier 1 alignment", () => {
  it("keeps plugins/linkvet/skills/inspect/SKILL.md within SkillEvaluator schema limits", () => {
    const raw = readFileSync(resolve(ROOT, "plugins/linkvet/skills/inspect/SKILL.md"), "utf8");
    const fm = parseFrontmatter(raw);

    expect(typeof fm.name).toBe("string");
    expect(String(fm.name)).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
    expect(String(fm.name).length).toBeGreaterThanOrEqual(1);
    expect(String(fm.name).length).toBeLessThanOrEqual(64);
    expect(String(fm.name)).not.toMatch(/anthropic|claude/i);

    expect(typeof fm.description).toBe("string");
    expect(String(fm.description).length).toBeGreaterThanOrEqual(1);
    expect(String(fm.description).length).toBeLessThanOrEqual(1024);

    expect(fm.alwaysApply).toBeUndefined();
    expect(fm.globs).toBeUndefined();
    expect(String(fm["argument-hint"] ?? "")).not.toMatch(/[<>]/);
    expect(raw.split(/\r?\n/).length).toBeLessThanOrEqual(500);
  });

  it("ships a valid SkillSpector baseline example template", () => {
    const raw = readFileSync(resolve(ROOT, ".skillspector-baseline.example.yaml"), "utf8");
    const doc = parse(raw) as Record<string, unknown>;

    expect(doc.version).toBe(2);
    expect(Array.isArray(doc.rules)).toBe(true);
    expect(Array.isArray(doc.fingerprints)).toBe(true);
    expect(raw).toContain("replace that");
    expect(raw).toContain("# - id: \"EA1\"");
  });

  it("ships a valid SkillEvaluator policy overlay example", () => {
    const raw = readFileSync(resolve(ROOT, "examples/skill-security-config.yaml"), "utf8");
    const doc = parse(raw) as Record<string, unknown>;
    const overrides = doc.severity_overrides;

    expect(doc.profile).toBe("default");
    expect(overrides).toEqual(expect.any(Object));
    expect(overrides).not.toBeNull();
    expect(Array.isArray(overrides)).toBe(false);
    expect((overrides as Record<string, unknown>)["LICENSE.*"]).toBe("critical");
  });

  it("ships a least-privilege skill-security GitHub Actions workflow", () => {
    const raw = readFileSync(resolve(ROOT, ".github/workflows/skill-security.yml"), "utf8");
    const doc = parse(raw) as {
      permissions?: Record<string, string>;
      jobs?: Record<string, { permissions?: Record<string, string>; steps?: unknown[] }>;
    };

    expect(doc.permissions).toEqual({ contents: "read" });
    expect(doc.jobs?.skillspector?.permissions).toEqual({
      contents: "read",
      "security-events": "write",
    });
    expect(doc.jobs?.["skillevaluator-tier1"]?.permissions).toEqual({ contents: "read" });
    expect(doc.jobs?.skillspector?.steps?.length).toBeGreaterThan(0);
    expect(doc.jobs?.["skillevaluator-tier1"]?.steps?.length).toBeGreaterThan(0);
    expect(raw).toContain("--no-llm");
    expect(raw).toContain("skillspector.sarif");
    expect(raw).toContain("--require-hashes -r .github/requirements-skillspector.txt");
    expect(raw).toContain("--require-hashes -r .github/requirements-skillevaluator.txt");
    expect(raw).toContain("api.osv.dev");
  });

  it("pins SkillSpector and SkillEvaluator in hash-locked requirement files", () => {
    const skillspector = readFileSync(resolve(ROOT, ".github/requirements-skillspector.txt"), "utf8");
    const skillevaluator = readFileSync(resolve(ROOT, ".github/requirements-skillevaluator.txt"), "utf8");

    expect(skillspector).toMatch(/^skillspector==2\.14\.0 \\$/m);
    expect(skillevaluator).toMatch(/^skillevaluator==1\.5\.0 \\$/m);
    expect(skillspector).toContain("--hash=sha256:");
    expect(skillevaluator).toContain("--hash=sha256:");
  });
});
