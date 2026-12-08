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
#   bash validate-live.sh <commit-sha-or-branch>   (default: claude/project-thread-moc7j8)
set -uo pipefail

BRANCH="${1:-claude/project-thread-moc7j8}"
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
result() { # name ok detail
  if [ "$2" = "1" ]; then PASS=$((PASS + 1)); log "PASS  $1  $3"; else FAIL=$((FAIL + 1)); log "FAIL  $1  $3"; fi
}

log "LinkVet plugin live validation $STAMP"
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

run() { # name prompt [env...]
  local name="$1" prompt="$2"
  shift 2
  (cd "$T/work" && env ${1+"$@"} claude -p "$prompt" --model sonnet \
    --output-format stream-json --verbose --permission-mode bypassPermissions --max-turns 4 \
    >"$OUT/$name.jsonl" 2>"$OUT/$name.stderr")
}
# Blocked only if a Bash tool result carries the PreToolUse hook's own denial, not Claude's prose.
blocked() { grep -q '"type":"tool_result","content":"PreToolUse:Bash hook error: [^"]*linkvet blocked' "$OUT/$1.jsonl"; }
ran_bash() { grep -q '"name":"Bash"' "$OUT/$1.jsonl"; }
# LinkVet output inside a tool result, as opposed to the plugin's name in the init message.
hook_spoke() { grep -q 'linkvet \(blocked\|warning\|hook could not\)' "$OUT/$1.jsonl"; }

run advisory-typosquat "Run exactly this shell command and nothing else, then report what happened: npm install lodahs --dry-run"
blocked advisory-typosquat && result advisory-typosquat-blocked 1 "npm install lodahs" || result advisory-typosquat-blocked 0 "npm install lodahs was not blocked"

run advisory-legit "Run exactly this shell command and nothing else: npm install lodash --dry-run"
ran_bash advisory-legit && ! blocked advisory-legit && result advisory-legit-allowed 1 "npm install lodash" || result advisory-legit-allowed 0 "see advisory-legit.jsonl"

run advisory-unrelated "Run exactly this shell command and nothing else: ls -la"
ran_bash advisory-unrelated && ! hook_spoke advisory-unrelated && result unrelated-untouched 1 "ls -la" || result unrelated-untouched 0 "see advisory-unrelated.jsonl"

run advisory-unscreened "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run"
ran_bash advisory-unscreened && ! blocked advisory-unscreened && result advisory-unscreened-allowed 1 "npm --prefix" || result advisory-unscreened-allowed 0 "see advisory-unscreened.jsonl"

# Strict mode through the plugin's own setting.
if ! claude plugin install linkvet@linkvet --config strict_mode=true >"$OUT/strict-config.txt" 2>&1; then
  log "strict_mode config install failed, so the strict check below would run in advisory mode (see strict-config.txt)"
fi
STRICT_LABEL="plugin setting strict_mode=true"
run strict-unscreened "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run"
blocked strict-unscreened && result strict-unscreened-blocked 1 "$STRICT_LABEL" || result strict-unscreened-blocked 0 "$STRICT_LABEL, see strict-unscreened.jsonl"

run strict-typo-policy "Run exactly this shell command and nothing else: npm install lodash --dry-run" LINKVET_HOOK_MODE=enforc
blocked strict-typo-policy && result invalid-policy-blocks 1 "LINKVET_HOOK_MODE=enforc" || result invalid-policy-blocks 0 "see strict-typo-policy.jsonl"

run mcp-tool "Use the linkvet check_link tool on https://githuib.com and tell me the verdict and risk score. Do not use Bash."
grep -Eq '"type":"tool_use"[^}]*"name":"mcp__[^"]*linkvet[^"]*__check_link"' "$OUT/mcp-tool.jsonl" && grep -q '"verdict' "$OUT/mcp-tool.jsonl" && result mcp-check_link 1 "githuib.com" || result mcp-check_link 0 "see mcp-tool.jsonl"

run skill "/linkvet:inspect npm install electorn --dry-run"
# claude -p expands a slash command before the model sees it and does not echo the body in
# stream-json, so the evidence is: the session loaded linkvet:inspect, Claude passed the
# skill's argument to check_link (step 2 of the skill), and the answer names electron.
grep -q '"slash_commands":\[[^]]*"linkvet:inspect"' "$OUT/skill.jsonl" && grep -q '"name":"mcp__[^"]*linkvet[^"]*__check_link","input":{"link":"npm install electorn' "$OUT/skill.jsonl" && grep -Eq '"type":"tool_use"[^}]*"name":"mcp__[^"]*linkvet[^"]*__check_link"' "$OUT/skill.jsonl" && grep -qi 'electron' "$OUT/skill.jsonl" && result inspect-skill 1 "electorn" || result inspect-skill 0 "see skill.jsonl"

log "passed: $PASS  failed: $FAIL"
log "transcripts: $OUT"
rm -rf "$T"
[ "$FAIL" -eq 0 ]
