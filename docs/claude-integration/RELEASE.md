# Release v0.2.0-beta.4

**Scope:** PRs #111 to #114. The shell hook reads the dependency files a project already has, catches install shapes that passed in silence before, and reports addresses and packages it did not check. PR #117 (docs, site, local preview) is also in. The full list is in [CHANGELOG.md](../../CHANGELOG.md).

**Checked on 30 December 2026** at `30f58c9` on macOS, real network, cache off. In enforce mode, 19 install commands in 15 public projects (npm, pnpm, yarn and pip, some with workspaces) passed with no warning, each in under a second. The hook blocked `npm install` with `lodahs` in `package.json` and `pip install -r` with `reqeusts` in the file; both pass in silence with 0.2.0-beta.3. An install of nine healthy packages is `NOT_COVERED`: enforce blocks it and advisory asks. The plugin copy gave the same results. The focused live run (`validate-live.sh`) and the directory portal's Validate were not repeated for this version.

**Steps:** as in [releasing.md](../releasing.md). Tag the merge commit as `v0.2.0-beta.4`, run the Publish workflow from the tag, check the package and its provenance, then point `latest` at it.

---

## Previous: v0.2.0-beta.3 (published 30 December 2026)

**Scope:** PR #115 alone, chosen by John on 30 December 2026: correct results for domain endings with no RDAP service (`bun.sh`) and for large npm packages (`express`), and project site changes. PRs #111 to #114 are planned for 0.2.0-beta.4.

**Checked on 30 December 2026** with the code of PR #115 on macOS, cache off: `express` is legit 0/100 with a 2010 publish date and 5 maintainers, and `https://bun.sh` is legit 0/100 with the domain age unknown. With 0.2.0-beta.2 the same `bun.sh` check was suspicious 25/100. The directory portal's Validate and the focused live run were not repeated for this version.

**Outcome:** tagged at `69d6fa7`, published through Trusted Publishing, and `latest` moved to it on 30 December 2026.

---

## Previous: v0.2.0-beta.2 (published 30 December 2026)

**Outcome:** tagged at `34e04f5`, published to npm through Trusted Publishing, and released on GitHub on 30 December 2026. The steps used are in [releasing.md](../releasing.md). Preconditions 4 and 5 below (the portal's Validate and the focused live run) have no recorded result for `34e04f5`. The rest of this page is the plan as written before the release.

Prepared on 11 December 2026 on branch `claude/project-thread-nhf26o`. At that point nothing had been tagged, released or published. Each step below needed the owner's approval.

### Preconditions

1. The directory-remediation PR is merged, and CI is green on Node 20 and 22, including "Plugin runtime matches source".
2. The versions agree: `package.json`, `package-lock.json`, `plugins/linkvet/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `plugins/linkvet/server/package.json` all say `0.2.0-beta.2` (`test/plugin.test.ts` checks this).
3. `claude plugin validate plugins/linkvet --strict` and `claude plugin validate .` pass on `main`.
4. The official directory portal's **Validate** has been re-run on the merge commit with the plugin path `plugins/linkvet`, and its report is saved with the release evidence.
5. The focused live run (`docs/claude-integration/validate-live.sh <sha> focused`) has passed on the merge commit.

### Steps (after approval)

```bash
# 1. Rename "## Unreleased" to "## 0.2.0-beta.2" in CHANGELOG.md, commit on main via PR.
# 2. Tag the merge commit (annotated, on main). Do not move v0.2.0-beta.1.
git tag -a v0.2.0-beta.2 -m "LinkVet 0.2.0-beta.2"
git push origin v0.2.0-beta.2
# 3. GitHub pre-release from the tag.
# 4. Optional, separate approval: npm publish through publish.yml (Trusted Publishing, --tag beta).
#    See ../releasing.md. Keep NPM_TOKEN until one OIDC publish has succeeded.
```

Marketplace users get the plugin from the default branch. Because `version` is set in `plugin.json`, they move to 0.2.0-beta.2 only once it is on `main`.

---

## Previous: v0.2.0-beta.1 (published)

This was the plan, kept for the record. `v0.2.0-beta.1` was tagged at `5fa068d`, and `linkvet@0.2.0-beta.1` was published to npm on 9 December 2026 through `publish.yml` with the `NPM_TOKEN` secret. Later releases are planned to use Trusted Publishing, which is not yet verified by a real publish; see [../releasing.md](../releasing.md). The Preconditions and Steps below are the plan as written before the release; step 4's note about `--tag beta` was fixed in PR #68.

### Preconditions

1. PR #61 (enforce mode) is merged. The plugin branch is stacked on it.
2. The plugin PR is merged. CI is green on Node 20 and 22, including "Plugin runtime matches source".
3. If PR #62 merged before the tag, `npm run build:plugin` was run and committed (CI fails otherwise).
4. `claude plugin validate plugins/linkvet --strict` and `claude plugin validate .` pass on `main`.
5. The versions agree: `package.json`, `plugins/linkvet/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `plugins/linkvet/server/package.json` all say `0.2.0-beta.1` (`test/plugin.test.ts` checks this).

### Steps (after approval)

```bash
# 1. Rename "## Unreleased" to "## 0.2.0-beta.1" in CHANGELOG.md, commit on main via PR.
# 2. Tag the merge commit.
git tag -a v0.2.0-beta.1 -m "LinkVet 0.2.0-beta.1"
git push origin v0.2.0-beta.1
# 3. GitHub pre-release from the tag, notes below.
# 4. Optional, separate approval: npm publish. Not through publish.yml as it stands:
#    it runs `npm publish` with no --tag, which would make this beta the npm `latest`.
#    Add `--tag beta` to that workflow first, or skip npm for this release.
```

Users of the marketplace get the plugin from the default branch whether or not the npm package is published. Because `version` is set in `plugin.json`, users stay on a version until it changes, so bump it with every plugin change.

The previous release, `v0.1.0-beta.1`, was tagged and released as a GitHub pre-release on 3 December 2026; `docs/releasing.md` and `CHANGELOG.md` say so.

### Release notes (draft)

> **LinkVet 0.2.0-beta.1: Claude Code plugin**
>
> LinkVet now installs as a native Claude Code plugin:
>
> ```text
> /plugin install linkvet --marketplace jhrzic/linkvet
> ```
>
> - A `PreToolUse` hook screens `git clone`, `npm` / `pnpm` / `yarn` installs, `pip install`, and `curl … | bash` before Claude runs them, and blocks high-risk targets. In the default advisory mode, a command it cannot screen or check is allowed with a warning.
> - Strict mode (off by default) also blocks a recognised install or clone when the check fails, times out, or cannot be screened. `block_on` chooses `high` or `suspicious`. The hook needs Node.js 20+ on PATH; without it, commands run unchecked in both modes.
> - The `check_link` MCP tool and the `/linkvet:inspect` skill let Claude vet a link on request.
> - The plugin ships its own bundled runtime, uses only the GitHub token you give it, and does not call threat-intel or LLM services.
> - `linkvet hook --mode advisory|enforce --block high|suspicious` for Claude Code and Cursor hooks.
> - Security fix: the CLI, and so `linkvet hook`, did nothing and exited 0 when started through a symlink (a global npm bin, `npm link`, a macOS `/var` or `/tmp` path), which let every command through. It now compares real paths.
> - Fix: `linkvet mcp` no longer exits right after connecting.
>
> This is a beta. A low score is a heuristic, not a guarantee. Full notes: CHANGELOG.md.
