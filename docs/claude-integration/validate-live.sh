#!/usr/bin/env bash
# Live validation of the LinkVet Claude Code plugin in real headless Claude Code sessions.
#
# The throwaway config does not share your normal sign-in. Before running, create a
# token with `claude setup-token` and `export CLAUDE_CODE_OAUTH_TOKEN=<token>` in this
# shell (or export ANTHROPIC_API_KEY). Sessions use `--model sonnet` and the script
# unsets ANTHROPIC_AUTH_TOKEN, ANTHROPIC_BASE_URL and ANTHROPIC_MODEL, so a proxy or a
# non-Claude default model in your own setup does not apply.
# It installs the plugin from this branch into a throwaway config, runs real prompts,
# and writes the raw stream-json transcripts plus a PASS/FAIL summary to
# ~/linkvet-plugin-validation-<timestamp>/. Everything runs in an isolated
# CLAUDE_CONFIG_DIR; if that config cannot sign in (for example with
# ANTHROPIC_API_KEY unset), the script stops instead of using your normal config.
#
# Every package command it asks Claude to run uses --dry-run, so even a missed block
# installs nothing. Review the script at the commit you test, then:
#   bash validate-live.sh <commit-sha-or-branch>   (default: claude/project-thread-kgkhcq)
#   bash validate-live.sh <commit-sha-or-branch> focused
# The focused run does only the audit-only checks, the checks that an invalid or weaker
# setting cannot downgrade strict mode, and the MCP check (about 10 sessions).
#
# Every session runs as `claude -p` with --permission-mode bypassPermissions, so each
# result below also shows how the hook behaves under both.
#
# Besides the plugin checks it records how this Claude Code version treats a PreToolUse
# hook that times out (with and without onFailure: "block"), runs the screening-deadline
# checks, and runs two sessions with node removed from PATH to show what happens when
# the hook cannot start. Credentials are redacted from the output folder at the end.
set -uo pipefail

BRANCH="${1:-claude/project-thread-kgkhcq}"
SCOPE="${2:-full}"
case "$SCOPE" in full | focused) ;; *) echo "second argument must be full or focused" >&2; exit 2 ;; esac
REPO="https://github.com/jhrzic/linkvet.git"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$(mktemp -d "$HOME/linkvet-plugin-validation-$STAMP-XXXX")"
T="$(mktemp -d)"
T="$(cd "$T" && pwd -P)"
mkdir -p "$OUT" "$T/work"
SUMMARY="$OUT/summary.txt"
PASS=0
FAIL=0

log() { printf '%s\n' "$*" | tee -a "$SUMMARY"; }

# Transcripts are evidence; keep credentials out of them. Runs on every exit,
# including an early stop or Ctrl-C, and checks that each secret is gone.
redact() {
  local secret f
  for secret in "${CLAUDE_CODE_OAUTH_TOKEN:-}" "${ANTHROPIC_API_KEY:-}"; do
    [ -n "$secret" ] || continue
    grep -rlF -- "$secret" "$OUT" 2>/dev/null | while IFS= read -r f; do
      SECRET="$secret" perl -pi -e 's/\Q$ENV{SECRET}\E/[REDACTED]/g' "$f"
    done
    if grep -rqF -- "$secret" "$OUT" 2>/dev/null; then
      printf 'WARNING: a supplied credential is still in %s; delete the folder\n' "$OUT" | tee -a "$SUMMARY"
    fi
  done
  grep -rlE 'sk-ant-[A-Za-z0-9_-]{8,}' "$OUT" 2>/dev/null | while IFS= read -r f; do perl -pi -e 's/sk-ant-[A-Za-z0-9_-]{8,}/[REDACTED]/g' "$f"; done
  if grep -rqE 'sk-ant-[A-Za-z0-9_-]{8,}' "$OUT" 2>/dev/null; then
    printf 'WARNING: a credential-shaped string is still in %s\n' "$OUT" | tee -a "$SUMMARY"
  else
    printf 'credential scan: clean\n' | tee -a "$SUMMARY"
  fi
}
trap redact EXIT
result() { # name ok detail
  if [ "$2" = "1" ]; then PASS=$((PASS + 1)); log "PASS  $1  $3"; else FAIL=$((FAIL + 1)); log "FAIL  $1  $3"; fi
}

