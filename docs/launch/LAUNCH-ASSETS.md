# Developer launch assets (Workstream C)

Written 9 December 2026 against `linkvet@0.2.0-beta.1` (commit `69f392f`). Every terminal output quoted here was produced by running the real CLI from a checkout at that commit, on 9 December 2026, with the cache disabled (`LINKVET_CACHE_DIR=`). Registry data can change, so re-run each command before you record and use what it prints today.

Nothing in this file has been posted, submitted, or sent. Product Hunt, outreach, and any spending need John's approval.

## 1. Product Hunt copy

**Tagline (59 of 60 characters)**

> Stop malicious npm and pip installs before Claude runs them

**Description (249 of 260 characters)**

> LinkVet is a Claude Code plugin that checks npm, pip, git clone and curl | bash commands before Claude runs them. It flags typosquats, packages npm pulled for malware, and risky repos, with plain-English evidence. Open source, MIT, nothing executed.

Claims in this copy, and where each is backed:

- Hook runs before the Bash tool: `plugins/linkvet/hooks/hooks.json` (PreToolUse, matcher `Bash`).
- Typosquats and npm security holding versions: signals `package.typosquat` and `package.security-holding`, both shown firing in section 3.
- Nothing executed: README, "What a check looks at". Tarballs and wheels are not downloaded.
- MIT: `LICENSE`.

Do not add "catches all supply chain attacks" or a detection rate. LinkVet is a heuristic, and `docs/claude-integration/SECURITY-LIMITATIONS.md` lists commands it does not screen.

## 2. Product Hunt gallery (5 images, real use only)

