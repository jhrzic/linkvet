# Claude Code integration status

Last updated: 9 December 2026, 04:30 UTC. Plugin merged in PR #65 (`e808ab6`). P0 hardening on branch `claude/project-thread-kgkhcq`. Plan: [ROADMAP.md](ROADMAP.md). Limits: [SECURITY-LIMITATIONS.md](SECURITY-LIMITATIONS.md).

## Completed

| # | Task | Evidence | Commit |
| --- | --- | --- | --- |
| 1 | Canonical repo, branch, working tree | GitHub `jhrzic/linkvet`, default branch `main` at `27491d8`. No local checkout held unpushed work. Checkout clean before work. | n/a |
| 2 | Existing CLI, MCP, hooks and pending PRs inspected; contributor work preserved | Reused `src/hook.ts` and PR #61's `src/hook-policy.ts` unchanged; `src/cli.ts` and `src/mcp.ts` only gained the symlink and MCP-lifecycle fixes (row 6a). No pushes to PR #61's branch. Open PRs #19, #55, #61, #62 and Dependabot PRs untouched. | n/a |
| 3 | Current plugin and marketplace docs reviewed | code.claude.com plugins manifest reference, marketplace reference, hooks (exec form), publish; claude.com pre-submission checklist | n/a |
| 4 | Native plugin + self-hosted marketplace | `plugins/linkvet/`, `.claude-plugin/marketplace.json`, bundled runtime via `npm run build:plugin`, CI drift check | `882c2e2` |
| 5 | Security inspection skill + configurable strict mode | `skills/inspect/SKILL.md`; `strict_mode`, `block_on`, `github_token` settings; stricter-of plugin/env | `882c2e2`, `4590954`, `c602929` |
| 6 | Validation | See [VALIDATION.md](VALIDATION.md). Unit, process and MCP tests, lint, typecheck; `validate --strict` and marketplace validation; marketplace install, hook block/allow, strict mode, failure handling and the MCP tool driven directly. A real headless Claude Code session passed all 11 checks on 8 December 2026 at 0cc0a75 (inspect-skill after a scoring fix in the script). | all |
| 6a | Defects found and fixed | MCP server exited on connect (`4da0c79`); symlink fail-open in CLI and plugin hook (`c602929`); ambient credential use (`4590954`) | as listed |
| 7 | Adoption and security metrics | See [METRICS.md](METRICS.md). npm: `linkvet@0.2.0-beta.1` published 9 December (METRICS.md predates it). Scorecard 6.6. 3 external co-authors, 0 external PRs merged directly. Criticality: not verified. | n/a |
| 8 | README and GitHub Pages install instructions | README "Claude Code plugin" section; `site/index.template.html` agents section; `site/build.mjs` `__REPO_SLUG__` | `4590954` |
| 9 | Versioned release prepared | Versions at `0.2.0-beta.1`; notes and steps in [RELEASE.md](RELEASE.md); directory form in [DIRECTORY-SUBMISSION.md](DIRECTORY-SUBMISSION.md) | `4590954`, `c602929` |
| 10 | Claude for Open Source application drafted | [OSS-APPLICATION.md](OSS-APPLICATION.md) | `c602929` |
| P0-1 | Aggregate hook deadline | One 60 s budget shared by all targets (`LINKVET_HOOK_DEADLINE_MS`, max 80 s), four checks at a time, requests/DNS/TLS cut off at the deadline; strict blocks, advisory warns. 85 s watchdog and explicit exit in the plugin entry point. Unit tests with 10 hanging targets, signal-ignoring deps, mixed fast/slow targets; process tests for the watchdog. Claude Code's timeout semantics taken from the hooks reference; confirmed live at `7e45977` (`cc-timed-out-hook-does-not-block`, `cc-onfailure-block-blocks`, `advisory-deadline-allows`, `strict-deadline-blocks`). Since then TLS probes take the abort signal and destroy their sockets, pending DNS lookups are dropped, and late answers cannot change a settled verdict. | this branch |
| P0-2 | Missing-runtime behaviour | Documented in SECURITY-LIMITATIONS.md: a hook that cannot start is a non-blocking error. New Node-free `node-guard.sh` warns at session start and blocks in strict mode when Node is missing/old or the runtime is gone. No fail-closed claim; remaining fail-open cases listed. | this branch |
| P0-3 | Coverage regression matrix and statuses | `test/coverage-matrix.test.ts` (150 rows plus 2 checks: wrappers, pipes, substitutions, encoded, indirect, unsupported managers, 35 bypass attempts, review regressions, non-installs). 96 rows are `NOT_COVERED`, most of which passed silently before; 12 known gaps recorded with reasons. Messages end with `HIGH_RISK` / `WARN` / `SCAN_FAILED` / `NOT_COVERED` / `UNKNOWN`. Benchmark data untouched. | this branch |
| P0-4 | Release evidence | See VALIDATION.md "P0 hardening". Automated checks in the cloud and CI. Real sessions run by John: `6b26f45` 15 pass and 3 script defects (fixed); `7e45977` 20 of 20 pass. Later commits (classifier fix, TLS/DNS cancellation, rule cache) are covered by unit and executable tests; the focused live run (audit-only, strict cannot be weakened, MCP) passed 13 of 13 at `63a1fae` and again 13 of 13 at the final head `8543b8e`. | this branch |
| P0-5 | Strict-mode decision for unsupported managers (John, 8 Dec) | Strict blocks `apt-get`, `brew` and other unscreenable installs, saying they were not assessed; advisory asks for approval; new audit mode reports only. States table in SECURITY-LIMITATIONS.md. Adapter interface designed in [ADAPTERS.md](ADAPTERS.md), not implemented. 35 bypass rows added to the matrix. | this branch |

