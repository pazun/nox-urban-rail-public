# Public-release candidate: scope and remaining checks

This local snapshot is a candidate for a separate public repository, not a replacement for the private working repository or live service. It excludes the original Git history, production deployment automation, logs, local databases, development screenshots, operator feed metadata, the production external audit ledger and unresolved datasets. No publication or remote changes have been made.

The automated selection admits only networks with exactly these three documented source identities and links: OSM (ODbL 1.0), GeoNames (CC BY 4.0), and Wikidata (CC0 1.0). It excludes inherited Metro records, other sources (including operator feeds and reference-list records), any externally reviewed ledger entry, timetable data, published/manual timings, non-OSM record-level source IDs, and notices that indicate possible operator-timetable-assisted names. This is a conservative provenance screen, not a legal warranty or line-by-line source verification.

238 of 697 production network bundles passed the selection, representing 52 countries/territories and 8,225 open station records. 433 were withheld for non-allowlisted source sets; 16 for possible timetable-assisted names; 10 for external audit ledger entries. These are release-scope counts, not a count of infringement or prohibited data. The 459 withheld networks need individual source/provenance review, especially operator feed terms and compatibility with ODbL. The original full production project and all data remain privately available.

The snapshot retains the passenger planner, map, network editor, API, local container, generic import code and release-specific audit. Its coverage statistics are rebuilt from the included data. Its production refresh pipeline and regression tests for excluded data are not distributed. The public audit does not claim external manual checks. The existing live coverage page is linked separately.

Before publication:
- Confirm rights and intent to license the code under the existing MIT licence and distribute original logos/icons (or reserve brand rights separately).
- Keep `data/LICENSE.md` and per-network notices. Review additional sources individually before adding data, including whether the original source permits redistribution of derived data and compatibility with ODbL.
- Import own appropriately licensed CSV, GTFS, JSON or OSM data using the editor. Import locally first; never commit feeds or user-specific database records. For production import automation, consult the private project. Do not run this preview on the production server/database.
- Run `npm run check`, `npm run e2e`, the public-data gate, and a proper secret scanner. Create a **new** empty repository only after the owner approves. Enable secret scanning/push protection and use a GitHub no-reply identity if committing. Review asset/trademark policy and source licences again when publication scope changes.

There is no representation that all 697 networks are cleared, or that every field was independently verified.
