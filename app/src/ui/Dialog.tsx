import React from 'react';
import { Modal, StyleSheet, View } from 'react-native';

import { colors, radii, spacing, webGlass } from '../theme/tokens';
import { Button, type ButtonVariant } from './Button';
import { AppText } from './Text';

export type DialogAction = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
};

export type DialogProps = {
  visible: boolean;
  onClose: () => void;
  title: string;
  message?: string;
  actions: DialogAction[];
  children?: React.ReactNode;
};

export const Dialog = React.memo(function Dialog({
  visible,
  onClose,
  title,
  message,
  actions,
  children,
}: DialogProps) {
  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      statusBarTranslucent={true}
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={[styles.card, webGlass]}>
          <AppText variant="heading" style={styles.title}>
            {title}
          </AppText>
          {message ? (
            <AppText variant="caption" tone="muted" style={styles.message}>
              {message}
            </AppText>
          ) : null}
          {children}
          <View style={styles.row}>
            {actions.map((action, idx) => (
              <Button
                key={idx}
                label={action.label}
                variant={action.variant ?? 'secondary'}
                size="sm"
                onPress={action.onPress}
                style={styles.actionBtn}
              />
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlayScrim,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xxl,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.surfaceGlassHeavy,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
  },
  title: {
    marginBottom: spacing.sm,
  },
  message: {
    marginBottom: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  actionBtn: {
    flex: 1,
  },
});
