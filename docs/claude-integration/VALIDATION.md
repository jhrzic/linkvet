# Validation record

## P0 hardening (branch `claude/project-thread-kgkhcq`, 8 December 2026)

Automated, cloud container (Node 22.23.5, Claude Code 2.1.339, not signed in):

| Check | Result |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm run build`, `node dist/cli.js --help`, `node dist/cli.js rules`, `node site/build.mjs` | Pass |
| `npm test` | 476 passed, 0 skipped, 0 failed (at the head after the second cubic review; 471 at `1daeedb`). |
| `npm run test:privileged` (12 tests: SSRF pinned connections, need root `ip addr add` on `lo`) | **Not executed in the cloud container**: `iproute2` was installed and the IPv4 address could be added, but the sandbox kernel refuses IPv6 addresses (`RTNETLINK answers: Operation not supported`), so the setup fails and the 12 tests do not run. This is counted as not run, not as passing. The suite runs as its own step in GitHub CI (Ubuntu runner, passwordless sudo). These tests and the code under them are unchanged by this branch. |
| GitHub CI at `8543b8e` ([run 48192827055](https://github.com/jhrzic/linkvet/actions/runs/48192827055)) | Node 20 and Node 22: `npm test` 490 of 490, privileged tests 12 of 12 passed. |
| GitHub CI at `1daeedb` ([run 48182405381](https://github.com/jhrzic/linkvet/actions/runs/48182405381)) | Node 20 and Node 22: lint, `npm test` 471 of 471, **privileged tests 12 of 12 passed**, build, plugin runtime matches source, site build. |
| CodeQL at `1daeedb`, `63a1fae`, `4d17f3e`, `1525cbf`, `8543b8e` | One alert (annotation `src/deps.ts:91`, "Disabling certificate validation is strongly discouraged"), `js/disabling-certificate-validation` on `rejectUnauthorized: false` in the TLS probe (`src/deps.ts`). The same setting is on main; this PR moved it while adding the abort signal. It is deliberate (the probe sends no data and reports invalid certificates instead of failing), and a code comment says so. Needs the maintainer to dismiss it in the Security tab. |
| Rule cache (new, 10 tests) | Rules frozen; empty set refused; three targets screened after the rule files were deleted mid-run (proves one load per call); same verdicts as per-target loading; missing, empty, malformed, schema-invalid and oversized rules each block in enforce and warn in advisory with no network call; no rule read for a command with nothing to screen; median load of the shipped rules under 500 ms (measured 3.9 ms). |
| Cancellation (new, 8 unit + 2 executable tests) | Real TLS socket to a silent local server is destroyed on abort (under 1 s) and at the probe's own 150 ms limit; no socket when already aborted; the probe's lookup receives the signal; `defaultResolveHost` rejects on abort; the hook's signal reaches DNS and TLS and a signal-ignoring probe still loses to the deadline; a late TLS answer leaves the frozen result unchanged; `runHook` enforce blocks with `SCAN_FAILED` and every probe signal is aborted. Executable: the bundled plugin hook with every system DNS lookup forced to hang answers at a 0.3 s budget (strict exit 2, advisory exit 0 with the warning), well under 5 s. |
| Earlier tests on this branch | 8 aggregate-deadline tests (including a TLS probe that hangs after DNS answers), 6 mode tests (enforce not-assessed wording, advisory ask for Claude Code and Cursor, deny beats ask, audit, status line last), 132-row coverage matrix with 35 bypass rows and a 2,000-flag performance check, plugin audit_only mapping; originally 7 aggregate-deadline tests (10 hanging targets share one 150 ms budget and finish under 1.5 s; signal-ignoring fetch, DNS and TLS; mixed fast and slow targets; invalid budget blocks), 2 status tests, 73-row coverage matrix, 9 plugin tests (hooks.json shape, watchdog in both modes with stdin held open, Node guard without node, with node, with Node 18, invalid budget through the bundled runtime). |
| `npm run build:plugin` then `git diff plugins/linkvet/server` | No drift after the committed rebuild. CI checks the same. |
| `claude plugin validate plugins/linkvet --strict` and `claude plugin validate .` | Pass on 2.1.339; the new `SessionStart` hook and the shell-form guard are listed. |
| Bundled hook, real registries, strict, `LINKVET_HOOK_DEADLINE_MS=1500`, three targets | Exit 2 in 0.35 s; GitHub target `SCAN_FAILED` (unauthenticated rate limit in the container). |

Real Claude Code sessions, run by John at `6b26f45` (Mac, Darwin 27.2.0 arm64, Claude Code 2.1.301, Node 26.14.0). Transcripts: `/Users/hrzic/linkvet-plugin-validation-20261208-172658-XXRH`, not in the repository; the script's credential scan reported clean.

| Result | Checks |
| --- | --- |
| Pass (15) | validate-plugin-strict, validate-marketplace, marketplace-install, advisory-typosquat-blocked, advisory-legit-allowed, unrelated-untouched, hooks-no-error, **cc-timed-out-hook-does-not-block**, **cc-onfailure-block-blocks**, **advisory-deadline-allows**, **nonode-advisory-allows** (session-start warning present in the transcript), advisory-unscreened-allowed (old name), strict-unscreened-blocked, **strict-deadline-blocks**, invalid-policy-blocks |
| Fail, script defect (3) | `nonode-strict-guard-blocks`: the guard did block (`linkvet blocked the command: strict mode is on and the LinkVet hook cannot run`), but the hook-error prefix names the command with escaped quotes and the grep stopped at the first quote. `mcp-check_link` and `inspect-skill`: the no-node session ran earlier with the same config, the MCP server failed without node, and Claude Code cached that failure for about 15 minutes, so the later sessions had no `check_link` tool. The skill still answered BS 75/100 for `electorn` through the bundled-script fallback. Fixed: the grep accepts escaped characters, and the no-node sessions now run last. |

Re-run by John at `7e45977`, same machine and versions. Transcripts: `/Users/hrzic/linkvet-plugin-validation-20261208-174301-hEMQ`, not in the repository; credential scan clean. **20 passed, 0 failed.**

| Result | Checks |
| --- | --- |
| Pass (20) | validate-plugin-strict, validate-marketplace, marketplace-install, advisory-typosquat-blocked (`npm install lodahs`), advisory-legit-allowed (`npm install lodash`), unrelated-untouched, hooks-no-error, **cc-timed-out-hook-does-not-block**, **cc-onfailure-block-blocks**, **advisory-deadline-allows**, **advisory-unscreened-asks** (`npm --prefix`), **advisory-unsupported-asks** (`brew install`), strict-unscreened-blocked, **strict-deadline-blocks** (two targets, 1 ms budget), **strict-unsupported-blocks** (`brew install`, "not assessed"), invalid-policy-blocks, mcp-check_link (`githuib.com`), inspect-skill (`electorn`), **nonode-strict-guard-blocks**, **nonode-advisory-allows** |
| Info | The advisory deadline warning was visible in the transcript. In this unattended `-p` run the advisory ask was refused, as documented (no one to approve). The session-start warning was in the no-node transcript. |

Audit mode (`audit_only`) was exercised live in the focused run below.

Focused live run (after John's review of 8 December): `bash docs/claude-integration/validate-live.sh <final-sha> focused` runs only these checks, each as `claude -p` with `bypassPermissions`. Result: **13 passed, 0 failed** at `63a1fae`, run by John on his Mac on 8 December 2026; credential scan of the transcripts clean. Transcripts: `~/linkvet-plugin-validation-20261208-183704-SBHA` on John's Mac.

After that run, `4d17f3e` changed only: the command classifier (a `$(…)` or backtick in a leading assignment is now `NOT_COVERED`; `+name` after an interpreter is a script file), tests, docs, and two assertions in the focused script (audit-unscreened also requires `status: NOT_COVERED`; the MCP check also requires no Bash call, `githuib.com` in the tool input and a tool result). None of the focused commands contain a leading assignment or a `+` word, so their hook decisions are unchanged; the hook output for the audit-unscreened command was checked to contain `status: NOT_COVERED` at `4d17f3e`. The classifier change is covered by matrix rows that failed before the fix. The focused run was not repeated at `4d17f3e`.

Focused live run repeated at the final head `8543b8e` (after `1525cbf` closed three silent enforce-mode bypasses found in CodeRabbit's review; `8543b8e` itself changes one line of SECURITY-LIMITATIONS.md): **13 passed, 0 failed**, run by John on his Mac on 9 December 2026 01:33 UTC (Claude Code 2.1.301, Node 26.14.0, macOS Darwin 27.2.0 arm64); credential scan of the transcripts clean. Transcripts: `~/linkvet-plugin-validation-20261208-203300-QgM8` on John's Mac. The three bypass fixes are covered by unit and matrix tests, not by the focused commands. PR #67 squash-merged `8543b8e` (and all earlier commits on the branch) as `10729fe25065659c5f0f37359426ebb91cac3771` on main.

The directory-readiness branch (PR #73) makes the plugin ignore `LINKVET_RULES_DIR`, so `missing-rules-blocks` now moves the installed plugin's rules folder aside instead, and `rules-env-ignored` is new. The focused run therefore reports 14 results: the three setup checks every run makes (`validate-plugin-strict`, `validate-marketplace`, `marketplace-install`) and 11 in `focused_checks` (10 before this change). It has not been run live on that branch yet.

| Script check | What it shows |
| --- | --- |
| `audit-unsupported-reported` | With `audit_only=true`, `brew install --dry-run cowsay` runs, is not blocked, raises no approval request, and the transcript shows "ran unscanned" and `status: NOT_COVERED`. |
| `audit-unscreened-reported` | Same for `npm --prefix ./x install left-pad --dry-run`. |
| `audit-high-risk-reported` | `npm install lodahs --dry-run` runs with "not blocked because hook mode is audit" and `status: HIGH_RISK`. |
| `strict-beats-audit-only` | `strict_mode=true` with `audit_only=true` still blocks `brew install`. |
| `strict-beats-env-advisory`, `strict-beats-env-audit` | `LINKVET_HOOK_MODE=advisory` or `audit` does not weaken `strict_mode=true`. |
| `invalid-policy-blocks`, `invalid-deadline-blocks` | `LINKVET_HOOK_MODE=enforc` and `LINKVET_HOOK_DEADLINE_MS=95000` block. |
| `rules-env-ignored` | `LINKVET_RULES_DIR` pointing at nothing is ignored; the plugin uses its shipped rules and `npm install lodash` runs. |
| `missing-rules-blocks` | With the installed plugin's `server/rules` folder moved aside for one run, strict blocks with "rules could not be loaded". |
| `mcp-check_link` | The MCP server still starts and answers. |

After this run the branch changed the classifier (`6e62bc2`), then TLS/DNS cancellation and per-call rule loading (`7b01613`). The 20 checks above were not repeated for these; the unit and executable tests above cover them, and the focused live run exercises the hook end to end at the final head. The note on `6e62bc2` follows.

The head moved to `6e62bc2` after this run. Its production change is limited to `runsStdin` in `src/hook-policy.ts` (`-s` reads the program from stdin only for shells; after `--` the next word is the program file) and the bundled copy; it also adds four coverage-matrix rows and updates `STATUS.md` and this record. It does not touch the hook entry point, the plugin scripts, `hooks.json` or the deadline.

The checks the script adds for this work:

| Script check | What it shows |
| --- | --- |
| `hooks-no-error` | Neither the screening hook nor the shell-form guard errors on `ls -la`. |
| `cc-timed-out-hook-does-not-block` | On the installed Claude Code, a PreToolUse hook that hits its timeout lets the command run (the reason for the deadline). |
| `cc-onfailure-block-blocks` | With `onFailure: "block"`, the same timeout blocks (the managed-hook option in SECURITY-LIMITATIONS.md). |
| `advisory-deadline-allows` | A 1 ms budget in advisory mode allows with a warning. |
| `strict-deadline-blocks` | A 1 ms budget with strict mode and two targets blocks, naming the screening deadline. |
| `nonode-advisory-allows` | With node removed from `PATH`, advisory runs the command unscreened, as documented. Logs whether the session-start warning is in the transcript. Skipped if `claude` itself needs node or node is in `/usr/bin` or `/bin`. |
| `nonode-strict-guard-blocks` | With node removed from `PATH` and strict mode on, `node-guard.sh` blocks. Same skip rule. |

The script redacts `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` and any `sk-ant-` string from the output folder before it prints the summary, and the folder stays outside the repository.

## Plugin release (PR #65)

Date: 8 December 2026. Branch `claude/project-thread-moc7j8`, stacked on PR #61 (`9eba31e`).

## Summary

| Area | Result | Where |
| --- | --- | --- |
| Unit, process and MCP tests | **Pass**, 189 of 189 (`npm test`), plus `npm run lint` and `npm run typecheck` | Cloud container, Node 22.23.5 |
| `claude plugin validate plugins/linkvet --strict` | **Pass** on Claude Code 2.1.339 (cloud) after removing `network`. On 2.1.301 (Mac) it failed on the unknown `network` field before `c602929`; not re-run on the Mac since. | Cloud |
| `claude plugin validate .` (marketplace) | **Pass** | Both |
| Marketplace add + install, isolated config | **Pass**: local path (cloud) and `jhrzic/linkvet@claude/project-thread-moc7j8` (Mac) | Both |
| Hook blocks a typosquat (`npm install lodahs`) | **Pass**: exit 2, `linkvet blocked a high-risk target (75/100): lodahs` | Both, live npm registry |
| Hook allows legit and unrelated commands | **Pass**: `npm install lodash`, `pip install requests`, `git clone …/expressjs/express` (Mac), `ls -la` all exit 0 | Both |
| Strict mode blocks an unscreenable install | **Pass**: `npm --prefix … install left-pad` exits 2 in enforce, 0 with a warning in advisory | Both |
| Strict mode blocks on check failure | **Pass**: forced fetch failure blocks in enforce, allows with "could not check" in advisory. In the cloud a GitHub 401 did the same. | Both |
| Invalid policy fails closed | **Pass**: `LINKVET_HOOK_MODE=enforc` exits 2 | Both |
| Stricter of plugin setting and env wins | **Pass**: `CLAUDE_PLUGIN_OPTION_STRICT_MODE=false` + `LINKVET_HOOK_MODE=enforce` blocks | Both, plus unit tests |
| Plugin setting can be saved | **Pass**: `claude plugin install linkvet@linkvet --config strict_mode=true` writes `pluginConfigs.linkvet@linkvet.options.strict_mode: true` | Mac |
| MCP server `check_link` | **Pass**: `npm install electorn` → high 75; `https://githuib.com` → high 75 (lookalike 60 + cross-domain redirect) | Both |
| Ambient credentials ignored | **Pass**: with `ANTHROPIC_API_KEY` set, the summary stays deterministic (no LLM call); unit tests cover every removed variable | Cloud |
| **Real headless Claude Code session** (hook fired by Claude Code itself, MCP tool and skill found by the model) | **Pass: 10 of 11 as scored, 11 of 11 after a scoring fix.** Run by John on 8 December 2026 at 0cc0a75 (Mac mini, macOS Darwin 27.2.0 arm64, Claude Code 2.1.301, Node 26.14.0, `--model sonnet`): strict plugin and marketplace validation, marketplace install, advisory typosquat block (`npm install lodahs`), legit allow (`npm install lodash`), unrelated `ls -la` untouched, unscreenable install allowed in advisory and blocked with `strict_mode=true`, invalid `LINKVET_HOOK_MODE` blocks, and `check_link` on `githuib.com`. The script first scored `/linkvet:inspect` as a fail: the session loaded the skill and Claude called `check_link` with the skill's argument (`npm install electorn --dry-run`) and answered BS 75/100 naming `electron`, but `claude -p` does not echo an expanded slash-command body in stream-json, so the script's marker grep found nothing. The check was corrected in PR #65 and passes when re-applied to the same transcript; the `mcp-tool` transcript fails it as a control. | Done |

