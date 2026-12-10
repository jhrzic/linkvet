# Launch status

Last updated: 9 December 2026, about 08:30 UTC. Each line says how it was checked. Update this file whenever one of these facts changes.

## Where things stand

| Item | State | How it was checked |
|---|---|---|
| npm package | `linkvet@0.2.0-beta.1` is published. Both `latest` and `beta` dist-tags point to it, so a plain `npm install linkvet` installs the beta. | `npm view linkvet dist-tags` on 9 December 2026: `{ latest: '0.2.0-beta.1', beta: '0.2.0-beta.1' }`. Registry `time.modified` 2026-12-09T03:01:10Z. |
| GitHub release | `v0.2.0-beta.1` pre-release, published 2026-12-09T02:34:19Z. Earlier: `v0.1.0-beta.1`, 2026-12-03. | `gh api repos/jhrzic/linkvet/releases` |
| Claude Code plugin | On `main` in `plugins/linkvet/`. Installable from the repository's own marketplace: `/plugin install linkvet --marketplace jhrzic/linkvet`. | Marketplace install, hook block of `npm install lodahs`, and MCP `tools/list` verified in a throwaway config at `69f392f` (see `/mnt/project-files/linkvet/directory-validation-audit.md`, section 5). |
| Plugin directory listing | **Submission failed** on 9 December 2026. Command hooks, a local MCP server, and executable scripts are only accepted from a Verified organization. Verified requires proving a domain with a DNS TXT record. | Portal result reported by John; analysis in the directory validation audit. Fixable items: [DIRECTORY-REMEDIATION.md](DIRECTORY-REMEDIATION.md), addressed in open [PR #73](https://github.com/jhrzic/linkvet/pull/73) (not merged; portal Validate not re-run). |
| Domain | `linkvet.xyz` is reported as registered. **Not independently verified here**: the build container's network policy blocks RDAP and the domain itself. It is not yet used anywhere in the repository; the README still names `jhrzic.github.io/linkvet` and mentions `linkvet.dev` as a possible future domain. Not yet proven to Anthropic. | Coordinator brief, 9 December 2026. Registrar, renewal date and cost not recorded yet; see [COST-LEDGER.md](COST-LEDGER.md). |
| Website | `https://jhrzic.github.io/linkvet` (GitHub Pages, built from `site/`). | README. |
| CI | Lint, tests, build, CLI smoke, and site build on Node 20 and 22; privileged SSRF tests as a separate step; CodeQL and OpenSSF Scorecard. | `.github/workflows/`, STATUS.md in `docs/claude-integration/`. |
| npm Trusted Publishing (OIDC) | Workflow merged in PR #69. **Not yet verified** by a real publish. The npm trusted publisher must be added on npmjs.com by John. Keep `NPM_TOKEN` until an OIDC publish succeeds. | PR #69, project notes. |
| Demo GIF | `docs/demo.gif` was recorded with 0.1.0-beta.1. Re-recording with 0.2.0-beta.1 is pending; instructions in [LAUNCH-ASSETS.md](LAUNCH-ASSETS.md) section 4. | README comment above the GIF. |

## Adoption snapshot (9 December 2026)

| Metric | Value | Source |
|---|---|---|
| GitHub stars | 1 | `gh api repos/jhrzic/linkvet` → `stargazers_count` |
| GitHub forks | 3 | same, `forks_count` |
| Open issues (excluding PRs) | 9 | `gh api search/issues?q=repo:jhrzic/linkvet+type:issue+state:open` → `total_count` |
| Open issues + PRs | 19 | repo `open_issues_count` |
| npm weekly downloads | Not measured | The npm downloads API is not reachable from the build container. Measure it from a normal machine: `curl https://api.npmjs.org/downloads/point/last-week/linkvet`. The package was published less than a day before this snapshot. |
| OpenSSF Scorecard | 6.6 / 10 (8 December 2026) | `docs/claude-integration/METRICS.md` |

## Not done, and needs John's approval

- Product Hunt launch and any outreach in [OUTREACH-PLAN.md](OUTREACH-PLAN.md).
- Proving `linkvet.xyz` to Anthropic and requesting Verified status.
- Merging the directory remediation PR #73 (it changes `plugins/` and the plugin build) and re-running Validate in the portal.
- Any new tag, npm publish, or directory resubmission.
- Any spending beyond what [COST-LEDGER.md](COST-LEDGER.md) records.
