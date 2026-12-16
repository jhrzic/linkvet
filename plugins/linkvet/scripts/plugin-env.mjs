// Settings and environment for the plugin entry point, linkvet.mjs.
//
// Credentials: the plugin does not pick up tokens or API keys that happen to be
// in the environment Claude Code runs in. The plugin runtime (server/lib) is built
// without the threat-intel and LLM-summary code and reads only
// LINKVET_PLUGIN_GITHUB_TOKEN, which this file sets from the `github_token` setting. Claude Code
// exports that setting to hooks as CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN, and .mcp.json hands it to the
// MCP server under the same name, so both read one name that the plugin directory accepts.
// As a second layer it also removes the ambient names below before LinkVet starts.
//
// Cache: lookups are cached in the plugin's data folder (CLAUDE_PLUGIN_DATA), which
// Claude Code removes when the plugin is uninstalled.
//
// Hook policy: `strict_mode` (enforce), `audit_only` (audit) and `block_on` map onto
// `linkvet hook --mode` and `--block`. The stricter of the plugin setting and LINKVET_HOOK_MODE /
// LINKVET_HOOK_BLOCK wins, so enabling the plugin never weakens a policy an
// administrator set. An unrecognised value is passed through unchanged, and
// LinkVet then blocks the command rather than falling back to advisory.

import { join } from "node:path";

const MODE_RANK = { audit: 0, advisory: 1, enforce: 2 };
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
  // Same normalisation as linkvet hook, so " ENFORCE " ranks as enforce instead of passing through.
  const values = [pluginValue, envValue]
    .filter((value) => typeof value === "string" && value.trim() !== "")
    .map((value) => value.trim().toLowerCase());
  if (values.length === 0) return undefined;
  const unknown = values.find((value) => !Object.hasOwn(rank, value));
  if (unknown !== undefined) return unknown;
  return values.reduce((a, b) => (rank[b] > rank[a] ? b : a));
}

export function strictModeToMode(value) {
  if (value === undefined || value === "") return undefined;
  const text = String(value).trim().toLowerCase();
  if (text === "true" || text === "1") return "enforce";
  // Off expresses no preference, so audit_only or LINKVET_HOOK_MODE can still apply.
  if (text === "false" || text === "0") return undefined;
  return String(value);
}

/** audit_only=true asks for audit; off expresses no preference. Unrecognised values pass through and block. */
export function auditOnlyToMode(value) {
  if (value === undefined || value === "") return undefined;
  const text = String(value).trim().toLowerCase();
  if (text === "true" || text === "1") return "audit";
  if (text === "false" || text === "0") return undefined;
  return String(value);
}

export function hookArgs(env) {
  const fromPlugin = stricter(strictModeToMode(env.CLAUDE_PLUGIN_OPTION_STRICT_MODE), auditOnlyToMode(env.CLAUDE_PLUGIN_OPTION_AUDIT_ONLY), MODE_RANK);
  const mode = stricter(fromPlugin, env.LINKVET_HOOK_MODE, MODE_RANK);
  const block = stricter(env.CLAUDE_PLUGIN_OPTION_BLOCK_ON, env.LINKVET_HOOK_BLOCK, BLOCK_RANK);
  const args = ["node", "linkvet", "hook"];
  if (mode !== undefined) args.push("--mode", mode);
  if (block !== undefined) args.push("--block", block);
  return args;
}

/** Returns the environment LinkVet runs with. Mutates and returns `env`. */
export function pluginEnv(env, command) {
  // An unset option can reach the MCP server as the literal placeholder text.
  const usable = (value) => typeof value === "string" && value.trim() !== "" && !value.includes("${user_config.");
  // CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN carries the plugin's own github_token setting: Claude Code exports it
  // to hooks, and .mcp.json sets it for the MCP server (to the setting, or to empty or the placeholder when
  // unset), which replaces any inherited value. An inherited LINKVET_PLUGIN_GITHUB_TOKEN is never read: it
  // would be an ambient credential. `command` is kept for callers; every command reads the same name.
  void command;
  const githubToken = usable(env.CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN) ? env.CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN : "";
  for (const key of AMBIENT_CREDENTIALS) delete env[key];
  delete env.LINKVET_PLUGIN_GITHUB_TOKEN;
  // The runtime reads the token only as LINKVET_PLUGIN_GITHUB_TOKEN, set below.
  delete env.CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN;
  env.LINKVET_DISABLE_INTEL = "1";
  if (githubToken) env.LINKVET_PLUGIN_GITHUB_TOKEN = githubToken;
  // Keep the cache inside the plugin's data folder. An explicit LINKVET_CACHE_DIR still wins,
  // including "" (no disk cache). Without CLAUDE_PLUGIN_DATA, the runtime's default applies.
  const data = typeof env.CLAUDE_PLUGIN_DATA === "string" && env.CLAUDE_PLUGIN_DATA.trim() !== "" && !env.CLAUDE_PLUGIN_DATA.includes("${") ? env.CLAUDE_PLUGIN_DATA : undefined;
  if (env.LINKVET_CACHE_DIR === undefined && data) env.LINKVET_CACHE_DIR = join(data, "cache");
  return env;
}

const SUBCOMMANDS = new Set(["hook", "mcp", "rules"]);

export function cliArgs(command, env, rest = []) {
  if (command === "hook") return hookArgs(env);
  if (command === "mcp") return ["node", "linkvet", "mcp"];
  // Fallback for the inspect skill when the MCP tool is unavailable: one target, JSON out.
  // A target spelled like a CLI subcommand would be dispatched as that subcommand. A leading
  // space keeps it a target: the CLI compares the word exactly, and parseTarget trims it.
  if (command === "check" && rest.length === 1 && rest[0]) {
    const target = SUBCOMMANDS.has(rest[0]) ? ` ${rest[0]}` : rest[0];
    return ["node", "linkvet", "--json", "--fail-on", "never", "--", target];
  }
  return undefined;
}


/** True when the hook would run in enforce mode, so an internal failure should block. */
export function failsClosed(command, env) {
  if (command !== "hook") return false;
  const args = hookArgs(env);
  const i = args.indexOf("--mode");
  return i >= 0 && args[i + 1] !== "advisory" && args[i + 1] !== "audit";
}
