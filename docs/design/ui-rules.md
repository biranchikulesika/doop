# UI Rules & Visual Design System

This document describes the design tokens, visual components, surface hierarchies, and UI styling standards for **Face Gallery**.

---

## 1. Design Tokens & Color Palette

Face Gallery uses a strictly controlled two-tier token system in [`app/src/theme/tokens.ts`](../../app/src/theme/tokens.ts) and [`app/src/theme/tokens.css`](../../app/src/theme/tokens.css) (documented in [`colors.md`](../../colors.md)):

- **8 Foundational Primitives**: `#000000` (OLED black), `#0F0F11` (surface), `#18181B` (muted/inset), `#27272A` (border), `#FAFAFA` (primary text & monochrome accent), `#A1A1AA` (muted text), `#FF453A` (danger).
- **Zero hardcoded HEX, RGB, or HSL values** in screens or UI components.

---

## 2. Component Guidelines

1. **Primitives First**: Compose `AppText`, `AppIcon`, `Button`, `IconButton`, `Surface`, `Divider`, `Badge`, `BottomSheet`, `Dialog`, `Input`, `LoadingIndicator`, and `Toast` from [`app/src/ui/`](../../app/src/ui/index.ts).
2. **Buttons**:
   - **Primary Action**: Solid `colors.accent` (`#FAFAFA`) pill with `colors.onAccent` (`#000000`) semibold label.
   - **Secondary / Ghost**: `colors.overlaySubtle` with `1px` `colors.border`, or transparent ghost.
   - **Destructive**: `colors.dangerSubtle` with `colors.danger` border and text.
3. **Cards & Surfaces**:
   - Crisp `1px` hairline borders (`colors.border`) on `colors.surface` (`#0F0F11`), `radii.lg` (`18px`).
4. **Empty States**:
   - If optional sections (such as Favorites row or Suggestions) have no data, **return `null`** instead of rendering empty placeholder boxes.

---

## 3. Solid Color Only Rule

Face Gallery follows a **clean, flat, solid-color & frosted-glass visual identity**:

- **No Gradients**: Never use linear gradients, radial gradients, conic gradients, mesh gradients, gradient text, or gradient buttons.
- **No Colored Glows**: Never apply colored `shadowColor` glows around active tabs or buttons.
- **Visual Hierarchy**: Create depth through OLED black vs. `#0F0F11` surface contrast, `1px` hairlines, spacing, and typography.

---

## 4. Nested Border Radius Rule (Concentric Arcs)

All nested containers, floating menus, and dock pills must follow the concentric radius formula:

$$R_{\text{inner}} = \max(0, R_{\text{outer}} - \text{Padding})$$

See [nested-borders.md](nested-borders.md) for exact calculations and component recipes.

---

## 5. Icon System (Solar Icons)

All UI icons in [`app/src/components/Icons.tsx`](../../app/src/components/Icons.tsx) follow **Solar Icons** (`linear` and `bold` variants):

| Style | Use for | Do not use for |
|---|---|---|
| `linear` (`filled={false}`) | Default navigation, search, secondary actions, metadata, utility controls | Active/selected dock pills |
| `bold` (`filled={true}`) | Active bottom navbar icon pills, favorited star indicators, strong emphasis | Dense metadata or inactive chrome |

Rules:
- Icons inherit semantic `tone` props (`primary`, `muted`, `accent`, `danger`, `onAccent`, `onLight`) via `AppIcon` / `colors.*`.
- Default linear stroke width is `1.6` for consistent visual weight.
- Interactive icon-only controls must always provide `accessibilityLabel`.

## Borderless Cards & Menus Rule

- **No structural borders on cards or menus**: Album cards, person cards, hero avatars, suggestion lists, modal cards, and floating menu popups must use `borderWidth: 0` and rely on surface elevation (`colors.surface`, `colors.surfaceGlassHeavy`) against `colors.bg` (`#010102`) for separation.
- Borders are reserved strictly for active selection indicators (e.g., `2.5px` accent ring on selected items) and radio/input focus rings.
