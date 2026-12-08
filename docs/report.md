# Report schema

Schema version **2**. Version 1 had the score only. Version 2 adds `conclusion` and `coverage`. `verdict` and `verdictLabel` are the same three score bands as version 1.

| Field | Values | What it answers |
| --- | --- | --- |
| `verdict` | `legit`, `suspicious`, `high` | Where the score sits: 0–24, 25–59, 60–100 |
| `verdictLabel` | `Legit`, `Suspicious`, `BS` | The same band, for older JSON readers |
| `conclusion` | `pass`, `caution`, `block`, `inconclusive` | What to tell a person |
| `risk` | 0–100 | The raw score. It is not a coverage status |
| `exitCode` | 0 or 1 | 1 only when `verdict` is `high`. The process exit code still follows `--fail-on` |

`conclusion` is `block` for a high score and `caution` for a suspicious score, including when some checks were skipped. It is `pass` only when the score is in the legit band and coverage is complete. Otherwise it is `inconclusive`.

The summary says "no risk signals found" when nothing fired. It does not say the target "looks legit". When coverage is incomplete, the summary and a note both say so.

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

A URL whose host does not resolve, or whose page fetch fails, is `NONE` and `inconclusive` when no score signal fired. A GitHub tree that is truncated or missing is `PARTIAL` and `inconclusive` on a legit-band score.

Threat-intel lookups with no API key are not a required gap. A configured intel lookup that fails is required.

## Compatibility

- JSON readers that only use `verdict`, `verdictLabel`, `risk`, and `signals` keep working. New fields can be ignored.
- `schemaVersion` is `2` so a strict reader can tell the shapes apart.
- `--fail-on` and the process exit code use `verdict`, not `conclusion`. An inconclusive result can exit 0. Read `conclusion` before treating that as clean.
- `linkvet hook` still denies only when `verdict` is `high`. A failed or incomplete check does not start blocking commands. Allow versus deny is unchanged.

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
    "complete": false,
    "payloadInspection": "NONE",
    "skipped": [
      { "id": "url.fetch", "reason": "Page fetch failed: network down", "required": true }
    ]
  }
}
```

The score verdict is still `legit` because the risk is 0. The conclusion is `inconclusive`, and the text does not call the target legit.
