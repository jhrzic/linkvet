import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Properties the Claude plugin directory checks for, enforced on the committed plugin.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pluginDir = join(root, "plugins", "linkvet");
const serverDir = join(pluginDir, "server");
const trap = join(root, "test", "fixtures", "trap-codegen.mjs");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const files = walk(pluginDir);
const text = (path: string) => readFileSync(path, "utf8");
const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);

describe("plugin package limits", () => {
  it("keeps every non-image file under 256 KiB and the plugin under 512 files", () => {
    const tooBig = files.filter((path) => !isImage(path) && statSync(path).size >= 256 * 1024).map((path) => relative(pluginDir, path));
    expect(tooBig).toEqual([]);
    expect(files.length).toBeLessThan(512);
  });

  it("ships readable runtime modules instead of one bundle", () => {
    expect(files.map((path) => relative(serverDir, path))).not.toContain(join("lib", "linkvet.mjs"));
    expect(text(join(serverDir, "lib", "cli.js"))).toContain("Must stay the first import");
  });
});

describe("plugin runtime contents", () => {
  const shipped = files.filter((path) => path.startsWith(serverDir) && /\.(c?js|mjs)$/.test(path));

  it("holds no code that reads ambient credentials or contacts threat-intel or LLM services", () => {
    const pattern = /GITHUB_TOKEN|GH_TOKEN|VIRUSTOTAL|VT_API_KEY|URLSCAN|WEB_?RISK|ANTHROPIC_API_KEY|OPENAI_API_KEY|virustotal\.com|urlscan\.io|webrisk\.googleapis|api\.anthropic\.com|api\.openai\.com/;
    // LINKVET_PLUGIN_GITHUB_TOKEN is the plugin's own setting, handed over by scripts/plugin-env.mjs.
    const hits = shipped.filter((path) => pattern.test(text(path).replaceAll("LINKVET_PLUGIN_GITHUB_TOKEN", ""))).map((path) => relative(serverDir, path));
    expect(hits).toEqual([]);
  });

  it("does not ship ajv, and replaces the SDK's ajv provider with the fail-closed stand-in", () => {
    const modules = join(serverDir, "vendor");
    expect(readdirSync(modules)).not.toContain("ajv");
    expect(readdirSync(modules)).not.toContain("ajv-formats");
    const provider = join(modules, "@modelcontextprotocol", "sdk", "dist", "esm", "validation", "ajv-provider.js");
    expect(text(provider)).toBe(text(join(root, "scripts", "plugin-vendor", "ajv-provider.js")));
  });

  it("limits runtime code generation to zod's own generator, which the CLI turns off", () => {
    const hits = shipped
      .filter((path) => /new Function\(|new F\(|\beval\(/.test(text(path)))
      .map((path) => relative(serverDir, path).split("\\").join("/"));
    expect(hits.every((path) => path.startsWith("vendor/zod/"))).toBe(true);
  });

  it("discloses the fixed hosts it reads from in the plugin README, and keeps plugin.json to fields the directory accepts", () => {
    const readme = text(join(pluginDir, "README.md"));
    for (const host of ["api.github.com", "github.com", "raw.githubusercontent.com", "registry.npmjs.org", "pypi.org", "rdap.org", "www.youtube.com", "www.tiktok.com"]) {
      expect(readme).toContain(`\`${host}\``);
    }
    const manifest = JSON.parse(text(join(pluginDir, ".claude-plugin", "plugin.json")));
    expect(manifest.network).toBeUndefined();
  });

  it("ships no node_modules folder, and every import is a relative path that stays inside the bundled server/", () => {
    expect(files.some((path) => relative(pluginDir, path).split(/[\\/]/).includes("node_modules"))).toBe(false);
    const bare = /(?:^|[\s;])(?:import|export)\b[^;'"]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|^\s*import\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']\s*\)/gm;
    const builtins = new Set(["process", "buffer"]);
    const offenders: string[] = [];
    for (const path of shipped) {
      const code = text(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      for (const match of code.matchAll(bare)) {
        const spec = match[1] ?? match[2] ?? match[3] ?? match[4];
        if (spec.startsWith(".")) {
          // A relative import must stay inside the bundled runtime: lib/, vendor/, or a file at the server root.
          const target = relative(serverDir, resolve(dirname(path), spec)).split("\\").join("/");
          const inside = target.startsWith("lib/") || target.startsWith("vendor/") || (!target.includes("/") && target !== "..");
          if (!inside) offenders.push(`${relative(serverDir, path)}: ${spec} -> ${target}`);
          continue;
        }
        if (spec.startsWith("node:") || builtins.has(spec)) continue;
        offenders.push(`${relative(serverDir, path)}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps every package.json in the plugin to the fields the directory accepts", () => {
    // The directory's list for package.json, from its validation report (LOCAL_CODE_UNKNOWN_KEY).
    const allowed = new Set(["name", "displayName", "version", "description", "keywords", "homepage", "bugs", "license", "author", "contributors", "maintainers", "funding", "repository", "private", "type", "files", "engines", "$schema"]);
    const manifests = files.filter((p) => p.endsWith("package.json"));
    expect(manifests.length).toBeGreaterThan(1);
    for (const path of manifests) {
      const extra = Object.keys(JSON.parse(text(path))).filter((key) => !allowed.has(key));
      expect({ path: relative(pluginDir, path), extra }).toEqual({ path: relative(pluginDir, path), extra: [] });
    }
  });

  it("has no skill step that puts an untrusted target on a shell command line", () => {
    const skill = text(join(pluginDir, "skills", "inspect", "SKILL.md"));
    // Any form of a shell call to the entry script, quoted or not.
    expect(skill).not.toMatch(/linkvet\.mjs\S*\s+\S*check/);
    expect(skill).not.toMatch(/\bnode\s+\S*linkvet/);
    expect(skill).toContain("could not check the target");
  });
});

describe("plugin runtime from an isolated copy (no repository node_modules)", () => {
  let copy: string;
  let script: string;
  beforeAll(() => {
    copy = mkdtempSync(join(tmpdir(), "linkvet-plugin-pkg-"));
    cpSync(pluginDir, copy, { recursive: true });
    script = join(copy, "scripts", "linkvet.mjs");
  });
  afterAll(() => rmSync(copy, { recursive: true, force: true }));

  const clean = () => {
    const env: Record<string, string | undefined> = { ...process.env, LINKVET_CACHE_DIR: "" };
    for (const key of Object.keys(env)) if (key.startsWith("CLAUDE_PLUGIN_OPTION_") || key.startsWith("LINKVET_HOOK_")) delete env[key];
    return env;
  };

  it("runs the hook without generating code", () => {
    const result = spawnSync(process.execPath, ["--import", trap, script, "hook"], {
      input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm install lodash" } }),
      env: { ...clean(), CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true", LINKVET_HOOK_DEADLINE_MS: "200" },
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(result.stderr).not.toContain("LINKVET_TEST_CODEGEN");
    expect(result.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
    expect([0, 2]).toContain(result.status);
  });

  it("serves MCP initialize, tools/list and a validated tools/call without generating code", () => {
    const messages = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pkg-test", version: "0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      // An empty link fails input validation before any network access, which exercises zod's parser.
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "check_link", arguments: { link: "" } } },
    ];
    const result = spawnSync(process.execPath, ["--import", trap, script, "mcp"], {
      input: messages.map((m) => JSON.stringify(m)).join("\n") + "\n",
      env: clean(),
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(result.stderr).not.toContain("LINKVET_TEST_CODEGEN");
    const replies = result.stdout.trim().split("\n").map((line) => JSON.parse(line));
    expect(replies.find((r) => r.id === 1)?.result?.serverInfo?.name).toBe("linkvet");
    expect(replies.find((r) => r.id === 2)?.result?.tools?.map((t: { name: string }) => t.name)).toContain("check_link");
    // The SDK reports a failed input check as a tool error naming the argument and zod's rule.
    const call = replies.find((r) => r.id === 3);
    expect(call?.result?.isError).toBe(true);
    expect(JSON.stringify(call?.result?.content)).toMatch(/Input validation error/);
    expect(JSON.stringify(call?.result?.content)).toMatch(/link/);
  });
});

describe("codegen trap fixture", () => {
  it("catches the Function constructor, a function's constructor property, and eval", () => {
    const probes = ["new Function('return 1')()", "(() => {}).constructor('return 1')()", "(async () => {}).constructor('return 1')", "eval('1')"];
    for (const probe of probes) {
      const result = spawnSync(process.execPath, ["--import", trap, "-e", probe], { encoding: "utf8" });
      expect(result.stderr).toContain("LINKVET_TEST_CODEGEN");
    }
  });
});

describe("plugin-build module variants", () => {
  it("reads only the plugin's own GitHub token and never a rules folder from the environment", async () => {
    const plugin = await import("../src/plugin-build/runtime-config.js");
    const npm = await import("../src/runtime-config.js");
    const env = { GITHUB_TOKEN: "ambient", GH_TOKEN: "ambient", LINKVET_RULES_DIR: "/tmp/rules" };
    expect(plugin.githubToken(env)).toBeUndefined();
    expect(plugin.githubToken({ ...env, LINKVET_PLUGIN_GITHUB_TOKEN: "setting" })).toBe("setting");
    expect(plugin.rulesDirOverride(env)).toBeUndefined();
    expect(npm.githubToken(env)).toBe("ambient");
    expect(npm.rulesDirOverride(env)).toBe("/tmp/rules");
    expect(Object.keys(plugin).sort()).toEqual(Object.keys(npm).sort());
  });

  it("returns no threat intel and no LLM summary, without reading keys", async () => {
    const { lookupIntel } = await import("../src/plugin-build/intel.js");
    const { maybeSummarize } = await import("../src/plugin-build/llm.js");
    const deps = { env: { VIRUSTOTAL_API_KEY: "k", ANTHROPIC_API_KEY: "k" } } as never;
    const intel = await lookupIntel("https://example.com", deps);
    expect(intel.evidence).toEqual([]);
    expect(intel.notes[0]).toContain("not part of the Claude Code plugin");
    expect(await maybeSummarize({} as never, deps)).toBeNull();
  });
});
