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

/** Hard stop for the hook, inside the 90 s timeout in hooks/hooks.json. */
const WATCHDOG_MS = Number(process.env.LINKVET_PLUGIN_WATCHDOG_MS) > 0 ? Math.min(Number(process.env.LINKVET_PLUGIN_WATCHDOG_MS), 85_000) : 85_000;

const args = cliArgs(process.argv[2], process.env, process.argv.slice(3));
if (!args) {
  process.stderr.write("usage: linkvet.mjs hook | mcp | check <link>\n");
  process.exit(2);
}
const isHook = process.argv[2] === "hook";
const closed = failsClosed(process.argv[2], process.env);
pluginEnv(process.env, process.argv[2]);
if (isHook) {
  // hooks/hooks.json gives the hook 90 s. Claude Code treats a hook that runs
  // out its timeout as a non-blocking error and runs the command, so the hook
  // must answer first even if something below never settles. The screening
  // deadline (60 s by default, at most 80 s) normally ends the work sooner.
  setTimeout(() => {
    const outcome = closed
      ? "Blocking the command: the hook policy is enforce (strict mode).\n"
      : "Allowing the command: the hook policy is advisory or audit.\n";
    process.stderr.write(`linkvet plugin: the hook did not finish within ${WATCHDOG_MS / 1000} s.\n${outcome}linkvet status: SCAN_FAILED\n`);
    exitAfterFlush(closed ? 2 : 0);
  }, WATCHDOG_MS);
  // Kept referenced: an unref'd timer would let Node exit early (code 13, unsettled
  // top-level await) when nothing else is pending, and Claude Code runs the command then.
}
try {
  const here = dirname(fileURLToPath(import.meta.url));
  const runtime = pathToFileURL(join(here, "..", "server", "lib", "linkvet.mjs")).href;
  const { runCli } = await import(runtime);
  process.exitCode = await runCli(args);
  // A check cut off by the deadline can leave a socket or DNS lookup open,
  // which would keep Node running past the hook timeout. Exit explicitly.
  if (isHook) exitAfterFlush(process.exitCode);
} catch (err) {
  // An uncaught error would exit 1, which Claude Code treats as non-blocking.
  // In strict mode that must block; in advisory mode it allows, like a failed check.
  const message = err instanceof Error ? err.message : String(err);
  const outcome = process.argv[2] !== "hook" ? "" : closed
    ? "Blocking the command: the hook policy is enforce (strict mode) or an unrecognised LINKVET_HOOK_MODE.\n"
    : "Allowing the command: the hook policy is advisory or audit.\n";
  process.stderr.write(`linkvet plugin failed: ${message}\n${outcome}`);
  process.exitCode = closed ? 2 : 0;
  if (isHook) exitAfterFlush(process.exitCode);
}

/** Exits once stdout and stderr have flushed. Pipes are asynchronous on macOS, so a bare exit can cut the message. */
function exitAfterFlush(code) {
  let pending = 2;
  const done = () => {
    pending -= 1;
    if (pending === 0) process.exit(code);
  };
  process.stdout.write("", done);
  process.stderr.write("", done);
  setTimeout(() => process.exit(code), 2000).unref();
}
