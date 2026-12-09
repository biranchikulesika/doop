import React from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { colors, spacing } from '../theme/tokens';
import { AppText } from './Text';

export type LoadingIndicatorProps = {
  size?: 'small' | 'large';
  label?: string;
  style?: StyleProp<ViewStyle>;
};

export const LoadingIndicator = React.memo(function LoadingIndicator({
  size = 'large',
  label,
  style,
}: LoadingIndicatorProps) {
  return (
    <View style={[styles.container, style]}>
      <ActivityIndicator size={size} color={colors.accent} />
      {label ? (
        <AppText variant="caption" tone="muted" style={styles.label}>
          {label}
        </AppText>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    marginTop: spacing.md,
  },
});
