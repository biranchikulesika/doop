import React from 'react';
import { StyleSheet, Text as RNText, type TextProps as RNTextProps } from 'react-native';

import { colors, typography } from '../theme/tokens';

export type TextVariant =
  | 'display'
  | 'title'
  | 'heading'
  | 'body'
  | 'bodyStrong'
  | 'caption'
  | 'label'
  | 'micro';

export type TextTone =
  | 'primary'
  | 'secondary'
  | 'muted'
  | 'accent'
  | 'danger'
  | 'onAccent';

export type AppTextProps = RNTextProps & {
  variant?: TextVariant;
  tone?: TextTone;
  tabular?: boolean;
};

const TONE_MAP: Record<TextTone, string> = {
  primary: colors.textPrimary,
  secondary: colors.textSecondary,
  muted: colors.textMuted,
  accent: colors.accent,
  danger: colors.danger,
  onAccent: colors.onAccent,
};

export const AppText = React.memo(function AppText({
  variant = 'body',
  tone = 'primary',
  tabular = false,
  style,
  children,
  ...rest
}: AppTextProps) {
  return (
    <RNText
      style={[
        styles.base,
        variantStyles[variant],
        { color: TONE_MAP[tone] },
        tabular && styles.tabular,
        style,
      ]}
      {...rest}
    >
      {children}
    </RNText>
  );
});

const styles = StyleSheet.create({
  base: {
    fontFamily: typography.fontFamily.sans,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});

const variantStyles = StyleSheet.create({
  display: {
    fontSize: typography.fontSize.display,
    fontWeight: typography.fontWeight.bold,
    lineHeight: typography.lineHeight.display,
    letterSpacing: typography.letterSpacing.tight,
  },
  title: {
    fontSize: typography.fontSize.xl,
    fontWeight: typography.fontWeight.bold,
    lineHeight: typography.lineHeight.xl,
    letterSpacing: typography.letterSpacing.snug,
  },
  heading: {
    fontSize: typography.fontSize.lg,
    fontWeight: typography.fontWeight.semibold,
    lineHeight: typography.lineHeight.lg,
    letterSpacing: typography.letterSpacing.snug,
  },
  body: {
    fontSize: typography.fontSize.base,
    fontWeight: typography.fontWeight.regular,
    lineHeight: typography.lineHeight.base,
    letterSpacing: typography.letterSpacing.normal,
  },
  bodyStrong: {
    fontSize: typography.fontSize.base,
    fontWeight: typography.fontWeight.semibold,
    lineHeight: typography.lineHeight.base,
    letterSpacing: typography.letterSpacing.normal,
  },
  caption: {
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.regular,
    lineHeight: typography.lineHeight.md,
    letterSpacing: typography.letterSpacing.normal,
  },
  label: {
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
    lineHeight: typography.lineHeight.sm,
    letterSpacing: typography.letterSpacing.normal,
  },
  micro: {
    fontSize: typography.fontSize.xs,
    fontWeight: typography.fontWeight.semibold,
    lineHeight: typography.lineHeight.xs,
    letterSpacing: typography.letterSpacing.normal,
  },
});
