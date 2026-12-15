# Contributing to Doop

Thank you for your interest in contributing to **Doop**!

## Branching & Pull Requests

- **`main`** is the protected release branch. Do not target `main` directly.
- **`develop`** is the integration branch. Fork the repository, create a feature branch off `develop` (e.g. `feat/short-name` or `fix/short-name`), and open your Pull Request targeting **`develop`**.
- Never commit secrets, `.env` files, upload keystores (`*.jks`, `*.keystore`), or `keystore.properties`.

## Local Setup

### App (`app/`)
```bash
cd app
npm install
npx vite          # Web preview at http://localhost:3000/
```

For Android builds (requires Android SDK & JDK 17):
```bash
cd app/android
./gradlew assembleDebug
```

### Required Checks Before Opening a PR

Run these commands from `app/` and ensure all pass:
```bash
npx tsc --noEmit
npm run lint
npm test -- --watchAll=false
npx vite build
```

If you modified Android native code (`app/android/`), also verify:
```bash
cd app/android && ./gradlew compileReleaseKotlin
```

## Design & Architecture Guidelines

- Reuse theme tokens from `app/src/theme/tokens.ts` (`DESIGN.md`, `colors.md`) rather than hardcoding colors.
- Keep `app/src/native/gallery.web.ts` and `app/src/ml/ort.web.ts` compatible with the Vite web preview.
- Keep all media and ML processing strictly on-device.
