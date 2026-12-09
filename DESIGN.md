# Face Gallery Unified Design System Specification (`DESIGN.md`)

> **Primary Source of Truth for Face Gallery UI Architecture, Visual Direction, and Component Design.**  
> Color whitelist & semantic dictionary live in [`colors.md`](colors.md) and are implemented in [`app/src/theme/tokens.ts`](app/src/theme/tokens.ts) + [`app/src/theme/tokens.css`](app/src/theme/tokens.css).  
> Where historical code diverges from this specification, **this specification wins**.

---

## 1. Design Philosophy: Radical Restraint & Photography-First Utility

Face Gallery is an on-device private photo & face-clustering gallery for Android, iOS, and Web.

The visual direction is **calm, photography-first, and radically restrained**:
1. **Radical Color Reduction**: The entire platform is built from **8 foundational HEX primitives** (see [`colors.md`](colors.md)). Consistency and restraint take priority over decorative variety.
2. **Reuse Tokens & Primitives Aggressively**: A card does not need its own shade. A hover or pressed state does not need a new HEX code. A border does not need multiple distinct grays.
3. **Photos Are the Hero**: Chrome recedes into `#000000` OLED black and `#0F0F11` dark glass surfaces; typography, spacing, and `1px` `#27272A` hairlines establish hierarchy.
4. **Physicality through Layered Surfaces**: Elevation is communicated through surface tokens and calibrated backdrop blur — never decorative gradients or heavy drop shadows.

---

## 2. Strict Color Architecture

- **Single Monochrome Accent (`#FAFAFA`)**: Used strictly for primary CTAs (with `#000000` `onAccent` foreground), active tabs/chips, focus rings, progress bars, and favorite indicators. Zero blue or decorative colors anywhere.
- **No Arbitrary Values**: Hardcoded HEX, RGB, or HSL values are forbidden in UI components and screens. Every color must resolve to `colors.*` from `src/theme/tokens.ts` (or CSS custom properties from `src/theme/tokens.css`).
- **4 Calibrated Opacities Only**: `0.12` (subtle fills), `0.40` (accent borders / disabled), `0.60` (scrims / media badges), `0.88` / `0.96` (frosted glass bars & sheets).

---

## 3. Surface Elevation & Layering Principles

```text
┌─────────────────────────────────────────────────────────────────┐
│ Overlay Scrim: Modal / Sheet Backdrop (colors.overlayScrim)     │
│   ┌─────────────────────────────────────────────────────────┐   │
│   │ Glass Heavy: Dialogs, Bottom Sheets, Toasts             │   │
│   │ (colors.surfaceGlassHeavy, 1px colors.border, radii.lg) │   │
│   └─────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
      │
┌─────▼───────────────────────────────────────────────────────────┐
│ Glass / Elevated: Floating Dock, Action Pills, Settings Cards   │
│ (colors.surfaceGlass / colors.surface, 1px colors.border)       │
│   ┌─────────────────────────────────────────────────────────┐   │
│   │ Inset / Muted: Inactive Chips, Wells (colors.surfaceInset)│  │
│   └─────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
      │
┌─────▼───────────────────────────────────────────────────────────┐
│ Canvas: Pure OLED Jet Black (colors.bg / #000000)               │
└─────────────────────────────────────────────────────────────────┘
```

---

## 4. Typography Scale (Uniform 7-Step Rule)

See [`docs/design/typography.md`](docs/design/typography.md) — arbitrary numeric `fontSize` values are forbidden; all text consumes `typography.fontSize.*`.

Font family: system SF Pro / Roboto (`typography.fontFamily.sans` on web, native system font on iOS/Android).

| Variant (`AppText`) | Token | Size | Weight | Line Height | Letter Spacing | Use |
|---|---|---|---|---|---|---|
| `display` | `fontSize.display` | `34px` | `700` | `40px` | `-0.6px` | Hero screen headers ("Pictures", "People", "Albums") |
| `title` | `fontSize.xl` | `22px` | `700` | `28px` | `-0.3px` | Person/Album detail hero titles, modal/sheet titles |
| `heading` | `fontSize.lg` | `17px` | `600` | `24px` | `-0.3px` | Section headers, navigation titles |
| `body` | `fontSize.base` | `15px` | `400` | `22px` | `0px` | Default body copy, menu rows, inputs |
| `bodyStrong` | `fontSize.base` | `15px` | `600` | `22px` | `0px` | Emphasized body copy, button labels |
| `caption` | `fontSize.md` | `14px` | `400` | `20px` | `0px` | Subtitles, secondary descriptions, chip labels |
| `label` | `fontSize.sm` | `12px` | `600` | `16px` | `0px` | Photo counts, timestamps, badges |
| `micro` | `fontSize.xs` | `11px` | `600` | `14px` | `0px` | Micro metadata headers, map attribution |

