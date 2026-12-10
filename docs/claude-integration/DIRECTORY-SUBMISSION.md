# Anthropic plugin directory submission (prepared, not submitted)

Submitting needs the maintainer's approval and a claude.ai account that can use the developer portal. It is done in the developer portal at claude.ai/directory/manage: **Submit new**, then **Plugin bundle**.

Sources read on 8 December 2026: code.claude.com/docs/en/plugins/publish ("Submit to Anthropic's directory") and claude.com/docs/plugins/pre-submission-checklist (stored copy dated 25 October 2026).

## Form values

| Field | Value |
| --- | --- |
| Repository | `https://github.com/jhrzic/linkvet` |
| Branch to follow | `main` (after the plugin PR merges) |
| Plugin folder | `plugins/linkvet` |
| Name | `linkvet` |
| Display name | LinkVet |
| Short description | Checks git clone, npm/pnpm/yarn, pip and curl \| bash targets before Claude Code runs them, and blocks high-risk ones. Adds a check_link MCP tool and a security inspection skill. |
| Category | Security |
| Icon | `plugins/linkvet/.claude-plugin/icon.png` (1024×1024 PNG). The directory keeps the first icon it sees, so John should confirm this icon before the first save. |
| Homepage | https://linkvet.xyz (before submitting, confirm it loads over HTTPS with a valid certificate; on 9 December 2026 it showed a certificate error) |
| Documentation | https://github.com/jhrzic/linkvet/tree/main/plugins/linkvet#readme |
| Support | https://github.com/jhrzic/linkvet/issues |
| License | MIT (`license` in `plugin.json`, `LICENSE` in `plugins/linkvet/server/`) |
| Privacy policy / terms | None published. The plugin README's Network and Credentials sections state what is sent where. Add a privacy page if the portal requires one. |

## Self-check against the pre-submission checklist

| Check | Status |
| --- | --- |
| `.claude-plugin/plugin.json` in the submitted folder | Pass |
| One plugin per submission | Pass (the marketplace lists one) |
| Every file a hook or MCP server runs is inside the plugin folder | Pass. Hook and MCP run `node ${CLAUDE_PLUGIN_ROOT}/scripts/linkvet.mjs`, which loads `../server/lib/linkvet.mjs`. |
| No symlinks, submodules, LFS, `.DS_Store` | Pass |
| No `export-ignore` / `filter` in `.gitattributes` | Pass. The root `.gitattributes` sets only `linguist-generated` and `-diff` on the bundle. |
| Name is lowercase, distinctive, not a reserved word | Pass |
| README of 40+ words in the plugin folder | Pass (`plugins/linkvet/README.md`) |
| License | Pass |
| No launcher (`npx`, `uvx`) and no lockfile install | Pass. The runtime is bundled. |
| No real credentials in files | Pass |
| Does not read credentials from the user's environment | Pass. `scripts/linkvet.mjs` removes ambient tokens and keys; the only credential is the sensitive `github_token` setting. |
| `.mcp.json` valid; local server runs a plugin file with plain args | Pass |
| `hooks/hooks.json` valid, standard event and type | Pass |
| Skill front matter valid with a text `description` | Pass |
| `claude plugin validate --strict` | Pass (see VALIDATION.md) |
| Every non-image file under 256 KiB | **Held for a reviewer.** `server/lib/linkvet.mjs` is about 1.7 MB. It is unminified esbuild output of `src/` plus `@modelcontextprotocol/sdk`, `zod` and `yaml`. CI proves it matches source. |
| Hook runs a non-shell file in a plugin subfolder | **Held for a reviewer** ("Scripts the validator couldn't follow"). Expected for a Node-based hook. |

Two findings are expected to be **held for a reviewer**, which the checklist says is not a rejection. Neither is **Blocking**.

## Notes for the reviewer field

LinkVet is a static, read-only checker. It never clones, installs or executes the target. The PreToolUse hook reads the Bash command, extracts clone and install targets, and checks them against public GitHub, npm, PyPI, RDAP and the target URL. Exit 2 blocks; everything else is allowed. Strict mode is off by default: in advisory mode a check that fails or times out, or a command shape it cannot screen, is allowed with a warning, and strict mode blocks those. If `node` is not on PATH the hook cannot start, and Claude Code then runs the command unchecked in either mode. The plugin ignores ambient credentials and calls no LLM or threat-intel service. The bundled runtime is generated from the public `src/` in the same repository by `npm run build:plugin`, and CI fails if they differ.

## After submission

The portal re-scans each new commit on the followed branch. Bump `version` in `plugin.json` and `marketplace.json` with every plugin change.
