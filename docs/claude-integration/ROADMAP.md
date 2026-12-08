# Claude Code integration roadmap

Goal: ship LinkVet as a native Claude Code plugin from a self-hosted marketplace, then prepare (not submit) a plugin directory listing and a Claude for Open Source application. Live progress, evidence and blockers are in [STATUS.md](STATUS.md).

## Phase 0. Baseline (done)

- Canonical repository: `github.com/jhrzic/linkvet`. All work lives there; no local checkout held unpushed work.
- Existing pieces reused, not rebuilt (two lifecycle fixes to `src/cli.ts` and `src/mcp.ts` aside): the CLI (`src/cli.ts`), the MCP server (`src/mcp.ts`, tool `check_link`), the shell hook (`src/hook.ts`), and the advisory/enforce hook policy from open PR #61 (`src/hook-policy.ts`).
- Open contributor and agent PRs preserved: #19, #55 (external contributors, already superseded with co-author credit by #57 and #58), #61 (enforce mode, the base of this work), #62 (inconclusive verdicts), and the Dependabot PRs.

## Phase 1. Plugin and marketplace (done)

- `plugins/linkvet/` with `.claude-plugin/plugin.json`, `hooks/hooks.json` (PreToolUse on Bash), `.mcp.json` (`check_link`), and `skills/inspect/SKILL.md`.
- `.claude-plugin/marketplace.json` at the repository root, so `jhrzic/linkvet` is the marketplace.
- Bundled runtime in `plugins/linkvet/server/`, generated from `src/` by `npm run build:plugin` (esbuild). No npm publish needed to install. CI rebuilds it and fails on drift.

## Phase 2. Strict mode and the inspection skill (done)

- `userConfig.strict_mode` (boolean, default off) maps to `linkvet hook --mode enforce`. `userConfig.block_on` (`high` or `suspicious`) maps to `--block`.
- `plugins/linkvet/scripts/linkvet.mjs` (the hook and MCP entry point) keeps the stricter of the plugin setting and `LINKVET_HOOK_MODE` / `LINKVET_HOOK_BLOCK`, so the plugin cannot weaken an administrator's policy, and passes an invalid value through so LinkVet fails closed.
- The entry point removes ambient credentials (`GITHUB_TOKEN`, `GH_TOKEN`, VirusTotal, Web Risk, URLScan, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) and sets `LINKVET_DISABLE_INTEL=1`, so the plugin never spends a user's API key or sends a token it was not given. The only credential it uses is the optional, sensitive `github_token` setting, which reaches the hook as `CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN` and the MCP server as `LINKVET_PLUGIN_GITHUB_TOKEN` (set by the plugin's own `.mcp.json`). This matches the directory rule against reading credentials from the user's environment.
- `/linkvet:inspect` runs `check_link`, explains the verdict and evidence, and tells Claude not to work around a hook block.

## Phase 3. Validation (in progress)

- Unit and process tests in `test/plugin.test.ts` (manifest versions, settings mapping, bundled hook process, MCP server lifetime).
- `claude plugin validate --strict` on the plugin and the marketplace.
- Container: marketplace add and install in an isolated config, hook and MCP against live registries.
- Real Claude Code session on John's Mac: interception, blocking, strict mode, failure handling, MCP tool and skill. Results in [VALIDATION.md](VALIDATION.md).

## Phase 4. Adoption evidence (checked, numbers in METRICS.md)

- Checked, not achieved: whether the package is on npm (it is not), downloads, external contributors, merged PRs, dependents, OpenSSF criticality (not verified), Scorecard. Only verified figures. See [METRICS.md](METRICS.md).

## Phase 5. Docs, release, submissions (prepared, waiting for John)

- README and GitHub Pages install instructions (in this PR).
- Release `v0.2.0-beta.1` notes and checklist: [RELEASE.md](RELEASE.md). Needs John's approval to tag, publish, and run the npm publish workflow.
- Plugin directory submission draft: [DIRECTORY-SUBMISSION.md](DIRECTORY-SUBMISSION.md). Needs the maintainer's approval, then submission from the claude.ai developer portal.
- Claude for Open Source discretionary application draft: [OSS-APPLICATION.md](OSS-APPLICATION.md). Needs John to review and submit.

## Order of merges

1. PR #61 (enforce mode). This branch is stacked on it.
2. The plugin PR from this work.
3. PR #62 (inconclusive verdicts) can land before or after. After it lands, run `npm run build:plugin` so the bundled runtime picks it up; CI enforces this.
