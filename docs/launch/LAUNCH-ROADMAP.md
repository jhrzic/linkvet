# Launch roadmap: beta to v1.0

Starting point: `0.2.0-beta.1` on npm and GitHub, plugin installable from the repository marketplace, directory submission refused pending Verified status. Current state: [LAUNCH-STATUS.md](LAUNCH-STATUS.md).

Phases are ordered, but phase 1 and the domain work in phase 2 can run in parallel. No dates are set; each phase ends when its success criteria are met, not on a calendar. Numeric targets below are goals chosen for this plan, not forecasts. Every tag, publish, submission, and spend still needs John's approval.

## Phase 1. Public beta hardening (0.2.0-beta.2)

Milestone: a beta that passes the directory's code-level checks and has fresh launch evidence.

Deliverables:

1. The directory remediation PR: split readable bundle, no `new Function`, no environment credential or intel code in the plugin, no skill Bash fallback, `network.hosts` declared ([DIRECTORY-REMEDIATION.md](DIRECTORY-REMEDIATION.md)).
2. A live demo recording made with the steps in [LAUNCH-ASSETS.md](LAUNCH-ASSETS.md) section 4, replacing the offline fixture GIF now in `docs/demo.gif`, with the `.cast` file committed beside it.
3. The first release published through npm Trusted Publishing (OIDC), done on 30 December 2026 with `0.2.0-beta.2`. `NPM_TOKEN` can now be retired.
4. `latest` dist-tag decision recorded: either keep the beta on `latest` or move `latest` once a stable exists. Decided: `latest` follows the newest beta until a stable exists. Both tags point to `0.2.0-beta.3`.
5. The P0 shell-hook coverage matrix kept green, with any new bypass reports added as rows.

Success criteria:

- `claude plugin validate --profile directory --strict` passes and the portal's Validate shows only Verified-gated findings.
- No file under `plugins/linkvet/` is larger than 256 KiB, enforced in CI.
- A real Claude Code session run of `docs/claude-integration/validate-live.sh` passes at the release commit.
- The beta.2 publish is recorded by the OIDC workflow, with provenance visible on npm.

## Engineering track after 0.2.0-beta.2

Set on 30 December 2026. It runs beside the listing and launch work below. Tasks for each step are in [the engineering plan](../plans/engineering-after-beta2.md).

| Step | What ships | State |
|---|---|---|
| E1 | Dependency-file screening in the hook | Built; see `CHANGELOG.md` under Unreleased |
| E2 | Contract test, fuzzing, more lockfiles, lockfile source check | Next |
| E3 | Keyless phishing signals (#83), offline accuracy scoring in CI (#87), inconclusive results (PRs #62, #77) | Planned |
| E4 | SARIF, config file with reasoned ignores (#86), GitHub Action | Planned |
| E5 | Hosted scanner (#80), in the private `linkvet-hosted` repository | Planned |

## Phase 2. Verified and listed (0.3.0)

Milestone: LinkVet's full plugin (hooks and MCP) is accepted into the Claude plugin directory.

Deliverables:

1. `linkvet.xyz` pointed at the site (GitHub Pages custom domain), with the README and `site/` updated to use it.
2. The domain proven in the Claude developer portal (DNS TXT record), and a Verified request filed.
3. Directory resubmission of the canonical plugin, with the listing text from `docs/claude-integration/DIRECTORY-SUBMISSION.md` updated for 0.3.0.
4. The Product Hunt launch and week 1 to 2 outreach from [OUTREACH-PLAN.md](OUTREACH-PLAN.md), timed after the listing if possible so new users can install from the directory.
5. The adoption dashboard from [LAUNCH-ASSETS.md](LAUNCH-ASSETS.md) section 7, so launch effects are measured from day one.

Success criteria:

- The plugin is listed in the directory, or the portal gives a written reason that is tracked as an issue.
- The site is served from `linkvet.xyz` over HTTPS.
- Dashboard shows at least 7 days of daily data before the launch post goes out.

## Phase 3. Release candidate (1.0.0-rc.1)

Milestone: the CLI, hook, MCP tool, and report JSON are frozen as the 1.0 contract.

Deliverables:

1. A written stability contract: CLI flags, exit codes (0 to 4), hook statuses, MCP `check_link` input and output, and the `--json` report schema, with a note on what counts as a breaking change.
2. False positives reported during the beta triaged: each fixed, or listed in `docs/claude-integration/SECURITY-LIMITATIONS.md` under "Known false positives".
3. `docs/ACCURACY.md` re-measured on the bench sets at the RC commit, with the commands to reproduce it.
4. The publish workflow updated so a stable version can be published to `latest` (today it always uses `--tag beta`).
5. Branch protection turned on as in `docs/branch-protection.md`, and a bestpractices.dev passing badge applied for.

Success criteria:

- No open issue labelled as a bypass of enforce mode without a fix or a documented limitation.
- Accuracy numbers in `docs/ACCURACY.md` are measured at the RC commit, not carried over.
- OpenSSF Scorecard at 7.5 or higher (6.6 on 8 December 2026).
- At least two weeks on the RC with no breaking change needed.

## Phase 4. Stable (1.0.0)

Milestone: `linkvet@1.0.0` on `latest`, listed in the directory, with a support policy.

Deliverables:

1. `1.0.0` published through the OIDC workflow to `latest`, with the GitHub release marked as a full release, not a pre-release.
2. A support and security policy in `SECURITY.md`: which versions get fixes, and the response target for reports.
3. The directory listing updated to 1.0.0.
4. A 1.0 announcement using the content from [OUTREACH-PLAN.md](OUTREACH-PLAN.md) week 3, updated with measured numbers.
5. A public roadmap issue for post-1.0 work (package-manager adapters from `docs/claude-integration/ADAPTERS.md`, rule contributions).

Success criteria:

- `npm view linkvet dist-tags.latest` returns `1.0.0`.
- The release and the directory listing name the same version.
- At least one merged pull request from an external contributor directly (not only co-author credit) since the beta. There were 0 direct external merges on 8 December 2026.
