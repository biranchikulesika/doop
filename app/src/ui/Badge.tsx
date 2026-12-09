import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radii, spacing } from '../theme/tokens';
import { AppText } from './Text';

export type BadgeVariant = 'neutral' | 'accent' | 'scrim' | 'danger';

export type BadgeProps = {
  label: string | number;
  variant?: BadgeVariant;
  icon?: React.ReactNode;
  tabular?: boolean;
  style?: StyleProp<ViewStyle>;
};

export const Badge = React.memo(function Badge({
  label,
  variant = 'neutral',
  icon,
  tabular = true,
  style,
}: BadgeProps) {
  const tone =
    variant === 'accent'
      ? 'onAccent'
      : variant === 'danger'
      ? 'danger'
      : 'primary';

  return (
    <View style={[styles.base, variantStyles[variant], style]}>
      {icon}
      <AppText
        variant="label"
        tone={tone}
        tabular={tabular}
        style={icon ? styles.withIcon : undefined}
        numberOfLines={1}
      >
        {label}
      </AppText>
    </View>
  );
});

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs + 1,
    borderRadius: radii.pill,
  },
  withIcon: {
    marginLeft: spacing.xs,
  },
});

const variantStyles = StyleSheet.create({
  neutral: {
    backgroundColor: colors.overlaySubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  accent: {
    backgroundColor: colors.accent,
  },
  scrim: {
    backgroundColor: colors.overlayScrim,
    borderRadius: radii.xs,
  },
  danger: {
    backgroundColor: colors.dangerSubtle,
    borderWidth: 1,
    borderColor: colors.danger,
  },
});
