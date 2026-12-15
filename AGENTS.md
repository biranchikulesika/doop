# AGENTS.md — Agent & Developer Operating Manual

This file is the single source of truth for AI agents and developers working on **doop** (`face-gallery`). Every rule outlined below must be strictly adhered to without exception.

---

## 1. Branch Management & Git Workflow

### Release Branch Policy (`main`)

- **`main` is the protected release branch.**
- AI agents must never check out, commit to, rebase onto, merge into, or push directly to `main` during daily feature development.
- **Releases via PR**: Only when the repository owner gives **explicit instruction** to release to `main`, the agent will verify that all local CI and build checks pass (see Section 4), open a PR from `develop` targeting `main`, and execute the squash merge (e.g., using `gh pr create` and `gh pr merge --squash`). If any check fails, stop and inform the owner.

### Post-Release Merge & `develop` Recreation Workflow

- After a successful PR and squash merge into `main`, GitHub PR pruning deletes the remote `develop` head.
- The agent must immediately perform the following sequence:
  1. Switch to `main`:
     ```bash
     git checkout main
     ```
  2. Pull to update the local `main` branch:
     ```bash
     git pull origin main
     ```
  3. Delete the old local `develop` branch (if it exists):
     ```bash
     git branch -D develop
     ```
  4. Create and checkout a fresh `develop` branch from the updated `main`:
     ```bash
     git checkout -b develop
     ```
  5. Push the new `develop` branch to origin:
     ```bash
     git push -u origin develop
     ```
  - This guarantees that after every release, `develop` is re-created cleanly, starting 1:1 in sync with `main`.

### Develop Branch Policy

- **`develop` is the base development branch.**
- **Never make direct commits or edits on `develop`.**
- All development, refactoring, bugfixes, and documentation updates must happen on an isolated feature branch off `develop`.

### Single Active Branch Rule

- **Rule of One:** At any point in time, there must **never be more than 1 active branch off `develop`**.
- Before beginning any task:
  1. Check the existing branch list (`git branch`).
  2. If an active feature/working branch already exists (other than `develop` and `main`), **switch to and continue working on that branch**.
  3. If no working branch exists (only `develop` and `main` exist), create a new branch from `develop`:
     ```bash
     git checkout develop
     git checkout -b <type>/<short-description>
     ```
     _(e.g., `feat/one-ui-name-screen`, `fix/db-clustering-pace`, `docs/update-agents-md`)_

### Commit & Merge Authorization Workflow

- Keep working on the active feature branch.
- **Do NOT commit or push changes unless explicitly instructed by the repository owner.**
- **Do NOT merge into `develop` until explicitly instructed by the repository owner.**
- **Mandatory Pre-Flight CI Gate**: Before pushing any code, merging into `develop` or `main`, or opening a PR, always execute the full local CI & build check (Section 4). If any check fails, stop immediately, do not push/merge/open PR, inform the user with actionable leads, and await guidance.
- When and only when the repository owner gives explicit instruction to merge (e.g., via PR or squash merge) and all local CI checks pass:
  1. Squash merge the active branch into `develop`.
  2. Immediately prune (delete) the feature branch locally (and remotely if tracking) so that only `develop` (with new changes) and `main` (untouched) remain.
  3. Verify that the repository is clean and ready for the next task.

---

## 2. Project Architecture & Layer Boundaries

- **Presentation / UI (`app/App.tsx`, `app/src/components/`, `app/src/ui/`)**:
  - React Native UI + Web preview (`react-native-web`).
  - Use theme tokens from `app/src/theme/tokens.ts` and `app/src/theme/tokens.css` (and follow `DESIGN.md` / `colors.md`). Avoid hardcoded colors or ad-hoc spacing when tokens exist.
- **On-Device ML & Index (`app/src/ml/`, `app/src/index/galleryIndex.ts`)**:
  - SCRFD detection (`scrfd.ts`), MobileFaceNet alignment & embeddings (`recognize.ts`), ONNX Runtime inference (`ort.ts` / `ort.web.ts`), and average-linkage cosine clustering (`cluster.ts`).
  - Embeddings must remain L2-normalized (`normalize`) since `cosineDistance` computes `1 - dot(a, b)`.
- **Native Bridge & Android Persistence (`app/src/native/gallery.ts`, `gallery.web.ts`, `app/android/app/src/main/java/com/app/gallery/`)**:
  - `GalleryModule.kt` and `GalleryDb.kt` own MediaStore sync, SQLite persistence (`media`, `faces`, `face_embeddings`, `persons`, `person_faces`, `analysis_jobs`), and native clustering (`clusterFromDb`).
  - Keep `gallery.web.ts` and `ort.web.ts` compatible for browser preview (`localhost:3000`).
- **Python Golden Reference (`ml/golden/`)**:
  - `make_golden.py`, `scrfd_golden.json` — golden reference fixtures for verifying TypeScript ONNX port parity (`npm run test:port`).

---

## 3. Environment & Security Rules

- Never commit secrets, keystores with production credentials, `.env` files, or local scratch artifacts.
- Keep `reports/` out of version control (never commit or push generated report files).

---

## 4. Development Commands & Verification

All app commands run from `app/` (and Android Gradle commands from `app/android/`):

