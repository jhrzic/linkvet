#!/usr/bin/env node
// Entry point for the LinkVet plugin's PreToolUse hook (`linkvet.mjs hook`), its
// MCP server (`linkvet.mjs mcp`), and the inspect skill's fallback
// (`linkvet.mjs check <link>`). It runs the bundled runtime in ../server.
//
// This file always runs when loaded. It has no "am I the main module" check,
// because such a check compares paths and fails silently when the plugin is
// reached through a symlink (for example macOS /var -> /private/var), which
// would let every command through unchecked. See plugin-env.mjs for the
// credential and hook-policy handling.
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { cliArgs, failsClosed, pluginEnv } from "./plugin-env.mjs";

const args = cliArgs(process.argv[2], process.env, process.argv.slice(3));
if (!args) {
  process.stderr.write("usage: linkvet.mjs hook | mcp | check <link>\n");
  process.exit(2);
}
const closed = failsClosed(process.argv[2], process.env);
pluginEnv(process.env, process.argv[2]);
try {
  const here = dirname(fileURLToPath(import.meta.url));
  const runtime = pathToFileURL(join(here, "..", "server", "lib", "linkvet.mjs")).href;
  const { runCli } = await import(runtime);
  process.exitCode = await runCli(args);
} catch (err) {
  // An uncaught error would exit 1, which Claude Code treats as non-blocking.
  // In strict mode that must block; in advisory mode it allows, like a failed check.
  const message = err instanceof Error ? err.message : String(err);
  const outcome = process.argv[2] !== "hook" ? "" : closed
    ? "Blocking the command: the hook policy is enforce (strict mode) or an unrecognised LINKVET_HOOK_MODE.\n"
    : "Allowing the command: the hook policy is advisory.\n";
  process.stderr.write(`linkvet plugin failed: ${message}\n${outcome}`);
  process.exitCode = closed ? 2 : 0;
}
