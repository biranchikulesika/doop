import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

import {
  colors,
  radii,
  spacing,
  webGlass,
  type RadiusToken,
  type SpacingToken,
} from '../theme/tokens';

export type SurfaceVariant = 'base' | 'card' | 'elevated' | 'glass' | 'glassHeavy';

export type SurfaceProps = ViewProps & {
  variant?: SurfaceVariant;
  radius?: RadiusToken;
  padding?: SpacingToken;
  bordered?: boolean;
};

export const Surface = React.memo(function Surface({
  variant = 'card',
  radius = 'lg',
  padding = 'lg',
  bordered = true,
  style,
  children,
  ...rest
}: SurfaceProps) {
  const isGlass = variant === 'glass' || variant === 'glassHeavy';

  return (
    <View
      style={[
        variantStyles[variant],
        { borderRadius: radii[radius], padding: spacing[padding] },
        bordered && styles.bordered,
        isGlass && webGlass,
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
});

const styles = StyleSheet.create({
  bordered: {
    borderWidth: 1,
    borderColor: colors.border,
  },
});

const variantStyles = StyleSheet.create({
  base: {
    backgroundColor: colors.bg,
  },
  card: {
    backgroundColor: colors.surface,
  },
  elevated: {
    backgroundColor: colors.surfaceElevated,
  },
  glass: {
    backgroundColor: colors.surfaceGlass,
  },
  glassHeavy: {
    backgroundColor: colors.surfaceGlassHeavy,
  },
});