- **Web Dev Server (localhost)**: `cd app && npx vite` (serves on `http://localhost:3000/`)
- **Typecheck**: `cd app && npx tsc --noEmit`
- **Linting**: `cd app && npm run lint`
- **Automated Tests**: `cd app && npm test -- --watchAll=false`
- **Web Production Build**: `cd app && npx vite build`
- **Android Release Install (on connected ADB phone)**: `cd app/android && ./gradlew installRelease`

### Verification Mandate

Always run typecheck and tests after code edits before declaring a task complete:

```bash
cd app && npx tsc --noEmit && npm test -- --watchAll=false
```

### Production-Grade Pre-Push, Merge & PR Local CI Gate (MANDATORY)

Before pushing any code, merging any branch, or opening a PR, the agent must run all local CI checks:

```bash
cd app && npx tsc --noEmit
cd app && npm run lint
cd app && npm test -- --watchAll=false
cd app && npx vite build
```

If Android native code (`app/android/`) was modified, also verify the Android build:

```bash
cd app/android && ./gradlew assembleRelease
```

- **Failure Protocol (Stop Immediately)**:
  - If **ANY** error, test failure, type error, or build failure occurs during these checks:
    1. **IMMEDIATELY STOP**. Do NOT push code, do NOT merge branches, and do NOT open a PR.
    2. Inform the repository owner immediately with the exact failure details and root-cause leads.
    3. Ask the repository owner how they wish to proceed.
- **Success Protocol**:
  - If and only if all checks complete cleanly, proceed with the authorized push, merge, or PR.

### Uncompromising CI Rigor & Root-Cause Remediation Rule (CRITICAL)

- **Fix the code, never weaken the gate**:
  - Never water down, weaken, disable, or bypass CI gates, test suites, linter rules, or type checks to make a failing build "pass".
  - Fix underlying code, configuration, or dependency issues at the root cause.

---

## 5. Reports (CRITICAL)

- Whenever the repository owner asks for a report (e.g., code audits, architectural reviews, or investigation reports), write an `.md` file inside `reports/` (`reports/<yyyy-mm-dd-HH-mm-ss>-<short-description>.md`) instead of dumping the full report body into chat.
- Provide a concise overview and clickable file link in chat.
- Never commit or push `reports/`.

---

## 6. Dev Server (`localhost`) Rules (CRITICAL)

- **"start localhost" / "run dev server"**: Start Vite in `app/` (`cd app && npx vite`) so it serves on `http://localhost:3000/`.
- **Process Protection**: Never kill or restart a running background Vite dev server during normal development tasks unless explicitly instructed by the repository owner or required to free locks/ports for a production build check.

---

## 7. Concurrent User Changes & Non-Destructive Git Policy (CRITICAL)

- **Never revert, overwrite, or discard user working changes.**
- If uncommitted edits or modified files exist that you did not make, treat them as intentional user changes.
- **Strictly forbidden actions**:
  - Never run `git checkout -- <file>`, `git restore <file>`, `git reset`, `git clean`, or any command to discard/revert uncommitted modifications unless explicitly instructed by the user.
- Always preserve and respect all user modifications and work alongside them seamlessly.

---

## 8. AGENTS.md Protection Rule (CRITICAL)

- **Never edit, update, or modify `AGENTS.md` unless explicitly instructed by the repository owner.**
- This file is the single source of truth for agent behavior. If you believe a rule is outdated, missing, or incorrect, ask the repository owner first before making any changes.

---

## 9. Commit, Push & PR Authorization Rule (CRITICAL)

- **Never commit, push changes, merge branches, or open PRs unless explicitly instructed by the repository owner.**
- **Mandatory Pre-Action CI Gate**: Even when explicitly instructed to commit/push/merge/open a PR, run the local CI checks (Section 4) first and halt on any failure.
- **No Auto-Authoring / No Co-author Trailers**:
  - Never append `Co-Authored-By:`, `Co-authored-by:`, `Signed-off-by:`, or any equivalent author/bot attribution trailer to commit messages or code comments.
  - The commit author is always the repository owner (Biranchi Kulesika).

---

## 10. Source Code Investigation Rules

- **Source code is the source of truth**: Comments, docstrings, naming, and docs are not authoritative evidence of runtime behaviour and may be outdated or incorrect.
- **Verify implementations directly**: Read and trace the actual implementation, database operations, validation rules, and side effects rather than assuming a function behaves as its comment describes.
- **Report discrepancies**: If comments contradict the implementation, report the discrepancy; when modifying code, update or remove inaccurate comments.

---

## 11. No Legacy / No Migration Rule (CRITICAL)

- This app is in active development with **no production users and no data that must be preserved**.
- **Do NOT write legacy fallbacks, backwards-compatibility shims, dual-read/dual-write paths, or data/schema migration code.**
- Replace old behavior directly and cleanly; wipe and rebuild local/device dev state when schemas or storage formats change.

---

## 12. Samsung Gallery Reference Rule (REA)

- Whenever the repository owner asks to copy, match, or replicate any UI/UX, behavior, or feature from Samsung Gallery, **use the REA (Reverse Engineer Anything) tool (`morluto/rea`) to reverse-engineer `com.sec.android.gallery3d` first** rather than guessing.
- Keep all pulled APKs, REA clones, and reverse-engineering scratch files outside the repository.
- Never copy proprietary Samsung code, binaries, or assets into `doop`; write clean, original implementations informed by the analyzed behavior and structure.
