# Changelog

## Unreleased

- The copyright notice in LICENSE, the README and the site footer is now "© 2026 Synthos Inc. All rights reserved. Linkvet™ is a product of Synthos Inc." The MIT license terms are unchanged. `netlify.toml` builds the site for https://linkvet.xyz on Netlify.

- The homepage in `package.json`, the plugin manifest and the marketplace entry is now https://linkvet.xyz. npm shows the new homepage from the next publish.

- The project site is rewritten for v0.2: supply-chain focus, a recorded Claude Code hook block (`docs/examples/hook-crossenv.txt`) and 0.2.0-beta.1 transcripts in `docs/examples/v0.2/`, what LinkVet does and does not check, install paths, security limitations, and docs and support links. It adds Open Graph and Twitter card tags with a 1200×630 image, a canonical URL, JSON-LD, a favicon, `sitemap.xml`, `robots.txt` when served from a host root, and a Content-Security-Policy meta tag, and it no longer loads Google Fonts. `SITE_URL` overrides the site's absolute URL at build time. `SECURITY.md` lists 0.2.x as the supported line.

- The npm Publish workflow uses Trusted Publishing (GitHub Actions OIDC) instead of the `NPM_TOKEN` secret. It runs only when the repository owner starts it from an annotated `v*.*.*` tag on `main` whose version matches `package.json`, and it checks for Node 22.14+ and npm 11.5.1+ first. Tests and the build run in a job without OIDC access; a separate job checks the packed tarball against the build job's SHA-256, name and version, then publishes it with scripts disabled. See `docs/releasing.md`.

## 0.2.0-beta.1

