/**
 * Centralized Design System Tokens — Face Gallery
 * Two-tier architecture:
 *   1. Approved Primitive Whitelist (8 foundational HEX values)
 *   2. Semantic Tokens consumed by all components and primitives
 *
 * Single source of truth for React Native & Vite web.
 * See root colors.md and DESIGN.md for strict governance rules.
 */
import { Platform } from 'react-native';

// ============================================================================
// 1. APPROVED PRIMITIVE WHITELIST (7 Foundational Monochrome + Danger Values)
// ============================================================================
export const primitives = {
  black: '#000000',      // Pure OLED Jet Black canvas
  surface: '#0F0F11',    // Elevated card, modal, sheet, input surface
  muted: '#18181B',      // Inset well, inactive chip, pressed/hover surface
  border: '#27272A',     // 1px structural hairline border & divider
  text: '#FAFAFA',       // Primary high-contrast ink & monochrome accent
  textMuted: '#A1A1AA',  // Secondary / muted ink, timestamps, inactive nav
  accent: '#FAFAFA',     // Sole monochrome interactive accent
  danger: '#FF453A',     // Destructive actions & errors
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
  surfaceGlass: 'rgba(15, 15, 17, 0.88)',
  surfaceGlassHeavy: 'rgba(15, 15, 17, 0.96)',
  overlayScrim: 'rgba(0, 0, 0, 0.60)',
  overlaySubtle: 'rgba(255, 255, 255, 0.12)',

  // Text
  textPrimary: primitives.text,
  textSecondary: primitives.text,
  textMuted: primitives.textMuted,

  // Borders & Dividers
  border: primitives.border,
  borderStrong: 'rgba(250, 250, 250, 0.24)',

  // Brand / Interactive / Status
  accent: primitives.accent,
  accentSubtle: 'rgba(250, 250, 250, 0.12)',
  accentBorder: 'rgba(250, 250, 250, 0.32)',
  danger: primitives.danger,
  dangerSubtle: 'rgba(255, 69, 58, 0.12)',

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
  sheet: 24,
  pill: 9999,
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
    fast: 100,
    base: 200,
    medium: 300,
    slow: 400,
  },
  focusRing: {
    width: 2,
    color: primitives.accent,
  },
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
