# Plugin directory remediation

Source: the read-only directory validation audit of 9 December 2026 (baseline `main` at `69f392f`), kept in the project files as `linkvet/directory-validation-audit.md`. The portal's own report was not saved, so the mapping of these items to the 16 portal findings is partly inferred. Pasting the portal lines would confirm it.

This file covers only the issues that can be fixed **without** Verified status and **without** weakening what LinkVet blocks. The hard gates (command hooks, local MCP server, executable file types, custom icon) need a Verified organization, which needs a proven domain. They are tracked in [LAUNCH-ROADMAP.md](LAUNCH-ROADMAP.md), phase 2.

Effort estimates are for one engineer familiar with the repository, including tests and a `npm run build:plugin` rebuild. They are estimates, not measurements. All five items change `plugins/` or `scripts/build-plugin.mjs`, so they belong in their own PR, not in this docs PR (now PR #73).

## Status (9 December 2026, W1 updated 11 December 2026)

[PR #73](https://github.com/jhrzic/linkvet/pull/73) (commit `0936d2e`, baseline `69f392f`) addresses every code-fixable item below. It is open and not merged, so treat each "Fixed" as pending merge and CI. IDs are the audit's.

| Audit ID | Item | Disposition |
|---|---|---|
| B1 | Bundle over 256 KiB | Fixed in PR #73: runtime split into 303 readable files, largest 131 KB |
| B2 | ajv `new Function` | Fixed in PR #73: ajv not shipped, the SDK validator replaced by a fail-closed stand-in, zod set to jitless; `Function` constructions reachable from the hook went from 9 to 0 |
| B3 | Environment credentials and intel code | Fixed in PR #73: no intel or LLM code in the plugin build; it reads only the plugin's `github_token` setting |
| B6 | Skill Bash fallback | Fixed in PR #73: fallback removed |
| W1 | `network.hosts` | Added in PR #73, then removed for 0.2.0-beta.2: the official portal rejects it from unverified publishers (`LOCAL_CODE_UNKNOWN_KEY`). The plugin README lists the hosts. See [DIRECTORY-VALIDATION-REPORT.md](DIRECTORY-VALIDATION-REPORT.md). |
| W3 | Cache path | Fixed in PR #73: cache in `CLAUDE_PLUGIN_DATA` |
| W5 | Rules directory from environment | Fixed in PR #73: `LINKVET_RULES_DIR` ignored in the plugin |
| B4 | `node-guard.sh` environment read and Node probe | Reviewer hold, kept on purpose (administrator policy floor) |
| B5 | Hook runs a Node file | Reviewer hold, kept on purpose |
| W4 | TLS certificate probe | Kept by design (read-only) |
| A1, A2, A3, likely A4, W2 | Command hooks, local MCP server, executable scripts, permission-shaping hook, custom icon | Pending Anthropic Verified status; cannot be fixed without removing protection |

Evidence reported by the PR #73 author: `claude plugin validate --strict` and `--profile directory --strict` pass with no findings (Claude Code 2.1.340), 503 of 503 tests pass, and a git-sourced install into a throwaway config blocks `npm install lodahs` (75/100, exit 2). The portal's Validate has not been re-run; that needs John.

The sections below are the original analysis, kept for the reasoning behind each fix.

## Summary

| # | Issue | Effort | Weakens anything? |
|---|---|---|---|
| 1 | Bundle larger than 256 KiB | M, about 1 day | No |
| 2 | ajv `new Function` in the bundle | S, about 2 to 4 hours, after a check | No |
| 3 | Environment-credential and intel code in the bundle | M, about 1 day | No, it removes reachable code |
| 4 | Skill falls back to Bash with an untrusted target | S, about 1 to 2 hours | No, it fails closed |
| 5 | No `network.hosts` declaration | S, about 1 hour | No, disclosure only |

## 1. Bundle size over 256 KiB

- **Description.** `plugins/linkvet/server/lib/linkvet.mjs` is one generated file of 1,825,631 bytes. The pre-submission checklist sets a 256 KiB limit per non-image file and asks for readable, unpacked source. The validator reports files it could not fully inspect.
- **Root cause.** `npm run build:plugin` (esbuild) bundles all of `src/` plus the vendored dependencies (MCP SDK, ajv, zod, yaml) into a single module.
- **Proposed fix.** Change `scripts/build-plugin.mjs` to emit readable, unminified ES modules split per source file and per dependency, each under 256 KiB (esbuild code splitting, or `tsc` output plus copied dependency files). Keep the CI drift check, extended to every emitted file. Add a CI assertion that no file under `plugins/linkvet/` exceeds 256 KiB, and stay well under the 512-file limit (about 30 files today).
- **Effort.** Medium, about 1 day, mostly in making the drift check and the plugin process tests (`test/plugin.test.ts`) work with many files.

## 2. ajv `new Function`

- **Description.** The bundle contains runtime code generation: ajv compiles JSON Schema validators with `new Function` (about line 10284 of the bundle). Scanners treat this as dynamic code.
- **Root cause.** The MCP SDK's server uses an ajv-based JSON Schema validator by default, so ajv is pulled into the bundle even though LinkVet exposes one tool.
- **Proposed fix.** Construct the MCP server with the SDK's `CfWorkerJsonSchemaValidator` instead of the default ajv provider, so ajv drops out of the bundle. First confirm two things: that the installed SDK version exposes that option, and that `@cfworker/json-schema` validates without generating code. If either is false, the fallback is to validate `check_link`'s single string argument by hand and pass no schema validator.
- **Effort.** Small, about 2 to 4 hours including the check, plus a grep in CI that fails if `new Function` or `eval(` appears in `plugins/linkvet/`.

## 3. Environment credentials and threat-intel code in the bundle

- **Description.** The plugin bundle contains reads of `GITHUB_TOKEN`, `GH_TOKEN`, `VIRUSTOTAL_API_KEY`, `VT_API_KEY`, `URLSCAN_API_KEY`, `GOOGLE_WEB_RISK_API_KEY`, `WEBRISK_API_KEY`, `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`, and endpoints for VirusTotal, urlscan, Google Web Risk, Anthropic and OpenAI. The directory rejects plugins that use credentials from the user's environment or call undisclosed hosts.
- **Root cause.** The plugin reuses the npm CLI's runtime. At run time `scripts/plugin-env.mjs` deletes all nine variables and sets `LINKVET_DISABLE_INTEL=1`, so the code is dead in the plugin, but a static scan cannot see that.
- **Proposed fix.** Build the plugin with a compile-time flag (esbuild `define`, for example `__LINKVET_PLUGIN__ = true`) that removes the intel and LLM-summary modules and the ambient environment reads, so the plugin reads its GitHub token only from the plugin's own `github_token` setting. Add a CI grep that fails if any of the nine variable names or five hosts appear under `plugins/linkvet/server/`. The npm CLI keeps these features unchanged.
- **Effort.** Medium, about 1 day: the flag touches `src/` call sites, and the CLI tests must keep covering the npm build.

## 4. Skill Bash fallback

- **Description.** `plugins/linkvet/skills/inspect/SKILL.md` step 2 tells Claude, when the MCP tool is missing, to run `node "${CLAUDE_PLUGIN_ROOT}/scripts/linkvet.mjs" check '<target>'` with hand-escaped quotes. The target is untrusted text. If the model escapes it wrongly, the command becomes shell injection. This is the one real, if minor, security finding in the audit.
- **Root cause.** The fallback was added so `/linkvet:inspect` still works when the MCP server is down.
- **Proposed fix.** Remove the Bash fallback. When `check_link` is unavailable, the skill says the check is unavailable and that this is not a pass. The skill already treats a missing check as "not a pass", so this fails closed.
- **Effort.** Small, about 1 to 2 hours, including updating the live-validation script's inspect check if it relies on the fallback.

## 5. `network.hosts` not declared

- **Description.** `plugins/linkvet/.claude-plugin/plugin.json` has no `network.hosts`. The local validator prints "Hosts not declared".
- **Root cause.** The field is recent; the plugin predates our use of it.
- **Proposed fix.** Declare the fixed hosts the plugin contacts: `api.github.com`, `github.com`, `raw.githubusercontent.com`, `registry.npmjs.org`, `pypi.org`, `rdap.org`, plus the RDAP servers it follows to. Say in the plugin README that LinkVet also contacts the host being checked, since that cannot be listed in advance. Confirm the exact host list by reading `src/checks/*` and `src/deps.ts` before writing it. Claude Code versions older than 2.1.328 ignore the field, so this is disclosure, not enforcement.
- **Effort.** Small, about 1 hour.

## Related warnings, same PR if approved

From the same audit, also fixable without weakening anything: keep the cache in `${CLAUDE_PLUGIN_DATA}` instead of `~/.cache/linkvet` (W3), ignore `LINKVET_RULES_DIR` in the plugin and always use the bundled rules (W5), and pass `strict_mode` and `audit_only` to `node-guard.sh` as exec-form arguments (part of B4). The read of `LINKVET_HOOK_MODE` in `node-guard.sh` stays, because it is the administrator's policy floor.

## After the fixes

1. Run `claude plugin validate --profile directory --strict` locally.
2. Run Validate in the portal. Validate does not submit.
3. Expect the Verified-only findings to remain until the organization is Verified.
4. Resubmit only with John's approval.