- The shell hook now flags more remote-script runs it used to miss in every mode: a downloaded file run after `cd` into its folder (`curl -o /tmp/i.sh … && cd /tmp && sh i.sh`), and stdin piped to an interpreter with a flag that does not supply the program (`| bash -e`, `| sh -p`, `| python3 -E`, `| perl -p`). `python3 -m pip install "$PKG"` is `NOT_COVERED` like `pip install "$PKG"`. A rule file that is not a regular file (a FIFO, for example) is refused instead of read. The plugin's Node guard treats an invalid `audit_only` value as strict.
- The shell hook reports `NOT_COVERED` for a command substitution in a leading assignment (`FOO="$(…)" npm install lodash`), which runs a command the hook does not screen. A `+name` word after `python3` or another interpreter is read as a script file, not an option, so `… | python3 +script.py` is no longer reported as stdin-fed.
- The shell hook screens all targets of one command against a single shared deadline, 60 s by default, set with `LINKVET_HOOK_DEADLINE_MS` (1 to 80000; an invalid value blocks). Targets run up to four at a time. When the budget runs out, one abort signal cancels requests and TLS probes (their sockets are destroyed) and rejects pending DNS lookups; a system lookup that cannot be cancelled is dropped and ends when the hook process exits. A late answer cannot change a verdict already settled. A target still running then counts as a failed check: advisory allows with a warning, enforce blocks. Before this, each target used its own per-request timeouts in sequence, so a long install list could run past the plugin's 90 s hook timeout, and Claude Code runs the command when a hook times out.
- Hook modes: `audit` (new; reports findings and never blocks or asks, though an invalid setting still blocks), `advisory` (default) and `enforce`. Advisory now asks the user to approve an install or clone LinkVet cannot screen (Claude Code `permissionDecision: "ask"`, Cursor `permission: "ask"`) instead of allowing it, and shows warnings through `systemMessage`, because Claude Code hides stderr from a hook that exits 0. Strict blocks for unscreened or failed checks say the target was not assessed, not that it is malicious. The plugin adds an `audit_only` setting; `strict_mode` off no longer forces advisory over it.
- Enforce and advisory also catch `su --command=...`, a download reached through `..` in its path, and a remote script piped to an interpreter whose options take a value (`python3 -W ignore`, `node -r mod`, `bash -o pipefail`). An expansion in a leading assignment (`FOO=$X npm install lodash`) no longer hides the package. A Bash payload without a command now reports `UNKNOWN` in advisory and audit instead of passing silently.
- Enforce and advisory also catch aliases and functions that wrap an install, `{ ...; }` groups, `if ...; then`, `doas`, `su -c`, `script -c`, `exec`, `builtin`, `timeout`, `stdbuf`, `ionice`, options before an unsupported manager's verb (`apt-get -y install`), `curl -o/path`, `bash < file`, and a `$(...)` command name followed by options.
- The hook loads, validates and freezes the rules once per call and shares them across targets, instead of parsing every rule file again for each target. A missing, unreadable, malformed or empty rules folder is a failed check for every target (strict blocks, advisory warns), and rule loading is capped at 500 files of 256 KiB each.
- The root-only SSRF tests (`ip addr add` on `lo`) moved to `test/privileged/` and run with `npm run test:privileged`, a separate CI step, so `npm test` no longer reports them as skipped.
- Every hook message ends with a status line: `HIGH_RISK`, `WARN`, `SCAN_FAILED`, `NOT_COVERED` or `UNKNOWN`.
- Enforce mode now also blocks, and advisory warns about, forms that used to pass silently: `sh -c "$(curl …)"`, `bash <(curl …)`, a download that a later command runs (`curl -o i.sh URL && sh i.sh`), decoded or generated scripts piped to a shell (`base64 -d | sh`, `printf '\x..' | sh`, `rev | sh`), installs inside `python -c` / `node -e` strings, `xargs npm install`, package names or commands filled in at run time (`npm install $P`, `$(echo npm) install`), `npm exec` / `npm create` / `yarn global add` / `bun x` / `deno run npm:`, and installs through `apt`, `apt-get`, `yum`, `dnf`, `apk`, `pacman`, `zypper`, `conda`, `mamba`, `composer`, `dotnet`, `nuget`, `choco`, `winget`, `scoop`, `port`, `snap` and `flatpak`.
- The plugin adds `scripts/node-guard.sh`, a Node-free `SessionStart` and `PreToolUse` hook. It warns when the screening hook cannot run (Node missing or older than 20, runtime missing) and, in strict mode, blocks Bash commands until it can. The plugin entry point now has an 85 s watchdog and exits explicitly once the hook has answered, so a hung lookup cannot hold the hook past its timeout.

