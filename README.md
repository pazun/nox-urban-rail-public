# Nox Urban Rail — public source preview

**[Live atlas: rail.noxtransit.com](https://rail.noxtransit.com)** · [Live coverage & updates](https://rail.noxtransit.com/coverage/updates)

A worldwide urban rail atlas and journey planner. Metro, trams, light rail, suburban trains and monorails of a city are drawn in one diagram, and routes run across them. This public-source candidate provides the passenger and editor code with **238 selected network bundles, 52 countries/territories and 8,225 open station records**, not the full production collection.

The included data is screened by recorded source licences; timetables, mixed-source networks and production audit evidence are withheld until separately reviewed. Journey times in this snapshot are estimates. See [release scope](PUBLIC-RELEASE.md), [data licences](data/LICENSE.md), and [local coverage](docs/COVERAGE.md).

## Start locally

Use Node 22.13 or newer.

```sh
npm ci
npm run build
npm start
```

Open http://localhost:8897. First start creates a local SQLite database in `var/`. Create an editor account with `npm run admin:create`; use a strong separate password. For interactive development, run `npm run dev` and open http://localhost:5283.

## Features

- Geographic and schematic maps, city search, accessibility filters, station details and journey planning
- Estimated journey timings, mobile layout, dark theme and keyboard navigation
- Coverage and updates route based on the actual bundled data
- Authenticated local editor, importing CSV, GTFS, JSON and OSM, drawing and validating networks
- Local backup, restore and a container configuration. Do not connect preview instances to a production database.

## Checks and docs

```sh
npm run check
npx playwright install chromium
npm run e2e
npm run data:audit
npm run data:coverage
```

See [Editor](docs/EDITOR.md), [architecture](docs/ARCHITECTURE.md), [data model](docs/DATA-MODEL.md), [coverage updates](docs/COVERAGE-UPDATES.md), [deployment](docs/DEPLOYMENT.md) and [contributing](CONTRIBUTING.md). The original full production data refresh pipeline is deliberately not included.

## Licences

Application code: [MIT](LICENSE). Data: [OpenStreetMap ODbL 1.0, GeoNames CC BY 4.0, Wikidata CC0](data/LICENSE.md). Street basemap: OpenFreeMap/OpenMapTiles/OSM with attribution. Fonts: Sofia Sans and Sofia Sans Semi Condensed (SIL Open Font License 1.1; bundled via npm). Original Nox Transit branding is not a third-party transport operator logo; code licensing does not imply permission to impersonate Nox Transit or any operator.
