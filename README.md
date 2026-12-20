# Wasiti (واسطي)

فنّ عريق بأدوات المستقبل.

Arabic-first digital painting app. Offline-capable PWA, TypeScript + Vite + Preact, WebGL2 with a Canvas 2D fallback.
See `PLAN.md` (Arabic) for architecture, decisions and phases.

```
npm install
npm run dev      # development server
npm test         # unit tests
npm run build    # type-check and production build into dist/
```

Append `?renderer=2d` to the URL to force the Canvas 2D fallback.

## تطبيق أندرويد

المشروع ملفوف بـ Capacitor في مجلد `android`. كل رفع إلى `main` يبني ملف APK تجريبيًّا عبر GitHub Actions (سير العمل «Build Android test APK») ويحفظه مرفقًا بالتشغيل باسم `wasiti-test-apk`.

للبناء محليًّا (يلزم Node 24 وJDK 21 وAndroid SDK 37):

```
npm ci
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

الملف التجريبي موقَّع بمفتاح debug المحفوظ في المستودع (`android/app/debug.keystore`) ليُثبَّت كل إصدار فوق سابقه. هذا المفتاح للتجربة فقط، والنشر في المتجر يحتاج مفتاح توقيع خاصًّا لا يُحفظ في المستودع.
