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
// 1. 60-30-10 TINTED NEUTRAL + SINGLE ACCENT PALETTE (~4% cool-blue tint)
// ============================================================================
export const primitives = {
  black: '#0B0D12',      // 60% Tinted neutral background (never pure #000)
  surface: '#141821',    // 30% Tinted elevated card, modal, sheet, input surface
  muted: '#1C212D',      // Tinted inset well, inactive chip, pressed/hover surface
  border: 'rgba(218, 226, 240, 0.12)', // Tinted neutral border at low opacity
  text: '#F2F5FA',       // Tinted primary ink (never pure #FFF)
  textMuted: '#949FB2',  // Tinted secondary / muted ink, timestamps, inactive nav
  accent: '#4F8FF7',     // 10% Sole accent (ONE action per screen)
  danger: '#E56B63',     // Muted destructive / error status only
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
  surfaceGlass: 'rgba(20, 24, 33, 0.88)',
  surfaceGlassHeavy: 'rgba(20, 24, 33, 0.96)',
  overlayScrim: 'rgba(11, 13, 18, 0.68)',
  overlaySubtle: 'rgba(218, 226, 240, 0.10)',

  // Text
  textPrimary: primitives.text,
  textSecondary: primitives.text,
  textMuted: primitives.textMuted,

  // Borders & Dividers
  border: primitives.border,
  borderStrong: 'rgba(218, 226, 240, 0.22)',

  // Brand / Interactive / Status
  accent: primitives.accent,
  accentSubtle: 'rgba(79, 143, 247, 0.14)',
  accentBorder: 'rgba(79, 143, 247, 0.34)',
  danger: primitives.danger,
  dangerSubtle: 'rgba(229, 107, 99, 0.14)',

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
    fast: 150,
    normal: 250,
    base: 200,
    medium: 250,
    slow: 350,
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
