# Editor guide

The editor is at `/admin`. It needs an account. The word “station” below also covers tram stops.

## Create an account

```bash
npm run admin:create
```

The command asks for a user name and password. Nothing is written to a file in the repository. For servers without a terminal, set `NOX_ADMIN_USER` and `NOX_ADMIN_PASSWORD` for the first start only.

## Make a new city

1. Choose **New network**, enter the city, country code, address and approximate coordinates, and create it.
2. In **Lines**, type a code such as `M1`, pick a colour and press **Add**.
3. Choose **Add station** (S) and click on the diagram. Type the name on the right.
4. Choose **Connect** (C) and click the stations in riding order. Both directions are created. Clicking from a middle station starts a branch.
5. Set the real positions: open **Side by side** and drag stations on the street map, or type coordinates.
6. Select a piece of track to enter minutes and a source. Without them the time stays an estimate.
7. Check **Checks**, try a route in **Passenger preview**, then press **Publish**.

Drafts save themselves. Visitors see nothing until you publish.

## Shape the diagram

- Drag a station to move it; it snaps to the grid and to the lines of its neighbours. Hold Alt to move freely.
- Shift and drag selects several stations. Arrow keys nudge them. With several selected you can align them on one level or one above the other, or treat them as one place.
- Select a piece of track for bends: automatic, straight, or your own square handles. Alt and click removes a handle.
- Drag a name to pin it.
- **Network, Arrange automatically** draws the diagram again. You can keep what you placed by hand.
- Undo and redo: Cmd or Ctrl with Z, and with Shift.

## Lines and stops with special rules

- A line has a type (metro, tram and so on), an operator, and can be night only or heritage.
- A **service** is one direction of one stopping pattern. Use another service for a branch, a short working or an express, and leave a stop out of one direction if trams only call there on the way back.
- **One place with** joins a tram stop and a metro station that riders treat as one. **Links** adds a walk between two places with its time.
- **Platforms** holds the number and position of each stopping place.

## Archive and duplicate

The network list offers **Duplicate**, which starts a private copy, and **Archive**, which hides a network from visitors and can be undone.

## Import

**CSV**: one row per stop in riding order. `samples/network.csv` is a working example. Columns are recognised by name and can be mapped by hand.

| Column | |
| --- | --- |
| `line`, `station`, `lat`, `lon` | Required |
| `name_en`, `line_name`, `color`, `mode`, `station_id` | Optional descriptions |
| `order` | Sort key, if rows are not in riding order |
| `service` | Name of a branch or stopping pattern |
| `minutes` | Time to the next stop |
| `oneway` | `yes` for one direction only |
| `wheelchair` | `yes`, `limited` or `no` |

**GTFS**: choose the zip file, then the routes. Stops are merged into stations. Running times and departures come from the busiest ordinary week in the file. The file is read in your browser and not uploaded.

**OpenStreetMap**: enter the position of the city, copy the query the form writes for you, run it on [Overpass Turbo](https://overpass-turbo.eu) and choose the exported JSON. Your browser converts it. Night, heritage and planned routes are recognised.

**JSON**: a file exported here or in Nox Metro, including drafts from another installation.

Each import shows a preview and lists problems before anything is created.

## Publish, compare, restore

**Publish** lists the differences from the live version. Networks with errors cannot be published. **History** shows how an earlier version differs from your draft and can restore it as a new draft.

## Export

**Network** offers JSON (network, geometry and layout), SVG and PNG. The SVG contains its font. Keep the attribution when you share exports: see [data/LICENSE.md](../data/LICENSE.md).
