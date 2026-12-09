# Nested Border Radius Rule (Concentric Arcs)

This document establishes the mandatory geometric rule for all nested containers, floating menus, cards, and pills across **Face Gallery**.

---

## 1. The Core Geometric Rule

Whenever an element with rounded corners contains another element with rounded corners, the radii must be **mathematically concentric**:

$$R_{\text{outer}} = R_{\text{inner}} + \text{Padding}$$

$$R_{\text{inner}} = \max(0, R_{\text{outer}} - \text{Padding})$$

Where:
- **$R_{\text{outer}}$**: Corner radius of the outer parent container.
- **$R_{\text{inner}}$**: Corner radius of the nested child element.
- **$\text{Padding}$**: Physical distance (padding, inset, or border thickness) between the outer edge and the child edge.

---

## 2. Why Concentric Radii Matter

When $R_{\text{inner}} = R_{\text{outer}}$ inside a padded container, the inner corner bends inward too early, creating an uneven crescent gap at the corners. When $R_{\text{inner}} = R_{\text{outer}} - \text{Padding}$, both arcs share the exact same center of curvature and maintain a uniform margin all the way around the corner.

---

## 3. Face Gallery Concentric Recipes

| Component Pair | $R_{\text{outer}}$ | Inset / Padding ($P$) | Required $R_{\text{inner}}$ |
|---|---|---|---|
| **Bottom Dock (`floatingNavDock` → `dockIconPill`)** | `29px` (`height: 58`) | `11px` (`(58 - 36) / 2`) | **`18px`** (`height: 36`, `radii.pill`) |
| **Manage Menu (`manageMenuPanel` → `overflowMenuItem`)** | `18px` (`radii.lg`) | `6px` (`padding: 6`) | **`12px`** (`18 - 6 = 12`) |
| **Dialog Card (`Dialog` → `Button`)** | `18px` (`radii.lg`) | `20px` (`spacing.xl`) | `radii.pill` (capsule) |
| **Album Cover (`albumCoverContainer`)** | `18px` (`radii.lg`) | `0px` (flush) | `18px` (`overflow: 'hidden'`) |
| **Search Pill (`chatComposerPill` → `composerSubmitBtn`)** | `24px` (`height: 48`) | `8px` (`(48 - 32) / 2`) | **`16px`** (`height: 32`, `borderRadius: 16`) |
