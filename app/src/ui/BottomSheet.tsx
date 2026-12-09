import React from 'react';
import {
  Modal,
  StyleSheet,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { IconClose } from '../components/Icons';
import { colors, radii, spacing, webGlass } from '../theme/tokens';
import { IconButton } from './IconButton';
import { AppText } from './Text';

export type BottomSheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  sheetStyle?: StyleProp<ViewStyle>;
};

export const BottomSheet = React.memo(function BottomSheet({
  visible,
  onClose,
  title,
  children,
  sheetStyle,
}: BottomSheetProps) {
  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      statusBarTranslucent={true}
      onRequestClose={onClose}
    >
      <TouchableOpacity
        style={styles.backdrop}
        activeOpacity={1}
        onPress={onClose}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={e => e.stopPropagation?.()}
          style={[styles.sheet, webGlass, sheetStyle]}
        >
          {title ? (
            <View style={styles.header}>
              <AppText variant="heading">{title}</AppText>
              <IconButton
                icon={IconClose}
                variant="subtle"
                size="sm"
                iconSize={18}
                accessibilityLabel={`Close ${title}`}
                onPress={onClose}
              />
            </View>
          ) : null}
          {children}
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlayScrim,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surfaceGlassHeavy,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
});