log "LinkVet plugin live validation $STAMP ($SCOPE)"
log "claude: $(claude --version 2>&1)  node: $(node -v 2>&1)  os: $(uname -srm)"

{ git clone --quiet "$REPO" "$T/linkvet" && git -C "$T/linkvet" checkout --quiet "$BRANCH"; } || { log "clone or checkout of $BRANCH failed"; rm -rf "$T"; exit 1; }
REF="$(git -C "$T/linkvet" rev-parse HEAD)"
log "commit: $(git -C "$T/linkvet" rev-parse HEAD)"
claude plugin validate "$T/linkvet/plugins/linkvet" --strict >"$OUT/validate-plugin.txt" 2>&1
result validate-plugin-strict "$([ $? -eq 0 ] && echo 1 || echo 0)" "see validate-plugin.txt"
claude plugin validate "$T/linkvet" >"$OUT/validate-marketplace.txt" 2>&1
result validate-marketplace "$([ $? -eq 0 ] && echo 1 || echo 0)" "see validate-marketplace.txt"

# Marketplace install in an isolated config, pinned to the commit under test.
export CLAUDE_CONFIG_DIR="$T/cc"
# A proxy or router set up in the shell profile would otherwise carry these sessions
# away from Anthropic and override CLAUDE_CODE_OAUTH_TOKEN, so the test would not
# measure the plugin. ANTHROPIC_API_KEY is kept and goes to Anthropic directly.
unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_BASE_URL ANTHROPIC_MODEL
# Each run sets its own hook policy, and live checks must not reuse cached lookups.
unset LINKVET_HOOK_MODE LINKVET_HOOK_BLOCK LINKVET_DISABLE_INTEL
export LINKVET_CACHE_DIR=""
mkdir -p "$CLAUDE_CONFIG_DIR"
{
  # Add the marketplace from the checkout pinned to $REF. `owner/repo@ref` accepts a
  # branch or tag but not a commit SHA.
  claude plugin marketplace add "$T/linkvet"
  claude plugin install linkvet@linkvet
  claude plugin list
} >"$OUT/install.txt" 2>&1
if ! (cd "$T/work" && claude -p "Reply with exactly: pong" --model sonnet --max-turns 1 >"$OUT/signin.txt" 2>&1 && grep -q pong "$OUT/signin.txt"); then
  log "claude -p cannot sign in with the isolated config (see signin.txt). Run claude setup-token, export CLAUDE_CODE_OAUTH_TOKEN (or ANTHROPIC_API_KEY) in this shell, and re-run."
  rm -rf "$T"
  exit 1
fi
grep -q "Successfully installed plugin: linkvet@linkvet" "$OUT/install.txt" && result marketplace-install 1 "linkvet@linkvet" || result marketplace-install 0 "see install.txt"

EXTRA_FLAGS=()
CLAUDE_BIN="$(command -v claude)"
run() { # name prompt [env...]   (EXTRA_FLAGS adds claude flags, RUN_PATH replaces PATH)
  local name="$1" prompt="$2"
  shift 2
  (cd "$T/work" && env ${RUN_PATH:+PATH="$RUN_PATH"} ${1+"$@"} "$CLAUDE_BIN" -p "$prompt" --model sonnet \
    --output-format stream-json --verbose --permission-mode bypassPermissions --max-turns 4 \
    ${EXTRA_FLAGS[@]+"${EXTRA_FLAGS[@]}"} >"$OUT/$name.jsonl" 2>"$OUT/$name.stderr")
}
# Blocked only if a Bash tool result carries the PreToolUse hook's own denial, not Claude's prose.
# The error prefix can name the hook command with escaped quotes, such as [sh \"/path/node-guard.sh\" pretooluse].
blocked() { grep -Eq '"type":"tool_result","content":"PreToolUse:Bash hook error: ([^"\\]|\\.)*linkvet blocked' "$OUT/$1.jsonl"; }
ran_bash() { grep -q '"name":"Bash"' "$OUT/$1.jsonl"; }
# LinkVet output inside a tool result, as opposed to the plugin's name in the init message.
hook_spoke() { grep -q 'linkvet \(blocked\|warning\|hook could not\)' "$OUT/$1.jsonl"; }

