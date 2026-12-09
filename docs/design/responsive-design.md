# Responsive Design Standards

This document establishes responsive layout rules across mobile (Android / iOS) and desktop web preview (`react-native-web` + Vite).

---

## 1. Breakpoints & Grid Columns

- **Pictures Grid**:
  - Wide (`>= 820px`): 6 columns
  - Tablet (`>= 560px`): 5 columns
  - Phone (`< 560px`): 4 columns (or 3 columns in compact views)
- **People Grid**:
  - Wide (`>= 820px`): 5 columns
  - Tablet (`>= 560px`): 4 columns
  - Phone (`< 560px`): 3 columns
- **Partial Rows**: Incomplete date-group rows stay left-aligned at exact tile size — never stretched or filled with empty boxes.

---

## 2. One-Handed Reach & Safe Areas

- **Bottom Floating Dock**: Centered capsule (`maxWidth: 420`) anchored above `bottomInset` (`Math.max(Platform.OS === 'ios' ? 28 : 20, bottomInset + 12)`).
- **Scroll Clearance**: All scrollable lists reserve `paddingBottom` (`>= 110px`) so the last row clears the floating dock cleanly.
- **Top Safe Area**: Stretchy headers, detail top bars, and fullscreen controls respect `useSafeAreaInsets().top`.
