# Face Gallery Radical Minimal Color System (`colors.md`)

> **Single Source of Truth for Colors across Face Gallery.**  
> Every color in the codebase must originate from this document and be implemented in [`app/src/theme/tokens.ts`](app/src/theme/tokens.ts) and [`app/src/theme/tokens.css`](app/src/theme/tokens.css).  
> **Strict Non-Negotiable Policy:** Arbitrary HEX, RGB, or HSL values are strictly prohibited in application components and screens.

---

## 1. Brand Color Philosophy: Radical Restraint

1. **One Single Monochrome Interactive Accent:**
   - **High-Contrast White (`#FAFAFA`)** with `#000000` (`onAccent`) foreground is the sole primary interactive color — zero blue or rainbow accents anywhere.
   - All other colors — pure OLED black canvas, obsidian surfaces, hairline borders, and muted grays — are purely functional.
2. **Favorites & Active States Reuse Monochrome Accent:**
   - To eliminate redundant color families, **Favorites and active/selected states reuse `colors.accent` (`#FAFAFA`)** rather than introducing blue, yellow, or emerald scales.
3. **No Decorative or Rainbow Colors:**
   - No per-screen, per-tab, or per-album color coding.
   - All badges and pills adhere to 3 semantic roles: Neutral (`overlaySubtle` / `overlayScrim`), Brand Accent (`accent`), and Destructive (`danger`).
4. **Interaction via Opacity & Contrast:**
   - Hover, pressed, and disabled states do not introduce new color shades; they use calibrated opacity (`interaction.opacity.pressed = 0.72`, `interaction.opacity.disabled = 0.40`) or hairline borders (`colors.borderStrong`).

---

## 2. Approved Color Whitelist (Samsung Gallery `com.sec.android.gallery3d` Dark Mode)

The entire Face Gallery design system is built from **8 foundational primitives** extracted directly from `com.sec.android.gallery3d`:

| Category | Primitive Token | Value | Purpose / Description |
| :--- | :--- | :--- | :--- |
| **Canvas** | `primitives.black` | `#010102` | `sesl_round_and_bgcolor_dark` (`basic_token_gray_100`) — root canvas, fullscreen viewer, sticky headers |
| **Surface** | `primitives.surface` | `#17171A` | `sesl_background_color_dark` (`basic_token_gray_95`) — elevated cards, modals, sheets, inputs |
| **Muted / Inset** | `primitives.muted` | `#2D2D30` | `sesl_gray_D4` — inset wells, inactive chips, pressed/hover surfaces |
| **Border** | `primitives.border` | `rgba(252, 252, 255, 0.12)` | 1px structural hairline borders and dividers |
| **Text Primary** | `primitives.text` | `#FCFCFF` | `sesl_text1_dark` (`basic_token_gray_01`) — primary headlines, body copy, active nav items |
| **Text Muted** | `primitives.textMuted` | `#A3A3A7` | `sesl_secondary_text_color_dark` (`basic_token_gray_40`) — subtitles, metadata, timestamps, inactive nav |
| **Brand Accent** | `primitives.accent` | `#598FFF` | `sesl_primary_dark_color_dark` (`basic_token_primary_40`) — primary CTAs, toggles, focus rings |
| **Danger** | `primitives.danger` | `#FF453A` | Destructive actions (delete photo, remove name, errors) |

---

## 3. Semantic Token Dictionary

Components must consume semantic tokens exclusively via `colors.*` from `src/theme/tokens.ts` (or CSS custom properties in `src/theme/tokens.css`).

### 3.1 Surface & Canvas Tokens
| Semantic Token | Value | Approved Usage |
| :--- | :--- | :--- |
| `colors.bg` | `#000000` | Root viewport canvas, sticky section headers, fullscreen viewer |
| `colors.surface` | `#0F0F11` | Standard cards, inputs, avatar/photo placeholders |
| `colors.surfaceInset` | `#18181B` | Inset wells, inactive pills, secondary containers |
| `colors.surfaceElevated` | `#0F0F11` | Elevated panels, dialogs, settings cards |
| `colors.surfaceGlass` | `rgba(15, 15, 17, 0.88)` | Floating bottom dock, top action pill, frosted bars |
| `colors.surfaceGlassHeavy` | `rgba(15, 15, 17, 0.96)` | Bottom sheets, modal dialog cards, toasts |
| `colors.overlayScrim` | `rgba(0, 0, 0, 0.60)` | Modal backdrops, video/stack thumbnail badges |
| `colors.overlaySubtle` | `rgba(255, 255, 255, 0.12)` | Secondary button fills, subtle glass chips |

### 3.2 Text & Border Tokens
| Semantic Token | Value | Approved Usage |
| :--- | :--- | :--- |
| `colors.textPrimary` | `#FAFAFA` | Headlines, body text, active labels |
| `colors.textSecondary` | `#FAFAFA` | Secondary body copy, metadata values |
| `colors.textMuted` | `#A1A1AA` | Timestamps, subtitles, placeholders, inactive icons/labels |
| `colors.border` | `#27272A` | Default 1px structural hairline borders and dividers |
| `colors.borderStrong` | `rgba(250, 250, 250, 0.24)` | Emphasized borders, hero avatar rings |

### 3.3 Brand & Status Tokens
| Semantic Token | Value | Approved Usage |
| :--- | :--- | :--- |
| `colors.accent` | `#FAFAFA` | Primary buttons, active filters, focus rings, favorite stars |
| `colors.accentSubtle` | `rgba(250, 250, 250, 0.12)` | Active dock pill, selected chip fill |
| `colors.accentBorder` | `rgba(250, 250, 250, 0.32)` | Selected chip/pill border |
| `colors.danger` | `#FF453A` | Delete actions, destructive text/icons, errors |
| `colors.dangerSubtle` | `rgba(255, 69, 58, 0.12)` | Destructive button fill |

---

## 4. Strict Opacity Rules

Do not invent arbitrary alpha values. Only these **4 calibrated opacities** are permitted:
- `0.12` — Subtle fills (`accentSubtle`, `dangerSubtle`, `overlaySubtle`)
- `0.40` — Accent border tint (`accentBorder`) & disabled state (`interaction.opacity.disabled`)
- `0.60` — Scrim overlays & thumbnail badges (`overlayScrim`)
- `0.88` / `0.96` — Frosted glass bars (`surfaceGlass`) & modal sheets (`surfaceGlassHeavy`)
