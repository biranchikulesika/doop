# Typography & Uniform Font Size Rule (`typography.md`)

> **Single Source of Truth for Font Sizes across Face Gallery.**  
> **Strict Non-Negotiable Policy:** Arbitrary numeric `fontSize` values (e.g., `fontSize: 13`, `14.5`, `15.5`, `19`, `32`) are strictly prohibited in application components and `StyleSheet` definitions. Every text style must consume `typography.fontSize.*` from [`app/src/theme/tokens.ts`](../../app/src/theme/tokens.ts).

---

## 1. Approved 7-Step Type Scale

The entire mobile & web UI uses exactly **7 font sizes**:

| Token | Size | Line Height | Weight | Approved Usage |
|---|---|---|---|---|
| `typography.fontSize.xs` | `11px` | `14px` | `600` / `700` | Uppercase metadata headers, micro badges, map attribution |
| `typography.fontSize.sm` | `12px` | `16px` | `400` / `600` | Photo counts, timestamps, secondary captions, footer notes |
| `typography.fontSize.md` | `14px` | `20px` | `400` / `600` | Filter chips, pill labels, album titles, secondary descriptions |
| `typography.fontSize.base` | `15px` | `22px` | `400` / `600` | Default body copy, inputs, menu rows, dialog actions |
| `typography.fontSize.lg` | `17px` | `24px` | `600` / `700` | Chronological section headers (`Today`), nav bar titles, empty-state titles |
| `typography.fontSize.xl` | `22px` | `28px` | `700` | Sheet/dialog titles, person detail hero names, avatar initials |
| `typography.fontSize.display` | `34px` | `40px` | `700` | Top-level hero headers (`Pictures`, `People`, `Albums`) & large hero initials |

---

## 2. Rules

1. **No half-pixel font sizes** (`12.5`, `13.5`, `14.5`, `15.5`).
2. **No one-off step sizes** (`13`, `16`, `18`, `19`, `20`, `24`, `30`, `32`, `38`, `44`).
3. **Tabular numerals**: Apply `fontVariant: ['tabular-nums']` (or `<AppText tabular>`) for durations, photo counts, and counters.
4. **Weight discipline**: Use `400` (regular), `500` (medium), `600` (semibold), `700` (bold) from `typography.fontWeight.*`.
