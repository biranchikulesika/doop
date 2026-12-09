import React, { useState } from 'react';
import {
  Platform,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';

import { IconClose } from '../components/Icons';
import { colors, radii, spacing, typography } from '../theme/tokens';
import { IconButton } from './IconButton';

export type InputProps = TextInputProps & {
  leading?: React.ReactNode;
  onClear?: () => void;
  containerStyle?: StyleProp<ViewStyle>;
};

export const Input = React.memo(function Input({
  leading,
  onClear,
  value,
  containerStyle,
  style,
  onFocus,
  onBlur,
  ...rest
}: InputProps) {
  const [focused, setFocused] = useState(false);

  return (
    <View
      style={[
        styles.container,
        focused && styles.focused,
        containerStyle,
      ]}
    >
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      <TextInput
        value={value}
        placeholderTextColor={colors.textMuted}
        onFocus={e => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={e => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[styles.input, style]}
        {...rest}
      />
      {onClear && typeof value === 'string' && value.length > 0 ? (
        <IconButton
          icon={IconClose}
          variant="ghost"
          size="sm"
          tone="muted"
          iconSize={15}
          accessibilityLabel="Clear input"
          onPress={onClear}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    height: 44,
  },
  focused: {
    borderColor: colors.accent,
  },
  leading: {
    marginRight: spacing.sm,
  },
  input: {
    flex: 1,
    fontFamily: typography.fontFamily.sans,
    color: colors.textPrimary,
    fontSize: typography.fontSize.base,
    paddingVertical: 0,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
});
