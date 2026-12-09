# Adoption and security metrics

Checked 8 December 2026, about 16:30 to 16:40 UTC. Each figure says where it came from. Anything that could not be checked says "not verified".

Update, 9 December 2026: `linkvet@0.2.0-beta.1` is now published on npm (03:01 UTC, `npm view linkvet dist-tags` shows `beta` and `latest` at `0.2.0-beta.1`). The npm rows below are the 8 December snapshot, taken before that release; download and dependent counts have not been measured since.

| Metric | Value | Source and method |
| --- | --- | --- |
| npm package `linkvet` published | **No** on 8 December; **yes** from 9 December (`0.2.0-beta.1`) | 8 December: `npm view linkvet` returned `E404 'linkvet@*' is not in this registry`. 9 December: `npm view linkvet dist-tags` returned `beta` and `latest` at `0.2.0-beta.1`. |
| npm downloads | **None possible** (unpublished on 8 December) | Follows from the 404. The npm downloads API was not reachable from the build container, so no API response is recorded. |
| npm dependents / downstream packages | **0 verified on npm** (unpublished on 8 December) | Follows from the 404. deps.dev was not reachable from the build container: not verified there. |
| GitHub code search for other `package.json` files naming `linkvet` | **0** | `gh api search/code q='"linkvet" filename:package.json -repo:jhrzic/linkvet'` returned `total_count: 0`. Code search covers default branches only. |
| GitHub stars / watchers / forks | 1 / 0 / 3 | `gh api repos/jhrzic/linkvet`. Forks: `sidsri14/linkvet`, `Muneer320/linkvet`, `Trighap52/linkvet`. |
| GitHub contributors (API) | `jhrzic` 6, `cursoragent` 5 | `gh api repos/jhrzic/linkvet/contributors`. |
| External contributors with code on `main` | **3**, via co-author credit | `Co-authored-by` trailers on `main`: Siddharth Srivastava (`sidsri14`) in b348b7d / #57, Zyad Haddad (`Trighap52`) in 6886a73 / #58, Muneer Alam (`Muneer320`) in 8f69ed2 / #59. |
| External PRs merged directly | **0** | `gh api repos/jhrzic/linkvet/pulls?state=all`. External PRs #19 and #55 are open, #20 is closed unmerged; each was superseded by a maintainer PR that kept co-author credit. |
| Merged PRs (all authors) | 6: #56, #57, #58, #59, #60, #63 | Same API call. All merged PRs were opened by `jhrzic`. |
| OpenSSF Scorecard | **6.6 / 10** on commit 27491d8, run 2026-12-08T10:59:26Z, Scorecard v5.2.1 | `api.scorecard.dev/projects/github.com/jhrzic/linkvet`, read through a web fetch. Checks at 0: Code-Review, Maintained (repo is under 90 days old), CII-Best-Practices, Fuzzing, Branch-Protection. Contributors 3. Signed-Releases and Packaging not applicable (-1). The rest are 10. |
| OpenSSF criticality score | **Not verified** | No published criticality score for this repository was found. The criticality project scores large public repositories in batches; a repository created on 3 December 2026 is not expected to be in it. |
| GitHub releases / tags | 2 pre-releases: `v0.1.0-beta.1` (2026-12-03), `v0.2.0-beta.1` (2026-12-09) | `gh api repos/jhrzic/linkvet/releases`, `/tags`. `docs/releasing.md` is corrected in this PR. |

## What this means for the Claude for Open Source thresholds

Published thresholds (claude.com/contact-sales/claude-for-oss, read 8 December 2026): 500+ dependent repos, 100+ dependent packages, 200,000+ combined monthly downloads, 20+ unique external contributors with merged PRs in 12 months, or an OpenSSF criticality score of 0.4+. LinkVet meets **none of the verified** thresholds today; its criticality score is not verified. The only route is the discretionary one ("If you maintain something the ecosystem quietly depends on, apply anyway"). See [OSS-APPLICATION.md](OSS-APPLICATION.md).

## Cheapest ways to raise the Scorecard

- Branch-Protection and Code-Review: turn on the ruleset in [docs/branch-protection.md](../branch-protection.md). Require one approving review once more than one maintainer is active, as that document says; with one maintainer it would block self-merges. Both are settings, not code.
- CII-Best-Practices: register at bestpractices.dev (free) and work through the passing badge.
- Maintained rises on its own once the repository is 90 days old with steady activity.
