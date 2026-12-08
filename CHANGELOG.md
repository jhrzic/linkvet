# Changelog

## Unreleased

- `linkvet hook` stays advisory by default. `--mode enforce` (or `LINKVET_HOOK_MODE=enforce`) denies a recognised install or clone when the check fails, times out, or cannot be screened, and denies a malformed payload. `--block` / `LINKVET_HOOK_BLOCK` chooses `high` (default) or `suspicious`. Other commands are allowed in both modes.
- Enforce also denies an install the extractor does not yet return: one after a single pipe, a `(...)` or `$(...)` subshell, and `npm` / `pnpm` / `yarn` options placed before `install` or `add`. Advisory still allows those and warns. `git log --grep clone` is not treated as `git clone`. `git -C dir clone` is.

## 0.1.0-beta.1

v0.1 beta. Not published to npm, and no git tag.

- Benchmark harness in `bench/` with labeled sets retrieved 3 December 2026. Numbers, misses, and limits are in [docs/ACCURACY.md](docs/ACCURACY.md).
- Fewer false positives on real projects: official brand domains, lookalike matching at a name boundary, a lower weight for an ordinary cross-domain redirect, and a loopback sinkhole of a public name no longer scores like localhost.
- Mentions of PowerShell or curl in prose are not treated as an install-script invocation. A lone `.cmd` in a tree is not treated as a crack tool.
- The long-base64 rule does not scan URL page text. A bare `keygen` in a README is not a crack promotion.
- A short scoped name such as `@babel/core` is not compared as a typosquat on the unscoped part.
- Established packages (180 days and at least 8 versions) get a much smaller typosquat weight.
- New package signals: impersonation of a popular name, a vowel-free token, and a small package modified in the last 21 days that still runs install code.
- npm metadata uses the abbreviated packument, and PyPI JSON may be up to 5 MB, so large legitimate projects are scored instead of dropped. If the abbreviated npm document has no publish time, a full document up to 512 KB fills in the time and the maintainers.

## 0.1.0

Not published. The notes below describe the first build, which this beta labels.

- CLI: `npx linkvet <link>`, human output and `--json`, `--fail-on`, `--report`
- Checks for GitHub repositories, URLs, npm, and PyPI, plus public YouTube and TikTok oEmbed metadata
- MCP server `linkvet mcp` with the `check_link` tool
- `linkvet hook` for a Claude Code PreToolUse gate
- Community YAML rules in `rules/`
- Optional VirusTotal, Google Web Risk, and URLScan lookups when keys are set
- Optional LLM summary when `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is set
- The target is never cloned, installed, or executed
