# Coverage & updates

The local preview shows an inventory of the bundled network data only. It does not contain or claim the full live atlas audit, manual correction history, operator feeds or third-party reference-list evidence. The [live page](https://rail.noxtransit.com/coverage/updates) shows production coverage separately.

Regenerate local counts with `npm run data:audit` (world audit JSON, frozen baseline and compact updates data), then `npm run data:coverage` and `npm run data:validate`. The included audit ledger is empty: all bundled cities receive automated structural checks, none receive the external verification labels. No private production commit URLs are used.
