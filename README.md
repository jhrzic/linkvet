# LinkVet

**LinkVet checks any link (a GitHub repo, website, npm/PyPI package, install command or social video) and tells you in plain English whether it's legit, suspicious or BS, with the evidence.**

It is for developers and AI coding agents before they clone or install, and for anyone checking a link promoted on TikTok, Instagram, or YouTube. The check is aimed at fake-star repositories, malware forks, typosquats, and scam sites. This is a v0.1 beta. A low score is a heuristic, not a guarantee.

![LinkVet demo](docs/demo.gif)

[![CI](https://github.com/jhrzic/linkvet/actions/workflows/ci.yml/badge.svg)](https://github.com/jhrzic/linkvet/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/jhrzic/linkvet/badge)](https://scorecard.dev/viewer/?uri=github.com/jhrzic/linkvet)

```bash
npx linkvet https://github.com/vercel/next.js
```

![linkvet on vercel/next.js](docs/screenshots/nextjs.png)

The site is [jhrzic.github.io/linkvet](https://jhrzic.github.io/linkvet). A custom domain at `linkvet.dev` may come later. It is not in use.

## Install

Node.js 20 or newer.

```bash
npx linkvet <link>
npm install -g linkvet
```

From a checkout, before the package is what you want on npm:

```bash
git clone https://github.com/jhrzic/linkvet.git
cd linkvet
npm ci
npm run build
npm link
```

`npm link` puts the `linkvet` command on your PATH from this checkout. `npx github:jhrzic/linkvet` also works once this repository is the GitHub repo of that name.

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

`--fail-on` is `high` by default, so an inconclusive check still exits 0. `suspicious` fails on suspicious and BS. `inconclusive` exits 1 unless `conclusion` is `pass`, which lets CI reject an unfinished scan. `never` always exits 0 when the check finishes. The JSON `exitCode` field stays tied to the score verdict. The hook does not read this flag.

`--report` writes a markdown and JSON packet under `linkvet-reports/`. LinkVet does not send that packet anywhere.

## What a check looks at

- **GitHub.** Public API only. Age of the repo and the owner, a sample of text files, install scripts, forks of popular repos whose install scripts changed, committed binaries, release assets, and a stargazer sample when `GITHUB_TOKEN` or `GH_TOKEN` is set. GitHub currently refuses the stargazer list without a token.
- **URLs.** RDAP age, TLS, redirects, and lookalikes of known brands and AI tools. Private, loopback, and link-local hosts are refused before any fetch.
- **npm and PyPI.** Registry metadata: age, maintainers, install scripts, yanked releases, and typosquat distance from a list of popular names. Tarballs and wheels are not downloaded.
- **Social.** YouTube and TikTok public oEmbed only. Instagram is not logged into. If the pasted link already contains another URL, that URL can be checked. No account is created, followed, or messaged.

Optional, and skipped when the key is absent: VirusTotal (`VIRUSTOTAL_API_KEY` or `VT_API_KEY`), Google Web Risk (`GOOGLE_WEB_RISK_API_KEY` or `WEBRISK_API_KEY`), URLScan search (`URLSCAN_API_KEY`). URLScan is search only. LinkVet does not submit scans. `LINKVET_DISABLE_INTEL=1` skips all three.

An optional summary can be phrased by Anthropic or OpenAI when `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is set. The model sees the score and the signal text, not file bodies. `LINKVET_LLM_MODEL` overrides the model. With no key, the summary is deterministic.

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

Weights are added and capped at 100. The score and the coverage status are separate. A low score is not a clean result when a required check was skipped or a payload was not read. An optional skip, such as stargazers with no `GITHUB_TOKEN`, stays visible and can still be a pass.

| Score | JSON `verdict` | Conclusion when coverage is complete | On screen |
| --- | --- | --- | --- |
| 0 | `legit` | `pass` | No risk signals found (risk 0/100) |
| 1–24 | `legit` | `pass` | Legit (risk …/100) |
| 25–59 | `suspicious` | `caution` | Suspicious (risk …/100) |
| 60–100 | `high` | `block` | BS (risk …/100) |

If coverage is incomplete and the score is still in the legit band, `conclusion` is `inconclusive`. The screen says `Inconclusive (coverage incomplete, risk …/100)`. It does not say the target looks legit. A suspicious or high score stays `caution` or `block` and the report still notes the gap.

`verdict` and `verdictLabel` stay the score band from schema 1. Schema version is 2, which adds `conclusion` and `coverage`. Readers that select the verdict fields and ignore unknown fields, or that accept a new schema version, keep working. A reader that requires `schemaVersion === 1` has to be updated. `conclusion` is the field to act on. The default exit code follows `verdict`, so an inconclusive check can still exit 0. `--fail-on inconclusive` exits 1 unless `conclusion` is `pass`. The hook still blocks only `verdict: "high"`.

Coverage lists the checks attempted, completed, and skipped (with a reason and whether the gap is required), a timestamp, and `payloadInspection`:

| Payload | Meaning |
| --- | --- |
| `INSPECTED` | The planned page or file sample was read |
| `PARTIAL` | Some of that body was read and a planned read did not finish (for example a truncated GitHub tree) |
| `METADATA_ONLY` | Registry or public metadata only. npm tarballs and PyPI wheels are not downloaded |
| `NONE` | No metadata body and no page or file body was read |

A package check is `METADATA_ONLY`, so a quiet package name is `inconclusive`, not a pass. Details are in [docs/report.md](docs/report.md). Info rows are shown and do not add weight. The signal list is in [docs/signals.md](docs/signals.md). Pattern rules live in [`rules/`](rules/) and are the way to add a new phrase. See [CONTRIBUTING.md](CONTRIBUTING.md).

Field shape when the planned reads finish. This is the object layout, not a fresh live run of sindresorhus/is.

```json
{
  "schemaVersion": 2,
  "tool": "linkvet",
  "version": "0.1.0-beta.1",
  "input": "https://github.com/sindresorhus/is",
  "verdict": "legit",
  "verdictLabel": "Legit",
  "conclusion": "pass",
  "risk": 0,
  "summary": "sindresorhus/is: no risk signals found (0/100). This is a heuristic, not a guarantee.",
  "coverage": {
    "schema": "linkvet.coverage.v1",
    "checkedAt": "2026-06-01T00:00:00.000Z",
    "attempted": ["github.contributors", "github.files", "github.owner", "github.readme", "github.releases", "github.repo", "github.stargazers", "github.tree"],
    "completed": ["github.contributors", "github.files", "github.owner", "github.readme", "github.releases", "github.repo", "github.stargazers", "github.tree"],
    "skipped": [],
    "complete": true,
    "payloadInspection": "INSPECTED"
  }
}
```

## Live results from 3 December 2026

These are real `linkvet` runs, not the unit fixtures, except the last row.

These transcripts use the 3 December summary wording (`looks legit`). A current build says `No risk signals found (risk 0/100)` only when the score is 0 and coverage is complete. A finished check that still scored 1–24 says `Legit (risk …/100)`. An incomplete check says `Inconclusive (coverage incomplete, risk …/100)`. A truncated GitHub tree, a host that did not resolve, and a package whose tarball was not inspected are incomplete.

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

On a held-out test set from 3 December 2026, a flag (suspicious or BS) has precision **0.937**, recall **0.438**, and a false-positive rate **0.031**. Before this tuning pass those figures were 0.832, 0.470, and 0.133. URL false positives dropped from 24% of good sites to 6.5%, and URL recall dropped with them, from 0.308 to 0.185. Package false positives on the test set are 1 in 89 scored good packages.

That package recall counts “not in the registry” and npm’s security placeholder as hits. Ignore those and package recall on the test set is **0.30**. Most phishing URLs in the set sit on someone else’s domain and score legit (135 of 154 misses had no signal at all). All 12 documented ghost-network repositories were already deleted, so repo recall is not a number. Five known-good test rows are still flagged, including `cloudflare-dns.com`, `whatsapp.net`, and `amazon-adsystem.com`. They were not patched, because they were in the holdout.

The sets, the split, the train before/after table, and the misses are in [docs/ACCURACY.md](docs/ACCURACY.md).

## MCP

Cursor, after the package is published:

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

Claude Code can block a high-risk `git clone`, `npm install`, or `pip install` before the command runs. `python -m pip install` and `python3 -m pip install` are checked the same way as `pip install`. `examples/claude-code-settings.json` points the Bash PreToolUse hook at `linkvet hook`. Exit 2 blocks. A transport failure does not block, so a GitHub outage does not freeze every clone. `npm test` and `npm ci` are left alone. A redirect is not a package name, so `npm install some-pkg > log 2>&1` checks `some-pkg` only, and `tee` in `npm install some-pkg | tee log` is not a package. A package after the redirect is still checked, so `npm install lodash 2>/dev/null express` checks both. Another install after `|` or `&` is still checked, so `npm install lodash & npm install other` checks both. Quoted names such as `"left|right"` stay intact. `curl | bash` is still one install-script target.

For Cursor, merge the settings in [`examples/cursor-hooks.json`](examples/cursor-hooks.json) into `.cursor/hooks.json`. Its `beforeShellExecution` hook runs the same `linkvet hook` command, reading Cursor's top-level `command` field and returning an `allow` or `deny` permission response. Install LinkVet on your PATH first. A high-risk target exits 2 to block the command; unrelated commands and transport failures are allowed as above. When `command` is present but not text, the hook still returns `{"permission":"allow"}` and leaves that command unscanned.

## What LinkVet does not do

- It does not clone, install, or execute the target. Static reads only.
- It does not log into TikTok, Instagram, YouTube, or anything else, and it does not read messages.
- It does not submit URLScan jobs, Safe Browsing reports, or registrar complaints. `--report` is a file on your machine.
- A low score is not a guarantee. A high score is not a legal finding.
- It does not read lockfiles, npm tarballs, or PyPI sdists in this version. Those are listed in [docs/good-first-issues.md](docs/good-first-issues.md).
- On a very large GitHub repo the recursive tree is sampled from the root when GitHub or the size cap truncates it. `vercel/next.js` is in that category, and the note says so.
- Stargazer sampling needs `GITHUB_TOKEN`. Without it, that one signal is skipped and the rest of the check still runs.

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

Thanks to the people helping build LinkVet:

- [Siddharth Srivastava](https://github.com/sidsri14) (@sidsri14) — install-script allowlist ([#6](https://github.com/jhrzic/linkvet/issues/6), PR [#19](https://github.com/jhrzic/linkvet/pull/19), in review)
- [Zyad Haddad](https://github.com/Trighap52) (@Trighap52) — registry lookup cache ([#14](https://github.com/jhrzic/linkvet/issues/14), PR [#55](https://github.com/jhrzic/linkvet/pull/55), in review)
- [Muneer Alam](https://github.com/Muneer320) (@Muneer320) — Cursor shell hooks ([#18](https://github.com/jhrzic/linkvet/issues/18), PR [#20](https://github.com/jhrzic/linkvet/pull/20), in review)

New here? See [CONTRIBUTING.md](CONTRIBUTING.md) and [good first issues](https://github.com/jhrzic/linkvet/labels/good%20first%20issue).

## License

MIT, © LinkVet contributors.
