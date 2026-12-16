# Post-launch outreach plan (4 weeks)

Week 1 starts on the Product Hunt launch day, which is not set. Nothing here has been posted. Every post, submission, and message needs John's approval before it goes out. No paid promotion, no bought upvotes, no sockpuppet accounts, and no asking people to upvote: Product Hunt and Hacker News both penalise that, and it would undercut a security tool's credibility.

Ground rules for every channel:

- Lead with the real demo (a blocked typosquat), not with claims.
- Say "heuristic" and link `docs/claude-integration/SECURITY-LIMITATIONS.md` when someone asks what it misses.
- Use only measured numbers. If a number has not been measured, leave it out.
- Answer every comment and issue within 24 hours during weeks 1 and 2.
- Log every post (date, channel, link) at the bottom of this file so week 4 can measure it.

## Week 1. Product Hunt

| Day | Action | Owner | Material |
|---|---|---|---|
| Launch -7 to -1 | Record the new demo GIF and the 5 gallery images. Get a maker profile ready. Choose a launch day (Product Hunt launches reset at 12:01 a.m. Pacific). | John, with Claude | [LAUNCH-ASSETS.md](LAUNCH-ASSETS.md) sections 2 to 4 |
| Launch -1 | Write and save the maker's first comment: why LinkVet exists, what it does and does not catch, how to install, and a direct request for false-positive reports. | John | Section 1 copy |
| Launch day | Post the launch. Share the link once each on the maker's own X, LinkedIn, and GitHub profile README. Reply to every comment. | John | Tagline and description |
| Launch +1 | Add a "Launched on Product Hunt" line to the README only if the launch happened. Record the day's final rank and comment count as published by Product Hunt. | Claude (PR), John (approve) | n/a |
| Launch +2 to +6 | Turn each question from the comments into an issue or a README FAQ line. | Claude | n/a |

## Week 2. Developer communities

| Day | Action | Notes |
|---|---|---|
| Mon | **Show HN** post: "Show HN: LinkVet – screen npm/pip installs before Claude Code runs them". Body: 3 short paragraphs, the demo commands, the limitations link. Post from John's account, weekday morning US Eastern. | One post only. Do not repost if it does not take off. |
| Tue | Claude Code community Discord (if one exists that John is a member of): post in the channel meant for sharing projects, following its rules. | Check the server rules first. Skip any server that forbids self-promotion. |
| Wed | r/ClaudeAI: a text post with the GIF, framed as "I built this and want feedback on false positives". | Read the subreddit rules the same day; skip if self-promotion is not allowed. |
| Thu | Open a "Feedback wanted" GitHub Discussion (or issue) and link it from every post, so feedback lands in one place. | n/a |
| Fri | Send up to 10 personalised messages with the template in [LAUNCH-ASSETS.md](LAUNCH-ASSETS.md) section 5, only to people with a public reason to care (posts about Claude Code hooks or supply-chain security). | No bulk sends, no scraped addresses. |

## Week 3. Content

**Blog post** (on the GitHub Pages site or the maker's own blog), working title "What happens when your coding agent mistypes a package name". Outline:

1. The problem in one example: `crossenv` versus `cross-env`, the 2017 npm incident, and why an agent typing installs makes typos cheaper to exploit.
2. Where LinkVet sits: a Claude Code `PreToolUse` hook that sees the Bash command before it runs.
3. What it checks: registry metadata, typosquat distance, npm security holding versions, repository signals. Nothing downloaded or executed.
4. Modes: advisory, enforce (strict), audit. When to use each.
5. What it does not catch, linked to the coverage matrix and SECURITY-LIMITATIONS.md. This section is the credibility of the post; keep it.
6. Try it: the install line and the demo commands.

**Tweet thread** (6 posts, each under 280 characters, post from John's account):

1. Claude Code runs `npm install` for you. One wrong letter and you install a package npm pulled for malware. I built LinkVet to check the command before it runs. 🧵
2. It's a Claude Code plugin. A PreToolUse hook reads every Bash command, finds npm, pip, git clone and curl | bash targets, and checks them. Nothing is downloaded or executed.
3. Example: `npm install crossenv`. One character from cross-env, and npm replaced it with a security placeholder after a 2017 malware report. LinkVet: BS, 75/100, blocked.
4. The real `lodash` goes straight through. No prompt, no noise. A low score is a heuristic, not a guarantee, and the repo lists what it doesn't catch.
5. Three modes: advisory (default), strict (also blocks what it can't check), audit (log only). Open source, MIT.
6. Install: `/plugin install linkvet --marketplace jhrzic/linkvet`. False positives and bypasses welcome: github.com/jhrzic/linkvet

Before posting post 3, re-run `linkvet "npm install crossenv"` and confirm it still says 75/100.

## Week 4. Follow-up and metrics

| Action | Detail |
|---|---|
| Measure | From the adoption dashboard (or the four API calls in LAUNCH-ASSETS.md section 7 if it is not built yet): npm weekly downloads, GitHub stars, open issues, last release date. Compare with the baseline in [LAUNCH-STATUS.md](LAUNCH-STATUS.md). |
| Attribute | For each post in the log below, note any visible effect (stars that day, comments, issues opened that cite it). Mark attribution "unclear" rather than guess. |
| Follow up | Reply once to anyone who sent feedback, saying what changed because of it. Thank external contributors by name in the CHANGELOG. |
| Fix | Ship the top false positives and questions as a beta release, if John approves a release. |
| Decide | Write a short retro at the end of this file: what worked, what to drop, and whether to repeat any channel at 1.0. |

## Post log

| Date | Channel | Link | Notes |
|---|---|---|---|
| | | | |
