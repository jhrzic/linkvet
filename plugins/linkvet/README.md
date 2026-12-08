# LinkVet plugin for Claude Code

LinkVet checks a `git clone`, `npm` / `pnpm` / `yarn` install, `pip install`, or `curl … | bash` target before Claude Code runs it, and blocks the high-risk ones. It also gives Claude a `check_link` tool and a `/linkvet:inspect` skill for vetting a link on request.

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
| `PreToolUse` hook on `Bash` | Runs `linkvet hook` on every Bash command. Commands that are not a clone or install pass straight through. A clone or install that scores at the block level exits 2, and Claude Code refuses to run it and shows the reason. |
| `linkvet` MCP server | Exposes `check_link`, which takes `{ "link": "..." }` and returns the full JSON report. |
| `/linkvet:inspect` skill | Has Claude check a link, repo, package, or install command and explain the verdict and evidence. Claude also uses it on its own before vetting something unfamiliar. |

## Settings

Claude Code asks for these when the plugin is enabled. Change them later with `/plugin configure linkvet@linkvet` or in `/config`.

| Setting | Default | Effect |
| --- | --- | --- |
| `strict_mode` | off | Off (advisory): block only screened targets at the block level; allow when a check fails, times out, or cannot run. On (enforce): also block a recognised install or clone when the check fails or times out, when the command shape cannot be screened (a subshell, `npm --prefix x install foo`), and when the hook payload is malformed. |
| `block_on` | `high` | `high` blocks BS verdicts (risk 60+). `suspicious` also blocks suspicious verdicts (risk 25+), which blocks more real packages. |

If `LINKVET_HOOK_MODE` or `LINKVET_HOOK_BLOCK` is already set in the environment, for example by an administrator, the plugin uses whichever of the two values is stricter. An unrecognised value blocks the command instead of falling back to advisory.

Advisory mode does not block on a failed check, so a GitHub or registry outage does not stop every clone. Turn on strict mode when an agent installs untrusted packages unattended.

Set `GITHUB_TOKEN` (or `GH_TOKEN`) in the environment Claude Code starts from to raise GitHub's rate limit and enable the stargazer sample. The optional `VIRUSTOTAL_API_KEY`, `GOOGLE_WEB_RISK_API_KEY`, and `URLSCAN_API_KEY` lookups work the same way as in the CLI. See the [main README](https://github.com/jhrzic/linkvet#readme).

## Network

The hook and the MCP server contact GitHub, the npm and PyPI registries, RDAP, and the host of any URL being checked. With the optional keys set they also contact VirusTotal, Google Web Risk, URLScan, and Anthropic or OpenAI for the summary. Nothing is sent anywhere else, and the report stays on your machine.

## Limits

- Strict mode is not a full shell parser. It fails closed on install and clone shapes the hook recognises but cannot screen. Package managers this version does not query (`brew`, `cargo`, `go install`) are blocked in strict mode and allowed in advisory mode.
- If `node` is missing from `PATH`, the hook cannot start. Claude Code then lets the command run without a LinkVet check, in both modes, so strict mode depends on Node being installed.
- The bundled runtime is generated from this repository's `src/` by `npm run build:plugin`, and CI fails if the committed copy differs.

## License

MIT