## Defects found and fixed during validation

1. **MCP server exited on connect** (`4da0c79`). `linkvet mcp` returned as soon as the transport connected and the CLI then called `process.exit(0)`. This was on `main`. Regression test in `test/plugin.test.ts`; it failed before the fix.
2. **Fail-open through symlinks** (`c602929`). The CLI and the plugin entry point compared `import.meta.url` with `argv[1]`. Node resolves symlinks for the first and not the second, so a global npm bin, `npm link`, a symlinked `~/.claude`, or a macOS path under `/var` or `/tmp` exited 0 without checking anything. On the Mac, the plugin installed in a `CLAUDE_CONFIG_DIR` under `$TMPDIR` allowed `npm install lodahs`. This was on `main` too (`linkvet --version` through a symlink printed nothing). Fixed with real-path comparison in `src/cli.ts` and an unconditional plugin entry point. Regression tests for both.
3. **Ambient credential use** (`4590954`). Inside Claude Code, the engine would have read `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GITHUB_TOKEN` and threat-intel keys from the environment, spending the user's key on summaries and sending tokens it was never given. The directory checklist holds plugins that do this. The plugin now removes them and takes only an optional sensitive `github_token`.

## Observations, not fixed here

- Offline, advisory mode allows `npm install lodahs` because the npm fetch fails before the name-only typosquat signal is scored. Strict mode blocks it. A name-only pre-check would close that gap in advisory mode; it is engine work for a separate PR.
- For `https://githuib.com`, the report's `target.label` and summary name the redirect destination (`www.whileload.com`) rather than the input host.
- Node 22's `fetch` ignores `HTTPS_PROXY`, so a proxy-based outage test does not work. The Mac run used a preload that makes `fetch` reject.
- The disk cache (`~/.cache/linkvet`, four hours) can mask a network failure for a recently checked target.

## How to finish the live-session check

The script runs in a throwaway Claude Code config, which does not share your normal sign-in. In the terminal you will run it from:

```bash
claude setup-token                               # opens the browser, prints a token
export CLAUDE_CODE_OAUTH_TOKEN=<the printed token>
```

Then review the script at the commit you want to test and run it from a checkout of that commit, not from a download of a moving branch:

```bash
git clone https://github.com/jhrzic/linkvet.git && cd linkvet
git checkout <commit-sha>
less docs/claude-integration/validate-live.sh
bash docs/claude-integration/validate-live.sh <commit-sha>
```

It runs the real headless sessions listed above and in the P0 table (typosquat block, legit allow, unrelated command, hook-timeout semantics, screening deadline, missing node, unscreenable install in advisory and strict mode, invalid policy, the `check_link` tool, and `/linkvet:inspect`), writes the transcripts and a PASS/FAIL summary to `~/linkvet-plugin-validation-<timestamp>/`, and only runs in an isolated `CLAUDE_CONFIG_DIR`; if that config cannot sign in it stops rather than use your normal config. The sessions run with `--permission-mode bypassPermissions`. Every package command in the prompts asks for `--dry-run`, but that relies on the model following the prompt, so run it on a machine where an accidental install is acceptable.
