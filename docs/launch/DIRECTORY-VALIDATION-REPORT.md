# Claude plugin directory validation: remediation report

Date: 11 December 2026. Baseline: `main` at `73ab5b2`. Candidate: branch `claude/project-thread-nhf26o` at `d57281c` (version `0.2.0-beta.2`, not tagged or published).

Nothing in this report was submitted to the directory. **Validate** in the developer portal runs the checks and saves nothing; the submission form was never advanced past step 1.

## 1. Results at a glance

| Run (portal **Validate**) | Plugin path | Blocking | Will be refused | Warnings and notes | Checks passed |
| --- | --- | --- | --- | --- | --- |
| `main @ 73ab5b2` | repository root (marketplace) | 6 | 10 | 11 | 4 of 7 |
| `main @ 73ab5b2` | `plugins/linkvet` | 5 | 9 | 11 | 4 of 7 |
| `claude/project-thread-nhf26o @ 907f3d6` | `plugins/linkvet` | 5 | 6 | 6 | 4 of 7 |
| `claude/project-thread-nhf26o @ d57281c` | `plugins/linkvet` | **4** | **6** | **6** | **5 of 7** |
| `main @ 4222e49` (PR #75 merged) | `plugins/linkvet` | 5 | 6 | 6 | 5 of 7 |

On `4222e49` one new blocking finding appeared, "Command reaches above the plugin folder" (`..` in `scripts/node-guard.sh`). It came from the review fix that let the guard be run by hand from inside `scripts/` (`root=..`). That case is removed: run from there, the guard now counts the runtime as missing, as it does for any unrecognised path. The other findings match `d57281c`.

What is left on `d57281c`:

- **4 blocking, all of them "accepted only from Verified organizations":** command hooks, the local MCP server, script files, and `UNPINNED_NPX`, which the report says to clear by acting on the Verified finding it duplicates. None can be fixed without removing LinkVet's enforcement.
- **6 "will be refused":** 4 × `MCP_FORWARDS_CREDENTIAL_ENV`, 1 × `CODE_DECODED_AT_RUN_TIME`, 1 × `COMMAND_SCRIPT_NOT_FOLLOWED`. The last one does not apply to a Verified organization, according to the report. The other five are false positives (evidence in §3), and the portal's own route for them is "submit it as it is and appeal".
- **6 warnings and notes,** none blocking. Each is explained in §3.

## 2. Disposition table

Class: **R** real vulnerability, **P** packaging or metadata issue, **S** scanner limitation (false positive or a file the scanner cannot read), **V** eligibility rule for non-Verified organizations.

| Code (portal title) | Severity on `73ab5b2` | Implicated files | Class | Reproduced | Fix | Status on `d57281c` |
| --- | --- | --- | --- | --- | --- | --- |
| `LOCAL_CODE_HOOK_COMMAND` (Hooks of type command accepted only from Verified organizations) | Blocking | `hooks/hooks.json` | V | Yes | None. The hook is the product. | Still blocking. Needs Verified. |
| `LOCAL_CODE_MCP_SERVER` (Local MCP servers accepted only from Verified organizations) | Blocking | `.mcp.json` `mcpServers.linkvet` | V | Yes | None without a hosted server. | Still blocking. Needs Verified. |
| `LOCAL_CODE_FILE_TYPE` (Files outside the allowed list…) | Blocking | `scripts/linkvet.mjs` (and every `.js` file) | V | Yes | `node_modules` removed (see `NODE_MODULES_SHIPPED`); the scripts must stay. | Still blocking. Needs Verified. |
| `UNPINNED_NPX` (Can't confirm which code runs) | Blocking | `scripts/node-guard.sh` | S | Yes | None needed: the script runs `node` to read its version; it names no launcher. The report says to act on the Verified finding it duplicates. | Still blocking, tied to Verified. |
| `LOCAL_CODE_UNKNOWN_KEY` (Config file fields outside the allowed list) | Blocking | root run: `plugin.json → network`; subfolder run: `server/node_modules/@modelcontextprotocol/sdk/package.json → exports`; branch run: `server/package.json → main` | P | Yes | Removed `network` from `plugin.json`; vendored `package.json` files cut to `name`, `version`, `license`, `type`; runtime `package.json` drops `main` and `vendoredDependencies`. | **Cleared.** |
| `LOCAL_CODE_NOT_READ` (Plugin couldn't be read completely) | Blocking | repository root | P (submission setting) | Yes | Validate and submit with **Plugin path** `plugins/linkvet`. The root also holds `examples/` hook and settings files that the marketplace lists for no plugin. | **Cleared** in every subfolder run. |
| `HOOK_GRANTS_PERMISSION` (Hook can approve tool calls or change their input) | Will be refused | `hooks/hooks.json` PreToolUse | S, with a real clarity gap in `node-guard.sh` | Yes | `node-guard.sh` prints fixed text with `echo`; no `printf` conversions or escapes; trims with parameter expansion; `test` instead of `[`. | **Cleared.** |
| `UNREAD_ASSET_REFERENCED` (Image or font file that the plugin's code could run) | Will be refused | `server/node_modules/zod/package.json`; `scripts/node-guard.sh` (`here=.`) | S | Yes | Minimal vendored `package.json`; the guard takes its root from `CLAUDE_PLUGIN_ROOT` (fallback: its own path), no `here=.`. | **Cleared.** |
| `MCP_FORWARDS_CREDENTIAL_ENV` (May use a credential from the user's machine) | Will be refused (5 on main, 4 on branch) | `server/lib/checks/github.js`, `server/lib/checks/npm.js` (main only), `server/lib/cli.js`, `server/vendor/zod/v4/classic/from-json-schema.js`, cross-surface via `plugin.json` | S | Yes | Source clarifications (`GITHUB_SETTING_HINT`, `hookName`) cleared `npm.js`. The rest is design (see §3). | 4 remain. **Appeal.** |
| `CODE_DECODED_AT_RUN_TIME` (Code the directory may not be able to read) | Will be refused | `server/lib/hook-policy.js` | S | Yes | None. The file holds detection data (`"uudecode"`, `"--eval"`, `base === "eval"`), not decode or eval calls. | Remains. **Appeal.** |
| `COMMAND_SCRIPT_NOT_FOLLOWED` (Scripts the validator couldn't follow) | Will be refused | `scripts/linkvet.mjs`, `scripts/node-guard.sh` | S / V | Yes | None that keeps a Node hook. The report says a Verified organization can leave the scripts as they are. | Remains. Cleared by Verified per the report's own text. |
| `UNKNOWN_KEY` (Unrecognized field in plugin.json) | Warning (3) | `plugin.json` `documentationUrl`, `supportUrl`, `network` | P | Yes | `network` removed. The report says "No action needed" for the two listing fields. | 2 remain, no action. |
| `HOOK_OUTPUT_UNINSPECTED` (Hook's decision couldn't be checked) | Warning | `hooks/hooks.json` PreToolUse → `scripts/linkvet.mjs` | S | Yes | None. The scanner does not read JavaScript; it says it is "Reported so a reviewer reads the hook". | Remains, reviewer reads it. |
| `RUNTIME_FETCH_EXEC` (Contains a download-and-run command) | Warning (7) | `plugin.json`, `README.md`, `hooks/hooks.json`, `skills/inspect/SKILL.md`, `server/lib/cli.js`, `server/lib/hook-policy.js`, `server/lib/mcp.js` | S | Yes | Plugin, marketplace, hook, skill and README text reworded ("installer piped from a download into a shell"). | 3 remain (code: help text, tool description, detector). No action. |
| `STDIO_WEB_UNSUPPORTED` (Local MCP server: not on claude.ai) | Note | `.mcp.json` | Information | Yes | None. | Remains. |
| `ASSETS_PASSED_UNREAD` (Images and fonts passed without a code check) | Note | `.claude-plugin/icon.png` | Information | Yes | None. | Remains. |
| `HOOK_COMMAND_IS_ONE_STRING` (Hook is written as one line of text) | Note (2) | `hooks.json` SessionStart and the guard PreToolUse entry | Deliberate | Yes | **Not changed on purpose** (see §3). | Remains. |
| `SERVER_ENV_NAME_NOT_ACCEPTED` (Server env sets a variable name outside the directory's list) | Note | `.mcp.json` `env` | P | Yes | `.mcp.json` now sets `CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN`; `plugin-env.mjs` reads only that name. | **Cleared.** |
| `NODE_MODULES_SHIPPED` (Ships a node_modules folder) | Note | `server/node_modules` | P | Yes | Vendored files moved to `server/vendor/`, imports rewritten to relative paths. | **Cleared.** |

## 3. Finding detail

Each entry gives: root cause, code path, reproducibility, the change, how behavior is kept, regression tests, and whether the finding is resolved.

### `LOCAL_CODE_HOOK_COMMAND`, `LOCAL_CODE_MCP_SERVER`, `LOCAL_CODE_FILE_TYPE`, `UNPINNED_NPX`

1. **Root cause.** A directory rule: code that runs on the user's machine is accepted only from Verified organizations. The portal states that this covers hooks of every type, every local MCP server, and every script file.
2. **Code path.** `hooks/hooks.json` (PreToolUse `node scripts/linkvet.mjs hook`, plus the Node-free guard), `.mcp.json` (`node scripts/linkvet.mjs mcp`), and the runtime under `server/`.
3. **Reproducible.** Yes, in every run.
4. **Change.** None. Removing them would remove LinkVet's enforcement, which this work must not do.
5. **Behavior.** Unchanged.
6. **Tests.** Not applicable.
7. **Resolved?** Only by Verified status. `UNPINNED_NPX` is the validator failing to read `node-guard.sh` fully. The script runs `node -p` to read Node's major version and names no package launcher. The report says to clear it by acting on the Verified finding.

### `LOCAL_CODE_UNKNOWN_KEY` (cleared)

1. **Root cause.** Three fields outside the directory's allowed lists, found one at a time as each was fixed: `network` in `plugin.json`, `exports` (and other fields) in vendored `package.json` files, and `main` in `server/package.json`. `network` is a documented Claude Code field (v2.1.328+, plugin manifest reference: "The field doesn't allow or block any host"), but the directory does not accept it from unverified publishers.
2. **Code path.** `plugins/linkvet/.claude-plugin/plugin.json`; `scripts/build-plugin.mjs`, which writes the vendored and runtime `package.json` files.
3. **Reproducible.** Yes.
4. **Change.** Removed `network` (the plugin README's Network section remains the host list). The build writes each vendored `package.json` with `name`, `version`, `license` and `type` only. The runtime `package.json` drops `main` and `vendoredDependencies`.
5. **Behavior.** `network` only listed hosts. Once imports are relative paths, Node reads only `type` from a vendored `package.json`. `main` was unused: the entry point is `scripts/linkvet.mjs`, which imports `server/lib/cli.js` by path.
6. **Tests.** `test/plugin-package.test.ts` checks every `package.json` in the plugin against the directory's field list, and that the README lists the hosts and `plugin.json` has no `network`.
7. **Resolved?** Yes, on `d57281c`.

### `LOCAL_CODE_NOT_READ` (cleared)

1. **Root cause.** Validating the repository root reads `.claude-plugin/marketplace.json`, and the root also holds files the validator counts as plugin files that no marketplace entry lists (`examples/claude-code-settings*.json` and `examples/cursor-hooks*.json` hold hook configuration).
2. **Code path.** Submission setting, not code.
3. **Reproducible.** Yes on the root run, and absent on both subfolder runs of the same commit.
4. **Change.** `docs/claude-integration/DIRECTORY-SUBMISSION.md` now says to set **Plugin path** to `plugins/linkvet` before **Validate**.
5. to 7. No code change; resolved by the submission setting.

### `HOOK_GRANTS_PERMISSION` (cleared)

1. **Root cause.** The scanner reads the shell guard `scripts/node-guard.sh`. It printed with `printf '%s'` conversions and escapes, so the scanner could not prove what it printed. The portal's advice names exactly that ("printf % conversions" and backslash escapes).
2. **Code path.** `node-guard.sh session-start` printed JSON with `printf`; `node-guard.sh pretooluse` printed to stderr with `printf`; `trim()` used `printf '%s'` inside `$(…)`.
3. **Reproducible.** Yes on `73ab5b2`.
4. **Change.** Fixed text printed with `echo`, the JSON answer in one command, stderr for everything else, and no `printf`. Trimming uses parameter expansion. `[` became `test`. The SessionStart message now has its `linkvet status: SCAN_FAILED` on the same line instead of after an escaped newline.
5. **Behavior.** Same decisions in every mode: it warns at session start when Node is missing or old, blocks Bash in strict mode, and is silent in advisory mode. Evidence that the plugin never approves: Claude Code output from `server/lib/hook.js` is only `systemMessage` and `permissionDecision: "ask"`, a block is exit 2, and it never emits `allow` or `updatedInput` for Claude Code. (The Cursor branch emits Cursor's `{"permission":"allow"}`, which is not a Claude Code field.)
6. **Tests.** The existing guard tests (missing Node, strict and advisory, old Node, invalid `audit_only`) pass unchanged. A new test fails if the guard's code contains `printf`, a backslash escape, a quoted allow or approve, `here=`, or `[`.
7. **Resolved?** Yes, on `907f3d6` and `d57281c`.

### `UNREAD_ASSET_REFERENCED` (cleared)

1. **Root cause.** Two scanner heuristics. Zod's upstream `package.json` matched an image-reference pattern. The guard's `here="."` fallback looked like a path outside the plugin.
2. **Code path.** `server/node_modules/zod/package.json`; `node-guard.sh` lines that derived the root from `$0`.
3. **Reproducible.** Yes.
4. **Change.** Minimal vendored `package.json`. The guard uses `CLAUDE_PLUGIN_ROOT`, which Claude Code exports to hooks, and falls back to `${0%/scripts/node-guard.sh}`. A wrong root counts as "runtime missing", so strict mode fails closed.
5. **Behavior.** Unchanged when run by Claude Code or by hand.
6. **Tests.** A new test sets `CLAUDE_PLUGIN_ROOT` to the plugin (passes) and to a wrong folder (strict mode blocks with "bundled runtime is missing").
7. **Resolved?** Yes.

### `MCP_FORWARDS_CREDENTIAL_ENV` (4 remain: appeal)

1. **Root cause.** Name and host heuristics:
   - `github.js` sends a token to `api.github.com`. That token is the plugin's own `github_token` setting, declared in `userConfig` with `sensitive: true`, which is the pattern the directory's own fix text recommends. No ambient credential is read: `scripts/plugin-env.mjs` deletes `GITHUB_TOKEN`, `GH_TOKEN` and seven other keys, and the runtime is built from `src/plugin-build/runtime-config.ts`, which reads only `LINKVET_PLUGIN_GITHUB_TOKEN`, set from the setting.
   - `cli.js` passes `process.env` to `defaultDeps` and the hook policy for configuration only: the cache folder (`LINKVET_CACHE_DIR`, `XDG_CACHE_HOME`, read in `http.js`), the hook mode and deadline (hook policy), and `NO_COLOR`. The plugin build swaps out the threat-intel and LLM modules, so no API-key variable is read, and no credential is forwarded. The host it "spells", `github.com`, is in user-facing help text.
   - `zod/v4/classic/from-json-schema.js` names `json-schema.org` in a `$schema` URL constant and has a variable called `key`. It makes no request.
   - The cross-surface finding pairs "reads the environment" (`scripts/linkvet.mjs`) with "can send data" (`node-guard.sh` runs `node -p` to read a version).
2. **Code path.** As listed.
3. **Reproducible.** Yes. 5 on main, 4 on the branch. The `npm.js` hit (a loop variable named `key` over npm's install-script names) cleared after the rename to `hookName`.
4. **Change.** Clarifications only: `TOKEN_SETTING_HINT` → `GITHUB_SETTING_HINT`, `key` → `hookName`. Making `github.js` stop sending the user's configured token would remove a documented feature (rate limits and the stargazer sample).
5. **Behavior.** Unchanged.
6. **Tests.** `test/plugin-package.test.ts` already fails if any ambient credential name or threat-intel/LLM host appears in `server/`. `test/plugin.test.ts` checks that ambient tokens are dropped, an inherited `LINKVET_PLUGIN_GITHUB_TOKEN` is ignored for every command, and the placeholder for an unset setting gives no token.
7. **Resolved?** No. These are false positives. Recommended route: submit and **appeal**, with the evidence above.

### `CODE_DECODED_AT_RUN_TIME` (appeal)

1. **Root cause.** `hook-policy.js` is LinkVet's shell-command detector. It names decoders and eval flags as data, so it can flag `base64 -d | sh` and `node --eval`: `OPAQUE_PRODUCERS` holds `"base64"`, `"uudecode"`; flag tables hold `"--eval"`; a check reads `base === "eval"`. It calls no decoder and no `eval`, `new Function` or `exec`.
2. **Code path.** `src/hook-policy.ts` lines 633, 668, 748, 755, 865 (compiled to `server/lib/hook-policy.js`).
3. **Reproducible.** Yes.
4. **Change.** None. Hiding detector strings to satisfy a scanner would make the security code harder to review.
5. **Behavior.** Not applicable.
6. **Tests.** `test/plugin-package.test.ts` "limits runtime code generation to zod's own generator" fails if any shipped file outside `vendor/zod/` contains `new Function(` or `eval(`. The codegen trap runs the hook and MCP server and fails on any runtime code generation.
7. **Resolved?** No. False positive. **Appeal.**

### `COMMAND_SCRIPT_NOT_FOLLOWED`

1. **Root cause.** The validator follows only plain shell scripts. `linkvet.mjs` is JavaScript. `node-guard.sh` must read the user's settings (`CLAUDE_PLUGIN_OPTION_*`), the administrator floor `LINKVET_HOOK_MODE`, and Node's version, so it cannot be a script with "no variable but CLAUDE_PLUGIN_ROOT".
2. **Change.** None beyond the guard clean-up above. Dropping the `LINKVET_HOOK_MODE` read would weaken an administrator's policy.
3. **Resolved?** The report says: "A Verified organization can also leave the scripts as they are, unless another finding refuses them." A reviewer hold can still apply (pre-submission checklist, "A program the validator can't read through").

### `HOOK_COMMAND_IS_ONE_STRING` (kept on purpose)

The guard runs as `sh "${CLAUDE_PLUGIN_ROOT}/scripts/node-guard.sh" …`. The portal's own note says that on Windows Claude Code runs this one-line form in Git Bash, but runs a hook written with `args` only where Windows itself finds `sh` on the PATH. Converting would stop the guard from starting on many Windows machines with Git Bash, which silently removes the strict-mode protection for a missing Node. It is a note, not a refusal, so the one-line form stays. The main screening hook already uses `command` plus `args`.

### `RUNTIME_FETCH_EXEC`

The matches are LinkVet describing what it blocks. The text surfaces were reworded. The 3 left are `cli.js` (help text), `mcp.js` (the `check_link` tool description) and `hook-policy.js` (the detector). Changing those would change the npm CLI's text and the detector for no security gain. It is a warning only.

### `NODE_MODULES_SHIPPED` and `SERVER_ENV_NAME_NOT_ACCEPTED` (cleared)

- `scripts/build-plugin.mjs` writes dependency files to `server/vendor/` and rewrites each import of another package to the relative path of the exact file esbuild resolved, which is the file Node would have loaded. It fails the build if a rewrite does not apply. It sets each vendored package's `type` from the module format esbuild saw, so Node no longer warns about `zod-to-json-schema`. Test: no `node_modules` folder in the plugin, and no non-relative import in any shipped file. The isolated-copy tests run the hook and the MCP server outside the repository, so a missed import would fail.
- `.mcp.json` sets `CLAUDE_PLUGIN_OPTION_GITHUB_TOKEN`; `plugin-env.mjs` reads only that name for every command, hands it to the runtime, and removes it. Tests are listed under `MCP_FORWARDS_CREDENTIAL_ENV`.

## 4. Regression results (branch `d57281c`, Node 22, container)

| Check | Result |
| --- | --- |
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm test` | 533 passed, 10 files (was 528 on main; 5 new plugin tests) |
| `npm run build`, `node dist/cli.js --help`, `node dist/cli.js rules` | pass |
| `npm run build:plugin` twice | same output (CI drift check) |
| `claude plugin validate plugins/linkvet --strict` (Claude Code 2.1.345) | "These checks found nothing to report" |
| `claude plugin validate .` (marketplace) | Validation passed |
| Plugin hook, `npm install lodahs` (live network) | blocked, 75/100, `package.typosquat`, exit 2 |
| Plugin hook, `ls -la` | exit 0, silent |
| `node-guard.sh session-start` with Node present | silent, exit 0 |
| Privileged SSRF tests (`npm run test:privileged`) | not run: need root (`ip addr add`); CI runs them |
| Site build | not run here; CI runs it |
| Live Claude Code session (`docs/claude-integration/validate-live.sh`) | not run: needs the owner's Mac and sign-in |

## 5. Verified organization path

Sources: the developer portal's **Help and appeals** page (claude.ai/directory/manage/help, read 11 December 2026), the portal's validation report, and claude.com/docs pages on publishing (stored copies dated October 2026).

- **What it is (portal).** Verified means Anthropic knows the organization is a real company. It is about who the publisher is, not a test of its plugins. A person at Anthropic decides every request.
- **What it gives (portal).** Permission to ship plugins that run code on the user's machine, "such as command hooks and local MCP servers"; the Verified badge; custom plugin icons; brand names the usual naming rules would block. Anthropic can remove it and gives a reason; plugins then stay live as community plugins, and you can appeal.
- **Ownership proof (portal).** "Domain: Add a DNS TXT record to a domain your organization owns." This is official evidence that DNS TXT is the domain proof. "MCP server card" and "Review by Anthropic" proofs show "Not available yet".
- **Current state.** A Verified request has been filed by the owner and is pending. No decision yet. Case details stay with the owner and are not recorded here.
- **Eligibility, personal publisher.** The portal says Verified is for "a real company". I found no official statement on whether an individual or a personal Pro account can qualify. **I am not certain.** The public docs do not describe the organization Verified procedure; `claude.com/docs/directory/publish` says there is no separate application for the Verified *label* on a listing, which is a different thing from organization status.
- **Does Verified alone resolve the restrictions?** Partly. From the report text: Verified clears the four blocking findings and `COMMAND_SCRIPT_NOT_FOLLOWED`. `MCP_FORWARDS_CREDENTIAL_ENV` and `CODE_DECODED_AT_RUN_TIME` have no Verified exemption: they need a fix or an appeal. The pre-submission checklist also says a program the validator cannot read through is held for a reviewer.

## 6. Remaining items that need the owner

1. **Verified request (pending).** Wait for Anthropic's reply on the Help and appeals page, and keep the organization details on the request current. Use a website on a domain you have proven.
2. **Merge the PR** after CI and review. Then re-run portal **Validate** on `main` with Plugin path `plugins/linkvet`.
3. **Run the live check** `docs/claude-integration/validate-live.sh <merge sha>` on the Mac.
4. **Tag, release and npm publish 0.2.0-beta.2**: separate approvals, per `docs/claude-integration/RELEASE.md`.
5. **Submission.** Only after Verified: submit with Plugin path `plugins/linkvet`, then appeal `MCP_FORWARDS_CREDENTIAL_ENV` and `CODE_DECODED_AT_RUN_TIME` with §3 as evidence.

## 7. Release-candidate recommendation

`0.2.0-beta.2` is ready as a **GitHub-marketplace and npm release candidate** once the PR is merged with green CI and the live check passes. Nothing the hook blocks, asks about or allows has changed. It is **not ready for directory submission** until the organization is Verified. Even then, two refusal categories are expected and need an appeal. I recommend against an advisory "directory edition" without the hook: it could not enforce anything.
