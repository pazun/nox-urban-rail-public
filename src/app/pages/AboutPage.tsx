import { useEffect } from 'react';
import { Link } from 'wouter';
import { PageBar } from './PageBar.tsx';

export function AboutPage() {
  useEffect(() => { document.title = 'About | Nox Urban Rail'; }, []);
  return (
    <div className="page"><PageBar /><main className="wrap prose">
      <div className="brand-panel"><img src="/brand/nox-transit-banner.png" width="930" height="290" alt="Nox Transit" /></div>
      <h1>About Nox Urban Rail</h1>
      <p className="flag">This public source preview includes a reduced dataset. It omits operator feeds, production audit notes and networks with unresolved redistribution terms. It is for development, not live navigation.</p>
      <p className="lede">Nox Urban Rail draws the metros, trams, light rail, suburban trains and monorails of a city in one diagram and plans journeys across all of them. It belongs to Nox Transit. It is an independent project and is not run by any transport operator.</p>
      <h2>What is included</h2>
      <p>Rail lines that people use to get around one city or metropolitan area, and that run now.</p>
      <ul>
        <li><strong>Metro</strong>: its own track without level crossings or street traffic, and frequent trains all day.</li>
        <li><strong>Light rail</strong>: partly on its own track and partly in the street, such as a German Stadtbahn or a premetro.</li>
        <li><strong>Tram</strong>: mostly in the street, including small networks.</li>
        <li><strong>Suburban rail</strong>: city trains on main-line track, such as an S-Bahn or the RER, up to 75 km from the centre.</li>
        <li><strong>Monorails and people movers</strong> that are open to everyone, not the ones behind airport security or inside a park.</li>
      </ul>
      <p>Buses, long-distance and regional trains, freight, funiculars, museum railways and pure sightseeing rides are left out. Heritage trams that run through a city, and lines that run only at night, are in the data. They stay hidden until you turn them on.</p>
      <h2>How routes are worked out</h2>
      <p>The planner follows the real stopping pattern of each service, so it knows about branches, circular lines, one-way loops, stops served in one direction only and trains that skip stations. Where the operator publishes a timetable under open terms, departures and running times come from it, for a typical weekday, Saturday or Sunday. Everywhere else times are estimated from the length of the track and the usual frequency, and are marked with a “~” or the word “about”. Public holidays, closures and delays are not known.</p>
      <h2>The diagrams</h2>
      <p>Each diagram is computed from the real geography and drawn on a grid of 45-degree angles. Metro lines are the heaviest, trams the lightest, and suburban rail is drawn hollow, so the kinds can be told apart without colour. An editor can move stations and lines by hand afterwards. None is copied from an operator's official map.</p>
      <h2>Where the data comes from</h2>
      <ul>
        <li><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>, ODbL 1.0: lines, stops, platforms, track and most accessibility information. </li>
        <li><a href="https://www.wikidata.org" target="_blank" rel="noopener noreferrer">Wikidata</a>, CC0: operators, opening dates and names in other languages.</li>
        <li><a href="https://www.geonames.org" target="_blank" rel="noopener noreferrer">GeoNames</a>, CC BY 4.0: cities, their size and time zone.</li>
        <li>Wikipedia's lists of metro, tram and light rail, monorail and suburban systems, CC BY-SA 4.0: used only to check which systems are missing here.</li>
        <li>Operators' GTFS feeds, most of them found through the <a href="https://mobilitydatabase.org" target="_blank" rel="noopener noreferrer">Mobility Database</a>: departures, running times and an independent check of stops and lines. Each network lists its feed, licence and date under “Sources and licences”.</li>
        <li>Street map: <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> with OpenMapTiles.</li>
      </ul>
      <p>The bundled rail database is derived from OpenStreetMap under ODbL 1.0. GeoNames city metadata remains CC BY 4.0 and Wikidata structured data remains CC0. Keep each attribution and source licence when reusing the data.</p>
      <p>The <Link href="/coverage">coverage page</Link> shows what is checked, what is missing and how old each network is. <Link href="/coverage/updates">Coverage &amp; updates</Link> records the latest audit, corrections and remaining documented gaps.</p>
    </main></div>
  );
}
