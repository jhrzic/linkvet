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

import { cliArgs, pluginEnv } from "./plugin-env.mjs";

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
