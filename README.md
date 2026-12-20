# Mirsam (مِرسَم)

Arabic-first digital painting app. Offline-capable PWA, TypeScript + Vite + Preact, WebGL2 with a Canvas 2D fallback.
See `PLAN.md` (Arabic) for architecture, decisions and phases.

```
npm install
npm run dev      # development server
npm test         # unit tests
npm run build    # type-check and production build into dist/
```

Append `?renderer=2d` to the URL to force the Canvas 2D fallback.
