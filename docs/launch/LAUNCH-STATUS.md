# Launch status

Last updated: 30 December 2026, when the npm package, GitHub release and Trusted Publishing rows were rechecked. Domain and website were rechecked on 11 December 2026. The other rows are the 9 December 2026 snapshot unless a row says otherwise. Each line says how it was checked. Update this file whenever one of these facts changes.

## Where things stand

| Item | State | How it was checked |
|---|---|---|
| npm package | `linkvet@0.2.0-beta.3` is published. Both `latest` and `beta` dist-tags point to it, so a plain `npm install linkvet` installs the beta. | `npm view linkvet dist-tags` on 30 December 2026: `{ latest: '0.2.0-beta.3', beta: '0.2.0-beta.3' }`. |
| GitHub release | `v0.2.0-beta.3` pre-release, published 2026-12-30, with the npm tarball, SBOM and SHA256SUMS. Earlier: `v0.2.0-beta.2`, 2026-12-30, `v0.2.0-beta.1`, 2026-12-09, and `v0.1.0-beta.1`, 2026-12-03. | `gh api repos/jhrzic/linkvet/releases` |
| Claude Code plugin | On `main` in `plugins/linkvet/`. Installable from the repository's own marketplace: `/plugin install linkvet --marketplace jhrzic/linkvet`. | Marketplace install, hook block of `npm install lodahs`, and MCP `tools/list` verified in a throwaway config at `69f392f` (see `/mnt/project-files/linkvet/directory-validation-audit.md`, section 5). |
| Plugin directory listing | **Submission failed** on 9 December 2026. Command hooks, a local MCP server, and executable scripts are only accepted from a Verified organization. Verified requires proving a domain with a DNS TXT record. | Portal result reported by John; analysis in the directory validation audit. Fixable items: [DIRECTORY-REMEDIATION.md](DIRECTORY-REMEDIATION.md), addressed in open [PR #73](https://github.com/jhrzic/linkvet/pull/73) (not merged; portal Validate not re-run). |
| Domain | `https://linkvet.xyz` is the product site and answers over HTTPS. It is set in `package.json` homepage, `brand.json` `site`, the plugin manifest, the marketplace entry, and `netlify.toml`. Not yet proven to Anthropic. The published npm package still reports homepage `https://jhrzic.github.io/linkvet` until the next publish. The GitHub repository homepage field is empty; that field is a repository setting, not a file in this repo. | `curl -sI https://linkvet.xyz` on 11 December 2026: HTTP 200, `strict-transport-security` set, certificate verified. `npm view linkvet homepage` the same day. `gh api repos/jhrzic/linkvet --jq .homepage` returned null. Registrar, renewal date and cost are still not recorded; see [COST-LEDGER.md](COST-LEDGER.md). |
| Website | `https://linkvet.xyz` (Netlify, built from `site/` with `SITE_URL`). GitHub Pages also serves `https://jhrzic.github.io/linkvet` from the same source. | `curl -sI` on 11 December 2026: both URLs returned HTTP 200. |
| CI | Lint, tests, build, CLI smoke, and site build on Node 20 and 22; privileged SSRF tests as a separate step; CodeQL and OpenSSF Scorecard. | `.github/workflows/`, STATUS.md in `docs/claude-integration/`. |
| npm Trusted Publishing (OIDC) | Verified: `0.2.0-beta.2` and `0.2.0-beta.3` were published this way on 30 December 2026, with provenance. `NPM_TOKEN` is no longer needed. | [Publish run](https://github.com/jhrzic/linkvet/actions/runs/52776534535) |
| Demo GIF | `docs/demo.gif` is an offline run of the unit-test fixtures on 0.2.0-beta.4 (`acme/good-lib`, then the opening of `evil/free-photoshop`). A live terminal recording is still open; steps are in [LAUNCH-ASSETS.md](LAUNCH-ASSETS.md) section 4. | `scripts/demo-offline.ts` writes `docs/demo.cast`. |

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
