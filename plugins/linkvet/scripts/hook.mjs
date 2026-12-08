#!/usr/bin/env node
// Claude Code PreToolUse entry point for the LinkVet plugin.
//
// It maps the plugin's settings onto `linkvet hook --mode --block` and keeps the
// stricter of the plugin setting and any LINKVET_HOOK_MODE / LINKVET_HOOK_BLOCK
// already in the environment, so enabling the plugin never weakens a policy that
// an administrator set. An unrecognised value is passed through unchanged, and
// LinkVet then blocks the command rather than falling back to advisory.
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MODE_RANK = { advisory: 0, enforce: 1 };
const BLOCK_RANK = { high: 0, suspicious: 1 };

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

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const here = dirname(fileURLToPath(import.meta.url));
  const runtime = pathToFileURL(join(here, "..", "server", "lib", "linkvet.mjs")).href;
  const { runCli } = await import(runtime);
  process.exitCode = await runCli(hookArgs(process.env));
}
