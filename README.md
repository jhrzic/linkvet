# LinkVet

![LinkVet blocks npm install crossenv with a risk score of 75 out of 100 before it runs](https://raw.githubusercontent.com/jhrzic/linkvet/main/docs/assets/linkvet-hero.png)

LinkVet checks any link (a GitHub repo, website, npm or PyPI package, install command, or social video) and tells you in plain English whether it is legit, suspicious, or BS, with the evidence.

```bash
npx linkvet <url>
```

This is a v0.2 public beta. On the held-out test split measured with the v0.1 beta (3 December 2026), a flag (suspicious or BS) has precision 0.937 and recall 0.438. The full labeled set is 1,039 links. A low score is a heuristic, not a guarantee. The sets and the misses are in [docs/ACCURACY.md](docs/ACCURACY.md).

<!-- Demo GIF recorded offline from the unit-test fixtures with linkvet 0.2.0-beta.4 (scripts/demo-offline.ts). It shows acme/good-lib, then the opening of evil/free-photoshop. A live terminal recording is still described in docs/launch/LAUNCH-ASSETS.md. -->
![LinkVet demo](docs/demo.gif)

Recorded offline from the built-in fixtures. Nothing was fetched.

[![CI](https://github.com/jhrzic/linkvet/actions/workflows/ci.yml/badge.svg)](https://github.com/jhrzic/linkvet/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jhrzic/linkvet/badge)](https://scorecard.dev/viewer/?uri=github.com/jhrzic/linkvet)

## Use it with your coding agent

Paste this to Claude Code, Cursor, VS Code, or Codex:

```text
Install LinkVet from https://github.com/jhrzic/linkvet and check a link with it.

Add the MCP server: command `npx`, arguments `-y`, `linkvet`, `mcp`. The tool is `check_link` and takes a `link` string. If you run shell commands, also add a hook that runs `npx -y linkvet hook` (Claude Code: Bash PreToolUse. Cursor: beforeShellExecution. VS Code: preToolUse). Codex needs the MCP server.

Then run these and show me both verdicts. Do not clone, install, or execute either target.

npx linkvet "npm install crossenv"
npx linkvet https://github.com/vercel/next.js
```

The same server is `npx -y linkvet mcp`. Hook examples for doing it by hand are [`examples/claude-code-settings.json`](examples/claude-code-settings.json), [`examples/cursor-hooks.json`](examples/cursor-hooks.json), and [`examples/vscode-hooks.json`](examples/vscode-hooks.json). Modes and the full hook notes are in [MCP](#mcp) below.

## Contributing in 10 minutes

A first rule is a YAML file in [`rules/`](rules/). You do not need to write TypeScript. The steps, including how to run the tests, are in [CONTRIBUTING.md](CONTRIBUTING.md).

1. Comment on an issue to claim it. A maintainer then assigns it. Start with a [good first issue](https://github.com/jhrzic/linkvet/labels/good%20first%20issue).
2. Clone the repo, run `npm ci`, then `npm test`. Tests stay offline.
3. Add a rule with one `expect: match` example and one `expect: no_match` example.
4. Open a pull request. A first review reply comes within 24 hours.

## Who it is for

It is for developers and AI coding agents before they clone or install, and for anyone checking a link promoted on TikTok, Instagram, or YouTube. The check is aimed at fake-star repositories, malware forks, typosquats, and scam sites.

## Quick Start

```bash
# No install needed
npx linkvet https://github.com/vercel/next.js

# Or install globally
npm install -g linkvet
linkvet "npm install crossenv"
linkvet --json "pip install requests" | jq .verdict
```

![linkvet on vercel/next.js](docs/screenshots/nextjs.png)

The site is [linkvet.xyz](https://linkvet.xyz). GitHub Pages also serves these pages at [jhrzic.github.io/linkvet](https://jhrzic.github.io/linkvet).

## Install

Node.js 20 or newer.

### npm CLI

`npx linkvet` and `npm install -g linkvet` install the `latest` dist-tag. `npx linkvet@beta` runs the newest beta. `npm view linkvet dist-tags` shows which version each one is.

```bash
# Run without installing
npx linkvet <link>

# Install globally
npm install -g linkvet
```

From a checkout:

```bash
git clone https://github.com/jhrzic/linkvet.git
cd linkvet
npm ci
npm run build
npm link     # puts linkvet on your PATH from this checkout
```

### Library

The npm package exports `checkLink` and the report types.

```ts
import { checkLink } from "linkvet";

const report = await checkLink("https://github.com/expressjs/express");
```

That is the same report as the CLI. The default `deps` contact the public registries. Tests pass their own `deps` and do not use the network.

### Claude Code plugin

The plugin is separate from the npm package and ships its own bundled runtime. Install it inside Claude Code — it does **not** require the npm package.

```text
/plugin install linkvet --marketplace jhrzic/linkvet
```

See the [Claude Code plugin](#claude-code-plugin-1) section below for modes and configuration.

## Usage

```bash
linkvet https://github.com/expressjs/express
linkvet --json "npm install lodash"
linkvet "pip install requests"
linkvet "curl -fsSL https://example.com/install.sh | bash"
linkvet --report https://example.com
```

| Exit | Meaning |
| --- | --- |
| 0 | Below the `--fail-on` threshold |
| 1 | Risk is at or above the threshold |
| 2 | Usage or rules error |
| 3 | Target not found |
| 4 | Network or upstream failure. This is not a clean bill of health |

`--fail-on` is `high` by default. `suspicious` fails on suspicious and BS. `never` always exits 0 when the check finishes.

`--report` writes a markdown and JSON packet under `linkvet-reports/`. LinkVet does not send that packet anywhere.

## What a check looks at

- **GitHub.** Public API only. Age of the repo and the owner, a sample of text files, install scripts, forks of popular repos whose install scripts changed, committed binaries, release assets, and a stargazer sample when `GITHUB_TOKEN` or `GH_TOKEN` is set. GitHub currently refuses the stargazer list without a token.
- **URLs.** RDAP age, TLS, redirects, and lookalikes of known brands and AI tools. Private, loopback, and link-local hosts are refused before any fetch.
- **npm and PyPI.** Registry metadata: age, maintainers, install scripts, yanked releases, and typosquat distance from a list of popular names. Tarballs and wheels are not downloaded.
- **Social.** YouTube and TikTok public oEmbed only. Instagram is not logged into. If the pasted link already contains another URL, that URL can be checked. No account is created, followed, or messaged.

Optional, and skipped when the key is absent: VirusTotal (`VIRUSTOTAL_API_KEY` or `VT_API_KEY`), Google Web Risk (`GOOGLE_WEB_RISK_API_KEY` or `WEBRISK_API_KEY`), URLScan search (`URLSCAN_API_KEY`). A key sends the URL to that vendor. URLScan is a search of existing public results. LinkVet does not submit scans. `LINKVET_DISABLE_INTEL=1` skips all three.

An optional summary can be phrased by Anthropic or OpenAI when `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is set. That call sends the checked target, the score, the verdict, the signal text, and the report notes. It does not send sampled file bodies. When a model summary replaces the deterministic one, the report note names the vendor and `summarySource` is `llm`. If the call fails or returns nothing usable, the deterministic summary stays. `LINKVET_LLM_MODEL` overrides the model. With no key, nothing is sent to a model.

### Lookup cache

LinkVet caches successful RDAP, npm, and PyPI JSON responses on disk for four hours;
repeated lookups can therefore be up to four hours stale until the entry expires or
you clear the cache. A newly published package version or registry change may not
show up until the cache entry ages out (at most four hours). The cache lives in
`$XDG_CACHE_HOME/linkvet` when
`XDG_CACHE_HOME` is an absolute path, or `~/.cache/linkvet` by default. Set
`LINKVET_CACHE_DIR` to choose another directory, or set it to an empty string to
disable caching. Delete the cache directory to clear all entries.

## Scoring

Weights are added and capped at 100.

| Score | JSON `verdict` | On screen |
| --- | --- | --- |
| 0 | `legit` | No risk signals found (risk 0/100) |
| 1–24 | `legit` | Legit (risk …/100) |
| 25–59 | `suspicious` | Suspicious (risk …/100) |
| 60–100 | `high` | BS (risk …/100) |

Info rows are shown and do not add weight. The signal list is in [docs/signals.md](docs/signals.md). Pattern rules live in [`rules/`](rules/) and are the way to add a new phrase. See [CONTRIBUTING.md](CONTRIBUTING.md).

```json
{
  "tool": "linkvet",
  "version": "0.2.0-beta.4",
  "input": "https://github.com/sindresorhus/is",
  "verdict": "legit",
  "verdictLabel": "Legit",
  "risk": 0,
  "summary": "sindresorhus/is looks legit (0/100). No risk signals fired. This is a heuristic, not a guarantee."
}
```

## Live results from 3 December 2026

These are real `linkvet` runs from v0.1.0-beta.1, not the unit fixtures, except the last row. They have not been re-run on v0.2.0-beta.1.

| Target | Verdict | Score |
| --- | --- | --- |
| [vercel/next.js](https://github.com/vercel/next.js) | Legit | 0 |
| [expressjs/express](https://github.com/expressjs/express) | Legit | 0 |
| [sindresorhus/is](https://github.com/sindresorhus/is) | Legit | 0 |
| [nodejs.org](https://nodejs.org) | Legit | 0 |
| [github.com](https://github.com) | Legit | 0 |
| [developer.mozilla.org](https://developer.mozilla.org) | Legit | 0 |
| `npm install crossenv` | BS | 75 |
| `npm install electorn` | BS | 75 |
| `npm install lodahs` | BS | 75 |
| [githuib.com](https://githuib.com) | BS | 60 |

`crossenv`, `electorn`, and `lodahs` are public typosquat names from OpenSSF malicious-package reports. npm now serves them as `*-security` placeholder versions. LinkVet scores the name and the placeholder. It does not download the tarball.

`githuib.com` is one edit from `github`. The score is the lookalike, 60.

![linkvet on crossenv](docs/screenshots/crossenv.png)

The in-repo fixture `evil/free-photoshop` is not a live repository. Fed through the same CLI formatter it scores **BS 100/100**: a network postinstall, a Discord webhook, a crack README, a young repo with a burst of stars, and a `Photoshop-Crack.exe` release asset. Output: [docs/examples/fixture.txt](docs/examples/fixture.txt). Screenshot: [docs/screenshots/fixture.png](docs/screenshots/fixture.png).

Full transcripts of the live runs are in [docs/examples/](docs/examples/).

## How accurate is it?

On a held-out test set from 3 December 2026, measured with the v0.1 beta, a flag (suspicious or BS) has precision **0.937**, recall **0.438**, and a false-positive rate **0.031**. Before this tuning pass those figures were 0.832, 0.470, and 0.133. URL false positives dropped from 24% of good sites to 6.5%, and URL recall dropped with them, from 0.308 to 0.185. Package false positives on the test set are 1 in 89 scored good packages.

That package recall counts “not in the registry” and npm’s security placeholder as hits. Ignore those and package recall on the test set is **0.30**. Most phishing URLs in the set sit on someone else’s domain and score legit (135 of 154 misses had no signal at all). All 12 documented ghost-network repositories were already deleted, so repo recall is not a number. Five known-good test rows are still flagged, including `cloudflare-dns.com`, `whatsapp.net`, and `amazon-adsystem.com`. They were not patched, because they were in the holdout.

The sets, the split, the train before/after table, and the misses are in [docs/ACCURACY.md](docs/ACCURACY.md).

## Claude Code plugin

The plugin screens `git clone`, `npm` / `pnpm` / `yarn` installs, `pip install`, and `curl … | bash` before Claude Code runs them, and blocks the high-risk ones. It also adds the `check_link` MCP tool and a `/linkvet:inspect` skill. It ships its own bundled copy of LinkVet — **the npm package is not required**. Node.js 20 or newer must be on your PATH.

Install from inside Claude Code:

```text
/plugin install linkvet --marketplace jhrzic/linkvet
```

Or from a shell:

```bash
claude plugin marketplace add jhrzic/linkvet
claude plugin install linkvet@linkvet
```

**Modes** (default is `advisory`):

| Plugin setting | Equivalent hook mode | Behaviour |
| --- | --- | --- |
| *(default)* | `advisory` | Blocks high-risk screened targets. Prompts for approval on unscreened recognized installs and clones; allows check errors, timeouts, and other commands with a warning. |
| `strict_mode: true` | `enforce` | Also blocks a screened install or clone that fails, times out, or cannot be screened, and blocks malformed hook payloads. `apt-get`, `brew`, and other unscreenable managers are blocked and flagged as not assessed. |
| `audit_only: true` | `audit` | Never blocks valid commands. Reports risk findings in Claude Code's hook message and to stderr without blocking — useful for observing without enforcing. |

`block_on` chooses `high` (default) or `suspicious`. If `LINKVET_HOOK_MODE` or `LINKVET_HOOK_BLOCK` is already set in your environment, the stricter value wins. If `node` is not on your PATH, the hook cannot start. `node-guard.sh` warns at session start and blocks every Bash command in strict mode when Node is absent or below 20, or when the bundled runtime is missing — but a main hook killed while Node and the runtime are present still lets the command run. This is a documented fail-open limitation; see [SECURITY-LIMITATIONS.md](docs/claude-integration/SECURITY-LIMITATIONS.md) for the full list. Details in [plugins/linkvet/README.md](plugins/linkvet/README.md). Validation record: [docs/claude-integration/](docs/claude-integration/).

## MCP

Cursor, using the published package:

```json
{
  "mcpServers": {
    "linkvet": {
      "command": "npx",
      "args": ["-y", "linkvet", "mcp"]
    }
  }
}
```

From a checkout, the same server is `node dist/cli.js mcp`. The tool is `check_link` and takes `{ "link": "..." }`. The same JSON report comes back. The server does not print a banner on stdout.

![How the hook works: the agent sends a command, LinkVet checks metadata and rules, adds up a score, and allows or blocks](https://raw.githubusercontent.com/jhrzic/linkvet/main/docs/assets/linkvet-how-it-works.png)

Claude Code, Cursor and VS Code can run `linkvet hook` before a shell command. The hook screens `git clone`, `npm` / `pnpm` / `yarn` / `npx` installs, `pip install`, `python -m pip install`, and `curl` or `wget` piped to `sh`, `bash`, or `zsh`, including `|&` and a path such as `/bin/sh`. For an install in a project (`npm install` with or without a package name, `npm ci`, the same in `pnpm`, `yarn` and `bun`, and `pip install -r`), it also reads the project's `package.json`, npm lockfile or requirements file and checks any name that is one edit from a popular package. Other names in those files are not checked. `npm test` is left alone. Exit 0 allows. Exit 2 blocks.

A redirect is not a package name, so `npm install some-pkg > log 2>&1` takes `some-pkg` as the only package in the command, and `tee` in `npm install some-pkg | tee log` is not a package. A package after the redirect is still checked, so `npm install lodash 2>/dev/null express` checks both. Another install after `|` or `&` is still checked, so `npm install lodash & npm install other` checks both. Quoted names such as `"left|right"` stay intact. `curl | bash` stays one install-script target.

Three modes, set with `--mode` or `LINKVET_HOOK_MODE`:

| Mode | When to use it | What it blocks |
| --- | --- | --- |
| `advisory` (default) | Interactive agents, where a GitHub or registry outage should not freeze the session | A screened target at the block threshold only. A parse error, a check error, a timeout, or a command the hook could not screen does not block. |
| `enforce` | Agents that install untrusted packages, where a missed check is worse than a blocked install | The same threshold, plus a recognised install or clone whose check failed, timed out, or could not be screened, plus a malformed hook payload. Other commands are still allowed. |
| `audit` | Observability and testing — log risk findings without ever blocking a command | Nothing for a valid policy. Reports risk findings to stderr and in Claude Code's hook message without blocking. An invalid mode or block value still exits 2. |

`--block` or `LINKVET_HOOK_BLOCK` is `high` by default. `suspicious` also blocks the suspicious verdict. The threshold is independent of the mode: advisory plus `suspicious` still allows a command when the check does not finish. Flags win over the environment variables.

```bash
linkvet hook --mode enforce --block suspicious
LINKVET_HOOK_MODE=enforce linkvet hook
```

An invalid mode or block value blocks the command, so a typo cannot silently fall back to advisory.

`examples/claude-code-settings.json` points Claude Code's Bash PreToolUse hook at `linkvet hook`. Claude Code treats exit 2 as a block and reads the reason from stderr. The hook does not write a permission JSON object on stdout for Claude. [`examples/claude-code-settings.enforce.json`](examples/claude-code-settings.enforce.json) is the same hook in enforce mode.

For Cursor, merge [`examples/cursor-hooks.json`](examples/cursor-hooks.json) into `.cursor/hooks.json`. `beforeShellExecution` reads the top-level `command` field. An allow is `{"permission":"allow"}`. A deny is `{"permission":"deny","user_message":"...","agent_message":"..."}` and exit 2. `user_message` and `agent_message` are the same reason, so the person and the agent both see why it was blocked. [`examples/cursor-hooks.enforce.json`](examples/cursor-hooks.enforce.json) turns enforce on. Install LinkVet on your PATH first. When `command` is present but not text, advisory mode still returns `{"permission":"allow"}` and leaves that command unscanned. A nested `"command"` key does not make the payload a Cursor hook.

For VS Code, copy [`examples/vscode-hooks.json`](examples/vscode-hooks.json) to `.github/hooks/linkvet.json`. It is for sessions that use the Copilot harness, and agent hooks are still a preview feature there. Copilot skips the file until you trust the folder. The hook reads `toolName` and `toolArgs`. A deny is `{"permissionDecision":"deny","permissionDecisionReason":"..."}` and exit 2, and `{}` leaves the decision to VS Code. If you answer a LinkVet question with "Allow in this Session", VS Code skips LinkVet's later questions in that session too, but denies still apply. Install LinkVet on the PATH your login shell sets first: VS Code blocks the shell command when a hook cannot start. If you commit the file, that applies to everyone who uses the repository, and Copilot CLI and the Copilot cloud agent read it too. Use `~/.copilot/hooks/` to keep it to yourself. Keep `timeoutSec` at 90, because VS Code stops a hook after 30 seconds by default and then carries on as if it had not run. For enforce mode, change the command to `linkvet hook --mode enforce`.

VS Code needs LinkVet 0.2.0-beta.2 or later, so check `linkvet --version`. Version 0.2.0-beta.1 cannot read VS Code payloads: advisory mode checks nothing, and enforce mode blocks every shell command. `npm install -g linkvet@latest` updates an older install.

Enforce mode is not a full shell parser. It fail-closes install and clone shapes it recognises but cannot screen, including a subshell (`(npm i foo)` or `$(npm i foo)`), package-manager flags before the subcommand (`npm --prefix x install foo`, `npm --workspace ws install foo`), `bash -c`, a path-prefixed package manager, and package managers this version does not query (`brew`, `cargo`, `go install`), plus container and Maven fetches (`docker pull`/`run`/`create`/`build`, `docker buildx build`/`bake`/`create`, `docker compose`/`docker-compose` `up`/`build`/`pull`/`run`/`create`, the same for `podman`, and `mvn dependency:get`/`copy`/`unpack`). `mvn install` and `mvn dependency:resolve` are not recognised yet. An install after `|` or `&` is screened when the extractor can read it. `git clone` counts when `clone` is the subcommand, including global flags such as `git -C dir clone`. Another git command that only mentions the word, such as `git log --grep clone`, is left alone. A sentence that merely mentions `npm install`, including one with a quoted `;`, is left alone. Advisory still allows unscreened commands and prints a warning.

## What LinkVet does not do

- It does not clone, install, or execute the target. Static reads only.
- It does not log into TikTok, Instagram, YouTube, or anything else, and it does not read messages.
- It does not submit URLScan jobs, Safe Browsing reports, or registrar complaints. `--report` is a file on your machine.
- A low score is not a guarantee. A high score is not a legal finding.
- It does not read npm tarballs or PyPI sdists, or the lockfiles inside a GitHub repo you check. The hook reads local npm lockfiles and requirements files for lookalike names only. It does not read `pnpm-lock.yaml`, `yarn.lock`, `poetry.lock` or `uv.lock`. Tarballs and the lockfiles in GitHub repos are listed in [docs/good-first-issues.md](docs/good-first-issues.md).
- On a very large GitHub repo the recursive tree is sampled from the root when GitHub or the size cap truncates it. `vercel/next.js` is in that category, and the note says so.
- Stargazer sampling needs `GITHUB_TOKEN`. Without it, that one signal is skipped and the rest of the check still runs.

## Verified Safe Directory & Badges (Planned)

We are prototyping a static, SEO/AEO-friendly **Verified Safe Directory** (`/directory/`) backed by Schema.org `ItemList` and `SoftwareApplication` metadata, category tags (`mcp`, `claude-code`, `cursor`, `vs-code`, `skill`, `npm`, `pypi`), and **timestamped SVG badges** showing the LinkVet icon, `SAFE` status, UTC check time, and an immutable pin (commit SHA, or package version plus integrity digest). The sample badge is marked `SAMPLE`; no badges have been issued.

High-risk findings do **not** go onto a public "hall of shame." They enter a private, gated quarantine queue with hash-pinned re-scan and appeal workflows; responsible disclosure to repository owners happens only after high-confidence verification. See [docs/DIRECTORY-AND-QUARANTINE.md](docs/DIRECTORY-AND-QUARANTINE.md) for the full design note and `site/badges/linkvet-safe-sample.svg` for the sample badge wrapper.

## Development

```bash
npm ci
npm test
npm run lint
npm run build
node dist/cli.js --help
```

Tests use recorded fixtures and do not touch the network. CI runs lint, test, and build on Node 20 and 22.

The product name is [`brand.json`](brand.json) plus `package.json` `name` and `bin`. Change those together. Do not hardcode a different name under `src/`.

- [Contributing](CONTRIBUTING.md), including a 10-minute first rule
- [Security](SECURITY.md)
- [Code of conduct](CODE_OF_CONDUCT.md)
- [Changelog](CHANGELOG.md)
- [Branch protection](docs/branch-protection.md)
- [Releasing](docs/releasing.md)

## Contributors

Thanks to the people helping build LinkVet.

<!-- ALL-CONTRIBUTORS-LIST:START - Do not remove or modify this section -->
<!-- prettier-ignore-start -->
<!-- markdownlint-disable -->
<table>
  <tbody>
    <tr>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/sidsri14"><img src="https://avatars.githubusercontent.com/u/128143077?v=4?s=100" width="100px;" alt="Siddharth Srivastava"/><br /><sub><b>Siddharth Srivastava</b></sub></a><br /><a href="https://github.com/jhrzic/linkvet/commits?author=sidsri14" title="Code">💻</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/Trighap52"><img src="https://avatars.githubusercontent.com/u/128618322?v=4?s=100" width="100px;" alt="Zyad Haddad"/><br /><sub><b>Zyad Haddad</b></sub></a><br /><a href="https://github.com/jhrzic/linkvet/commits?author=Trighap52" title="Code">💻</a></td>
      <td align="center" valign="top" width="14.28%"><a href="https://github.com/Muneer320"><img src="https://avatars.githubusercontent.com/u/77039639?v=4?s=100" width="100px;" alt="Muneer Alam"/><br /><sub><b>Muneer Alam</b></sub></a><br /><a href="https://github.com/jhrzic/linkvet/commits?author=Muneer320" title="Code">💻</a></td>
    </tr>
  </tbody>
</table>

<!-- markdownlint-restore -->
<!-- prettier-ignore-end -->

<!-- ALL-CONTRIBUTORS-LIST:END -->

- [Siddharth Srivastava](https://github.com/sidsri14) (@sidsri14) — install-script allowlist ([#6](https://github.com/jhrzic/linkvet/issues/6), PR [#19](https://github.com/jhrzic/linkvet/pull/19), merged with co-author credit in [#57](https://github.com/jhrzic/linkvet/pull/57))
- [Zyad Haddad](https://github.com/Trighap52) (@Trighap52) — registry lookup cache ([#14](https://github.com/jhrzic/linkvet/issues/14), PR [#55](https://github.com/jhrzic/linkvet/pull/55), merged with co-author credit in [#58](https://github.com/jhrzic/linkvet/pull/58))
- [Muneer Alam](https://github.com/Muneer320) (@Muneer320) — Cursor shell hooks ([#18](https://github.com/jhrzic/linkvet/issues/18), PR [#20](https://github.com/jhrzic/linkvet/pull/20), merged with co-author credit in [#59](https://github.com/jhrzic/linkvet/pull/59))

New here? See [CONTRIBUTING.md](CONTRIBUTING.md) and [good first issues](https://github.com/jhrzic/linkvet/labels/good%20first%20issue). Comment on an issue to claim it, and a maintainer assigns it. A first rule takes about 10 minutes — you add a YAML pattern to `rules/` with examples and the CI verifies it. No TypeScript required for that path. A first review reply comes within 24 hours.

## License

MIT. © 2026 Synthos, Inc. All rights reserved. Linkvet™ is a product of Synthos, Inc.