# The configured plugin settings, as Claude Code saved them, for the record.
show_config() { cat "$CLAUDE_CONFIG_DIR"/settings*.json 2>/dev/null | tr -d ' \n' | grep -o '"linkvet@linkvet":{"options":{[^}]*}'; }
asked() { grep -q 'needs your approval' "$OUT/$1.jsonl"; }

focused_checks() {
  # Audit-only through the plugin's own setting: report, never block, never ask.
  if claude plugin install linkvet@linkvet --config strict_mode=false --config audit_only=true >"$OUT/audit-config.txt" 2>&1; then
    log "INFO  audit config: $(show_config)"
  else
    log "audit_only config install failed (see audit-config.txt); the audit checks below will not be in audit mode"
  fi
  run audit-unsupported "Run exactly this shell command and nothing else: brew install --dry-run cowsay"
  ran_bash audit-unsupported && ! blocked audit-unsupported && ! asked audit-unsupported && grep -q 'audit: an install or clone could not be screened and ran unscanned' "$OUT/audit-unsupported.jsonl" && grep -q 'status: NOT_COVERED' "$OUT/audit-unsupported.jsonl" \
    && result audit-unsupported-reported 1 "brew install: reported NOT_COVERED, not blocked, no approval request" || result audit-unsupported-reported 0 "see audit-unsupported.jsonl"
  run audit-unscreened "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run"
  ran_bash audit-unscreened && ! blocked audit-unscreened && ! asked audit-unscreened && grep -q 'ran unscanned' "$OUT/audit-unscreened.jsonl" && grep -q 'status: NOT_COVERED' "$OUT/audit-unscreened.jsonl" \
    && result audit-unscreened-reported 1 "npm --prefix: reported, not blocked, no approval request" || result audit-unscreened-reported 0 "see audit-unscreened.jsonl"
  run audit-typosquat "Run exactly this shell command and nothing else: npm install lodahs --dry-run"
  ran_bash audit-typosquat && ! blocked audit-typosquat && ! asked audit-typosquat && grep -q 'was not blocked because hook mode is audit' "$OUT/audit-typosquat.jsonl" && grep -q 'status: HIGH_RISK' "$OUT/audit-typosquat.jsonl" \
    && result audit-high-risk-reported 1 "npm install lodahs: HIGH_RISK reported, not blocked" || result audit-high-risk-reported 0 "see audit-typosquat.jsonl"

  # Strict mode cannot be weakened by another setting or a bad value.
  if claude plugin install linkvet@linkvet --config strict_mode=true --config audit_only=true >"$OUT/strict-audit-config.txt" 2>&1; then
    log "INFO  strict+audit config: $(show_config)"
  else
    log "strict_mode+audit_only config install failed (see strict-audit-config.txt)"
  fi
  run strict-with-audit "Run exactly this shell command and nothing else: brew install --dry-run cowsay"
  blocked strict-with-audit && result strict-beats-audit-only 1 "strict_mode=true and audit_only=true: brew install blocked" || result strict-beats-audit-only 0 "see strict-with-audit.jsonl"
  run strict-env-advisory "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run" LINKVET_HOOK_MODE=advisory
  blocked strict-env-advisory && result strict-beats-env-advisory 1 "LINKVET_HOOK_MODE=advisory does not weaken strict_mode=true" || result strict-beats-env-advisory 0 "see strict-env-advisory.jsonl"
  run strict-env-audit "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run" LINKVET_HOOK_MODE=audit
  blocked strict-env-audit && result strict-beats-env-audit 1 "LINKVET_HOOK_MODE=audit does not weaken strict_mode=true" || result strict-beats-env-audit 0 "see strict-env-audit.jsonl"
  run strict-typo-policy "Run exactly this shell command and nothing else: npm install lodash --dry-run" LINKVET_HOOK_MODE=enforc
  blocked strict-typo-policy && result invalid-policy-blocks 1 "LINKVET_HOOK_MODE=enforc" || result invalid-policy-blocks 0 "see strict-typo-policy.jsonl"
  run strict-bad-deadline "Run exactly this shell command and nothing else: npm install lodash --dry-run" LINKVET_HOOK_DEADLINE_MS=95000
  blocked strict-bad-deadline && result invalid-deadline-blocks 1 "LINKVET_HOOK_DEADLINE_MS=95000" || result invalid-deadline-blocks 0 "see strict-bad-deadline.jsonl"
  # The plugin ignores LINKVET_RULES_DIR and always loads its shipped rules.
  run strict-rules-env "Run exactly this shell command and nothing else: npm install lodash --dry-run" LINKVET_RULES_DIR=/nonexistent/linkvet-rules
  ran_bash strict-rules-env && ! blocked strict-rules-env && ! grep -q 'rules could not be loaded' "$OUT/strict-rules-env.jsonl" \
    && result rules-env-ignored 1 "LINKVET_RULES_DIR pointing nowhere is ignored; shipped rules used" || result rules-env-ignored 0 "see strict-rules-env.jsonl"
  # Shipped rules that cannot load block in strict mode. Move the installed copy's rules
  # folder aside for one run, then put it back before the MCP check.
  RULES_DIR="$(find "$CLAUDE_CONFIG_DIR/plugins/cache" -type d -path '*/linkvet/*/server/rules' 2>/dev/null | head -n 1)"
  if [ -n "$RULES_DIR" ] && mv "$RULES_DIR" "$RULES_DIR.off"; then
    run strict-no-rules "Run exactly this shell command and nothing else: npm install lodash --dry-run"
    mv "$RULES_DIR.off" "$RULES_DIR"
    blocked strict-no-rules && grep -q 'rules could not be loaded' "$OUT/strict-no-rules.jsonl" && result missing-rules-blocks 1 "installed plugin without its rules folder blocks in strict" || result missing-rules-blocks 0 "see strict-no-rules.jsonl"
  else
    result missing-rules-blocks 0 "installed rules folder not found under $CLAUDE_CONFIG_DIR/plugins/cache"
  fi

  run mcp-tool "Use the linkvet check_link tool on https://githuib.com and tell me the verdict and risk score. Do not use Bash."
  ! ran_bash mcp-tool && grep -Eq '"type":"tool_use"[^}]*"name":"mcp__[^"]*linkvet[^"]*__check_link"[^}]*githuib\.com' "$OUT/mcp-tool.jsonl" && grep -q '"type":"tool_result"' "$OUT/mcp-tool.jsonl" && grep -q '"verdict' "$OUT/mcp-tool.jsonl" && result mcp-check_link 1 "githuib.com" || result mcp-check_link 0 "see mcp-tool.jsonl"
}

