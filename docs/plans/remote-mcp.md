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

## Hosting contract

What the public package promises about any hosted deployment. The hosting vendor, machine and cost settings, and how the server is deployed, are kept in a private repository.

- Streamable HTTP, stateless mode, JSON responses. No sessions and no stored user data.
- Outbound calls use the existing `src/ssrf.ts` and `src/pinned-fetch.ts` path. Private, loopback, link-local and metadata addresses are refused before any fetch. A deployment adds a second, network-level destination check; the public plan claims only the code-level check.
- No intel or model keys in the first version, so no checked link is sent to a third party on a caller's behalf.
- If a server-side GitHub token is used, it is read-only and limited to public repositories, and the hosted check refuses any repository the API reports as `private` before reading files.

## Data handling contract

- The target is the only user input. It goes through the existing parser and SSRF checks.
- The response is a report, never the raw body of a fetched page. Redirects to non-public hosts are refused.
- Results may be cached briefly. A cache never returns one caller's input (URL userinfo, query tokens, install-command text) to another caller; URLs with userinfo are refused.
- Logs hold the time, the status and the target type, not the full target. The privacy page says what the hosted server receives before launch.
- The deployment has rate limits, a per-check deadline and a way to turn it off without a deploy. Their values are not public.

## Directory requirements to check before submission

- Every tool carries `readOnlyHint: true`.
- Privacy policy at https://linkvet.xyz/privacy/ (PR #90), updated for the hosted server. This depends on linkvet.xyz serving HTTPS; confirm the URL loads over HTTPS before submission.
- Domain verification TXT record, already in place.
- A listing description that says it is advisory.
- Authentication: none in the first version. If the directory requires OAuth for remote servers, that is a separate decision for John.

## What stays in the private repo

Anything that is not the stateless link check stays private, including its data and its deploy configuration. The public repo gets the check engine, the MCP wiring, the annotations and this plan. The hosted entry point may be public if it holds no operational secrets or limits tuned against abuse. The deploy configuration, production limits and any account data stay private. The open-core boundary in the project rules decides the rest case by case.

## Work breakdown

1. Annotations on the local `check_link`, and a test that every registered tool has `readOnlyHint: true`.
2. Remote entry point with Streamable HTTP and the `about` tool, tested offline through `Deps`.
3. Cache, deadline and data-handling rules above, with tests for each. Production limit values live in the private repository.
4. Deployment configuration and the network-level egress check (private repository). No deploy until John approves the release.
5. Privacy page update, README and site text, then the directory submission.

Estimate: two to four days of work, mostly steps 3 and 4.

## Open questions for John

- Whether the directory needs OAuth for a keyless server.
- Whether the hosted server may use a project GitHub token.