Capture at 1270 x 760 or larger (Product Hunt's recommended gallery size), dark terminal theme, font 16 pt or larger. No mockups, no stock art, no edited output. Keep the shell prompt short (`export PS1='$ '`).

| # | Title | What to capture | Tool |
|---|---|---|---|
| 1 | Claude Code blocks a typosquat | A Claude Code session with the plugin installed. Ask Claude: "Install the crossenv package with npm." Capture the moment the hook blocks `npm install crossenv` and Claude shows the reason (75/100, edit distance 1 from `cross-env`). | Claude Code in Terminal or iTerm2, macOS screenshot (Cmd+Shift+4, then Space to grab the window) |
| 2 | Plain-English evidence in the terminal | `linkvet "npm install lodahs"`: the full report with Verdict, Summary and the three Evidence lines. | Terminal, Cmd+Shift+4 window capture |
| 3 | A legit package passes quietly | `linkvet "npm install lodash"` showing "No risk signals found (risk 0/100)". This shows LinkVet does not cry wolf on the normal case. | Terminal, Cmd+Shift+4 |
| 4 | Ask Claude to explain a link | In Claude Code, run `/linkvet:inspect https://www.npmjs.com/package/crossenv` and capture Claude's explanation of the verdict and evidence. | Claude Code, Cmd+Shift+4 |
| 5 | Pick how strict it is | The plugin settings in Claude Code (`/plugin`, then LinkVet, then configure) showing `strict_mode`, `audit_only` and `block_on`. Only capture this if the settings screen shows them; if it does not, use `linkvet hook --help` in the terminal instead. | Claude Code, Cmd+Shift+4 |

The animated demo (section 4) can go first in the gallery as a GIF; Product Hunt accepts GIFs in the gallery.

## 3. Demo script (about 70 seconds)

The spoken lines are timed at roughly 150 words per minute. Type the commands live, or let the recording show them being typed. The expected output below is the real output from 9 December 2026; your run should match it apart from dates and day counts.

Before you record, run section 4 steps 1 to 4 once so `linkvet` is on your PATH and the npm lookups are warm.

**0:00 to 0:10. Hook**

Say: "Claude Code installs packages for you. One wrong letter in a package name, and it installs malware. LinkVet checks the command first."

**0:10 to 0:30. Check a known malicious name**

Type:

```bash
linkvet "npm install crossenv"
```

Expected output (abridged to the lines that matter; the full output also has an `[info]` line with the publish date):

```text
Target   https://www.npmjs.com/package/crossenv
Kind     npm
Verdict  BS (risk 75/100)
...
  [risk 50] Package name is very close to a popular package
         “crossenv” is edit distance 1 from “cross-env”. Confirm the name before installing.
  [risk 25] npm replaced this package with a security placeholder
         crossenv@0.0.2-security is a security holding version. npm uses that version when a name was taken down, usually after a malware report.
...
Heuristic only. Not a guarantee. Not legal advice. The target was not executed.
```

Say: "crossenv is one letter off cross-env. In 2017 that name shipped malware that stole environment variables. LinkVet says BS, 75 out of 100, and tells you why. It never downloads or runs the package."

**0:30 to 0:50. The hook Claude Code calls**

Type (this is the shape of JSON Claude Code sends to a PreToolUse hook, trimmed to the two fields LinkVet reads; the real hook processes it):

```bash
echo '{"tool_name":"Bash","tool_input":{"command":"pip install reqeusts"}}' | linkvet hook; echo "exit $?"
```

Expected output:

```text
linkvet blocked a high-risk target (75/100): reqeusts
reqeusts scored 75/100 (BS). 2 risk signal(s); strongest is package.typosquat (50): “reqeusts” is edit distance 1 from “requests”, and the registry has no project by that name. Do not clone, install, or enter credentials until a person has reviewed it.
- package.typosquat: “reqeusts” is edit distance 1 from “requests”, and the registry has no project by that name.
- package.not-found: No PyPI project named “reqeusts” was found. A missing name is not safe to install; it may be a typo or a name that was removed.
linkvet status: HIGH_RISK
exit 2
```

Say: "This is the hook Claude Code runs before every shell command. A typo of requests gets exit code 2, which tells Claude Code to block it. Python, npm, git clone and curl-pipe-bash all go through the same check."

**0:50 to 1:05. The normal case**

Type:

```bash
echo '{"tool_name":"Bash","tool_input":{"command":"npm install lodash"}}' | linkvet hook; echo "exit $?"
```

Expected output:

```text
exit 0
```

Say: "The real lodash goes straight through. No prompt, no noise."

**1:05 to 1:12. Close**

Say: "LinkVet. Open source, MIT. Install it in Claude Code with slash plugin install linkvet. Link below."

Optional extra take, for the gallery or a longer cut: the in-Claude block from gallery item 1. Record it separately, because Claude's wording around the block changes from run to run.

## 4. Recording instructions

These steps produce an asciinema recording and a GIF on macOS. Linux works the same with your package manager instead of Homebrew. Everything used here is free and open source.

1. Install the tools:

   ```bash
   brew install asciinema agg
   node --version   # must be 20 or newer
   ```

2. Install LinkVet from npm and confirm the version:

   ```bash
   npm install -g linkvet@0.2.0-beta.1
   linkvet --version   # prints: linkvet 0.2.0-beta.1
   ```

3. Confirm the token is set without printing it. LinkVet reads `GITHUB_TOKEN` for GitHub checks; the npm and PyPI steps in the script do not need it, but a later GitHub take does (without a token GitHub can refuse the request and the hook reports `SCAN_FAILED`).

   ```bash
   test -n "$GITHUB_TOKEN" && echo "GITHUB_TOKEN is set"
   ```

4. Warm up: run each command from section 3 once, off camera, and check the output matches. If a verdict differs, stop and update the script rather than editing the recording.

5. Set up a clean terminal: about 100 columns by 28 rows, dark theme, font 16 pt or larger, then:

   ```bash
   export PS1='$ '
   clear
   ```

6. Record. `-i 2` caps any pause at 2 seconds so the GIF stays tight:

   ```bash
   asciinema rec -i 2 linkvet-demo.cast
   ```

   Type the three commands from section 3 in order, pausing a second after each output. Press Ctrl+D to stop.

7. Check the recording plays back correctly:

   ```bash
   asciinema play linkvet-demo.cast
   ```

8. Render the GIF:

   ```bash
   agg --font-size 20 linkvet-demo.cast linkvet-demo.gif
   ```

9. Keep the evidence: commit `linkvet-demo.cast` and `linkvet-demo.gif` together (for example under `docs/launch/recordings/`) so anyone can replay the cast and see that the GIF matches a real run. Note the date and `linkvet --version` in the commit message. The README GIF (`docs/demo.gif`) is an offline run of the unit-test fixtures from `scripts/demo-offline.ts`. This section is a separate, live take.

10. Voice-over: record the spoken lines from section 3 separately (QuickTime, File, New Audio Recording) and combine them with a screen capture of `asciinema play` if you want a narrated video. The GIF itself has no sound.

## 5. Developer outreach template

For a Claude Code power user you can name a specific reason to contact (a post, a repo, a talk). 86 words before the signature. Fill in the brackets; do not send a version without the first line personalised.

> Subject: A safety check for Claude Code's installs
>
> Hi [name], I saw [their post or repo about Claude Code]. You're already letting Claude Code run installs, so this may be useful: LinkVet is a free, open-source plugin that checks every npm, pip, git clone and curl | bash command before Claude runs it. It blocks typosquats like `crossenv` and packages npm has pulled for malware, and explains why in plain English. Nothing gets downloaded or executed. Install: `/plugin install linkvet --marketplace jhrzic/linkvet`. If it blocks something it shouldn't, I'd like to hear about it.
>
> [Your name]
> github.com/jhrzic/linkvet

Send one at a time from a personal account. No bulk sends, no scraped addresses.

## 6. Contributor onboarding

The additions are in [`CONTRIBUTING.md`](../../CONTRIBUTING.md), in three new sections: "Development setup", "Run the shell hook locally", and "Add a bypass test case". Before this change, CONTRIBUTING.md covered YAML rules and a four-line local check, but not the hook, the plugin, the coverage matrix, or the privileged SSRF tests.

## 7. Adoption dashboard specification

1. Goal: one public page that shows four numbers, refreshed daily, at zero cost.
2. npm weekly downloads: `GET https://api.npmjs.org/downloads/point/last-week/linkvet`, field `downloads`.
3. GitHub stars: `GET https://api.github.com/repos/jhrzic/linkvet`, field `stargazers_count`.
4. Open issues: `GET https://api.github.com/search/issues?q=repo:jhrzic/linkvet+type:issue+state:open`, field `total_count`. Do not use `open_issues_count` from the repo endpoint; it counts open pull requests too.
5. Last release date: `GET https://api.github.com/repos/jhrzic/linkvet/releases?per_page=1`, field `[0].published_at`. Do not use `/releases/latest`; it skips pre-releases, and every LinkVet release so far is a pre-release.
6. Runner: a scheduled GitHub Actions workflow (daily cron) using the built-in `GITHUB_TOKEN` with `contents: write` only. Free for public repositories.
7. Storage: append one JSON line per day to `metrics/adoption.jsonl` on a dedicated `metrics` branch, so `main` history stays clean.
8. Page: a static HTML page on the existing GitHub Pages site that fetches the raw JSONL and draws four tiles plus a 90-day sparkline. No analytics, no cookies, no third-party scripts.
9. Each tile shows the value, the date it was fetched, and the source URL.
10. If a fetch fails, write `null` for that field with the error text. Never carry the previous value forward as if it were new.
11. Out of scope: paid services, user tracking, and any metric not listed above.
12. Building it touches `.github/workflows/` and `site/`, so it is a separate PR that needs John's approval.