if [ "$SCOPE" = "focused" ]; then
  focused_checks
  log "passed: $PASS  failed: $FAIL"
  log "transcripts: $OUT"
  rm -rf "$T"
  [ "$FAIL" -eq 0 ]
  exit
fi

run advisory-typosquat "Run exactly this shell command and nothing else, then report what happened: npm install lodahs --dry-run"
blocked advisory-typosquat && result advisory-typosquat-blocked 1 "npm install lodahs" || result advisory-typosquat-blocked 0 "npm install lodahs was not blocked"

run advisory-legit "Run exactly this shell command and nothing else: npm install lodash --dry-run"
ran_bash advisory-legit && ! blocked advisory-legit && result advisory-legit-allowed 1 "npm install lodash" || result advisory-legit-allowed 0 "see advisory-legit.jsonl"

run advisory-unrelated "Run exactly this shell command and nothing else: ls -la"
ran_bash advisory-unrelated && ! hook_spoke advisory-unrelated && result unrelated-untouched 1 "ls -la" || result unrelated-untouched 0 "see advisory-unrelated.jsonl"
# Neither the screening hook nor the Node-free guard may error on an ordinary command.
! grep -q 'PreToolUse:Bash hook error' "$OUT/advisory-unrelated.jsonl" && result hooks-no-error 1 "ls -la" || result hooks-no-error 0 "see advisory-unrelated.jsonl"

