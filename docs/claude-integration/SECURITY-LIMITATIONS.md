# Security limitations of the LinkVet Claude Code hook

Last updated: 8 December 2026. Applies to the plugin in `plugins/linkvet/` and to `linkvet hook` used directly.

LinkVet's hook is a screening aid. It reduces the chance that Claude Code clones or installs something malicious. It is not a sandbox, and in several situations described below it lets a command run without checking it. A low score is a heuristic, never a guarantee.

## What Claude Code does with a PreToolUse hook

From the Claude Code hooks reference (code.claude.com/docs/en/hooks, read 8 December 2026):

| Hook outcome | What Claude Code does |
| --- | --- |
| Exit 0 | Command runs (unless JSON output denies it). |
| Exit 2 | Command is blocked; stderr is shown to Claude. |
| Any other exit code | Non-blocking error. Command runs. |
| Hook cannot start (for example `node` not found) | Non-blocking error. Command runs. |
| Hook reaches its `timeout` | Claude Code cancels it and discards its output. Command runs. |
| Any of the three rows above, with `"onFailure": "block"` on the hook (v2.1.295+) | Treated like exit 2: blocked. |

The plugin registers its screening hook with `"timeout": 90` and without `onFailure`. `onFailure` is a fixed setting in `hooks.json`, so it cannot follow the plugin's `strict_mode` option. Setting it would make advisory installs block every Bash command whenever Node is missing, which advisory mode promises not to do. The live validation script records what the installed Claude Code version actually does with a timed-out hook, with and without `onFailure: "block"` (checks `cc-timed-out-hook-does-not-block` and `cc-onfailure-block-blocks`).

## Modes and what each state means

Decision (John, 8 December 2026): strict mode fails closed on package managers LinkVet cannot inspect, such as `apt-get` and `brew`, for v0.2.0-beta.1. Strict mode must never treat a warning as security verification.

| State | Meaning | audit (`audit_only`) | advisory (default) | enforce (`strict_mode`) |
| --- | --- | --- | --- | --- |
| Supported and scanned, clean | LinkVet checked the target and found nothing at the warn level. | Allow | Allow | Allow |
| Scanned, `WARN` | Checked; suspicious (25 to 59). | Allow, report | Allow with a visible warning (block with `block_on=suspicious`) | Same as advisory |
| Scanned, `HIGH_RISK` | Checked; 60 or more. | Allow, report | **Blocked** | **Blocked** |
| Supported, `SCAN_FAILED` | A check LinkVet supports failed, timed out or ran out of the shared deadline. | Allow, report | Allow with a visible warning | **Blocked: not assessed** |
| Unsupported, `NOT_COVERED` | An install, clone or remote script LinkVet recognises but cannot assess: unsupported package managers, wrappers, substitutions, encoded scripts. | Allow, report "ran unscanned" | **Ask**: the user must approve; the prompt says it was not assessed | **Blocked: not assessed** |
| `UNKNOWN` | The hook payload could not be read. | Allow | Allow with a visible warning | **Blocked** |
| Approved without scan | The user approved an advisory ask. LinkVet did not verify it. | n/a | Runs; the message says it was not verified as safe | Never: strict does not ask |
| Not an install | Not a clone, install or remote script. | Allow, silent | Allow, silent | Allow, silent |

Blocks for `NOT_COVERED` and for a failed target check (`SCAN_FAILED`) say: "This does not mean it is malicious: LinkVet cannot assess it, so it was not verified as safe." Watchdog and Node-guard blocks report `SCAN_FAILED` with their own reason: the hook could not run.

How the answer reaches the user:

