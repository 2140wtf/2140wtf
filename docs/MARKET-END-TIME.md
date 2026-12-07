# Market end-time rule (inclusive UTC day)

**Status:** mandatory for every market-creation surface in 2140.wtf and bao.markets.

## The rule

When a market's close is specified as a **calendar day**, that day is
**inclusive** and the market closes at the **last second of that day in UTC**:

```
"ends 14 December 2026"  ->  2026-12-14T23:59:59Z
"ends 31 December 2026"  ->  2026-12-31T23:59:59Z   (the last minute of the year)
```

The wire always carries **one exact Unix timestamp** (`end` tag on kind 38000,
`end_date` in the API). There is no inclusive/exclusive flag and no viewer-local
interpretation: every client closes the market at the same instant.

An explicitly chosen time (for example `18:00 UTC`) is a different input. It is
an exact instant and is **not** expanded to end of day.

## Why UTC, not the viewer's timezone

A market is global. “End of 31 December” is a different instant in UTC, Berlin
and Los Angeles. Anchoring the rule to UTC makes the close deterministic and
displayable everywhere. The UI must show the UTC instant so the creator knows
exactly what they are publishing.

## Single source of truth

| Surface | Code |
|---|---|
| 2140.wtf client rule + formatting | `src/lib/marketEnd.ts` |
| 2140.wtf creation dialog | `src/components/CreateBaoMarketDialog.tsx` |
| Kind-38000 wire spec | `NIP.md` § Kind 38000 (`end` tag) |
| bao.markets host API/GUI | `packages/api` + `packages/markets` (see host docs) |

Do not compute “end of day” inline. Call the shared helper; that is what keeps
the dialog, the cards, the docs and the API from drifting apart.

## Examples

| Input | Stored `end` (Unix seconds) | Shown as |
|---|---|---|
| 2026-12-14 (day) | `1797292799` | Dec 14, 2026, 23:59:59 UTC |
| 2026-12-31 (day) | `1798761599` | Dec 31, 2026, 23:59:59 UTC |
| 2026-12-14 18:00 UTC (exact) | `1797261600` | Dec 14, 2026, 18:00 UTC |

A market with no end time stores `0` / omits `end` and displays **No end date**.
A past timestamp is **Ended**, never “Ending”.

## Relationship to NIP-52 calendar events

Do not confuse this with all-day calendar events (kind 31922). NIP-52 defines
its date-only `end` as **exclusive**, so the calendar UI converts an inclusive
picked day to `picked + 1 day`. Markets do not use NIP-52: they store an exact
timestamp, and this rule is applied once, at creation.

## Tests that lock the rule

- `src/lib/marketEnd.test.ts` — leap day, invalid dates, 23:59:59 UTC, labels.
- `src/components/CreateBaoMarketDialog.test.tsx` — publishes the exact
  end-of-day timestamp; refuses past days; shows the rule before publishing.
