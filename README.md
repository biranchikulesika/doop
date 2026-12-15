<div align="center">

<img src="site/logo.png" alt="Doop logo" width="84" />

# Doop

**Your photos. Private, organized, and searchable on your phone.**

[Website](https://doop.kulesika.in) · [ML Demo Notebook](doop.ipynb) · [Architecture](docs/ML_ARCHITECTURE_GUIDE.md) · [Roadmap](FUTURE_PLANS.md)

</div>

---

Doop is an offline-first photo gallery for Android. Every scan, face group, and search index stays on your device. Nothing is uploaded, and no account is required.

## What Doop Does

- **Groups People Automatically**: Finds faces, recognizes who is who, and lets you name, merge, or split people with one tap.
- **Reads Expressions**: Spots smiles, laughter, and expressions so you can find your best portraits fast.
- **Knows Pets, Objects & Scenes**: Tags dogs, cats, food, nature, documents, and everyday items right on your phone.
- **Searches Text in Photos**: Extracts text from screenshots, receipts, and notes using on-device OCR.
- **Organizes Events & Duplicates**: Groups trips and moments by time, and flags near-identical shots to save space.
- **Respects Your Battery**: Runs AI work quietly in the background and pauses automatically when you scroll or when your phone gets warm.

---

## Codebase at a Glance

```text
face-gallery/
├── app/                        # React Native app, Android native code, and Vite web preview
│   ├── App.tsx                 # Main gallery interface and indexing flow
│   ├── src/
│   │   ├── components/         # Gallery grid, media viewer, and shared UI
│   │   ├── ui/                 # Screens and views
│   │   ├── theme/              # Colors, spacing, and typography tokens
│   │   ├── ml/                 # On-device ONNX inference and clustering
│   │   ├── index/              # Gallery indexing coordinator
│   │   ├── native/             # Android bridge and web fallbacks
│   │   └── updater/            # Signed in-app update checker
│   ├── android/                # Kotlin native layer (MediaStore, SQLite, OCR, dHash, clustering)
│   │   └── app/src/main/assets/models/  # Bundled ONNX models
│   └── __tests__/              # Automated tests
├── ml/golden/                  # Reference ONNX models and fixtures to verify inference parity
├── site/                       # Landing page, privacy policy, and terms for doop.kulesika.in
├── scripts/                    # Release manifest generator and signer
├── docs/                       # Architecture, design rules, and release guides
├── doop.ipynb                  # Interactive Jupyter demo of the ML pipeline
└── demo_photos/                # Optional folder for your own demo images (ignored by Git)
```

---

## Getting Started

Run all app commands from `app/`:

```bash
cd app
npm install

# Run on Android (connected phone or emulator)
npm run android

# Run web preview in browser (http://localhost:3000)
npx vite
```

### Verify Your Changes

```bash
cd app
npx tsc --noEmit                # TypeScript check
npm run lint                    # ESLint
npm test -- --watchAll=false    # Unit tests
npx vite build                  # Web production build
```

### Try the ML Demo

Open [doop.ipynb](doop.ipynb) in Jupyter or VS Code to see face detection, alignment, cosine-distance grouping, and labelling step by step. It works out of the box with bundled sample images, or you can drop your own photos into `demo_photos/`.

---

## More Docs

- [app/README.md](app/README.md): App internals and on-device model details
- [docs/ML_ARCHITECTURE_GUIDE.md](docs/ML_ARCHITECTURE_GUIDE.md): Inference pipeline, SQLite schema, and job queue
- [FUTURE_PLANS.md](FUTURE_PLANS.md): What is built and what is next
- [CONTRIBUTING.md](CONTRIBUTING.md): How to contribute
