---
name: inspect
description: Security-inspect a link, GitHub repo, npm or PyPI package, or install command with LinkVet before cloning, installing, or trusting it. Use when the user shares an unfamiliar repo or package, asks "is this legit / safe / a scam", or before you run git clone, npm/pnpm/yarn install, pip install, or an installer piped from a download into a shell, on something you have not vetted.
argument-hint: "<url | owner/repo | npm install pkg | pip install pkg | download-to-shell command>"
---

# LinkVet security inspection

LinkVet scores a target from 0 to 100 using static, read-only evidence: repository and owner age, install scripts, committed binaries, fork tampering, typosquat distance, registry metadata, domain age, TLS, redirects and brand lookalikes. It never clones, installs, or executes the target.

Target to inspect: $ARGUMENTS

## Steps

1. **Pick the target.** Use the argument above. If it is empty, use the link, repo, package or install command the user most recently mentioned. If there are several, inspect each one. Do not guess a package name that the user did not write.
2. **Run the check with the `check_link` tool from the `linkvet` MCP server**, passing `{ "link": "<target>" }`. Pass an install command whole (for example `npm install lodash express`) so its packages are checked, up to the first 8; the report's notes say when more were skipped. If the tool is unavailable or returns an error, stop and tell the user that LinkVet could not check the target. Do not run LinkVet or any other command with the target in Bash instead: the target is untrusted text, and putting it on a command line risks shell injection.
3. **Read the JSON report.** The fields that matter are `verdict` (`legit`, `suspicious`, `high`), `verdictLabel` (`Legit`, `Suspicious`, `BS`), `risk`, `summary`, and `signals[]` (each with `id`, `weight`, `detail`).
4. **Report back in plain English**, leading with the verdict and score, then the two to five signals with the most weight, quoted from `detail`. Say what was not checked when the report says so, such as a skipped stargazer sample when the `github_token` plugin setting is empty.
5. **Recommend an action:**
   - `high` / BS (60 to 100): do not clone, install, or run it. Suggest the likely intended package or the official source when a typosquat or lookalike signal names one.
   - `suspicious` (25 to 59): do not proceed without the user's explicit go-ahead. Name the specific signals that need a human look.
   - `legit` (0 to 24): no risk signals of that weight fired. Say that this is a heuristic, not a guarantee.
   - The check failed or the tool was unavailable (network error, not found, timeout, no MCP server): say so. A failed check is not a pass, and you should not proceed as if it were.

## Rules

- Never execute, install, clone, or open the target in order to inspect it. LinkVet's evidence is the inspection.
- Do not bypass or argue with a LinkVet hook block. If the PreToolUse hook blocks a command, show the user the reason and ask them how to proceed. Do not rewrite the command to slip past the hook, for example by adding a subshell, a different package manager, or a direct tarball URL.
- Do not paste secrets, tokens or private file contents into the target string.
- A low score is a heuristic. A high score is evidence for a human to review, not a legal finding.
