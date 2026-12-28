# Data model, schema version 2

`src/core/schema.ts` is the definition (Zod). A city is a **bundle** of three documents, stored apart so that each can change alone:

| Document | Folder | Holds |
| --- | --- | --- |
| `NetworkDoc` | `data/networks/` | Lines, stations, services, times, transfers, sources, coverage |
| `GeometryDoc` | `data/geometry/` | Track shapes by `line\|from\|to` (from < to), as precision-5 polylines. `*\|from\|to` is shared by all lines there |
| `LayoutDoc` | `data/layouts/` | Diagram nodes, edges with bends, pinned labels |

`data/catalog.json` is a generated index for the city list. `data/catalog/` holds the reviewed inputs.

## NetworkDoc

- **Names**: `local` is the name on the signs. Other keys are language codes (`en`, `ru`, `zh-Hans`). `latin` is a transliteration.
- **Line**: `ref` (public code), `names`, `mode`, `status`, `color`, `style`, `headwaySec`. `night` and `heritage` lines are drawn on request. `kind` holds the operator's own word where the mode alone would mislead, such as “Stadtbahn”. `colorAssigned` marks a colour chosen here because the source has none.
- **Station**: `names`, `altNames`, `coord` as `[longitude, latitude]`, `status`, `opened`, `wheelchair` (`yes`, `limited`, `no`, `unknown`), `entrances`, `interchangeSec`. `platforms` lists stopping places with their number where the source has one. Stations with the same `group` are one place to a rider, such as a tram stop outside a metro station, and are found, drawn and changed at together. `coordBasis: "estimated"` marks an unconfirmed position.
- **Service**: one direction of one stopping pattern. A two-way line has at least two services. A branch is another service. A loop starts and ends at the same station. A stop served in one direction only appears in one of the two services. `timetable` holds departures from the first stop on a typical weekday, Saturday and Sunday, in local time, written as gaps: `300,10x6,8` is 5:00, then every 10 minutes six times, then 8 minutes later. A service without it has no published departures. `minor` marks patterns with few trips a day, such as a first train that starts halfway, and the part of a depot run or diversion that stays on the line. The planner uses them, the diagram and the lists of termini do not. `timetable.pace` says how much quicker or slower a pattern runs than the line's average.
- **Segment**: `seconds` between consecutive calls, with `basis` and `source`. If one direction is missing, the other is used.
- **Transfer**: a walk between two stations, `in-station` or `street`, with `evidence` (`mapped`, `inferred`, `manual`).
- **Source**: title, link, licence and retrieval date. `source` fields elsewhere refer to its `id`.
- **Coverage**: `status` (`validated`, `checked`, `partial`, `unverified`), the checks behind it, and known gaps. [VALIDATION.md](VALIDATION.md) defines them.

## LayoutDoc

A node may stand for several stations that form one interchange. An edge lists the lines drawn side by side and its bends in `points`. `manual` edges keep their bends when a station moves. `pinned` nodes and labels survive "Arrange automatically" when you choose to keep them. `origin` is `generated` or `refined`.

## Changing the schema

Version 1 is the format of Nox Metro. `migrate()` reads it, so a Nox Metro export can be imported here.

Add optional fields freely. For a breaking change, raise `SCHEMA_VERSION`, add a step to `migrate()`, and rebuild `data/`. Files with a newer version are refused with a clear message.

## Compact files

Files in `data/networks/` and API answers are packed by `src/core/pack.ts`. Running times are one string per line. The stops of a service are positions in the station list (`"12,13,14"`), or a piece of another service (`"@3:4:9"`: calls 4 to 8 of the fourth service). `unpackNetwork` turns them back. The editor's JSON export and import use the readable form.
