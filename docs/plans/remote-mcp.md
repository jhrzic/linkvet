# Plan: remote MCP server

Status: proposal, no code. Written 11 December 2026.

## Why

Anthropic's connector directory lists remote MCP servers as Community listings without Verified status. The Claude Code plugin cannot be listed without it, because it ships a command hook and a local MCP server. A remote server gives LinkVet a directory listing and a no-install way to try it.

A remote listing is advisory only. It can answer "is this link safe?" when an assistant asks. It cannot block an install the way the hook does. The README and the listing text must say so.

## Tools

The local server has one tool, `check_link`, and no annotations today. The remote server starts with the same one tool, plus a version tool that reports which rules and version are running. Every tool is read-only and declares it.

| Tool | Input | Output | Annotations |
| --- | --- | --- | --- |
| `check_link` | `link`: a URL, GitHub repo, npm or PyPI package, or install command (max 2,048 characters) | The same report as the CLI `--json` | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: true` |
| `about` | none | Version, rules count, supported target types, limits | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` |

`openWorldHint` is true for `check_link` because it reads public registries and the target host.

Not in the first version: `--report` evidence packets (they write files), batch checks, and anything that takes a credential. The local `check_link` should get the same annotations in the same change, so the two stay identical.

## Reuse

`createMcpServer()` in `src/mcp.ts` already builds the server from a `Deps` object. The remote server swaps the stdio transport for Streamable HTTP and passes hosted `Deps`. The check engine does not change. Hosted code lives in a separate entry point (`src/remote.ts`, or a small package) that is not imported by the CLI, hook or plugin bundle.

## Hosting

Decision: Fly.io. One Fly Machine, scaled to zero with `auto_stop` and `auto_start`, behind the linkvet.xyz domain on a subdomain such as `mcp.linkvet.xyz`. Billing is usage-based. Nothing is deployed until John approves the release.

- The server is stateless apart from a small in-memory cache. Node 22, one machine is enough to start.
- Netlify Functions were considered, since the site is already there. They suit short requests, but a GitHub check can take several seconds and makes many calls. A Fly Machine avoids that timeout and lets the pinned-fetch SSRF code run as it does locally.
- Streamable HTTP, stateless mode, JSON responses. No sessions, no stored user data.
- Outbound calls use the existing `src/ssrf.ts` and `src/pinned-fetch.ts` path. The machine also gets an egress rule that blocks private and metadata ranges, so a bug in the code cannot reach them.
- Secrets: one server-side GitHub token, to raise the API rate limit. No intel or model keys in the first version, so no URL is sent to a third party on a caller's behalf.

## Rate limits and abuse controls

- Per-IP limit at the edge, for example 30 checks per minute and 500 per day. A global ceiling stops one burst from using the whole GitHub token budget.
- A short result cache (about 10 minutes, keyed by normalised target) so repeats cost nothing upstream. The existing cache has a four-hour TTL for registry data. The hosted cache uses the shorter one and holds only public data.
- A hard 20-second deadline per check, a concurrency cap per instance, and a request body limit of 8 KB.
- The target is the only user input. It goes through the existing parser and SSRF checks. Private, loopback and link-local hosts are refused before any fetch, as in the CLI.
- Because a hosted checker fetches whatever it is given, treat it as a possible scanning proxy: no redirects to non-public hosts, no custom headers or methods, and the response contains a report, never the raw body.
- Logs hold the time, the status and the target type. Not the full target and not the caller's IP beyond the edge's short retention. The privacy page must be updated before launch to say what the hosted server receives, because the hosted server, unlike the CLI, does see the links people check.
- Kill switch: an environment variable that turns the server off without a deploy.

## Directory requirements to check before submission

- Every tool carries `readOnlyHint: true`.
- Privacy policy at https://linkvet.xyz/privacy/ (PR #90), updated for the hosted server.
- Domain verification TXT record, already in place.
- A listing description that says it is advisory.
- Authentication: none in the first version. If the directory requires OAuth for remote servers, that is a separate decision for John.

## What stays in the private repo

Anything that is not the stateless link check stays private, including its data and its deploy configuration. The public repo gets the check engine, the MCP wiring, the annotations and this plan. The hosted entry point may be public if it holds no operational secrets or limits tuned against abuse. The deploy configuration, production limits and any account data stay private. The open-core boundary in the project rules decides the rest case by case.

## Work breakdown

1. Annotations on the local `check_link`, and a test that every registered tool has `readOnlyHint: true`.
2. Remote entry point with Streamable HTTP and the `about` tool, tested offline through `Deps`.
3. Limits, cache, deadline and kill switch, with tests for each.
4. Fly Machine config (`auto_stop` / `auto_start`) and an egress rule. No deploy until John approves the release.
5. Privacy page update, README and site text, then the directory submission.

Estimate: two to four days of work, mostly steps 3 and 4.

## Open questions for John

- Whether the directory needs OAuth for a keyless server.
- Whether the hosted server may use a project GitHub token.