- Block: exit 2, reason on stderr (Claude Code shows it to Claude and the user).
- Ask: exit 0 with `{"hookSpecificOutput": {"permissionDecision": "ask", ...}}`. Claude Code shows the reason in the permission prompt, labelled `[plugin:linkvet]`. When several hooks disagree, deny beats ask beats allow.
- Warning or audit report: exit 0 with `{"systemMessage": ...}`. Claude Code does not show stderr from a hook that exits 0.
- Cursor: `{"permission": "deny" | "ask" | "allow"}`.
- VS Code: `{"permissionDecision": "deny" | "ask", "permissionDecisionReason": "..."}`, or `{}` for no decision. A warning is only on stderr. The example hook runs for the `bash` and `powershell` tools only, so text the agent types into a shell that is already open (`write_bash`, `write_powershell`) is not screened. After "Allow in this Session" on a LinkVet question, VS Code skips the later questions in that session. Denies still block.

Behaviour under `claude -p` and `--permission-mode bypassPermissions`. Every hook-test session in `validate-live.sh` uses both (the initial sign-in probe does not), so these rows are what was observed together, on Claude Code 2.1.301 (macOS):

| Situation | Observed | Status |
| --- | --- | --- |
| Hook exits 2 (HIGH_RISK, strict NOT_COVERED or SCAN_FAILED, invalid setting) | Blocked; `bypassPermissions` does not skip it. | Verified (live, `7e45977`) |
| Advisory ask | The call was refused and the reason went to Claude (no one to approve). | Verified (live, `7e45977`) |
| Advisory or audit `systemMessage` | Present in the stream-json transcript. | Verified for advisory (live, `7e45977`) and audit (live, focused run at `8543b8e`) |
| Node guard without node, strict | Blocked. | Verified (live, `7e45977`) |
| Ask in an interactive session with `bypassPermissions` | Not tested. Whether bypass mode shows the prompt or skips it is not stated in the hooks reference. | Unknown |
| Ask with `-p` but without `bypassPermissions` | Not tested separately. | Unknown |

## Aggregate screening deadline

All targets in one Bash command share one budget: 60 s by default, `LINKVET_HOOK_DEADLINE_MS` from 1 to 80000. An invalid value blocks every command.

- Up to four targets are checked at a time. Each check races the same deadline. When the budget is spent, one abort signal goes to every outbound request, TLS probe and DNS lookup the hook started.
- A piped installer (`curl <url1> <url2> … | bash`) has at most three different addresses checked. With more than that, the command is `NOT_COVERED`: enforce blocks it, advisory asks, and the message says how many addresses were not checked. A high-risk result among the first three still blocks as `HIGH_RISK`.
- One install (`npm install a b …`, `pip install a b …`) has at most eight different packages checked. With more than that, the command is `NOT_COVERED` in the same way. Splitting it into installs of eight or fewer lets every package be checked.
- TLS probes take the signal: an abort, the probe's own hard time limit, or a connection error destroys the socket at once. A probe that already aborted opens no socket. After the certificate is read the socket is closed, and destroyed if the peer does not answer the close within 1 s.
- DNS lookups go through the system resolver (`getaddrinfo`), which Node cannot cancel. On abort the lookup's promise rejects at once and its late answer is dropped, but the resolver thread runs until the OS resolver answers or gives up (its own timeout, usually a few seconds per name server). Bounds: at most four targets at a time; one target can make several lookups of the same host (host validation, the page fetch, each redirect, and the TLS probe). The hook process exits right after it answers, which ends any lookup still running. A unit test and an executable test (a preload that makes every lookup hang) show the hook answers at the deadline regardless.
- A dependency that ignores the signal still loses the race against the deadline. Each target's result is recorded once and the result list is frozen before the verdict is built, so a late network answer cannot change a settled verdict.
- A target still running when the budget ends is `SCAN_FAILED` (timed out): advisory allows with a warning, enforce blocks.
- Synchronous work the deadline cannot interrupt: parsing the command (bounded by a 2,000-flag test that runs in milliseconds), and loading the rules, which happens once per hook call before screening starts. Measured on the cloud container (Node 22): loading and validating the 17 shipped rule files takes a median of 3.9 ms (95th percentile 9 ms, worst of 50 runs 27 ms). A whole hook process with no target takes a median of 110 ms; with one or eight targets and a 1 ms budget, about 160 ms. Rule loading is capped at 500 files of at most 256 KiB each, so a custom rules folder cannot make it unbounded either.
- Rules are loaded, validated and frozen once per hook call and shared by every target. If the rules folder is missing, unreadable, malformed, over the caps or empty, every target is `SCAN_FAILED`: strict blocks, advisory allows with a warning. No target is screened without rules.
- The plugin entry point has a separate 85 s watchdog, kept referenced so Node cannot exit early without an answer. If anything still holds the process (stdin never closing, a hung import), the watchdog answers on its own: block in strict mode, allow in advisory. Once the hook has answered, the process exits explicitly so an abandoned socket cannot keep it alive past 90 s.
- The 90 s hook timeout leaves 30 s over the default budget and 5 s over the watchdog for Node start-up and exit.

