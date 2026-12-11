import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// @ts-expect-error plain ESM script shipped inside the plugin, no type declarations
import { AMBIENT_CREDENTIALS, cliArgs, failsClosed, hookArgs, pluginEnv, stricter, strictModeToMode } from "../plugins/linkvet/scripts/plugin-env.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
const entryScript = join(root, "plugins", "linkvet", "scripts", "linkvet.mjs");

/** Copies the plugin outside the repository, so Node cannot resolve a dependency from the repository's node_modules. */
function isolatedPlugin(): string {
  const dir = mkdtempSync(join(tmpdir(), "linkvet-plugin-"));
  cpSync(join(root, "plugins", "linkvet"), dir, { recursive: true });
  return dir;
}

function runPluginHook(payload: unknown, env: Record<string, string> = {}, script = entryScript, nodeArgs: string[] = []) {
  const clean: Record<string, string | undefined> = { ...process.env };
  for (const key of Object.keys(clean)) {
    if (key.startsWith("CLAUDE_PLUGIN_OPTION_") || key.startsWith("LINKVET_HOOK_")) delete clean[key];
  }
  return spawnSync(process.execPath, [...nodeArgs, script, "hook"], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env: { ...clean, LINKVET_CACHE_DIR: "", ...env },
    encoding: "utf8",
    timeout: 30_000,
  });
}

describe("plugin manifests", () => {
  it("keeps the plugin, marketplace and package versions and descriptions in step", () => {
    const pkg = readJson("package.json");
    const plugin = readJson("plugins/linkvet/.claude-plugin/plugin.json");
    const market = readJson(".claude-plugin/marketplace.json");
    const bundled = readJson("plugins/linkvet/server/package.json");
    expect(plugin.name).toBe(pkg.name);
    expect(plugin.version).toBe(pkg.version);
    expect(bundled.version).toBe(pkg.version);
    const entry = market.plugins.find((p: { name: string }) => p.name === plugin.name);
    expect(entry.version).toBe(pkg.version);
    const lock = readJson("package-lock.json");
    expect(lock.version).toBe(pkg.version);
    expect(lock.packages[""].version).toBe(pkg.version);
    expect(entry.description).toBe(plugin.description);
    expect(entry.source).toBe("./plugins/linkvet");
    // The release notes and the README sample name the same version.
    expect(readFileSync(join(root, "docs/claude-integration/RELEASE.md"), "utf8").split("\n")[0]).toContain(`v${pkg.version}`);
    expect(readFileSync(join(root, "README.md"), "utf8")).toContain(`"version": "${pkg.version}"`);
  });

  it("ships the same rules as the package", () => {
    const shipped = readFileSync(join(root, "plugins/linkvet/server/rules/discord-webhook.yaml"), "utf8");
    expect(shipped).toBe(readFileSync(join(root, "rules/discord-webhook.yaml"), "utf8"));
  });
});