## Outstanding

| Task | Owner | Needs |
| --- | --- | --- |
| Full `validate-live.sh` run | Done at `7e45977` (20 of 20), not repeated at the final head; John's review of 8 December requires only the focused run | VALIDATION.md |
| Focused live run | Done at `8543b8e`, the final head (13 of 13, 9 December); earlier at `63a1fae` (13 of 13) | VALIDATION.md |
| Dismiss CodeQL alert `js/disabling-certificate-validation` (TLS probe, `src/deps.ts`) as won't fix | John | Security tab |
| Review and merge the P0 hardening PR | John | Review |
| Rebuild plugin runtime if PR #62 merges first | Claude | `npm run build:plugin`; CI enforces it |
| ~~Tag `v0.2.0-beta.1` and publish the GitHub pre-release~~ | Done: tag pushed 9 December; GitHub pre-release published | [RELEASE.md](RELEASE.md) |
| ~~npm publish via the Publish workflow~~ | Done: `linkvet@0.2.0-beta.1` published 9 December 03:01 UTC with `NPM_TOKEN`. Note: first publish assigned `latest` as well as `beta` (npm default for a new package); `npm install linkvet` currently installs the beta. Later releases are planned to use Trusted Publishing (OIDC), not yet verified by a real publish. | [releasing.md](../releasing.md) |
| Confirm the plugin icon, then submit to the plugin directory | John | Paid claude.ai plan; claude.ai/directory/manage |
| Submit the Claude for Open Source application | John's approval | Recommended to wait for real adoption; see OSS-APPLICATION.md |
| Rule-pack tuning raised by the automated review (weights, false positives, missed variants) | Follow-up PRs on `rules/` | n/a |

## Blockers

1. **Live evidence** passed 20 of 20 at `7e45977`. The focused run (audit-only mode, strict-mode downgrade attempts, MCP) passed 13 of 13 at the final head `8543b8e`. Real Claude Code sessions cannot run in the cloud container. Transcripts stay on John's Mac.
2. **Privileged SSRF tests** (12) cannot run in the cloud container (no IPv6 address support); they run as a separate GitHub CI step.
3. **The hook still fails open when it cannot start or is killed.** In strict mode `node-guard.sh` blocks only the conditions it checks (Node missing or older than 20, bundled runtime missing, an invalid mode setting); a main hook killed while Node and the runtime are present still lets the command run. Fail-closed needs an administrator-managed hook with `onFailure: "block"` or an OS-level control; see SECURITY-LIMITATIONS.md.
4. **Adoption thresholds**: LinkVet meets none of the verified Claude for Open Source thresholds today; the OpenSSF criticality score is not verified (METRICS.md). Whether the criticality threshold is met is unknown until that score is checked; the discretionary path is also open.
