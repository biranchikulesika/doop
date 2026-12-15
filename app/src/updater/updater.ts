import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import type {
  CurrentAppInfo,
  DownloadProgress,
  InstallOutcome,
  UpdateCheckResult,
} from './types';

const { AppUpdater } = NativeModules;

const updaterEmitter =
  Platform.OS === 'android' && AppUpdater ? new NativeEventEmitter(AppUpdater) : null;

export const AppUpdaterBridge = {
  isSupported: Platform.OS === 'android' && Boolean(AppUpdater),

  getCurrentAppInfo: async (): Promise<CurrentAppInfo | null> => {
    if (Platform.OS !== 'android' || !AppUpdater) return null;
    return AppUpdater.getCurrentAppInfo();
  },

  checkForUpdate: async (manifestUrlOverride?: string): Promise<UpdateCheckResult> => {
    if (Platform.OS !== 'android' || !AppUpdater) {
      throw new Error('In-app updates are only supported on Android.');
    }
    return AppUpdater.checkForUpdate(manifestUrlOverride ?? null);
  },

  downloadUpdate: async (
    info: Pick<
      UpdateCheckResult,
      'apkUrl' | 'apkSha256' | 'apkSizeBytes' | 'latestVersionCode' | 'signerCertSha256'
    >,
    onProgress?: (p: DownloadProgress) => void
  ): Promise<string> => {
    if (Platform.OS !== 'android' || !AppUpdater) {
      throw new Error('In-app updates are only supported on Android.');
    }
    const sub =
      onProgress && updaterEmitter
        ? updaterEmitter.addListener('AppUpdateProgress', onProgress)
        : null;
    try {
      return await AppUpdater.downloadUpdate(
        info.apkUrl,
        info.apkSha256,
        info.apkSizeBytes,
        info.latestVersionCode,
        info.signerCertSha256 || null
      );
    } finally {
      sub?.remove();
    }
  },

  cancelDownload: () => {
    if (Platform.OS === 'android' && AppUpdater) {
      AppUpdater.cancelDownload();
    }
  },

  canInstallPackages: async (): Promise<boolean> => {
    if (Platform.OS !== 'android' || !AppUpdater) return false;
    return AppUpdater.canInstallPackages();
  },

  openInstallPermissionSettings: async (): Promise<boolean> => {
    if (Platform.OS !== 'android' || !AppUpdater) return false;
    return AppUpdater.openInstallPermissionSettings();
  },

  installApk: async (apkPath: string, versionCode: number): Promise<InstallOutcome> => {
    if (Platform.OS !== 'android' || !AppUpdater) {
      throw new Error('In-app updates are only supported on Android.');
    }
    return AppUpdater.installApk(apkPath, versionCode);
  },

  cleanupUpdateCache: async (): Promise<void> => {
    if (Platform.OS === 'android' && AppUpdater) {
      await AppUpdater.cleanupUpdateCache().catch(() => {});
    }
  },
};
