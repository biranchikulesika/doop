import React from 'react';
import {
  StyleSheet,
  TouchableOpacity,
  type Insets,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {
  colors,
  hitTargets,
  interaction,
  radii,
  webGlass,
  webPointer,
} from '../theme/tokens';
import { AppIcon, type AppIconComponent, type IconTone } from './Icon';

export type IconButtonVariant = 'glass' | 'subtle' | 'ghost' | 'accent';
export type IconButtonSize = 'sm' | 'md' | 'lg';

export type IconButtonProps = {
  icon: AppIconComponent;
  onPress: () => void;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  tone?: IconTone;
  iconSize?: number;
  disabled?: boolean;
  hitSlop?: Insets;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
};

const DIMENSIONS: Record<IconButtonSize, number> = {
  sm: hitTargets.sm,
  md: hitTargets.md,
  lg: hitTargets.lg,
};

export const IconButton = React.memo(function IconButton({
  icon,
  onPress,
  variant = 'glass',
  size = 'md',
  tone,
  iconSize = 20,
  disabled = false,
  hitSlop,
  accessibilityLabel,
  style,
}: IconButtonProps) {
  const dim = DIMENSIONS[size];
  const resolvedTone: IconTone =
    tone ?? (variant === 'accent' ? 'onAccent' : 'primary');

  return (
    <TouchableOpacity
      activeOpacity={interaction.opacity.pressed}
      disabled={disabled}
      onPress={onPress}
      hitSlop={hitSlop}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      style={[
        styles.base,
        { width: dim, height: dim, borderRadius: radii.pill },
        variantStyles[variant],
        variant === 'glass' && webGlass,
        disabled && styles.disabled,
        webPointer,
        style,
      ]}
    >
      <AppIcon icon={icon} size={iconSize} tone={resolvedTone} />
    </TouchableOpacity>
  );
});

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: interaction.opacity.disabled,
  },
});

const variantStyles = StyleSheet.create({
  glass: {
    backgroundColor: colors.surfaceGlass,
    borderWidth: 1,
    borderColor: colors.border,
  },
  subtle: {
    backgroundColor: colors.overlaySubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  ghost: {
    backgroundColor: colors.transparent,
  },
  accent: {
    backgroundColor: colors.accent,
  },
});
