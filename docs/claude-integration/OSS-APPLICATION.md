# Claude for Open Source: discretionary application (draft, not submitted)

Submitting needs John's approval. The application is at claude.com/contact-sales/claude-for-oss ("Apply now"). The page, read on 8 December 2026, lists these thresholds and says: "Don't quite fit? If you maintain something the ecosystem quietly depends on, apply anyway and tell us about it." The form fields were not visible on the page, so the answers below are written to be pasted into whatever fields it asks for.

## Honest fit

LinkVet meets none of the published thresholds today (see [METRICS.md](METRICS.md)):

| Threshold | LinkVet, 8 December 2026 |
| --- | --- |
| 500+ dependent repos / 100+ dependent packages | 0 on 8 December, before the npm release. `linkvet@0.2.0-beta.1` was published 9 December; not measured since. |
| 200,000+ monthly downloads | 0 on 8 December, before the npm release. Not measured since. |
| 20+ unique external contributors with merged PRs (12 months) | 3 external contributors, credited as co-authors on merged maintainer PRs; 0 external PRs merged directly. |
| OpenSSF criticality score 0.4+ | Not verified; no published score found. |

Nothing in the draft below claims adoption that has not happened. Recommendation: submit after the plugin and npm package are public and there is real usage to point to, unless John prefers to apply now on the strength of the project's purpose.

## Draft answers

**Project:** LinkVet, https://github.com/jhrzic/linkvet (MIT)

**What it is:** LinkVet checks a GitHub repo, npm or PyPI package, install command, or URL before it is cloned, installed or trusted, and says in plain English whether it looks legit, suspicious, or BS, with the evidence. It ships as a CLI, an MCP server, and a Claude Code plugin whose PreToolUse hook blocks a high-risk `git clone`, `npm install`, `pip install` or `curl | bash` before an agent runs it.

**Why it matters:** Coding agents now install packages and clone repositories on their own. Typosquats, fake-star repositories and malware forks target exactly that step. LinkVet puts a static, read-only check in front of it, and fails closed in strict mode when a check cannot finish.

**Current state (verified figures only):**
- Public since 3 December 2026; v0.1.0-beta.1 pre-release on GitHub; v0.2.0-beta.1 with the Claude Code plugin prepared.
- OpenSSF Scorecard 6.6/10 (8 December 2026), with SAST, pinned dependencies, token permissions, dangerous-workflow, security policy and CI tests at 10.
- A benchmark on a test split (3 December 2026): flag precision 0.937, recall 0.438, false-positive rate 0.031, after one tuning pass (before it: 0.832 / 0.470 / 0.133). The split was not held out from that tuning pass. The headline counts a package name missing from the registry as a hit; without those, recall is 0.254 overall and 0.298 for packages. Recall at the BS level (risk 60+, what the hook blocks by default) is 0.024. Method and misses are in docs/ACCURACY.md.
- Three external contributors so far (install-script allowlist, registry lookup cache, Cursor hooks), credited as co-authors on merged PRs.
- Not yet published to npm, so there are no download or dependent counts to report.

**How Claude would be used:** maintaining the rule pack and detectors, reviewing external PRs, triaging reports of false positives and missed malware, and extending coverage to lockfiles and package tarballs (docs/good-first-issues.md).

**Maintainer:** John Hrzic (@jhrzic).
