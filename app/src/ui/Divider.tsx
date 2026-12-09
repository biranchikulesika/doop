import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors } from '../theme/tokens';

export type DividerProps = {
  insetLeft?: number;
  style?: StyleProp<ViewStyle>;
};

export const Divider = React.memo(function Divider({
  insetLeft = 0,
  style,
}: DividerProps) {
  return (
    <View
      style={[
        styles.line,
        insetLeft > 0 && { marginLeft: insetLeft },
        style,
      ]}
    />
  );
});

const styles = StyleSheet.create({
  line: {
    height: StyleSheet.hairlineWidth > 0 ? Math.max(1, StyleSheet.hairlineWidth) : 1,
    backgroundColor: colors.border,
  },
});
