# Apple Design (HIG) Audit — doop (`face-gallery`)

**Date:** 2026-12-10 16:33:26 IST  
**Scope:** `app/App.tsx`, `app/src/theme/tokens.ts`, `app/src/theme/tokens.css`, `app/src/components/PhotoViewer.tsx`, `app/src/components/ZoomablePhotoGrid.tsx`, `app/src/components/SharedTransition.tsx`

---

## 1. Strengths (What Already Feels Apple-Grade)

1. **Content-First Canvas & 60-30-10 Restraint**
   - Tinted dark canvas (`#0B0D12`), elevated surface (`#141821`), and single accent (`#4F8FF7`) keep photos as the hero without competing chrome.
   - Zero hardcoded hex/rgb values in components; all colors route through `tokens.ts` / `tokens.css`.
2. **Fluid Navigation & Spatial Continuity**
   - Card-to-detail morphing (`SharedTransition.tsx`) preserves spatial context between People/Album grids and detail views, with exact reverse morph on Back.
   - PhotoViewer supports pinch-to-zoom, double-tap zoom, swipe-to-dismiss, and swipe-up metadata sheet.
3. **Typography & Hierarchy**
   - Clear scale (`display: 34`, `xl: 22`, `lg: 17`, `base: 15`, `md: 14`, `sm: 12`, `xs: 11`) with tight tracking on large titles (`-0.6`).
4. **Haptic-Like Micro-Motion**
   - Fast `ease-out` entrances (`250ms`), 20% faster exits (`160ms–200ms`), and `prefers-reduced-motion` support (`100ms` fade).

---

## 2. Gaps vs. Apple Human Interface Guidelines (HIG)

### A. Touch Targets & Hit Areas
- **44pt Minimum Target:** Several secondary icon buttons (e.g., `nameScreenClearButton` at `22×22`, `nameScreenBackButton` at `38×38`) rely on `hitSlop` rather than native `44×44` minimum layout bounds. While `hitSlop` helps on native, on web (`react-native-web`) `hitSlop` does not always expand pointer targets consistently.
- **Recommendation:** Ensure all interactive icon buttons have at least `minWidth: 44, minHeight: 44` (or `44×44` wrapper) on web & native.

### B. Typography & Dynamic Type / Readability
- **Caption Contrast:** `textMuted` (`#949FB2`) on `surface` (`#141821`) has good contrast (~6.5:1), but `11px` (`xs`) labels (scrubber year pills, video duration badges) are below Apple's `12px`–`13px` (`Caption 1`) floor for comfortable reading on high-DPI mobile screens.
- **Recommendation:** Bump `xs` from `11` to `12` or reserve `11` strictly for non-essential metadata.

### C. Modal & Sheet Affordances
- **Drag Indicator / Grabber:** `PhotoViewer` metadata panel and `settingsSheet` lack a subtle centered grabber pill (`36×5px`, `rgba(218, 226, 240, 0.28)`) at the top edge to signal swipe-to-dismiss affordance.
- **Person / Album Detail Header:** Uses a custom top bar; adding subtle `backdropFilter: blur(20px)` on web / translucent surface on scroll would match iOS Photos' floating chrome.

### D. Press Feedback Consistency
- `usePressScale()` (`0.97` scale) was created in `MicroAnimations.tsx` but is not yet wired into `Button.tsx`, `IconButton.tsx`, or `PersonGridCard` / `Album` cards.
- **Recommendation:** Wire `usePressScale()` into `Button.tsx` and `IconButton.tsx` so every button shares identical tactile press feedback.

### E. Safe Area & Keyboard Ergonomics
- The Name add/edit screen (`App.tsx`) now uses a top-weighted One UI layout with `Cancel | Save` above the keyboard, which works well. Adding a subtle `borderTop` or `surface` elevation on the `Cancel | Save` pill when focused would further separate it from the canvas.

---

## 3. Priority Action List
1. **High:** Wire `usePressScale()` into `app/src/ui/Button.tsx` and `app/src/ui/IconButton.tsx`.
2. **Medium:** Enforce `44×44` minimum touch targets on `nameScreenBackButton` and `settingsSheetClose`.
3. **Low:** Add a `36×5` grabber pill to `PhotoViewer` metadata panel and `settingsSheet`.
