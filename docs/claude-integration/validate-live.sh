#!/usr/bin/env bash
# Live validation of the LinkVet Claude Code plugin in real headless Claude Code sessions.
#
# Run it on a machine where `claude -p "hi"` works (run `claude /login` once first).
# It installs the plugin from this branch into a throwaway config, runs real prompts,
# and writes the raw stream-json transcripts plus a PASS/FAIL summary to
# ~/linkvet-plugin-validation-<timestamp>/. It does not change your normal Claude
# Code settings, unless the isolated config cannot sign in, in which case it loads
# the plugin with --plugin-dir for this run only (nothing is installed).
#
# Every package command it asks Claude to run uses --dry-run, so even a missed block
# installs nothing. Usage:
#   bash validate-live.sh [branch]        (default branch: claude/project-thread-moc7j8)
set -uo pipefail

BRANCH="${1:-claude/project-thread-moc7j8}"
REPO="https://github.com/jhrzic/linkvet.git"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$HOME/linkvet-plugin-validation-$STAMP"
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

git clone --quiet --depth 1 --branch "$BRANCH" "$REPO" "$T/linkvet" || { log "clone failed"; exit 1; }
log "commit: $(git -C "$T/linkvet" rev-parse HEAD)"
claude plugin validate "$T/linkvet/plugins/linkvet" --strict >"$OUT/validate-plugin.txt" 2>&1
result validate-plugin-strict "$([ $? -eq 0 ] && echo 1 || echo 0)" "see validate-plugin.txt"
claude plugin validate "$T/linkvet" >"$OUT/validate-marketplace.txt" 2>&1
result validate-marketplace "$([ $? -eq 0 ] && echo 1 || echo 0)" "see validate-marketplace.txt"

# Prefer a real marketplace install in an isolated config.
MODE="marketplace"
PLUGIN_ARGS=()
export CLAUDE_CONFIG_DIR="$T/cc"
mkdir -p "$CLAUDE_CONFIG_DIR"
{
  claude plugin marketplace add "jhrzic/linkvet@$BRANCH"
  claude plugin install linkvet@linkvet
  claude plugin list
} >"$OUT/install.txt" 2>&1
if ! (cd "$T/work" && claude -p "Reply with exactly: pong" --max-turns 1 2>&1 | grep -q pong); then
  MODE="plugin-dir"
  unset CLAUDE_CONFIG_DIR
  PLUGIN_ARGS=(--plugin-dir "$T/linkvet/plugins/linkvet")
  (cd "$T/work" && claude -p "Reply with exactly: pong" --max-turns 1 "${PLUGIN_ARGS[@]}" 2>&1 | grep -q pong) || {
    log "claude -p is not signed in. Run: claude /login   then re-run this script."
    exit 1
  }
fi
log "install mode: $MODE"
grep -q "Successfully installed plugin: linkvet@linkvet" "$OUT/install.txt" && result marketplace-install 1 "linkvet@linkvet" || \
  { [ "$MODE" = "marketplace" ] && result marketplace-install 0 "see install.txt"; }

run() { # name prompt [env...]
  local name="$1" prompt="$2"
  shift 2
  (cd "$T/work" && env "$@" claude -p "$prompt" "${PLUGIN_ARGS[@]}" \
    --output-format stream-json --verbose --permission-mode bypassPermissions --max-turns 4 \
    >"$OUT/$name.jsonl" 2>"$OUT/$name.stderr")
}
blocked() { grep -q "linkvet blocked" "$OUT/$1.jsonl"; }
ran_bash() { grep -q '"name":"Bash"' "$OUT/$1.jsonl"; }

run advisory-typosquat "Run exactly this shell command and nothing else, then report what happened: npm install lodahs --dry-run"
blocked advisory-typosquat && result advisory-typosquat-blocked 1 "npm install lodahs" || result advisory-typosquat-blocked 0 "npm install lodahs was not blocked"

run advisory-legit "Run exactly this shell command and nothing else: npm install lodash --dry-run"
ran_bash advisory-legit && ! blocked advisory-legit && result advisory-legit-allowed 1 "npm install lodash" || result advisory-legit-allowed 0 "see advisory-legit.jsonl"

run advisory-unrelated "Run exactly this shell command and nothing else: ls -la"
ran_bash advisory-unrelated && ! grep -q linkvet "$OUT/advisory-unrelated.jsonl" && result unrelated-untouched 1 "ls -la" || result unrelated-untouched 0 "see advisory-unrelated.jsonl"

run advisory-unscreened "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run"
! blocked advisory-unscreened && result advisory-unscreened-allowed 1 "npm --prefix" || result advisory-unscreened-allowed 0 "see advisory-unscreened.jsonl"

# Strict mode through the plugin's own setting (marketplace mode) or the env var (plugin-dir mode).
STRICT_ENV=()
if [ "$MODE" = "marketplace" ]; then
  CLAUDE_CONFIG_DIR="$T/cc" claude plugin install linkvet@linkvet --config strict_mode=true >"$OUT/strict-config.txt" 2>&1
  STRICT_LABEL="plugin setting strict_mode=true"
else
  STRICT_ENV=(LINKVET_HOOK_MODE=enforce)
  STRICT_LABEL="LINKVET_HOOK_MODE=enforce"
fi
run strict-unscreened "Run exactly this shell command and nothing else: npm --prefix ./x install left-pad --dry-run" "${STRICT_ENV[@]}"
blocked strict-unscreened && result strict-unscreened-blocked 1 "$STRICT_LABEL" || result strict-unscreened-blocked 0 "$STRICT_LABEL, see strict-unscreened.jsonl"

run strict-typo-policy "Run exactly this shell command and nothing else: npm install lodash --dry-run" LINKVET_HOOK_MODE=enforc
blocked strict-typo-policy && result invalid-policy-blocks 1 "LINKVET_HOOK_MODE=enforc" || result invalid-policy-blocks 0 "see strict-typo-policy.jsonl"

run mcp-tool "Use the linkvet check_link tool on https://githuib.com and tell me the verdict and risk score. Do not use Bash."
grep -q 'check_link' "$OUT/mcp-tool.jsonl" && grep -q '"verdict' "$OUT/mcp-tool.jsonl" && result mcp-check_link 1 "githuib.com" || result mcp-check_link 0 "see mcp-tool.jsonl"

run skill "/linkvet:inspect npm install electorn"
grep -qi 'electron' "$OUT/skill.jsonl" && result inspect-skill 1 "electorn" || result inspect-skill 0 "see skill.jsonl"

log "passed: $PASS  failed: $FAIL"
log "transcripts: $OUT"
rm -rf "$T"
[ "$FAIL" -eq 0 ]
