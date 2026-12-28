import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import './styles.css';
import { Component, lazy, StrictMode, Suspense, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch } from 'wouter';
import { useDark } from './lib/prefs.ts';
import { AboutPage } from './pages/AboutPage.tsx';
import { CityPage } from './pages/CityPage.tsx';
import { CoveragePage } from './pages/CoveragePage.tsx';
import { CoverageUpdatesPage } from './pages/CoverageUpdatesPage.tsx';
import { HomePage } from './pages/HomePage.tsx';

const Admin = lazy(() => import('../editor/Admin.tsx'));
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? <main className="center"><div className="problem" role="alert"><h2>This page stopped working</h2><p>Reload it to continue. Your favourites and drafts are safe.</p><button className="btn primary" onClick={() => location.reload()}>Reload</button></div></main> : this.props.children; }
}
function App() {
  const dark = useDark();
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#262523'); }, [dark]);
  return (
    <Guard><Suspense fallback={<main className="center" aria-busy="true" />}><Switch>
      <Route path="/" component={HomePage} />
      <Route path="/coverage" component={CoveragePage} />
      <Route path="/coverage/updates" component={CoverageUpdatesPage} />
      <Route path="/coverage-updates" component={CoverageUpdatesPage} />
      <Route path="/about" component={AboutPage} />
      <Route path="/admin/*?"><Admin /></Route>
      <Route path="/:id">{(p) => <CityPage key={p.id} id={p.id} />}</Route>
      <Route><main className="center"><div className="problem"><h2>There is no page here</h2><p>Check the address, or start from the list of cities.</p><a className="btn primary" href="/">Choose a city</a></div></main></Route>
    </Switch></Suspense></Guard>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
