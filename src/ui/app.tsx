import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { settings } from '../storage/settings';
import { CanvasScreen } from './screens/canvas-screen';
import { DiagnosticsScreen } from './screens/diagnostics-screen';

type Route = 'canvas' | 'diagnostics';

const currentRoute = (): Route => (location.hash === '#/diagnostics' ? 'diagnostics' : 'canvas');

export function App(): JSX.Element {
  const [route, setRoute] = useState<Route>(currentRoute);
  const theme = settings.value.theme;

  useEffect(() => {
    const onHash = (): void => setRoute(currentRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const color = theme === 'dark' ? '#16171b' : '#d5d7db';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  }, [theme]);

  return route === 'diagnostics' ? <DiagnosticsScreen /> : <CanvasScreen />;
}