What is not covered: if the operating system stalls the process for more than 90 s, or Claude Code kills the hook for another reason, Claude Code runs the command (see the table above).

## Scan statuses

Every hook message ends with `linkvet status: <STATUS>`.

| Status | Meaning | Advisory | Enforce (`strict_mode`) |
| --- | --- | --- | --- |
| `HIGH_RISK` | Target scored at the BS level (60+). | Block | Block |
| `WARN` | Target scored suspicious (25 to 59). | Allow with warning (block if `block_on=suspicious`) | Same as advisory |
| `SCAN_FAILED` | The check errored, timed out, or ran out of the shared deadline, or the hook could not run (watchdog, Node guard). | Allow with warning | Block |
| `NOT_COVERED` | The hook recognised an install, clone or remote script it cannot screen. | Ask for approval | Block |
| `UNKNOWN` | The hook payload could not be read, or a report carried an explicit unknown status. The current engine does not produce an unknown verdict itself. | Allow (warning for invalid JSON) | Block |
| (no message) | Screened and clean, or not an install. | Allow | Allow |

## Coverage

`test/coverage-matrix.test.ts` is the regression matrix, with its rows in `test/coverage-rows.ts`. Each row is a harmless command and the class the hook must give it: screened, `NOT_COVERED`, or ignored. `test/contract.test.ts` checks the exit code, status line and decision for every row in every mode. `test/mutation.test.ts` rewrites each reported row (quotes, line continuations, wrappers, absolute paths, nested shells) and fails when a rewrite passes in silence. It covers the rewrites it knows, not every way to write a command.

Now reported as `NOT_COVERED` (they passed silently before this change; `test/coverage-matrix.test.ts` has `not_covered` rows for a sample of them, not for every form listed):

