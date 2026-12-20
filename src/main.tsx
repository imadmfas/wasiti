import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { locale } from './i18n';
import { isNative } from './platform/native';
import { initSettings } from './storage/settings';
import { App } from './ui/app';
import './styles.css';

document.documentElement.lang = locale.lang;
document.documentElement.dir = locale.dir;

// Keep the browser from zooming or scrolling the page itself; the canvas handles its own gestures.
document.addEventListener('gesturestart', (e) => e.preventDefault());

void initSettings().then(() => {
  const root = document.getElementById('app');
  if (root) render(<App />, root);
});

// Inside the native shell the files ship with the app; a service worker would only get in the way.
if (import.meta.env.PROD && !isNative) registerSW({ immediate: true });
