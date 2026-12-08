# Report schema

Schema version **2**. Version 1 already contained the score and report fields. Version 2 adds `conclusion` and `coverage`. `verdict` and `verdictLabel` are the same three score bands as version 1.

| Field | Values | What it answers |
| --- | --- | --- |
| `verdict` | `legit`, `suspicious`, `high` | Where the score sits: 0–24, 25–59, 60–100 |
| `verdictLabel` | `Legit`, `Suspicious`, `BS` | The same band, for older JSON readers |
| `conclusion` | `pass`, `caution`, `block`, `inconclusive` | What to tell a person |
| `risk` | 0–100 | The raw score. It is not a coverage status |
| `exitCode` | 0 or 1 | 1 only when `verdict` is `high`. This field ignores `--fail-on`. The process exit code follows `--fail-on` |

`conclusion` is `block` for a high score and `caution` for a suspicious score, including when some checks were skipped. It is `pass` only when the score is in the legit band and coverage is complete. Otherwise it is `inconclusive`.

The summary says "no risk signals found" when nothing fired. It does not say the target "looks legit". When coverage is incomplete, the deterministic summary says so. A caution or block result may still use an LLM sentence; the coverage note is appended so the gap stays in the summary. An inconclusive result keeps the deterministic summary and does not call the model.

## Coverage

`coverage.schema` is `linkvet.coverage.v1`.

| Field | Meaning |
| --- | --- |
| `checkedAt` | When this coverage record was built. The same instant as the report `checkedAt` |
| `attempted` | Check ids the scan planned to run |
| `completed` | Check ids that finished, including a negative result such as "not registered" |
| `skipped` | `{ id, reason, required }`. `required: true` blocks a clean pass. `required: false` is an optional gap, such as stargazers with no `GITHUB_TOKEN` |
| `payloadInspection` | `NONE`, `METADATA_ONLY`, `PARTIAL`, or `INSPECTED` |
| `complete` | True only when every required check finished and `payloadInspection` is `INSPECTED` |

Package checks record `METADATA_ONLY` and skip `npm.tarball` or `pypi.artifact`. The registry metadata can still produce a high score. A quiet package is `inconclusive`, not `pass`, because the tarball or wheel was not read.

A URL whose host does not resolve, or whose page fetch fails, is `NONE` and `inconclusive` when no score signal fired. A truncated GitHub tree is `PARTIAL`. A missing tree where no file or README body was read is `METADATA_ONLY`. Either one is `inconclusive` on a legit-band score. A page cut off at the fetch cap is `PARTIAL`.

Threat-intel lookups with no API key are not a required gap. A configured intel lookup that fails is required.

## Compatibility

- JSON readers that only use `verdict`, `verdictLabel`, `risk`, and `signals` keep working. New fields can be ignored.
- `schemaVersion` is `2` so a strict reader can tell the shapes apart.
- The default `--fail-on high` uses `verdict`, not `conclusion`. An inconclusive result exits 0. `--fail-on inconclusive` exits 1 unless `conclusion` is `pass`. The JSON `exitCode` field stays 0 for a legit-band score either way. Read `conclusion` before treating a zero exit as clean.
- `linkvet hook` still denies only when `verdict` is `high`. It does not read `--fail-on`. A failed or incomplete check does not start blocking commands. Allow versus deny is unchanged.

## Example, every request failed

```json
{
  "schemaVersion": 2,
  "verdict": "legit",
  "verdictLabel": "Legit",
  "conclusion": "inconclusive",
  "risk": 0,
  "summary": "totally-unknown-site.example.com: no risk signals found (0/100), but the check is inconclusive because coverage was incomplete. This is a heuristic, not a guarantee.",
  "coverage": {
    "schema": "linkvet.coverage.v1",
    "checkedAt": "2026-06-01T00:00:00.000Z",
    "attempted": ["url.dns", "url.fetch", "url.rdap", "url.static", "url.tls"],
    "completed": ["url.dns", "url.static"],
    "complete": false,
    "payloadInspection": "NONE",
    "skipped": [
      { "id": "url.fetch", "reason": "Page fetch failed: network down", "required": true },
      { "id": "url.rdap", "reason": "RDAP lookup failed for example.com: network down", "required": true },
      { "id": "url.tls", "reason": "TLS was not inspected because the page fetch failed.", "required": true }
    ]
  }
}
```

The score verdict is still `legit` because the risk is 0. The conclusion is `inconclusive`, and the text does not call the target legit.