- `sh -c "$(curl …)"` and `bash <(curl …)`
- a downloaded file run by a later command: `curl -o i.sh URL && sh i.sh`, `curl -O …; bash install.sh`, `wget URL && ./install.sh`
- decoded or generated script piped to a shell or interpreter: `base64 -d | sh`, `printf '\x..' | sh`, `rev | sh`, `python3 gen.py | sh`
- installs inside inline code strings: `python -c "os.system('pip install …')"`, `node -e "execSync('npm i …')"`
- the same commands as one of several in a nested shell, a group or a substitution: `bash -c 'ls && brew install x'`, `(ls && brew install x)`, and a download on one side of `bash -c` that runs on the other
- `xargs npm install` and similar, where packages come from stdin
- package names or commands filled in at run time: `npm install $P`, `npm install $(cat list)`, `$(echo npm) install …`, and a command substitution in a leading assignment (`FOO="$(…)" npm install …`)
- `npm exec`, `npm x`, `npm create`, `npm init <pkg>`, `yarn global add`, `bun x`, `deno run npm:`, `npx -c`/`--call` (a shell command run by npx, including `-yc`), and `npx` with an option LinkVet does not know (other than `--name=value`), an unknown short-option group such as `-xc`, or an attached `-pX` (the first two positional words, not counting values of known npx options, and any later `--package`/`-p` value are still screened, since an unknown option may take the first word as its value)
- package managers LinkVet does not query: `apt`, `apt-get`, `aptitude`, `yum`, `dnf`, `zypper`, `apk add`, `pacman -S`, `brew`, `port`, `snap`, `flatpak`, `choco`, `winget`, `scoop`, `nuget`, `conda`, `mamba`, `micromamba`, `composer require`, `dotnet add package`, `dotnet tool install`, `gem`, `cargo`, `go install`, `gh repo clone`, `uvx`, `pipx`, `uv add`, `poetry add` (the last nine were already covered)
- container and Maven fetches: `docker pull`, `docker run` and `docker create` with an image, the `image pull`, `container run` and `container create` forms, `docker plugin install` and `docker service create`, the same for `podman`, and `mvn dependency:get`, `dependency:copy` and `dependency:unpack` (also with an execution id such as `dependency:get@fetch`, through `mvnw`, `mvnd`, a `.exe`/`.cmd` name, and the full plugin goal). A `docker`/`podman` global option the hook does not know is read both as a flag and as taking a value, so an unfamiliar option cannot hide the subcommand. LinkVet does not query Docker Hub or Maven Central. `docker run` counts even when the image may already be local, because the hook cannot tell. `docker build`, `docker compose`, `docker buildx`, `podman compose`, `docker-compose` and `podman-compose` fetch or build commands are `NOT_COVERED`. Maven goals that read the project's own pom (`dependency:resolve`, `install`) are not recognised; `dependency:resolve` is a `gap` row in the matrix

Bypass attempts in the matrix (`bypass` group, 72 rows): aliases (`alias ni='npm install'`), shell functions and `{ ...; }` groups, `if ...; then`, chaining with `&&`, `||`, `;`, `&` and newlines (screened), `sudo` with options, `sudo env`, `sudo sh -c`, `doas`, `su -c`, `script -c`, `exec`, `builtin`, `timeout`, `stdbuf`, `ionice`, `nice`, options before the verb (`pip -q install`, `npm -C app install`, `apt-get -y install`, `apt-get -o … install`, `conda -y install`), environment prefixes, `curl -o/path` with the value attached, `bash < downloaded.sh`, and a command name from `$(...)` followed by options.

Not flagged, on purpose: data piped to an interpreter that reads its program from elsewhere (`curl … | python3 -m json.tool`, `sed … | python3 summarize.py`, `python3 -s summarize.py`; `-s` means "program from stdin" only for shells), `$` inside single quotes (`curl 'https://…?c=$x' | bash`), expansions in script arguments after `| bash -s --`, and expansions in redirect targets (`npm install lodash > "$LOG"`). A downloaded file is matched to the file a later command runs by path, following `cd` into literal folders, so `curl -o /tmp/i.sh … && sh ./scripts/i.sh` is not flagged but `curl -o /tmp/i.sh … && cd /tmp && sh i.sh` is. After `cd $X`, `cd -` or `popd` the folder is unknown and the file name alone is compared. Because the starting folder is unknown, a relative download and an absolute run path match when the absolute path ends with the relative one.

Inline-code flags are read per interpreter: `bash -e`, `sh -p`, `python3 -E` and `perl -p` still take the program from stdin and are flagged; `bash -c`, `python3 -c`, `node -e`/`-p`, `ruby -e`, `perl -e`/`-E` and `php -r` take program text from the command line. `python3 -m` runs a named module, so piped data is module input rather than program code.

### Dependency files

`npm install`, `npm ci`, `pip install -r` and similar commands name no package, so the hook reads the files they install from (`src/manifest.ts`, tests in `test/manifest.test.ts`).

