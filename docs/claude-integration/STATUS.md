# Claude Code integration status

Last updated: 8 December 2026, 16:45 UTC. Branch `claude/project-thread-moc7j8`, stacked on PR #61 (`9eba31e`). Plan: [ROADMAP.md](ROADMAP.md).

## Completed

| # | Task | Evidence | Commit |
| --- | --- | --- | --- |
| 1 | Canonical repo, branch, working tree | GitHub `jhrzic/linkvet`, default branch `main` at `27491d8`. No local checkout held unpushed work. Checkout clean before work. | n/a |
| 2 | Existing CLI, MCP, hooks and pending PRs inspected; contributor work preserved | Reused `src/hook.ts` and PR #61's `src/hook-policy.ts` unchanged; `src/cli.ts` and `src/mcp.ts` only gained the symlink and MCP-lifecycle fixes (row 6a). No pushes to PR #61's branch. Open PRs #19, #55, #61, #62 and Dependabot PRs untouched. | n/a |
| 3 | Current plugin and marketplace docs reviewed | code.claude.com plugins manifest reference, marketplace reference, hooks (exec form), publish; claude.com pre-submission checklist | n/a |
| 4 | Native plugin + self-hosted marketplace | `plugins/linkvet/`, `.claude-plugin/marketplace.json`, bundled runtime via `npm run build:plugin`, CI drift check | `882c2e2` |
| 5 | Security inspection skill + configurable strict mode | `skills/inspect/SKILL.md`; `strict_mode`, `block_on`, `github_token` settings; stricter-of plugin/env | `882c2e2`, `4590954`, `c602929` |
| 6 | Validation | See [VALIDATION.md](VALIDATION.md). Unit, process and MCP tests, lint, typecheck; `validate --strict` and marketplace validation; marketplace install, hook block/allow, strict mode, failure handling and the MCP tool driven directly. The real headless Claude Code session has not completed yet. | all |
| 6a | Defects found and fixed | MCP server exited on connect (`4da0c79`); symlink fail-open in CLI and plugin hook (`c602929`); ambient credential use (`4590954`) | as listed |
| 7 | Adoption and security metrics | See [METRICS.md](METRICS.md). npm: not published. Scorecard 6.6. 3 external co-authors, 0 external PRs merged directly. Criticality: not verified. | n/a |
| 8 | README and GitHub Pages install instructions | README "Claude Code plugin" section; `site/index.template.html` agents section; `site/build.mjs` `__REPO_SLUG__` | `4590954` |
| 9 | Versioned release prepared | Versions at `0.2.0-beta.1`; notes and steps in [RELEASE.md](RELEASE.md); directory form in [DIRECTORY-SUBMISSION.md](DIRECTORY-SUBMISSION.md) | `4590954`, `c602929` |
| 10 | Claude for Open Source application drafted | [OSS-APPLICATION.md](OSS-APPLICATION.md) | `c602929` |

## Outstanding

| Task | Owner | Needs |
| --- | --- | --- |
| Live headless Claude Code session run | John, then Claude | `claude /login` on the Mac, then `bash docs/claude-integration/validate-live.sh` (or ask Claude to run it) |
| Merge PR #61, then this PR | John | Review |
| Rebuild plugin runtime if PR #62 merges first | Claude | `npm run build:plugin`; CI enforces it |
| Tag `v0.2.0-beta.1` and publish the GitHub pre-release | John's approval | [RELEASE.md](RELEASE.md) |
| npm publish via the Publish workflow | John's approval | `NPM_TOKEN` secret |
| Confirm the plugin icon, then submit to the plugin directory | John | Paid claude.ai plan; claude.ai/directory/manage |
| Submit the Claude for Open Source application | John's approval | Recommended to wait for real adoption; see OSS-APPLICATION.md |
| Aggregate deadline for the hook below the 90 s plugin timeout, so a long install list cannot be killed unscreened in strict mode | Follow-up on `src/hook.ts` | n/a |
| Rule-pack tuning raised by the automated review (weights, false positives, missed variants) | Follow-up PRs on `rules/` | n/a |

## Blockers

1. **No signed-in Claude Code CLI** on the Mac or in the cloud container, so the hook, MCP tool and skill have not yet been exercised by Claude Code itself in a live session. Every component was exercised with the same inputs Claude Code sends.
2. **Adoption thresholds**: LinkVet meets none of the Claude for Open Source thresholds today (METRICS.md). The discretionary path is the only one.
