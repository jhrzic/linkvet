# Integrating NVIDIA SkillSpector and SkillEvaluator with LinkVet

LinkVet and NVIDIA's agent-skill tools solve complementary layers of the same
supply-chain problem:

- **LinkVet** inspects untrusted *external targets* (GitHub repos, npm/PyPI
  packages, URLs, install commands) before an agent clones, installs, or runs
  them. It reads public metadata and never executes target code.
- **SkillSpector** inspects *agent skills and MCP manifests* (`SKILL.md`,
  scripts, dependencies, tool metadata) before installation using static
  patterns, AST/taint analysis, YARA, live OSV.dev lookups (`SC4`), dependency
  redirection (`SC10`), MCP least privilege (`LP1–LP4`), tool poisoning
  (`TP1–TP4`), and optional LLM semantic triage.
- **SkillEvaluator** validates and benchmarks *agent skills* across three tiers:
  Tier 1 (deterministic structure, SkillSpector security, PII, license, script
  linting, harness compatibility), Tier 2 (embedding similarity deduplication),
  and Tier 3 (sandboxed A/B live agent evaluation measuring correctness,
  effectiveness, and token lift).

## CI workflow

`.github/workflows/skill-security.yml` runs both tools in keyless static mode
against `plugins/linkvet/skills/` whenever bundled skills or workflow config
change:

1. `skillspector scan plugins/linkvet/skills/ --recursive --no-llm --format sarif --output reports/skillspector.sarif --report json=reports/skillspector.json --report markdown=reports/skillspector.md`
   writes JSON, Markdown, and SARIF reports, appends the Markdown report to the
   job summary, and uploads SARIF to GitHub Code Scanning. CI installs
   SkillSpector 2.14.0 and SkillEvaluator 1.5.0 from hash-locked requirement
   files.
2. `skillevaluator validate plugins/linkvet/skills/ --tiers 1 --no-llm --policy examples/skill-security-config.yaml`
   runs deterministic schema, security, PII, license, quality, and lint checks.

To run locally:

```bash
# Static SkillSpector scan (no LLM key required)
skillspector scan plugins/linkvet/skills/ --recursive --no-llm \
  --format sarif --output reports/skillspector.sarif \
  --report json=reports/skillspector.json \
  --report markdown=reports/skillspector.md

# SkillSpector as an MCP server for pre-install checks inside coding agents
skillspector mcp

# Keyless SkillEvaluator Tier 1 check
skillevaluator validate plugins/linkvet/skills/ --tiers 1 --no-llm --policy examples/skill-security-config.yaml
```

## Baselines and suppressions

Copy `.skillspector-baseline.example.yaml` to a trusted location outside the
scanned skill directory before passing `--baseline` (SkillSpector) or
`--skillspector-baseline` (SkillEvaluator). Prefer narrow `id` / `path` /
`message` rules with an explicit `reason`. Fingerprints bind to exact file
content and scanner version and only match static-only (`--no-llm`) runs.

## Notes on static-only mode

- `--no-llm` avoids sending skill files to an LLM provider, but SkillSpector's
  `SC4` check can still query `api.osv.dev` for recognized dependency names and
  versions unless an offline snapshot is configured via
  `SKILLSPECTOR_OSV_DB_PATH`. The default GitHub Actions job is therefore
  networked CI, not an offline scan.
- Static scans do not execute target code and can produce false positives on
  security prose (for example, a skill describing `curl | bash` as an attack
  pattern). LinkVet's own `plugins/linkvet/skills/inspect/SKILL.md` avoids raw
  shell-pipe examples for this reason.
- Tier 2 (deduplication) requires an embeddings provider, and Tier 3 (live A/B
  evaluation) requires Docker and a model provider; neither runs in the default
  keyless CI workflow.