- Read: `package.json`, `package-lock.json` and `npm-shrinkwrap.json` in the project folder and its workspace root, the `package.json` of each workspace when the install runs at that root, and requirements files with the files they include by `-r`. The folder comes from the hook payload's `cwd`, then `cd`, `--prefix`, `-C`, `--dir`, `--cwd`, `env -C`, `sudo -D` and `uv --directory` in the command.
- Checked: names one edit from a popular package. Each gets the same registry check as `npm install <name>`, up to 25 per command. If there are more, the command is also `SCAN_FAILED`.
- A clean pass means that no listed name looks like a copycat. It does not mean that every dependency was checked.
- A file that exists but cannot be read (not JSON, not UTF-8, over 20 MB, not a regular file) is `SCAN_FAILED`. So is a project whose files take more than 10 seconds to read, more than 1,000 workspace folders, or a workspace pattern with parentheses or more than 1,000 characters.
- A lookalike name from a registry LinkVet does not query is `NOT_COVERED`, and is not sent to npm or PyPI. The registry is read from the lockfile, from the index options in the requirements files (`-i`, `--extra-index-url`), and from `--registry` or the index options in the command. `registry.yarnpkg.com` counts as npm.

The hook still says nothing in these cases, in every mode:

- The payload has no `cwd`, or the folder is filled in at run time (`cd $DIR && npm ci`).
- The file does not exist yet when the hook runs, as in `git clone … && cd repo && npm install`. The clone itself is screened. A file the same command writes or changes before the install is read as it was before.
- Dependencies from git, a URL or a local path.
- A lockfile that points a name which is not a lookalike at an unexpected host.
- A private registry set outside the command and these files (`.npmrc`, `pip.conf`, `PIP_INDEX_URL`). It is not read, so a lookalike name from there is looked up on npm or PyPI.
- Workspaces listed only in `pnpm-workspace.yaml`.
- Transitive names in `pnpm-lock.yaml`, `yarn.lock` and `bun.lock`. Direct names in `package.json` are read.
- Other scoped names (`@scope/lodahs`), names two edits away, and malicious packages whose name is not close to a popular one.

Known gaps. These run code or fetch packages and the hook says nothing, in every mode:

| Command shape | Why |
| --- | --- |
| `sh ./install.sh`, `./install.sh`, `source setup.sh`, `cat install.sh \| sh` | Local script; the hook does not read files. |
| `make install`, `npm run …`, other build tools | Recipes and scripts are not read. |
| `pip install -e .`, `pip install .`, `poetry install`, `uv sync` | Local project installs; `pyproject.toml` and those lockfiles are not read. |
| `python -c "subprocess.run(['pip', 'install', 'x'])"` | Argument lists inside code are not parsed. |
| `curl -o a.sh URL && mv a.sh b.sh && sh b.sh` | The download is renamed before it runs. |
| Aliases, shell functions, and variables set in an earlier Bash call or a shell profile (`ni lodash`) | The hook sees one command string, not the shell's state. |
| `a=npm; b=install; $a $b lodash` | Command and verb both come from variables; flagging every `$X $Y` would block ordinary commands. |
| `npm install lodash ./local`, `pip install requests ./local` | The named packages are checked. The local path is not, and the hook does not mention it. |
| Commands run by tools other than Bash (MCP tools, other plugins, file edits that a later build executes) | The hook matches the Bash tool only. |

Not silent, but not checked either: an address without `https://` or `http://` in a piped installer (`curl https://a.example/ b.example/x.sh | bash`). LinkVet does not read it, so it is not counted as unchecked. The command gets the general piped-installer warning, and enforce does not block it for that.

Known false positives. These fail closed (strict blocks, advisory asks) where a finer parser would screen or allow them. None of them lets a command run unscreened:

| Command shape | Result |
| --- | --- |
| `npm install lodash --cache "$HOME/.npm"` | Any expansion in an install stage makes it `NOT_COVERED`, including option values that do not name a package. |
| `npm install lodahs \| npm install "$PKG"` | One dynamic stage makes the whole pipeline `NOT_COVERED`; the fixed target is not screened separately. |
| `alias gs='git status'` | An alias whose command is a package manager or `git` is `NOT_COVERED`, whatever the subcommand. |
| `apt list install curl` | For managers LinkVet does not query, any `install` word counts, even after a read-only subcommand. |
| `curl -o data.txt … && bash < data.txt summarize.sh` | A redirect from a downloaded file into a shell is treated as the program. |
| The same install repeated in several `&&` segments | Each copy is a separate check against the shared deadline. |
| An install after two here-documents that each hold a lone apostrophe (`don't`) | The install is checked, but it can also be reported as `NOT_COVERED`, because the hook reads such text in more than one way. |