Use `tabular` (`fontVariant: ['tabular-nums']`) on numeric durations, counters, and photo counts.

---

## 5. Spacing & Shape Scales

### Spacing (`spacing.*`)
`none: 0`, `xxs: 2`, `xs: 4`, `sm: 8`, `md: 12`, `lg: 16`, `xl: 20`, `xxl: 24`, `xxxl: 32`, `section: 48`.

### Border Radii (`radii.*`)
`none: 0` (photo grid tiles), `xs: 6` (media badges), `sm: 10` (compact thumbnails), `md: 14` (list items), `lg: 18` (dialogs, album cards, settings cards), `sheet: 24` (bottom sheets), `pill: 9999` (buttons, inputs, floating dock, icon buttons, avatars).

---

## 6. Component Primitives (`app/src/ui/`)

All screens must compose these primitives instead of defining bespoke one-off controls:

- **`AppText`** (`variant`, `tone`, `tabular`)
- **`AppIcon`** (`icon`, `size`: `xs|sm|md|lg|xl`, `tone`: `primary|secondary|muted|accent|danger|onAccent|onLight`)
- **`Button`** (`variant`: `primary|secondary|ghost|destructive`, `size`: `sm|md|lg`, `disabled`, `loading`)
- **`IconButton`** (`variant`: `glass|subtle|ghost|accent`, `size`: `sm|md|lg`, `tone`)
- **`Surface`** (`variant`: `base|card|elevated|glass|glassHeavy`, `radius`, `padding`, `bordered`)
- **`Divider`** (`insetLeft`)
- **`Badge`** (`variant`: `neutral|accent|scrim|danger`, `label`, `icon`)
- **`BottomSheet`** (`visible`, `onClose`, `title`)
- **`Dialog`** (`visible`, `onClose`, `title`, `message`, `actions`)
- **`Input`** (`leading`, `onClear`, focus ring using `colors.accent`)
- **`LoadingIndicator`** (`size`, `label`)
- **`Toast`** (`visible`, `message`, `tone`: `neutral|danger`)

---

## 7. Interaction, Motion & Accessibility

- **Touch targets:** Minimum `44×44px` (`hitTargets.min`) for primary interactive controls.
- **Pressed / Disabled:** `interaction.opacity.pressed = 0.72`, `interaction.opacity.disabled = 0.40`.
- **Focus ring:** `2px` `colors.accent` (`#FAFAFA`).
- **Motion durations:** `fast: 100ms`, `base: 200ms`, `medium: 300ms`, `slow: 400ms`.
- **Contrast:** `textPrimary` (`#FAFAFA`) on `bg` (`#000000`) > **20:1** (WCAG AAA); `textMuted` (`#A1A1AA`) on `bg` (`#000000`) > **8.1:1** (WCAG AAA).

---

## 8. Governance: Modifying or Adding Tokens

1. Check [`colors.md`](colors.md) and [`app/src/theme/tokens.ts`](app/src/theme/tokens.ts) first — reuse an existing token whenever possible.
2. Any new token requires explicit functional justification, addition to `tokens.ts` + `tokens.css`, and documentation in `colors.md` + `DESIGN.md` **before** use.

---

## 9. Examples: Correct vs. Incorrect

### Correct
```tsx
import { colors, spacing } from '../theme/tokens';
import { AppText, Button, Surface } from '../ui';

<Surface variant="card" radius="lg" padding="lg">
  <AppText variant="heading">Settings</AppText>
  <AppText variant="caption" tone="muted" style={{ marginTop: spacing.xs }}>
    All processing runs on-device.
  </AppText>
  <Button label="Delete" variant="destructive" onPress={handleDelete} />
</Surface>
```

### Incorrect
```tsx
// ❌ Hardcoded hex colours, arbitrary spacing/radius, one-off button styling
<View style={{ backgroundColor: '#181b22', borderRadius: 19, padding: 15, borderColor: '#343842' }}>
  <Text style={{ color: '#e6e8ec', fontSize: 16 }}>Settings</Text>
  <TouchableOpacity style={{ backgroundColor: '#ff5f57', borderRadius: 12 }}>
    <Text style={{ color: '#fff' }}>Delete</Text>
  </TouchableOpacity>
</View>
```
