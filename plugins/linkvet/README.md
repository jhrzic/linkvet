# LinkVet plugin for Claude Code

LinkVet screens a `git clone`, `npm` / `pnpm` / `yarn` install, `npx` / `pnpx` run, `pip install`, or `curl … | bash` target before Claude Code runs it, and blocks the high-risk ones. In the default advisory mode, a command it cannot screen or check is allowed with a warning; strict mode blocks it. Strict mode also treats `bunx`, `uvx`, `pipx` and `uv` installs as installs it must screen. It also gives Claude a `check_link` tool and a `/linkvet:inspect` skill for vetting a link on request.

The target is never cloned, installed, or executed. LinkVet reads public metadata only. A low score is a heuristic, not a guarantee.

## Install

In Claude Code 2.1.275 or later:

```text
/plugin install linkvet --marketplace jhrzic/linkvet
```

Or in two steps, from your shell:

```bash
claude plugin marketplace add jhrzic/linkvet
claude plugin install linkvet@linkvet
```

Node.js 20 or newer must be on your `PATH`. Nothing is downloaded from npm: the plugin ships its own bundled copy of LinkVet.

## What it adds

| Component | What it does |
| --- | --- |
| `PreToolUse` hook on `Bash` | Runs `linkvet hook` on every Bash command. Commands that are not a clone or install pass straight through. A clone or install that scores at the block level exits 2, and Claude Code refuses to run it and shows the reason. All targets in one command share a 60-second screening deadline, so the hook answers before its 90-second timeout. Each message ends with a status line (`HIGH_RISK`, `WARN`, `SCAN_FAILED`, `NOT_COVERED`, `UNKNOWN`). |
| Runtime guard (`scripts/node-guard.sh`) | A small `sh` script that does not need Node. At session start it warns you and Claude when the hook cannot run (Node missing or older than 20, or the bundled runtime missing). In strict mode it also blocks every Bash command while that is true. |
| `linkvet` MCP server | Exposes `check_link`, which takes `{ "link": "..." }` and returns the full JSON report. |
| `/linkvet:inspect` skill | Has Claude check a link, repo, package, or install command and explain the verdict and evidence. Claude also uses it on its own before vetting something unfamiliar. |

## Settings

Claude Code asks for these when the plugin is enabled. Change them later with `/plugin configure linkvet@linkvet` or in `/config`.

| Setting | Default | Effect |
| --- | --- | --- |
| `strict_mode` | off | Off (advisory): block screened targets at the block level, ask you to approve an install or clone LinkVet cannot screen (an unsupported package manager such as `apt-get` or `brew`, a subshell, `npm --prefix x install foo`), and warn when a check fails or times out. On (enforce): block all of those instead, and block a malformed hook payload. A block for an unscreened install means LinkVet could not assess it, not that it is malicious. |
| `audit_only` | off | Report findings, including installs that ran unscanned, without blocking or asking. `strict_mode` or `LINKVET_HOOK_MODE=advisory`/`enforce` overrides it. |
| `block_on` | `high` | `high` blocks BS verdicts (risk 60+). `suspicious` also blocks suspicious verdicts (risk 25+), which blocks more real packages. |
| `github_token` | empty | Optional, sensitive: Claude Code masks it and keeps it out of `settings.json`, in the system credential store where one is available. A GitHub token with no scopes raises GitHub's API rate limit and enables the stargazer sample. It is sent only to `api.github.com`. |

If `LINKVET_HOOK_MODE` or `LINKVET_HOOK_BLOCK` is already set in the environment, for example by an administrator, the plugin uses whichever of the two values is stricter. An unrecognised value blocks the command instead of falling back to advisory.

Advisory mode does not block on a failed check, so a GitHub or registry outage does not stop every clone; it shows a warning instead. Turn on strict mode when an agent installs untrusted packages unattended. In a `claude -p` run nobody can answer an approval prompt, so Claude Code refuses an advisory ask there. The states and modes are tabled in [SECURITY-LIMITATIONS.md](https://github.com/jhrzic/linkvet/blob/main/docs/claude-integration/SECURITY-LIMITATIONS.md).

### Credentials

The plugin does not use tokens or API keys that happen to be in the environment Claude Code runs in. Before LinkVet starts, the plugin removes `GITHUB_TOKEN`, `GH_TOKEN`, `VIRUSTOTAL_API_KEY`, `VT_API_KEY`, `GOOGLE_WEB_RISK_API_KEY`, `WEBRISK_API_KEY`, `URLSCAN_API_KEY`, `ANTHROPIC_API_KEY`, and `OPENAI_API_KEY` from its own process, and turns off the optional threat-intel lookups and the LLM-phrased summary. The only credential it uses is the `github_token` setting above. The standalone CLI still reads those variables as described in the [main README](https://github.com/jhrzic/linkvet#readme).

## Network

Only when a command or a `check_link` call names a target, the plugin reads public data about that target from:

- `api.github.com`, `github.com`, and `raw.githubusercontent.com` for GitHub repositories
- `registry.npmjs.org` and `pypi.org` for packages
- `rdap.org` and the registry it refers to, for domain age
- the host of the URL being checked, for TLS, redirects, and the page text, after refusing private, loopback, and link-local addresses
- `www.youtube.com` and `www.tiktok.com` oEmbed, for social video links

What is sent is the target itself (a package name, a repository path, or a URL), plus the `github_token` to `api.github.com` if you set one. Commands that are not a clone or install are not sent anywhere. Successful registry and RDAP responses are cached on disk for four hours under `$XDG_CACHE_HOME/linkvet` when `XDG_CACHE_HOME` is an absolute path, or `~/.cache/linkvet` otherwise; `LINKVET_CACHE_DIR` overrides that location, and an empty value turns the cache off. LinkVet itself sends the report nowhere, but the `check_link` tool and the skill return it into your Claude conversation, so it goes wherever that conversation goes.

## Limits

- Strict mode is not a full shell parser. It fails closed on install and clone shapes the hook recognises but cannot screen. Package managers this version does not query (`brew`, `cargo`, `go install`, `apt-get`, `conda`, `composer`, `dotnet add package`, `npm exec`, `deno run npm:` and others) are blocked in strict mode and need your approval in advisory mode. The full list of forms, and the ones LinkVet does not see at all, is in SECURITY-LIMITATIONS.md.
- If `node` is missing from `PATH`, the screening hook cannot start, and Claude Code runs the command without a LinkVet check. The runtime guard reports this at session start in both modes, and in strict mode blocks Bash commands until Node is back. The guard needs `sh`; where Claude Code cannot start it (PowerShell-only Windows, for example) nothing reports or blocks. A hook that is disabled, removed, or killed by its timeout also lets the command run. For protection that does not depend on the plugin, see [SECURITY-LIMITATIONS.md](https://github.com/jhrzic/linkvet/blob/main/docs/claude-integration/SECURITY-LIMITATIONS.md).
- `LINKVET_HOOK_DEADLINE_MS` changes the screening budget (1 to 80000 ms). An invalid value blocks every command.
- The bundled runtime is generated from this repository's `src/` by `npm run build:plugin`, and CI fails if the committed copy differs.

## License

MIT