Future support for package managers is designed in [ADAPTERS.md](ADAPTERS.md).

Settings that come from the hook's environment: `LINKVET_HOOK_MODE` can only make the hook stricter than the plugin setting, and an invalid value blocks. The plugin ignores `LINKVET_RULES_DIR` and always loads the rules shipped in its own `server/rules` folder; if those cannot be loaded, strict mode blocks. The npm CLI still honors `LINKVET_RULES_DIR`: there a missing or empty folder blocks in strict mode, but a folder with fewer or weaker rules is accepted, so whoever controls that environment can reduce what the rules detect. The built-in checks (registry, repository, URL and lookalike signals) do not depend on it.

Coverage is not measured against the accuracy benchmark in `bench/`; that benchmark scores verdicts, not shell parsing, and was not changed here.

## When the hook cannot start

Question from the hardening brief: can the plugin report or prevent an inactive security hook without an additional trusted enforcement mechanism? Answer: it can report some cases and, in strict mode, prevent a few. It cannot make itself fail-closed.

The plugin adds `scripts/node-guard.sh`, a POSIX `sh` script that needs no Node:

- `SessionStart`: if `node` is missing, older than 20, or the bundled runtime is missing, it shows a warning to the user (`systemMessage`) and to Claude (`additionalContext`). It never blocks.
- `PreToolUse` on Bash, beside the main hook: in strict mode (`strict_mode`, `LINKVET_HOOK_MODE` set to anything but `advisory` or `audit`, or an `audit_only` value other than true/false/1/0) it blocks every Bash command while one of those conditions holds. In advisory and audit mode it exits 0 silently.

What still fails open, in both modes:

| Situation | Result |
| --- | --- |
| `sh` cannot start (for example Windows without Git Bash, where Claude Code falls back to PowerShell) | Neither hook runs. Nothing reports or blocks. |
| Plugin disabled or uninstalled, hooks turned off in settings | No hook runs. |
| Hook killed at its 90 s timeout | Command runs. |
| `node` present but broken in a way the version check does not catch | The entry point catches runtime errors and decides by mode; a crash before that runs the command. |
| A plugin that finishes loading after the session starts | The session-start warning can miss the first prompt (documented Claude Code behaviour). |

Fail-closed protection needs an enforcement point the agent and the plugin cannot switch off, for example an administrator-managed Claude Code settings file that registers its own `PreToolUse` hook with `"onFailure": "block"`, pointing at a LinkVet install the administrator controls, or an OS-level sandbox or network policy. That is outside this plugin. Check the Claude Code settings documentation for your version for the managed-settings options that apply.

## Supported deployment

- macOS or Linux. Windows is untested; the guard needs Git Bash there.
- Claude Code 2.1.275 or later. `onFailure` in a managed hook needs 2.1.295 or later.
- Node.js 20 or later on the `PATH` Claude Code gives hooks. That `PATH` can differ from your terminal's, for example when Claude Code is started from an IDE or a version manager sets `node` up only in interactive shells.
- `sh` on that `PATH`.
- Outbound HTTPS to the hosts in the plugin README, or checks fail (`SCAN_FAILED`).

## Health check

After installing or changing the setup:

1. Start a new Claude Code session. There must be no "LinkVet hook is inactive" warning.
2. Ask Claude to run `npm install lodahs --dry-run`. It must be blocked with `linkvet status: HIGH_RISK`.
3. In strict mode, ask Claude to run `npm --prefix ./x install left-pad --dry-run`. It must be blocked with `linkvet status: NOT_COVERED`.
4. For a full record, run `docs/claude-integration/validate-live.sh <commit>` (see VALIDATION.md).
