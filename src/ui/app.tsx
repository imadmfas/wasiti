import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { listenForBack } from '../platform/native';
import { settings } from '../storage/settings';
import { CanvasScreen } from './screens/canvas-screen';
import { GalleryScreen } from './screens/gallery-screen';
import { DiagnosticsScreen } from './screens/diagnostics-screen';

type Route = { screen: 'gallery' } | { screen: 'diagnostics' } | { screen: 'canvas'; artId: string };

function currentRoute(): Route {
  if (location.hash === '#/diagnostics') return { screen: 'diagnostics' };
  const art = /^#\/art\/([A-Za-z0-9]+)$/.exec(location.hash);
  return art ? { screen: 'canvas', artId: art[1]! } : { screen: 'gallery' };
}

/** After an unexpected close the app returns to the canvas that was open. */
function restoreSession(): void {
  const open = settings.value.openArtId;
  if (open && (location.hash === '' || location.hash === '#' || location.hash === '#/')) location.hash = `#/art/${open}`;
}

export function App(): JSX.Element {
  const [route, setRoute] = useState<Route>(() => {
    restoreSession();
    return currentRoute();
  });
  const theme = settings.value.theme;

  useEffect(() => {
    const onHash = (): void => setRoute(currentRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => listenForBack(), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const color = theme === 'dark' ? '#16171b' : '#d5d7db';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  }, [theme]);

  if (route.screen === 'diagnostics') return <DiagnosticsScreen />;
  if (route.screen === 'canvas') return <CanvasScreen artId={route.artId} />;
  return <GalleryScreen />;
}
