#!/usr/bin/env node
// Entry point for the LinkVet plugin's PreToolUse hook (`linkvet.mjs hook`), its
// MCP server (`linkvet.mjs mcp`), and the inspect skill's fallback (`linkvet.mjs check <link>`). It runs the bundled runtime in ../server.
//
// Credentials: the plugin does not pick up tokens or API keys that happen to be
// in the environment Claude Code runs in. It removes them before LinkVet starts,
// turns off the optional threat-intel and LLM-summary lookups, and uses only the
// GitHub token the user gave the plugin through its `github_token` setting.
//
// Hook policy: `strict_mode` and `block_on` map onto `linkvet hook --mode` and
// `--block`. The stricter of the plugin setting and LINKVET_HOOK_MODE /
// LINKVET_HOOK_BLOCK wins, so enabling the plugin never weakens a policy an
// administrator set. An unrecognised value is passed through unchanged, and
// LinkVet then blocks the command rather than falling back to advisory.
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MODE_RANK = { advisory: 0, enforce: 1 };
const BLOCK_RANK = { high: 0, suspicious: 1 };

/** Ambient credentials LinkVet would otherwise read from the environment. */
export const AMBIENT_CREDENTIALS = [
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "VIRUSTOTAL_API_KEY",
  "VT_API_KEY",
  "GOOGLE_WEB_RISK_API_KEY",
  "WEBRISK_API_KEY",
  "URLSCAN_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
];

export function stricter(pluginValue, envValue, rank) {
  const values = [pluginValue, envValue].filter((value) => typeof value === "string" && value !== "");
  if (values.length === 0) return undefined;
  const unknown = values.find((value) => !Object.hasOwn(rank, value));
  if (unknown !== undefined) return unknown;
  return values.reduce((a, b) => (rank[b] > rank[a] ? b : a));
}

export function strictModeToMode(value) {
  if (value === undefined || value === "") return undefined;
  if (value === "true" || value === "1") return "enforce";
  if (value === "false" || value === "0") return "advisory";
  return String(value);
}

export function hookArgs(env) {
  const mode = stricter(strictModeToMode(env.CLAUDE_PLUGIN_OPTION_STRICT_MODE), env.LINKVET_HOOK_MODE, MODE_RANK);
  const block = stricter(env.CLAUDE_PLUGIN_OPTION_BLOCK_ON, env.LINKVET_HOOK_BLOCK, BLOCK_RANK);
  const args = ["node", "linkvet", "hook"];
  if (mode !== undefined) args.push("--mode", mode);
  if (block !== undefined) args.push("--block", block);
  return args;
}

/** Returns the environment LinkVet runs with. Mutates and returns `env`. */
export function pluginEnv(env) {
  // An unset option can reach the MCP server as the literal placeholder text.
  const usable = (value) => typeof value === "string" && value.trim() !== "" && !value.includes("${user_config.");
  const githubToken = [env.CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN, env.LINKVET_PLUGIN_GITHUB_TOKEN].find(usable) ?? "";
  for (const key of AMBIENT_CREDENTIALS) delete env[key];
  delete env.LINKVET_PLUGIN_GITHUB_TOKEN;
  env.LINKVET_DISABLE_INTEL = "1";
  if (githubToken) env.GITHUB_TOKEN = githubToken;
  return env;
}

export function cliArgs(command, env, rest = []) {
  if (command === "hook") return hookArgs(env);
  if (command === "mcp") return ["node", "linkvet", "mcp"];
  // Fallback for the inspect skill when the MCP tool is unavailable: one target, JSON out.
  if (command === "check" && rest.length === 1 && rest[0]) return ["node", "linkvet", "--json", "--fail-on", "never", rest[0]];
  return undefined;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = cliArgs(process.argv[2], process.env, process.argv.slice(3));
  if (!args) {
    process.stderr.write("usage: linkvet.mjs hook | mcp | check <link>\n");
    process.exit(2);
  }
  pluginEnv(process.env);
  const here = dirname(fileURLToPath(import.meta.url));
  const runtime = pathToFileURL(join(here, "..", "server", "lib", "linkvet.mjs")).href;
  const { runCli } = await import(runtime);
  process.exitCode = await runCli(args);
}
