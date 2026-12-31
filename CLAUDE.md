# CLAUDE.md

Guidance for Claude Code (and other coding agents) working in this repository.

## What this is

LinkVet is a TypeScript CLI, library, and MCP server that checks a link (GitHub repo, URL, npm/PyPI package, install command, or social video) and returns a legit / suspicious / BS verdict with evidence. It never clones, installs, or executes the target. Node 20+, ESM (`"type": "module"`, imports end in `.js`).

## Commands

```bash
npm ci
npm run lint        # eslint
npm run typecheck   # tsc --noEmit
npm test            # vitest, no external network (SSRF tests use local sockets); runs every YAML rule's examples
npm run build       # tsc -> dist/
node dist/cli.js --help
```

CI (`.github/workflows/ci.yml`) runs lint, test, build, `--help`, `rules`, and the site build on Node 20 and 22.

`test/ssrf.test.ts` "pinned public connections" adds addresses to `lo` with `ip addr add`. It needs root network privileges and fails in sandboxes without them; CI on GitHub runs it fine.

## Layout

- `src/cli.ts`: entry point. With no subcommand it checks the link given; subcommands are `mcp`, `hook`, and `rules`.
- `src/engine.ts`: `checkLink()` parses the target, dispatches to `src/checks/*`, applies rules, intel, and scoring.
- `src/checks/`: `github.ts`, `url.ts`, `npm.ts`, `pypi.ts`, `social.ts`.
- `src/score.ts`, `src/types.ts`, `src/report.ts`, `src/format.ts`: scoring, report schema, `--report` packet, terminal output.
- `src/hook.ts` + `src/shell.ts`: Claude Code `PreToolUse` and Cursor `beforeShellExecution` shell hooks, plus the shell-command target extractor.
- `src/manifest.ts`: reads local `package.json`, npm lockfiles and pip requirements files for package-manager installs. It returns the lookalike names to check, the names from other registries, and the files it could not read; `runHook()` passes the first to `checkLink()`. It makes no request itself.
- `src/ssrf.ts`, `src/pinned-fetch.ts`, `src/http.ts`: public-host checks and pinned outbound connections. Private, loopback, and link-local hosts must be refused before any fetch.
- `rules/*.yaml`: community pattern rules (see CONTRIBUTING.md). Numeric or named evidence stays in code.
- `bench/` and `docs/ACCURACY.md`: labeled benchmark sets and measured accuracy.

## Current work

- Next steps and their tasks: `docs/plans/engineering-after-beta2.md`. Order and state: `docs/launch/LAUNCH-ROADMAP.md`.
- A silent pass is the worst hook bug. New command shapes go in `test/coverage-rows.ts` first, and a shape that fetches or runs code and that the hook ignores needs a `gap` reason there (`GAP_BUDGET` stops the number of gaps from growing) and a line in `docs/claude-integration/SECURITY-LIMITATIONS.md`.
- A new name or lockfile signal must be tried on real public projects before merging. Unit tests did not show the false warnings on `preact`, `commondir` and `@pinojs/redact`; real lockfiles did.
- Never tag, publish to npm, or submit to a directory or registry without John's approval.

## Conventions

- The product name comes from `brand.json`; do not hardcode it under `src/`.
- Tests are offline. Inject network through `Deps` (`src/deps.ts`) rather than fetching.
- User-facing text is plain English, short sentences, no hype. A low score is a heuristic, never a guarantee.
- Add a line under `## Unreleased` in `CHANGELOG.md` for behavior changes.
- Exit codes are part of the contract: 0 below threshold, 1 at/above, 2 usage/rules error, 3 not found, 4 network/upstream failure.
- After a change under `src/`, run `npm run build:plugin` and commit `plugins/linkvet/server/` if it changed. CI fails when the two differ.
- PRs are reviewed by the cubic-dev-ai bot; answer or resolve its inline threads before merging.
