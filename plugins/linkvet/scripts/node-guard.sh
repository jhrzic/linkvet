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
# tr, sed or dirname cannot change the outcome. The script prints with `echo`
# and fixed text only (no printf conversions or escapes), so a reviewer or the
# plugin directory can see that it never prints a decision that approves a call.
#
# Claude Code exports CLAUDE_PLUGIN_ROOT to hooks. When it is unset (for example
# when the script is run by hand), the root is taken from the script's own path,
# matched against fixed names only. Any other path (including a run from inside
# scripts/, which would need a path above this folder) leaves the root empty, and
# the runtime then counts as missing (strict mode blocks; it never fails open).
root="${CLAUDE_PLUGIN_ROOT:-}"
if test -z "$root"; then
  case "$0" in
    */scripts/node-guard.sh) root="${0%/scripts/node-guard.sh}" ;;
    scripts/node-guard.sh) root=. ;;
  esac
  test -n "$root" || root=/nonexistent-linkvet-root
fi

# Same rule as plugin-env.mjs: the stricter of the plugin setting and LINKVET_HOOK_MODE
# wins, and an unrecognised value counts as strict. Matching is case-insensitive.
# Leading and trailing white space is trimmed with parameter expansion.
strict=0
opt="${CLAUDE_PLUGIN_OPTION_STRICT_MODE:-}"
opt="${opt#"${opt%%[![:space:]]*}"}"
opt="${opt%"${opt##*[![:space:]]}"}"
case "$opt" in
  "" | [Ff][Aa][Ll][Ss][Ee] | 0) ;;
  *) strict=1 ;;
esac
# audit_only: true/1 is audit and false/0 or unset is no change (neither blocks here);
# any other value is an invalid setting, which the main hook would block on.
audit_raw="${CLAUDE_PLUGIN_OPTION_AUDIT_ONLY:-}"
audit_opt="${audit_raw#"${audit_raw%%[![:space:]]*}"}"
audit_opt="${audit_opt%"${audit_opt##*[![:space:]]}"}"
if test -n "$audit_raw"; then
  case "$audit_opt" in
    [Tt][Rr][Uu][Ee] | 1 | [Ff][Aa][Ll][Ss][Ee] | 0) ;;
    *) strict=1 ;;
  esac
fi
env_mode="${LINKVET_HOOK_MODE:-}"
env_mode="${env_mode#"${env_mode%%[![:space:]]*}"}"
env_mode="${env_mode%"${env_mode##*[![:space:]]}"}"
case "$env_mode" in
  "" | [Aa][Dd][Vv][Ii][Ss][Oo][Rr][Yy] | [Aa][Uu][Dd][Ii][Tt]) ;;
  *) strict=1 ;;
esac

problem=""
if ! command -v node >/dev/null 2>&1; then
  problem="Node.js is not on the PATH that Claude Code gives hooks"
elif ! test -f "$root/scripts/linkvet.mjs" || ! test -f "$root/server/lib/cli.js"; then
  problem="the plugin's bundled runtime is missing"
elif test "$event" = "session-start" || test "$strict" = 1; then
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)
  case "$major" in
    '' | *[!0-9]*) problem="node did not report a version" ;;
    *) test "$major" -lt "$MIN_NODE_MAJOR" && problem="Node.js $major is older than the required $MIN_NODE_MAJOR" ;;
  esac
fi

case "$event" in
  session-start)
    test -z "$problem" && exit 0
    msg="LinkVet hook is inactive: $problem. Bash commands are not screened until Node.js $MIN_NODE_MAJOR or later is installed and on PATH."
    test "$strict" = 1 && msg="$msg Strict mode is on, so every Bash command will be blocked until this is fixed."
    msg="$msg linkvet status: SCAN_FAILED"
    # One command prints the whole JSON answer. The message holds no quote or backslash.
    echo '{"systemMessage":"'"$msg"'","hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"'"$msg"'"}}'
    exit 0
    ;;
  pretooluse)
    test -z "$problem" && exit 0
    test "$strict" = 1 || exit 0
    echo "linkvet blocked the command: strict mode is on and the LinkVet hook cannot run ($problem). Install Node.js $MIN_NODE_MAJOR or later on PATH, or turn strict mode off.
linkvet status: SCAN_FAILED" >&2
    exit 2
    ;;
  *)
    echo "usage: node-guard.sh session-start | pretooluse" >&2
    exit 1
    ;;
esac
