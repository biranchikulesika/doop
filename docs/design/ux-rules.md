# UX Rules & Interaction Principles

This document establishes interaction patterns, progressive disclosure, recovery paths, and feedback models in **Face Gallery**.

---

## 1. Interaction Principles

1. **Explicit Outcome on Primary Actions**: Every button must state exactly what will happen (`"Save"`, `"Discard"`, `"Delete"`, `"Remove name"`, `"Add name"`).
2. **Never Trap the User**: Every modal, bottom sheet, fullscreen viewer, and detail screen must provide a clear exit path (Back button, Close button, tap-outside backdrop, and Android hardware Back support).
3. **Destructive Confirmation**: Permanent actions (like deleting a photo from the device) must always confirm via `<Dialog>` with `variant="destructive"` before executing.
4. **Progressive Disclosure**: Technical metadata (EXIF, dimensions, location map) lives inside a swipe-up sheet in `PhotoViewer`, keeping the photo canvas uncluttered.
5. **Non-Blocking Background Indexing**: Face scanning runs quietly via `QuietProgressBar` without blocking browsing, viewing, or naming.
