# Contributing

Use Node 22.13+, `npm ci`, and `npm run dev` at http://localhost:5283. Run `npm run check` and `npm run e2e` before submitting changes.

- Keep DOM-free logic and tests in `src/core` and `tests/unit`.
- Editor changes use pure functions in `src/core/editor/ops.ts`.
- Include a source URL, licence and retrieval date for data changes. Never guess stations, geometry or timings.
- Current public dataset policy is defined in [PUBLIC-RELEASE.md](PUBLIC-RELEASE.md) and enforced by `scripts/check-public-data.ts`. If a new source needs different terms, obtain documented redistribution clearance and review licence compatibility before changing the gate.
- Keep credentials, feeds, caches, logs, backups and local databases out of Git; never use production data in public tests.
