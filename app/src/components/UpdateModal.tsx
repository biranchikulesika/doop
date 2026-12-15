import React from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { colors, radii, typography } from '../theme/tokens';
import type { DownloadProgress, UpdateCheckResult, UpdatePhase } from '../updater/types';
import { formatUpdateBytes } from '../updater/version';

type Props = {
  visible: boolean;
  info: UpdateCheckResult | null;
  phase: UpdatePhase;
  progress: DownloadProgress | null;
  errorMessage: string | null;
  onDownloadAndInstall: () => void;
  onCancelDownload: () => void;
  onOpenInstallSettings: () => void;
  onRetryInstall: () => void;
  onDismiss: () => void;
  onSkipVersion: () => void;
};

export function UpdateModal({
  visible,
  info,
  phase,
  progress,
  errorMessage,
  onDownloadAndInstall,
  onCancelDownload,
  onOpenInstallSettings,
  onRetryInstall,
  onDismiss,
  onSkipVersion,
}: Props) {
  if (!visible || !info) return null;

  const sizeLabel = formatUpdateBytes(info.apkSizeBytes);
  const pct = progress ? Math.max(0, Math.min(100, Math.round(progress.progress * 100))) : 0;
  const downloadedLabel = progress ? formatUpdateBytes(progress.downloadedBytes) : '';
  const totalLabel = progress && progress.totalBytes > 0 ? formatUpdateBytes(progress.totalBytes) : sizeLabel;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!info.mandatory && phase !== 'downloading' && phase !== 'installing') {
          onDismiss();
        }
      }}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>
            {info.mandatory ? 'Update Required' : 'Update Available'}
          </Text>
          <Text style={styles.meta}>
            Version {info.latestVersionName}
            {sizeLabel ? ` · ${sizeLabel}` : ''}
          </Text>

          {info.releaseNotes.trim().length > 0 && (
            <ScrollView style={styles.notesScroll} showsVerticalScrollIndicator={false}>
              <Text style={styles.notesText}>{info.releaseNotes.trim()}</Text>
            </ScrollView>
          )}

          {phase === 'downloading' && (
            <View style={styles.progressWrap}>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${pct}%` }]} />
              </View>
              <Text style={styles.progressLabel}>
                {downloadedLabel && totalLabel
                  ? `Downloading ${downloadedLabel} of ${totalLabel} (${pct}%)`
                  : `Downloading… ${pct}%`}
              </Text>
            </View>
          )}

          {phase === 'permission_required' && (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>
                Allow Doop to install app updates in Settings, then return and tap Install.
              </Text>
            </View>
          )}

          {phase === 'installing' && (
            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>
                Preparing installation… Your photos and face groups will stay untouched.
              </Text>
            </View>
          )}

          {phase === 'error' && errorMessage && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          )}

          <View style={styles.actions}>
            {phase === 'available' && (
              <>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  activeOpacity={0.8}
                  onPress={onDownloadAndInstall}
                >
                  <Text style={styles.primaryBtnText}>Download &amp; Install</Text>
                </TouchableOpacity>
                {!info.mandatory && (
                  <View style={styles.secondaryRow}>
                    <TouchableOpacity style={styles.secondaryBtn} activeOpacity={0.75} onPress={onDismiss}>
                      <Text style={styles.secondaryBtnText}>Later</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.secondaryBtn} activeOpacity={0.75} onPress={onSkipVersion}>
                      <Text style={styles.secondaryBtnText}>Skip version</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}

            {phase === 'downloading' && (
              <TouchableOpacity
                style={styles.secondaryBtnFull}
                activeOpacity={0.75}
                onPress={onCancelDownload}
              >
                <Text style={styles.secondaryBtnText}>Cancel</Text>
              </TouchableOpacity>
            )}

            {phase === 'permission_required' && (
              <>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  activeOpacity={0.8}
                  onPress={onOpenInstallSettings}
                >
                  <Text style={styles.primaryBtnText}>Open Settings</Text>
                </TouchableOpacity>
                <View style={styles.secondaryRow}>
                  <TouchableOpacity style={styles.secondaryBtn} activeOpacity={0.75} onPress={onRetryInstall}>
                    <Text style={styles.secondaryBtnText}>Install</Text>
                  </TouchableOpacity>
                  {!info.mandatory && (
                    <TouchableOpacity style={styles.secondaryBtn} activeOpacity={0.75} onPress={onDismiss}>
                      <Text style={styles.secondaryBtnText}>Later</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </>
            )}

            {phase === 'error' && (
              <>
                <TouchableOpacity
                  style={styles.primaryBtn}
                  activeOpacity={0.8}
                  onPress={onDownloadAndInstall}
                >
                  <Text style={styles.primaryBtnText}>Try Again</Text>
                </TouchableOpacity>
                {!info.mandatory && (
                  <TouchableOpacity style={styles.secondaryBtnFull} activeOpacity={0.75} onPress={onDismiss}>
                    <Text style={styles.secondaryBtnText}>Close</Text>
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlayScrim,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: radii.sheet,
    padding: 22,
  },
  title: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.lg,
    fontWeight: typography.fontWeight.bold,
  },
  meta: {
    color: colors.textMuted,
    fontSize: typography.fontSize.sm,
    marginTop: 4,
    marginBottom: 14,
  },
  notesScroll: {
    maxHeight: 150,
    backgroundColor: colors.surfaceInset,
    borderRadius: radii.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
  },
  notesText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.md,
    lineHeight: 20,
  },
  progressWrap: {
    marginBottom: 16,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceInset,
    overflow: 'hidden',
  },
  progressFill: {
    height: 6,
    backgroundColor: colors.accent,
  },
  progressLabel: {
    color: colors.textMuted,
    fontSize: typography.fontSize.xs,
    marginTop: 8,
    textAlign: 'center',
  },
  noticeBox: {
    backgroundColor: colors.surfaceInset,
    borderRadius: radii.md,
    padding: 12,
    marginBottom: 16,
  },
  noticeText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.sm,
    lineHeight: 19,
  },
  errorBox: {
    backgroundColor: colors.dangerSubtle,
    borderRadius: radii.md,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    color: colors.danger,
    fontSize: typography.fontSize.sm,
    lineHeight: 19,
  },
  actions: {
    gap: 10,
  },
  primaryBtn: {
    height: 46,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: colors.onAccent,
    fontSize: typography.fontSize.base,
    fontWeight: typography.fontWeight.semibold,
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  secondaryBtn: {
    flex: 1,
    height: 42,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceInset,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnFull: {
    height: 42,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceInset,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: colors.textPrimary,
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.medium,
  },
});
