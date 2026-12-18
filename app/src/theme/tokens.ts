/**
 * Centralized Design System Tokens — Face Gallery
 * Two-tier architecture:
 *   1. Approved Primitive Whitelist (8 foundational HEX values)
 *   2. Semantic Tokens consumed by all components and primitives
 *
 * Single source of truth for React Native & Vite web.
 * See root colors.md and DESIGN.md for strict governance rules.
 */
import { Easing, Platform } from 'react-native';

// ============================================================================
// 1. SAMSUNG GALLERY (com.sec.android.gallery3d) DARK MODE PALETTE
// ============================================================================
export const primitives = {
  black: '#010102',      // sesl_round_and_bgcolor_dark (basic_token_gray_100)
  surface: '#17171A',    // sesl_background_color_dark (basic_token_gray_95)
  muted: '#2D2D30',      // sesl_gray_D4 (inset / pressed / chip surface)
  border: 'rgba(252, 252, 255, 0.12)', // Structural hairline border
  text: '#FCFCFF',       // sesl_text1_dark (basic_token_gray_01)
  textMuted: '#A3A3A7',  // sesl_secondary_text_color_dark (basic_token_gray_40)
  accent: '#FAFAFA',     // High-contrast monochrome primary accent (DESIGN.md / colors.md)
  danger: '#FF453A',     // Destructive / error status
} as const;

// ============================================================================
// 2. SEMANTIC TOKENS
// ============================================================================
export const colors = {
  // Surfaces & Canvas
  bg: primitives.black,
  surface: primitives.surface,
  surfaceInset: primitives.muted,
  surfaceElevated: primitives.surface,
  surfaceGlass: 'rgba(23, 23, 26, 0.88)',
  surfaceGlassHeavy: 'rgba(23, 23, 26, 0.96)',
  overlayScrim: 'rgba(1, 1, 2, 0.68)',
  overlaySubtle: 'rgba(252, 252, 255, 0.10)',

  // Text
  textPrimary: primitives.text,
  textSecondary: primitives.text,
  textMuted: primitives.textMuted,

  // Borders & Dividers
  border: primitives.border,
  borderStrong: 'rgba(252, 252, 255, 0.22)',

  // Brand / Interactive / Status
  accent: primitives.accent,
  accentSubtle: 'rgba(250, 250, 250, 0.12)',
  accentBorder: 'rgba(250, 250, 250, 0.32)',
  danger: primitives.danger,
  dangerSubtle: 'rgba(255, 69, 58, 0.14)',

  // Contrast Helpers
  onAccent: primitives.black,
  onLight: primitives.black,
  transparent: 'transparent',
} as const;

export const typography = {
  fontFamily: {
    sans:
      Platform.OS === 'web'
        ? ('-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif' as const)
        : undefined,
  },
  fontSize: {
    xs: 11,
    sm: 12,
    md: 14,
    base: 15,
    lg: 17,
    xl: 22,
    display: 34,
  },
  fontWeight: {
    regular: '400' as const,
    medium: '500' as const,
    semibold: '600' as const,
    bold: '700' as const,
  },
  lineHeight: {
    xs: 14,
    sm: 16,
    md: 20,
    base: 22,
    lg: 24,
    xl: 28,
    display: 40,
  },
  letterSpacing: {
    tight: -0.6,
    snug: -0.3,
    normal: 0,
    wide: 0.5,
  },
} as const;

export const spacing = {
  none: 0,
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  section: 48,
} as const;

export const radii = {
  none: 0,
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  sheet: 26, // sesl_dialog_background_corner_radius / sesl_rounded_corner_radius
  pill: 999, // sesl_figma_floating_component_background_radius
} as const;

export const effects = {
  blur: {
    glass: 20,
  },
  borderWidth: {
    hairline: 1,
    focus: 2,
  },
} as const;

export const iconSizes = {
  xs: 12,
  sm: 16,
  md: 20,
  lg: 24,
  xl: 32,
} as const;

export const hitTargets = {
  sm: 36,
  md: 42,
  min: 44,
  lg: 48,
} as const;

export const interaction = {
  opacity: {
    pressed: 0.72,
    disabled: 0.4,
    subtle: 0.75,
    full: 1,
  },
  duration: {
    fast: 150,   // bottom_sheet_slide_duration (150ms)
    base: 200,   // fragment_trans_duration_translate (200ms)
    normal: 200, // section / page transition
    medium: 300, // design_tab_indicator_anim_duration_ms (300ms)
    slow: 400,   // bottom_bar_slide_up_duration (400ms)
    max: 500,
  },
  easing: {
    easeOut: Easing.bezier(0.22, 1, 0.36, 1),
    easeInOut: Easing.bezier(0.65, 0, 0.35, 1),
    easeIn: Easing.bezier(0.22, 1, 0.36, 1),
    easeOutSharp: Easing.bezier(0.22, 1, 0.36, 1),
  },
  focusRing: {
    width: 2,
    color: primitives.accent,
  },
} as const;

export const motion = {
  duration: interaction.duration,
  easing: interaction.easing,
} as const;

export const webGlass =
  Platform.OS === 'web'
    ? ({ backdropFilter: 'blur(20px) saturate(160%)' } as any)
    : undefined;

export const webPointer =
  Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined;

export type ColorToken = keyof typeof colors;
export type SpacingToken = keyof typeof spacing;
export type RadiusToken = keyof typeof radii;
