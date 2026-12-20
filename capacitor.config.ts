import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.drimad.mirsam',
  appName: 'مِرسَم',
  webDir: 'dist',
  // Matches the app's dark surround so nothing flashes white while it loads.
  backgroundColor: '#16171b',
  android: {
    // A drawing app has no use for the browser's own pinch zoom.
    zoomEnabled: false,
  },
};

export default config;
