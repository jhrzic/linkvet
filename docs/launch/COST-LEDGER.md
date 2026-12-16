# Cost ledger

Every cost of building and launching LinkVet, in one table. Rules:

- Record only real amounts from a receipt, invoice, or billing page. If a cost exists but the amount is not known yet, write `TBD — not yet incurred` (for future costs) or `TBD — amount not recorded` (for costs already paid but not yet looked up).
- No new paid service or spend without John's approval. Add the row when the approval is given, then fill in the amount when the receipt arrives.
- Amounts in USD unless the receipt says otherwise; keep the original currency in Notes.

Last updated: 9 December 2026.

| Date | Item | Vendor | Amount | Recurring | Approved by | Source / receipt | Notes |
|---|---|---|---|---|---|---|---|
| 2026-12-03 | GitHub repository, Actions CI, GitHub Pages | GitHub | $0 | n/a | n/a | Public repository on the free plan | Actions minutes are free for public repositories. |
| 2026-12-09 | npm package `linkvet` | npm, Inc. | $0 | n/a | n/a | Public packages are free | Trusted Publishing (OIDC) is also free. |
| TBD | `linkvet.xyz` domain registration | TBD — registrar not recorded | TBD — amount not recorded | Yearly renewal (assumed; confirm at registrar) | John | TBD — add the registrar receipt | Domain reported as registered; registration date, registrar, and price not yet recorded here. |
| n/a | OpenSSF Scorecard, CodeQL, Dependabot | GitHub / OpenSSF | $0 | n/a | n/a | Free for public repositories | |
| TBD | Product Hunt launch | Product Hunt | TBD — not yet incurred | n/a | Not approved | n/a | Launching is free. Do not buy promoted placements without approval. |
| TBD | Demo recording tools (asciinema, agg) | Open source | $0 | n/a | n/a | Free, open-source licenses | |

## Template row

Copy this row, fill every column, and keep the table in date order.

| Date | Item | Vendor | Amount | Recurring | Approved by | Source / receipt | Notes |
|---|---|---|---|---|---|---|---|
| YYYY-MM-DD | What was bought | Who was paid | $0.00 or TBD — not yet incurred | No / Monthly / Yearly, next renewal date | John, with the date approved | Link or file name of the receipt | Anything a later reader needs |

## Totals

Recorded so far: **$0**, plus the domain, whose amount is not recorded yet. Update this line whenever a row gets a real amount.
