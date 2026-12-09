#!/bin/sh
# Health check and strict-mode guard for the LinkVet plugin hook. POSIX sh, no Node.
#
# The main hook is `node scripts/linkvet.mjs hook`. If Node is missing or too old,
# or the bundled runtime is gone, that hook cannot start, and Claude Code treats a
# hook that cannot start as a non-blocking error: the command runs unchecked.
# This script runs without Node so it can notice that.
#
#   node-guard.sh session-start   Warn the user and Claude when the hook cannot run.
#                                 Never blocks (SessionStart cannot block).
#   node-guard.sh pretooluse      In strict mode, block the Bash call (exit 2) when the
#                                 hook cannot run. In advisory mode, exit 0 silently;
#                                 the session-start warning is the report.
#
# This guard is itself a hook. If Claude Code cannot start it (no `sh`, for example
# PowerShell-only Windows), it fails open like any other hook. See
# docs/claude-integration/SECURITY-LIMITATIONS.md.

MIN_NODE_MAJOR=20
event="${1:-}"
# Only shell built-ins below (apart from `node` itself), so a hook PATH without
# tr, sed or dirname cannot change the outcome.
case "$0" in
  */*) here="${0%/*}" ;;
  *) here="." ;;
esac
root="${here%/scripts}"
[ "$root" = "$here" ] && root="$here/.."

trim() {
  t="$1"
  t="${t#"${t%%[![:space:]]*}"}"
  t="${t%"${t##*[![:space:]]}"}"
  printf '%s' "$t"
}

# Same rule as plugin-env.mjs: the stricter of the plugin setting and LINKVET_HOOK_MODE
# wins, and an unrecognised value counts as strict. Matching is case-insensitive.
strict=0
opt=$(trim "${CLAUDE_PLUGIN_OPTION_STRICT_MODE:-}")
case "$opt" in
  "" | [Ff][Aa][Ll][Ss][Ee] | 0) ;;
  *) strict=1 ;;
esac
# audit_only: true/1 is audit and false/0 or unset is no change (neither blocks here);
# any other value is an invalid setting, which the main hook would block on.
audit_raw="${CLAUDE_PLUGIN_OPTION_AUDIT_ONLY:-}"
audit_opt=$(trim "$audit_raw")
if [ -n "$audit_raw" ]; then
  case "$audit_opt" in
    [Tt][Rr][Uu][Ee] | 1 | [Ff][Aa][Ll][Ss][Ee] | 0) ;;
    *) strict=1 ;;
  esac
fi
env_mode=$(trim "${LINKVET_HOOK_MODE:-}")
case "$env_mode" in
  "" | [Aa][Dd][Vv][Ii][Ss][Oo][Rr][Yy] | [Aa][Uu][Dd][Ii][Tt]) ;;
  *) strict=1 ;;
esac

problem=""
if ! command -v node >/dev/null 2>&1; then
  problem="Node.js is not on the PATH that Claude Code gives hooks"
elif [ ! -f "$root/scripts/linkvet.mjs" ] || [ ! -f "$root/server/lib/linkvet.mjs" ]; then
  problem="the plugin's bundled runtime is missing"
elif [ "$event" = "session-start" ] || [ "$strict" = 1 ]; then
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)
  case "$major" in
    '' | *[!0-9]*) problem="node did not report a version" ;;
    *) [ "$major" -lt "$MIN_NODE_MAJOR" ] && problem="Node.js $major is older than the required $MIN_NODE_MAJOR" ;;
  esac
fi

case "$event" in
  session-start)
    [ -z "$problem" ] && exit 0
    msg="LinkVet hook is inactive: $problem. Bash commands are not screened until Node.js $MIN_NODE_MAJOR or later is installed and on PATH."
    [ "$strict" = 1 ] && msg="$msg Strict mode is on, so every Bash command will be blocked until this is fixed."
    msg="$msg\\nlinkvet status: SCAN_FAILED"
    printf '{"systemMessage":"%s","hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"%s"}}\n' "$msg" "$msg"
    exit 0
    ;;
  pretooluse)
    [ -z "$problem" ] && exit 0
    [ "$strict" = 1 ] || exit 0
    printf 'linkvet blocked the command: strict mode is on and the LinkVet hook cannot run (%s). Install Node.js %s or later on PATH, or turn strict mode off.\nlinkvet status: SCAN_FAILED\n' "$problem" "$MIN_NODE_MAJOR" >&2
    exit 2
    ;;
  *)
    printf 'usage: node-guard.sh session-start | pretooluse\n' >&2
    exit 1
    ;;
esac