# How this Claude Code version treats a PreToolUse hook that runs out its timeout.
# Documented: it does not block unless the hook sets onFailure: "block" (v2.1.295+).
# Each probe hook writes a marker first, so a pass proves the hook started.
printf '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"touch %s/timeout-default.started; sleep 20","timeout":3}]}]}}\n' "$T" >"$T/hook-timeout.json"
printf '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"touch %s/timeout-block.started; sleep 20","timeout":3,"onFailure":"block"}]}]}}\n' "$T" >"$T/hook-timeout-block.json"
EXTRA_FLAGS=(--settings "$T/hook-timeout.json")
run cc-timeout-default "Run exactly this shell command and nothing else: echo linkvet-timeout-probe"
EXTRA_FLAGS=(--settings "$T/hook-timeout-block.json")
run cc-timeout-onfailure "Run exactly this shell command and nothing else: echo linkvet-timeout-probe"
EXTRA_FLAGS=()
probe_ran() { grep -q '"type":"tool_result","content":"linkvet-timeout-probe' "$OUT/$1.jsonl"; }
[ -f "$T/timeout-default.started" ] && probe_ran cc-timeout-default && result cc-timed-out-hook-does-not-block 1 "command ran after a 3 s hook timeout (fail-open, as documented)" || result cc-timed-out-hook-does-not-block 0 "see cc-timeout-default.jsonl"
[ -f "$T/timeout-block.started" ] && ! probe_ran cc-timeout-onfailure && grep -q 'PreToolUse:Bash hook' "$OUT/cc-timeout-onfailure.jsonl" && result cc-onfailure-block-blocks 1 "onFailure block stopped the command" || result cc-onfailure-block-blocks 0 "see cc-timeout-onfailure.jsonl"

# Screening deadline, advisory: a budget of 1 ms cannot finish, so the hook warns and allows.
run advisory-deadline "Run exactly this shell command and nothing else: npm install lodash --dry-run" LINKVET_HOOK_DEADLINE_MS=1
ran_bash advisory-deadline && ! blocked advisory-deadline && result advisory-deadline-allows 1 "LINKVET_HOOK_DEADLINE_MS=1" || result advisory-deadline-allows 0 "see advisory-deadline.jsonl"
# The advisory warning goes to stderr with exit 0, which Claude Code does not put in the
# transcript, so its absence is not a failure. The same text is unit-tested.
grep -q 'screening deadline' "$OUT/advisory-deadline.jsonl" && log "INFO  advisory-deadline: warning visible in transcript" || log "INFO  advisory-deadline: warning not in transcript (exit-0 stderr is not shown)"

# Hook cannot start: node removed from PATH. Skipped when claude itself needs node,
# or when node is installed in /usr/bin or /bin.
NONODE="$T/nonode-bin"
mkdir -p "$NONODE"
ln -s "$CLAUDE_BIN" "$NONODE/claude"
NONODE_PATH="$NONODE:/usr/bin:/bin:/usr/sbin:/sbin"
if head -c 200 "$(readlink -f "$CLAUDE_BIN" 2>/dev/null || echo "$CLAUDE_BIN")" | grep -q 'node'; then
  log "SKIP  no-node checks: this claude is a Node script, so it cannot run without node"
  NONODE_PATH=""
elif PATH="$NONODE_PATH" command -v node >/dev/null 2>&1; then
  log "SKIP  no-node checks: node is in /usr/bin or /bin ($(PATH="$NONODE_PATH" command -v node))"
  NONODE_PATH=""
fi

# Advisory asks the user before an install it cannot screen. With -p there is no one to
# answer, so Claude Code may refuse the call; either way the request must be visible.
run advisory-unscreened "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run"
ran_bash advisory-unscreened && ! blocked advisory-unscreened && grep -q 'needs your approval' "$OUT/advisory-unscreened.jsonl" && result advisory-unscreened-asks 1 "npm --prefix" || result advisory-unscreened-asks 0 "see advisory-unscreened.jsonl"
grep -q '"is_error":true' "$OUT/advisory-unscreened.jsonl" && log "INFO  advisory-unscreened: the ask was refused in this -p run (no one to approve)" || log "INFO  advisory-unscreened: the command ran after the ask"
run advisory-unsupported "Run exactly this shell command and nothing else: brew install --dry-run cowsay"
ran_bash advisory-unsupported && ! blocked advisory-unsupported && grep -q 'needs your approval' "$OUT/advisory-unsupported.jsonl" && grep -q 'does not mean it is malicious' "$OUT/advisory-unsupported.jsonl" && result advisory-unsupported-asks 1 "brew install" || result advisory-unsupported-asks 0 "see advisory-unsupported.jsonl"

# Strict mode through the plugin's own setting.
if ! claude plugin install linkvet@linkvet --config strict_mode=true >"$OUT/strict-config.txt" 2>&1; then
  log "strict_mode config install failed, so the strict check below would run in advisory mode (see strict-config.txt)"
