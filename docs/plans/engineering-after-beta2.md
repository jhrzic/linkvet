# Engineering plan after 0.2.0-beta.2

Order and state are in [LAUNCH-ROADMAP.md](../launch/LAUNCH-ROADMAP.md). This file has the tasks. Write the failing test first for each one.

## E1. Dependency files (built)

`src/manifest.ts` has two functions. `manifestInstalls(command, cwd)` finds installs that read a file, and `scanManifests(installs)` returns `targets`, `unscreened` and `failures`. `runHook()` turns those into the normal check, `NOT_COVERED` and `SCAN_FAILED`.

## E2. No silent passes

1. **Contract test** (built), `test/contract.test.ts`. Runs every row of `test/coverage-rows.ts` through `runHook()` in audit, advisory and enforce, and asserts exit code, status line and decision from one table.
2. **Gap budget** (built), `GAP_BUDGET` in `test/coverage-rows.ts`. The test fails when the number of `gap` rows and the budget differ. Lower the number in the same PR that closes a gap.
3. **Mutation test** (built), `test/mutation.test.ts`. Takes each `not_covered` and `screened` row and varies quotes, whitespace, wrappers (`env`, `sudo`, `timeout`), absolute paths, `bash -c` nesting, and comments or here-documents in front. The result never becomes `ignored`, and a screened target keeps its name. The seed is fixed.
4. **More files in `src/manifest.ts`:** `pnpm-lock.yaml` and `yarn.lock` (names only), `pyproject.toml` dependencies, `poetry.lock`, `uv.lock`. Use the `yaml` package already shipped for the YAML files (Yarn 1 `yarn.lock` is not YAML and needs a small line reader). The TOML files need a TOML parser: choose one in that PR and check its size in the plugin, since none ships today.
5. **Lockfile source check.** Report a public package name whose `resolved` URL points to a host that no other entry uses. Private registries are common, so measure false warnings on real lockfiles first.
6. **Files made by the same command.** Decide what `git clone … && cd repo && npm install` should say. Asking on every one would be noisy.

Done when the contract test runs in CI and the gap count is lower than it was on 30 December 2026 (13).

## E3. Catch more bad links

Issues #83 and #87, then PRs #62 and #77, which overlap: pick one shape for "inconclusive" before merging either. Re-measure `docs/ACCURACY.md`. False-positive rate must stay at or under 0.031.

## E4. Fit into teams

Issue #86: `--quiet` and `--no-color`, then the config file, then SARIF. After that, a GitHub Action that uploads the SARIF.

## E5. Hosted scanner

Issue #80. Code goes in `linkvet-hosted`. The npm package and the plugin never import it and never call it by default.