describe("plugin hook settings", () => {
  it("maps the strict_mode toggle to a hook mode", () => {
    expect(strictModeToMode("true")).toBe("enforce");
    // Off is no preference, so audit_only or LINKVET_HOOK_MODE can apply.
    expect(strictModeToMode("false")).toBeUndefined();
    expect(strictModeToMode(undefined)).toBeUndefined();
    expect(strictModeToMode("yes")).toBe("yes");
    expect(strictModeToMode("TRUE")).toBe("enforce");
  });

  it("maps audit_only to audit, and lets strict mode or the environment override it", () => {
    expect(hookArgs({ CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "true" })).toEqual(["node", "linkvet", "hook", "--mode", "audit"]);
    expect(hookArgs({ CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "true", CLAUDE_PLUGIN_OPTION_STRICT_MODE: "false" })).toEqual(["node", "linkvet", "hook", "--mode", "audit"]);
    expect(hookArgs({ CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "true", CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" })).toEqual(["node", "linkvet", "hook", "--mode", "enforce"]);
    expect(hookArgs({ CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "true", LINKVET_HOOK_MODE: "advisory" })).toEqual(["node", "linkvet", "hook", "--mode", "advisory"]);
    expect(hookArgs({ CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "maybe" })).toEqual(["node", "linkvet", "hook", "--mode", "maybe"]);
    expect(failsClosed("hook", { CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "true" })).toBe(false);
    expect(failsClosed("hook", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "false" })).toBe(false);
  });

  it("keeps the stricter of the plugin setting and the environment", () => {
    const rank = { advisory: 0, enforce: 1 };
    expect(stricter("advisory", "enforce", rank)).toBe("enforce");
    expect(stricter("enforce", "advisory", rank)).toBe("enforce");
    expect(stricter("advisory", undefined, rank)).toBe("advisory");
    expect(stricter(undefined, "", rank)).toBeUndefined();
    // An unknown value is passed through so LinkVet fails closed on it.
    expect(stricter("advisory", "enforc", rank)).toBe("enforc");
  });

  it("builds linkvet hook arguments", () => {
    expect(hookArgs({})).toEqual(["node", "linkvet", "hook"]);
    expect(hookArgs({ CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true", CLAUDE_PLUGIN_OPTION_BLOCK_ON: "high" }))
      .toEqual(["node", "linkvet", "hook", "--mode", "enforce", "--block", "high"]);
    expect(hookArgs({ CLAUDE_PLUGIN_OPTION_STRICT_MODE: "false", LINKVET_HOOK_MODE: "enforce", CLAUDE_PLUGIN_OPTION_BLOCK_ON: "high", LINKVET_HOOK_BLOCK: "suspicious" }))
      .toEqual(["node", "linkvet", "hook", "--mode", "enforce", "--block", "suspicious"]);
  });
});

describe("plugin credentials", () => {
  it("drops ambient credentials, disables intel and LLM lookups, and uses only the plugin's GitHub token", () => {
    const env: Record<string, string> = Object.fromEntries(AMBIENT_CREDENTIALS.map((key: string) => [key, "ambient"]));
    env.CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN = "from-plugin";
    pluginEnv(env);
    for (const key of AMBIENT_CREDENTIALS) expect(env[key]).toBeUndefined();
    expect(env.LINKVET_PLUGIN_GITHUB_TOKEN).toBe("from-plugin");
    expect(env.LINKVET_DISABLE_INTEL).toBe("1");
  });

  it("does not use an ambient GitHub token or an unsubstituted placeholder", () => {
    const env: Record<string, string> = { GITHUB_TOKEN: "ambient", GH_TOKEN: "ambient", LINKVET_PLUGIN_GITHUB_TOKEN: "${user_config.github_token}" };
    pluginEnv(env);
    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.LINKVET_PLUGIN_GITHUB_TOKEN).toBeUndefined();
  });

  it("never reads an inherited LINKVET_PLUGIN_GITHUB_TOKEN, for any command", () => {
    for (const command of ["hook", "check", "mcp"]) {
      const env: Record<string, string> = { LINKVET_PLUGIN_GITHUB_TOKEN: "inherited" };
      pluginEnv(env, command);
      expect(env.GITHUB_TOKEN).toBeUndefined();
      expect(env.LINKVET_PLUGIN_GITHUB_TOKEN).toBeUndefined();
    }
  });

  it("hands the MCP server the github_token setting under the one name the directory accepts", () => {
    const mcp = readJson("plugins/linkvet/.mcp.json").mcpServers.linkvet;
    expect(mcp.env).toEqual({ CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN: "${user_config.github_token}" });
    const env: Record<string, string> = { CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN: "from-setting", LINKVET_PLUGIN_GITHUB_TOKEN: "inherited" };
    pluginEnv(env, "mcp");
    expect(env.LINKVET_PLUGIN_GITHUB_TOKEN).toBe("from-setting");
    // The runtime reads only LINKVET_PLUGIN_GITHUB_TOKEN; the option name is removed after the handoff.
    expect(env.CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN).toBeUndefined();
    // An unset sensitive option can arrive as the literal placeholder: no token then.
    const unset: Record<string, string> = { CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN: "${user_config.github_token}" };
    pluginEnv(unset, "mcp");
    expect(unset.LINKVET_PLUGIN_GITHUB_TOKEN).toBeUndefined();
  });

  it("keeps the lookup cache in the plugin's data folder unless LINKVET_CACHE_DIR is set", () => {
    const data = join(tmpdir(), "plugin-data");
    expect(pluginEnv({ CLAUDE_PLUGIN_DATA: data }).LINKVET_CACHE_DIR).toBe(join(data, "cache"));
    expect(pluginEnv({ CLAUDE_PLUGIN_DATA: data, LINKVET_CACHE_DIR: "" }).LINKVET_CACHE_DIR).toBe("");
    expect(pluginEnv({ CLAUDE_PLUGIN_DATA: data, LINKVET_CACHE_DIR: "/elsewhere" }).LINKVET_CACHE_DIR).toBe("/elsewhere");
    expect(pluginEnv({}).LINKVET_CACHE_DIR).toBeUndefined();
    expect(pluginEnv({ CLAUDE_PLUGIN_DATA: "${CLAUDE_PLUGIN_DATA}" }).LINKVET_CACHE_DIR).toBeUndefined();
  });

  it("only runs the hook, mcp, and single-target check subcommands", () => {
    expect(cliArgs("mcp", {})).toEqual(["node", "linkvet", "mcp"]);
    expect(cliArgs("rules", {})).toBeUndefined();
    expect(cliArgs("check", {}, ["npm install lodash"])).toEqual(["node", "linkvet", "--json", "--fail-on", "never", "--", "npm install lodash"]);
    expect(cliArgs("check", {}, [])).toBeUndefined();
    expect(cliArgs("check", {}, ["a", "b"])).toBeUndefined();
    for (const word of ["mcp", "hook", "rules"]) expect(cliArgs("check", {}, [word])?.at(-1)).toBe(` ${word}`);
  });
});

describe("plugin hook process (bundled runtime, no network)", () => {
  it("allows a command that is not an install or clone", () => {
    const result = runPluginHook({ tool_name: "Bash", tool_input: { command: "ls -la" } });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("allows a malformed payload in advisory mode", () => {
    const result = runPluginHook("{not json");
    expect(result.status).toBe(0);
  });

  it("blocks a malformed payload in strict mode", () => {
    const result = runPluginHook("{not json", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" });
    expect(result.status).toBe(2);
  });

  it("blocks when a setting is invalid instead of falling back to advisory", () => {
    const result = runPluginHook({ tool_name: "Bash", tool_input: { command: "ls" } }, { LINKVET_HOOK_MODE: "enforc" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("LINKVET_HOOK_MODE");
  });

  it("still runs when the plugin is reached through a symlink", () => {
    // macOS /var is a symlink to /private/var, and dotfile setups symlink ~/.claude.
    const dir = mkdtempSync(join(tmpdir(), "linkvet-plugin-link-"));
    try {
      const link = join(dir, "linkvet");
      symlinkSync(join(root, "plugins", "linkvet"), link, "dir");
      const result = runPluginHook({ tool_name: "Bash", tool_input: { command: "npm --prefix x install foo" } }, { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" }, join(link, "scripts", "linkvet.mjs"));
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("could not be screened");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks an install shape it cannot screen in strict mode", () => {
    const result = runPluginHook({ tool_name: "Bash", tool_input: { command: "npm --prefix x install foo" } }, { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" });
    expect(result.status).toBe(2);
  });
});

describe("plugin hook process: rules and cancellation (bundled runtime, no network)", () => {
  const hangDns = join(root, "test", "fixtures", "hang-dns.mjs");
  const install = { tool_name: "Bash", tool_input: { command: "npm install lodash" } };

  it("audit_only reports an unsupported install without blocking or asking, and cannot weaken strict", () => {
    const brew = { tool_name: "Bash", tool_input: { command: "brew install --dry-run cowsay" } };
    const audit = runPluginHook(brew, { CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "true" });
    expect(audit.status).toBe(0);
    const out = JSON.parse(audit.stdout);
    expect(out.systemMessage).toContain("ran unscanned");
    expect(out.systemMessage).toContain("status: NOT_COVERED");
    expect(out.hookSpecificOutput).toBeUndefined();
    for (const env of [
      { CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "true", CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" },
      { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true", LINKVET_HOOK_MODE: "audit" },
      { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true", LINKVET_HOOK_MODE: "advisory" },
    ]) {
      const strict = runPluginHook(brew, env);
      expect(strict.status).toBe(2);
      expect(strict.stderr).toContain("does not mean it is malicious");
    }
  });

  it("blocks in strict mode when the rules cannot be loaded, and warns in advisory", () => {
    const copy = isolatedPlugin();
    try {
      rmSync(join(copy, "server", "rules"), { recursive: true, force: true });
      const script = join(copy, "scripts", "linkvet.mjs");
      const strict = runPluginHook(install, { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" }, script);
      expect(strict.status).toBe(2);
      expect(strict.stderr).toContain("The rules could not be loaded");
      expect(strict.stderr).toContain("status: SCAN_FAILED");
      const advisory = runPluginHook(install, {}, script);
      expect(advisory.status).toBe(0);
      expect(JSON.parse(advisory.stdout).systemMessage).toContain("The rules could not be loaded");
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  it("always uses its shipped rules and ignores LINKVET_RULES_DIR", () => {
    // DNS never answers, so the check ends at the deadline without a network call. If the
    // environment could replace the rules, the missing folder would be reported first.
    const result = runPluginHook(install, { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true", LINKVET_RULES_DIR: join(tmpdir(), "linkvet-no-rules-here"), LINKVET_HOOK_DEADLINE_MS: "300" }, entryScript, ["--import", hangDns]);
    expect(result.status).toBe(2);
    expect(result.stderr).not.toContain("The rules could not be loaded");
    expect(result.stderr).toContain("status: SCAN_FAILED");
  });

  for (const [label, env, code] of [
    ["strict blocks", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" }, 2],
    ["advisory allows with a warning", {}, 0],
  ] as const) {
    it(`${label} at the deadline while a DNS lookup that cannot be cancelled is still pending`, () => {
      const started = Date.now();
      const result = runPluginHook(install, { ...env, LINKVET_HOOK_DEADLINE_MS: "300" }, entryScript, ["--import", hangDns]);
      const elapsed = Date.now() - started;
      expect(result.stderr).toContain("hang-dns: lookup started");
      expect(result.status).toBe(code);
      // Node start-up plus the 0.3 s budget; the hung lookup does not keep the process alive.
      expect(elapsed).toBeLessThan(5000);
      const text = code === 2 ? result.stderr : JSON.parse(result.stdout).systemMessage as string;
      expect(text).toContain("screening deadline of 0.3 s");
      expect(text).toContain("status: SCAN_FAILED");
    });
  }
});

describe("plugin hook timeouts and runtime guard", () => {
  const guard = join(root, "plugins", "linkvet", "scripts", "node-guard.sh");

  it("registers the screening hook inside a 90 s timeout and the Node-free guard beside it", () => {
    const hooks = readJson("plugins/linkvet/hooks/hooks.json").hooks;
    const pre = hooks.PreToolUse[0];
    expect(pre.matcher).toBe("Bash");
    const [main, nodeGuard] = pre.hooks;
    expect(main.command).toBe("node");
    expect(main.timeout).toBe(90);
    expect(nodeGuard.command).toContain("node-guard.sh\" pretooluse");
    expect(nodeGuard.args).toBeUndefined();
    expect(hooks.SessionStart[0].hooks[0].command).toContain("node-guard.sh\" session-start");
  });

  it("blocks through the bundled runtime when the deadline setting is invalid", () => {
    const result = runPluginHook({ tool_name: "Bash", tool_input: { command: "ls" } }, { LINKVET_HOOK_DEADLINE_MS: "95000" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("LINKVET_HOOK_DEADLINE_MS");
  });

  for (const [label, env, code] of [
    ["advisory allows", {}, 0],
    ["strict blocks", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" }, 2],
  ] as const) {
    it(`${label} when the hook itself hangs past the watchdog`, async () => {
      // stdin is never closed, so the hook cannot finish on its own.
      const clean: Record<string, string | undefined> = { ...process.env };
      for (const key of Object.keys(clean)) {
        if (key.startsWith("CLAUDE_PLUGIN_OPTION_") || key.startsWith("LINKVET_HOOK_")) delete clean[key];
      }
      const child = spawn(process.execPath, [entryScript, "hook"], {
        env: { ...clean, LINKVET_CACHE_DIR: "", LINKVET_PLUGIN_WATCHDOG_MS: "300", ...env },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      const started = Date.now();
      const exited = await new Promise<number | null>((resolve) => child.once("exit", (status) => resolve(status)));
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(exited).toBe(code);
      expect(stderr).toContain("did not finish");
      expect(stderr).toContain("linkvet status: SCAN_FAILED");
    });
  }

  function runGuard(event: string, env: Record<string, string>, withNode: boolean) {
    // A PATH with the few tools the guard uses and, unless asked, no node.
    const bin = mkdtempSync(join(tmpdir(), "linkvet-guard-bin-"));
    try {
      for (const tool of ["tr", "sed", "dirname"]) {
        const found = spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
        symlinkSync(found, join(bin, tool));
      }
      if (withNode) symlinkSync(process.execPath, join(bin, "node"));
      return spawnSync("/bin/sh", [guard, event], { env: { PATH: bin, ...env }, encoding: "utf8" });
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  }

  it("warns at session start when node is missing, without blocking", () => {
    const result = runGuard("session-start", {}, false);
    expect(result.status).toBe(0);
    const body = JSON.parse(result.stdout);
    expect(body.systemMessage).toContain("LinkVet hook is inactive");
    expect(body.hookSpecificOutput.additionalContext).toContain("not screened");
  });

  it("blocks every Bash call in strict mode when node is missing", () => {
    for (const env of [{ CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" }, { LINKVET_HOOK_MODE: "enforce" }, { LINKVET_HOOK_MODE: "enforc" }, { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "false", CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "maybe" }]) {
      const result = runGuard("pretooluse", env, false);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("linkvet blocked the command");
    }
  });

  it("stays silent in advisory mode when node is missing (the session-start warning is the report)", () => {
    for (const env of [{ CLAUDE_PLUGIN_OPTION_STRICT_MODE: "false" }, { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "false", CLAUDE_PLUGIN_OPTION_AUDIT_ONLY: "True" }]) {
      const result = runGuard("pretooluse", env, false);
      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");
    }
  });

  it("passes when node and the runtime are present", () => {
    expect(runGuard("pretooluse", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" }, true).status).toBe(0);
    const start = runGuard("session-start", {}, true);
    expect(start.status).toBe(0);
    expect(start.stdout).toBe("");
  });

  it("uses CLAUDE_PLUGIN_ROOT when Claude Code sets it, and counts a wrong root as a missing runtime", () => {
    const pluginRoot = join(root, "plugins", "linkvet");
    expect(runGuard("pretooluse", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true", CLAUDE_PLUGIN_ROOT: pluginRoot }, true).status).toBe(0);
    const wrong = runGuard("pretooluse", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true", CLAUDE_PLUGIN_ROOT: tmpdir() }, true);
    expect(wrong.status).toBe(2);
    expect(wrong.stderr).toContain("bundled runtime is missing");
  });

  it("finds the runtime when run by hand without CLAUDE_PLUGIN_ROOT from the plugin folder or by full path", () => {
    const pluginRoot = join(root, "plugins", "linkvet");
    const clean: Record<string, string | undefined> = { ...process.env, CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" };
    delete clean.CLAUDE_PLUGIN_ROOT;
    delete clean.LINKVET_HOOK_MODE;
    delete clean.CLAUDE_PLUGIN_OPTION_AUDIT_ONLY;
    for (const [cwd, path] of [
      [pluginRoot, "scripts/node-guard.sh"],
      [pluginRoot, "./scripts/node-guard.sh"],
      [tmpdir(), guard],
    ] as const) {
      const result = spawnSync("/bin/sh", [path, "pretooluse"], { cwd, env: clean, encoding: "utf8" });
      expect(result.status, `${cwd} ${path}: ${result.stderr}`).toBe(0);
    }
    // Run from inside scripts/, the root would be "..", a path the directory refuses, so the guard does not
    // guess it: the runtime counts as missing and strict mode blocks.
    const inside = spawnSync("/bin/sh", ["node-guard.sh", "pretooluse"], { cwd: join(pluginRoot, "scripts"), env: clean, encoding: "utf8" });
    expect(inside.status).toBe(2);
    expect(inside.stderr).toContain("bundled runtime is missing");
    // A copy outside the plugin has no runtime beside it, so strict mode blocks.
    const dir = mkdtempSync(join(tmpdir(), "linkvet-guard-copy-"));
    try {
      const copy = join(dir, "guard.sh");
      writeFileSync(copy, readFileSync(guard));
      const result = spawnSync("/bin/sh", [copy, "pretooluse"], { cwd: dir, env: clean, encoding: "utf8" });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("bundled runtime is missing");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prints only fixed text with echo, so its output can be read without running it", () => {
    const script = readFileSync(guard, "utf8");
    const code = script.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
    // No printf conversions or escapes, and no allow/approve decision.
    expect(code).not.toMatch(/\bprintf\b/);
    expect(code).not.toMatch(/\\[nxt]/);
    expect(code).not.toMatch(/"(allow|approve)"/i);
    // $0 is read only by the fixed-name case and the one fixed suffix strip; nothing is run from it.
    const uses = code.match(/\$\{?0[^0-9]/g) ?? [];
    expect(uses.length).toBe(2);
    expect(code).toContain('case "$0" in');
    expect(code).toContain('root="${0%/scripts/node-guard.sh}"');
    expect(code).not.toContain('here=');
    // The directory refuses a command whose script names a path above the plugin folder.
    expect(code).not.toMatch(/(^|[^.])\.\.([^.]|$)/m);
    expect(code).not.toMatch(/(^|\s)\[\s/m);
  });

  it("blocks in strict mode when node is older than 20", () => {
    const bin = mkdtempSync(join(tmpdir(), "linkvet-old-node-"));
    try {
      mkdirSync(join(bin, "fake"));
      const fake = join(bin, "fake", "node");
      spawnSync("sh", ["-c", `printf '#!/bin/sh\\necho 18\\n' > '${fake}' && chmod +x '${fake}'`]);
      const tools = ["tr", "sed", "dirname"].map((tool) => spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim());
      for (const tool of tools) symlinkSync(tool, join(bin, "fake", tool.split("/").pop()!));
      const result = spawnSync("/bin/sh", [guard, "pretooluse"], { env: { PATH: join(bin, "fake"), CLAUDE_PLUGIN_OPTION_STRICT_MODE: "1" }, encoding: "utf8" });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("older than the required 20");
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });
});

describe("bundled CLI", () => {
  it("runs when started through a symlink, as a global npm bin or npm link does", () => {
    const dir = mkdtempSync(join(tmpdir(), "linkvet-bin-link-"));
    try {
      const bin = join(dir, "linkvet");
      symlinkSync(join(root, "plugins", "linkvet", "server", "lib", "cli.js"), bin);
      const result = spawnSync(process.execPath, [bin, "--version"], { encoding: "utf8" });
      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe(readJson("package.json").version);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("plugin MCP server (bundled runtime)", () => {
  it("stays up while the client is connected and lists check_link", async () => {
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [entryScript, "mcp"],
    });
    const client = new Client({ name: "linkvet-plugin-test", version: "0.0.0" });
    try {
      await client.connect(transport);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toContain("check_link");
    } finally {
      await client.close();
    }
  });

  it("exits once the client closes its stdin", async () => {
    const { spawn } = await import("node:child_process");
    const child = spawn(process.execPath, [entryScript, "mcp"], { stdio: ["pipe", "ignore", "ignore"] });
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(child.exitCode).toBeNull();
      const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
      child.stdin.end();
      const code = await Promise.race([exited, new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 5000))]);
      expect(code).not.toBe("timeout");
    } finally {
      if (child.exitCode === null) child.kill();
    }
  });
});

describe("plugin settings normalisation", () => {
  it("ranks case and whitespace variants instead of passing them through", () => {
    expect(stricter(" ENFORCE ", "advisory", { advisory: 0, enforce: 1 })).toBe("enforce");
    expect(hookArgs({ CLAUDE_PLUGIN_OPTION_BLOCK_ON: "suspicious", LINKVET_HOOK_BLOCK: " HIGH " }))
      .toEqual(["node", "linkvet", "hook", "--block", "suspicious"]);
  });

  it("knows when an internal failure must block", () => {
    expect(failsClosed("hook", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" })).toBe(true);
    expect(failsClosed("hook", { LINKVET_HOOK_MODE: "enforc" })).toBe(true);
    expect(failsClosed("hook", {})).toBe(false);
    expect(failsClosed("mcp", { CLAUDE_PLUGIN_OPTION_STRICT_MODE: "true" })).toBe(false);
  });

  it("stops option parsing before a check target that starts with a dash", () => {
    expect(cliArgs("check", {}, ["--help"])).toEqual(["node", "linkvet", "--json", "--fail-on", "never", "--", "--help"]);
  });
});
