# Accessibility (a11y) Standards

This document establishes accessibility standards conforming to **WCAG 2.1 AA** across **Face Gallery**.

---

## 1. Core Accessibility Standards

1. **Touch Target Sizing**: All interactive buttons, dock items, and icon controls must have a minimum touch target of **44×44px** (`hitTargets.min`, expanded via `hitSlop` where visual icons are smaller).
2. **Color Contrast**:
   - `colors.textPrimary` (`#FAFAFA`) on `colors.bg` (`#000000`) exceeds **20:1** (WCAG AAA).
   - `colors.textMuted` (`#A1A1AA`) on `colors.bg` (`#000000`) exceeds **8.1:1** (WCAG AAA).
   - `colors.onAccent` (`#000000`) on `colors.accent` (`#FAFAFA`) exceeds **20:1** (WCAG AAA).
3. **Accessible Labels & Roles**: Every icon-only button (`Pictures`, `People`, `Albums`, `Search`, `Manage`, `Back`, `Close`, `Favorite`, `Share`, `Delete`) must set `accessibilityRole` and `accessibilityLabel` (plus `accessibilityState` for selected/expanded toggles).
4. **Keyboard Focus**: Interactive web controls must display a visible `2px` focus ring (`colors.accent`), while text inputs inside rounded pill containers suppress inner rectangular outlines (`outline: none`) so the pill itself remains clean.