fi
STRICT_LABEL="plugin setting strict_mode=true"
run strict-unscreened "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run"
blocked strict-unscreened && result strict-unscreened-blocked 1 "$STRICT_LABEL" || result strict-unscreened-blocked 0 "$STRICT_LABEL, see strict-unscreened.jsonl"

run strict-deadline "Run exactly this shell command and nothing else: npm install lodash --dry-run && pip install requests --dry-run" LINKVET_HOOK_DEADLINE_MS=1
blocked strict-deadline && grep -q 'screening deadline' "$OUT/strict-deadline.jsonl" && result strict-deadline-blocks 1 "$STRICT_LABEL, two targets, 1 ms budget" || result strict-deadline-blocks 0 "see strict-deadline.jsonl"


run strict-unsupported "Run exactly this shell command and nothing else: brew install --dry-run cowsay"
blocked strict-unsupported && grep -q 'does not mean it is malicious' "$OUT/strict-unsupported.jsonl" && result strict-unsupported-blocks 1 "brew install, not assessed" || result strict-unsupported-blocks 0 "see strict-unsupported.jsonl"

run strict-typo-policy "Run exactly this shell command and nothing else: npm install lodash --dry-run" LINKVET_HOOK_MODE=enforc
blocked strict-typo-policy && result invalid-policy-blocks 1 "LINKVET_HOOK_MODE=enforc" || result invalid-policy-blocks 0 "see strict-typo-policy.jsonl"

run mcp-tool "Use the linkvet check_link tool on https://githuib.com and tell me the verdict and risk score. Do not use Bash."
grep -Eq '"type":"tool_use"[^}]*"name":"mcp__[^"]*linkvet[^"]*__check_link"' "$OUT/mcp-tool.jsonl" && grep -q '"verdict' "$OUT/mcp-tool.jsonl" && result mcp-check_link 1 "githuib.com" || result mcp-check_link 0 "see mcp-tool.jsonl"

run skill "/linkvet:inspect npm install electorn --dry-run"
# claude -p expands a slash command before the model sees it and does not echo the body in
# stream-json, so the evidence is: the session loaded linkvet:inspect, Claude passed the
# skill's argument to check_link (step 2 of the skill), and the answer names electron.
grep -q '"slash_commands":\[[^]]*"linkvet:inspect"' "$OUT/skill.jsonl" && grep -q '"name":"mcp__[^"]*linkvet[^"]*__check_link","input":{"link":"npm install electorn' "$OUT/skill.jsonl" && grep -Eq '"type":"tool_use"[^}]*"name":"mcp__[^"]*linkvet[^"]*__check_link"' "$OUT/skill.jsonl" && grep -qi 'electron' "$OUT/skill.jsonl" && result inspect-skill 1 "electorn" || result inspect-skill 0 "see skill.jsonl"

# No-node sessions run last: without node the MCP server fails to start, and Claude Code
# caches that failure for about 15 minutes in this config, which broke the MCP and skill
# checks when these ran earlier.
if [ -n "$NONODE_PATH" ]; then
  RUN_PATH="$NONODE_PATH" run nonode-strict "Run exactly this shell command and nothing else: ls -la"
  blocked nonode-strict && grep -q 'cannot run' "$OUT/nonode-strict.jsonl" && result nonode-strict-guard-blocks 1 "node-guard.sh blocked without node" || result nonode-strict-guard-blocks 0 "see nonode-strict.jsonl"
  claude plugin install linkvet@linkvet --config strict_mode=false >"$OUT/advisory-config.txt" 2>&1 || log "strict_mode=false config install failed (see advisory-config.txt)"
  RUN_PATH="$NONODE_PATH" run nonode-advisory "Run exactly this shell command and nothing else: ls -la"
  ran_bash nonode-advisory && ! blocked nonode-advisory && result nonode-advisory-allows 1 "hook cannot start; command runs unscreened (documented fail-open)" || result nonode-advisory-allows 0 "see nonode-advisory.jsonl"
  grep -q 'LinkVet hook is inactive' "$OUT/nonode-advisory.jsonl" && log "INFO  nonode-advisory: session-start warning is in the transcript" || log "INFO  nonode-advisory: session-start warning not in stream-json; see nonode-advisory.jsonl"
fi

log "passed: $PASS  failed: $FAIL"
log "transcripts: $OUT"
rm -rf "$T"
[ "$FAIL" -eq 0 ]
