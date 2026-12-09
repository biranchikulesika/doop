import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radii, spacing, webGlass } from '../theme/tokens';
import { AppText } from './Text';

export type ToastProps = {
  visible: boolean;
  message: string;
  tone?: 'neutral' | 'danger';
  style?: StyleProp<ViewStyle>;
};

export const Toast = React.memo(function Toast({
  visible,
  message,
  tone = 'neutral',
  style,
}: ToastProps) {
  if (!visible) return null;

  return (
    <View
      pointerEvents="none"
      style={[
        styles.wrapper,
        style,
      ]}
    >
      <View
        style={[
          styles.pill,
          tone === 'danger' && styles.pillDanger,
          webGlass,
        ]}
      >
        <AppText
          variant="caption"
          tone={tone === 'danger' ? 'danger' : 'primary'}
          numberOfLines={2}
        >
          {message}
        </AppText>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    bottom: spacing.section + spacing.xxxl,
    alignItems: 'center',
    zIndex: 200,
  },
  pill: {
    backgroundColor: colors.surfaceGlassHeavy,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm + 2,
  },
  pillDanger: {
    borderColor: colors.danger,
  },
});