- Claude Code plugin in `plugins/linkvet/`, listed by a self-hosted marketplace at `.claude-plugin/marketplace.json`. It adds a `PreToolUse` Bash hook, the `check_link` MCP server, and a `/linkvet:inspect` skill, backed by a bundled runtime that `npm run build:plugin` generates from `src/`. CI fails if the committed runtime differs from the source. Plugin settings `strict_mode` and `block_on` map to `linkvet hook --mode` and `--block`, and the stricter of the plugin setting and `LINKVET_HOOK_MODE` / `LINKVET_HOOK_BLOCK` wins. The plugin ignores tokens and API keys in the ambient environment, turns off threat-intel and LLM-summary lookups, and uses only its optional `github_token` setting.
- The CLI runs when it is started through a symlink. A global npm bin, `npm link`, or a macOS path under `/var` or `/tmp` reaches `dist/cli.js` through one, and the CLI used to exit 0 without doing anything, which also made a `linkvet hook` set up that way allow every command.
- `linkvet mcp` stays running until the client disconnects. It used to exit right after connecting, so MCP clients saw the connection close before they could call `check_link`.
- `linkvet hook` stays advisory by default. `--mode enforce` (or `LINKVET_HOOK_MODE=enforce`) denies a recognised install or clone when the check fails, times out, or cannot be screened, and denies a malformed payload. `--block` / `LINKVET_HOOK_BLOCK` chooses `high` (default) or `suspicious`. Other commands are allowed in both modes.
- Enforce also denies an install the extractor does not return: a `(...)` or `$(...)` subshell, and `npm` / `pnpm` / `yarn` options placed before `install` or `add`, including `npm --workspace <name>` and npm's `-w`. An install after `|`, `|&`, or `&` is screened. `curl` or `wget` piped with `|&` is the same install-script target as `|`. Advisory still allows unscreened commands and warns. `git log --grep clone` is not treated as `git clone`. `git -C dir clone` is.
- Quoted text is not a downloader. Enforce allows `echo "curl" |& bash` and `echo 'wget' | sh`. A quoted command word (`"curl" https://x | bash`, also after `sudo -u root`), a download inside `$(...)` or backticks, and text echoed into a shell that is itself an install (`echo "curl https://x | bash" | bash`) are still screened or denied.
- The Cursor hook returns `{"permission":"allow"}` when `command` is present but not text (for example a number, `null`, or an object). The command is left unscanned, and Cursor still receives a permission object. Enforce denies that payload because the command cannot be screened.
- A redirect and its target file are not package names. `npm install some-pkg > log 2>&1` checks `some-pkg` only, and `tee` in `npm install some-pkg | tee log` is not a package. A package after the redirect is still checked, so `npm install lodash 2>/dev/null express` checks both. A quoted name such as `"left|right"` is unchanged. `shellWords` splits unquoted operators into their own words, and an unquoted file-descriptor prefix stays with the redirect (`2>&1`).
- A Cursor permission object is sent only when `command` is a top-level field. A nested `"command"` key does not make the payload a Cursor hook.
- The shell hook checks every install in a `|`, `&`, `&&`, `||`, or `;` list. `npm install lodash & npm install other`, `pip install ok | pip install other`, and `npm install ok & npx other` each check both packages. `curl` or `wget` piped to `sh`, `bash`, or `zsh` stays one install-script target, including a path such as `/bin/sh`. A quoted `;` or an install inside `$(...)` is not split apart.
- The shell hook checks `python -m pip install` and `python3 -m pip install`. The parser already accepted both forms.

## 0.1.0-beta.1

v0.1 beta. Not published to npm. Tagged `v0.1.0-beta.1` and released as a GitHub pre-release on 3 December 2026.

- Benchmark harness in `bench/` with labeled sets retrieved 3 December 2026. Numbers, misses, and limits are in [docs/ACCURACY.md](docs/ACCURACY.md).
- Fewer false positives on real projects: official brand domains, lookalike matching at a name boundary, a lower weight for an ordinary cross-domain redirect, and a loopback sinkhole of a public name no longer scores like localhost.
- Mentions of PowerShell or curl in prose are not treated as an install-script invocation. A lone `.cmd` in a tree is not treated as a crack tool.
- The long-base64 rule does not scan URL page text. A bare `keygen` in a README is not a crack promotion.
- A short scoped name such as `@babel/core` is not compared as a typosquat on the unscoped part.
- Established packages (180 days and at least 8 versions) get a much smaller typosquat weight.
- New package signals: impersonation of a popular name, a vowel-free token, and a small package modified in the last 21 days that still runs install code.
- npm metadata uses the abbreviated packument, and PyPI JSON may be up to 5 MB, so large legitimate projects are scored instead of dropped. If the abbreviated npm document has no publish time, a full document up to 512 KB fills in the time and the maintainers.

## 0.1.0

Not published. The notes below describe the first build, which this beta labels.

- CLI: `npx linkvet <link>`, human output and `--json`, `--fail-on`, `--report`
- Checks for GitHub repositories, URLs, npm, and PyPI, plus public YouTube and TikTok oEmbed metadata
- MCP server `linkvet mcp` with the `check_link` tool
- `linkvet hook` for a Claude Code PreToolUse gate
- Community YAML rules in `rules/`
- Optional VirusTotal, Google Web Risk, and URLScan lookups when keys are set
- Optional LLM summary when `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is set
- The target is never cloned, installed, or executed
