# Anthropic plugin directory submission (prepared, not submitted)

Submitting needs the maintainer's approval and a claude.ai account that can use the developer portal. It is done in the developer portal at claude.ai/directory/manage: **Submit new**, then **Plugin bundle**.

Sources read on 8 December 2026: code.claude.com/docs/en/plugins/publish ("Submit to Anthropic's directory") and claude.com/docs/plugins/pre-submission-checklist (stored copy dated 25 October 2026).

## Form values

| Field | Value |
| --- | --- |
| Repository | `https://github.com/jhrzic/linkvet` |
| Branch to follow | `main` (after the plugin PR merges) |
| Plugin folder | `plugins/linkvet`. Set it under **Plugin in a subfolder or on another branch?** before **Validate**: validating the repository root reports `LOCAL_CODE_NOT_READ` because the root also holds `examples/` hook and settings files that no marketplace entry lists. |
| Name | `linkvet` |
| Display name | LinkVet |
| Short description | Checks git clone, npm/pnpm/yarn and pip targets, and installers piped from a download into a shell, before Claude Code runs them, and blocks high-risk ones. Adds a check_link MCP tool and a security inspection skill. |
| Category | Security |
| Icon | `plugins/linkvet/.claude-plugin/icon.png` (1024×1024 PNG), referenced from `plugin.json` as `./.claude-plugin/icon.png`. The directory keeps the first icon it sees, so John should confirm this icon before the first save. |
| Homepage | https://linkvet.xyz (before submitting, confirm it loads over HTTPS with a valid certificate; on 9 December 2026 it showed a certificate error) |
| Documentation | https://github.com/jhrzic/linkvet/tree/main/plugins/linkvet#readme |
| Support | https://github.com/jhrzic/linkvet/issues |
| License | MIT (`license` in `plugin.json`, `LICENSE` in `plugins/linkvet/server/`) |
| Privacy policy / terms | Privacy policy: https://linkvet.xyz/privacy/ (`privacyPolicyUrl` in `plugin.json`). No separate terms page. |

## Self-check against the pre-submission checklist

| Check | Status |
| --- | --- |
| `.claude-plugin/plugin.json` in the submitted folder | Pass |
| One plugin per submission | Pass (the marketplace lists one) |
| Every file a hook or MCP server runs is inside the plugin folder | Pass. Hook and MCP run `node ${CLAUDE_PLUGIN_ROOT}/scripts/linkvet.mjs`, which loads `../server/lib/cli.js`. |
| No symlinks, submodules, LFS, `.DS_Store` | Pass |
| No `export-ignore` / `filter` in `.gitattributes` | Pass. The root `.gitattributes` sets only `linguist-generated` on `plugins/linkvet/server/**`. |
| Name is lowercase, distinctive, not a reserved word | Pass |
| README of 40+ words in the plugin folder | Pass (`plugins/linkvet/README.md`) |
| License | Pass |
| No launcher (`npx`, `uvx`) and no lockfile install | Pass. The runtime and the dependency files it loads are committed under `server/`. |
| No real credentials in files | Pass |
| Does not read credentials from the user's environment | Pass. The plugin runtime is built without the threat-intel and LLM code and reads only `LINKVET_PLUGIN_GITHUB_TOKEN`, which `scripts/plugin-env.mjs` sets from the sensitive `github_token` setting (passed to hooks and, through `.mcp.json`, to the MCP server as `CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN`); `scripts/plugin-env.mjs` also removes ambient tokens and keys. `test/plugin-package.test.ts` fails if a credential name or those services' hosts appear in `server/`. |
| `.mcp.json` valid; local server runs a plugin file with plain args | Pass |
| `hooks/hooks.json` valid, standard event and type | Pass |
| Skill front matter valid with a text `description` | Pass |
| `claude plugin validate --strict` | Pass (see VALIDATION.md) |
| Every non-image file under 256 KiB | Pass. `server/lib/` has one TypeScript-compiled module for each `src/` file the CLI loads and `server/vendor/` the npm files the runtime loads (no `node_modules` folder), unchanged except for relative import paths and the MCP SDK's `validation/ajv-provider.js`, which is replaced by a stand-in that rejects every input; the largest file is well under the limit, and `test/plugin-package.test.ts` enforces the 256 KiB and 512-file limits. CI proves `server/` matches a fresh build. |
| Hook runs a non-shell file in a plugin subfolder | **Held for a reviewer** ("Scripts the validator couldn't follow"). Expected for a Node-based hook. |

One finding is expected to be **held for a reviewer**, which the checklist says is not a rejection. It is not **Blocking**. Command hooks, the local MCP server and executable scripts are allowed only from Anthropic Verified organisations; a Verified request has been filed and is PENDING.

## Notes for the reviewer field

LinkVet is a static, read-only checker. It never clones, installs or executes the target. The PreToolUse hook reads the Bash command, extracts clone and install targets, and checks them against public GitHub, npm, PyPI, RDAP and the target URL. Exit 2 blocks; everything else is allowed. Strict mode is off by default: in advisory mode a check that fails or times out, or a command shape it cannot screen, is allowed with a warning, and strict mode blocks those. If `node` is not on PATH the hook cannot start, and Claude Code then runs the command unchecked in either mode. The plugin ignores ambient credentials and calls no LLM or threat-intel service. The bundled runtime is generated from the public `src/` in the same repository by `npm run build:plugin`, and CI fails if they differ.

## After submission

The portal re-scans each new commit on the followed branch. Bump `version` in `plugin.json` and `marketplace.json` with every plugin change.
