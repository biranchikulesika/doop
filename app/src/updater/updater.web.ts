import type {
  CurrentAppInfo,
  DownloadProgress,
  InstallOutcome,
  UpdateCheckResult,
} from './types';

export const AppUpdaterBridge = {
  isSupported: false,
  getCurrentAppInfo: async (): Promise<CurrentAppInfo | null> => null,
  checkForUpdate: async (): Promise<UpdateCheckResult> => {
    throw new Error('In-app updates are only supported on Android.');
  },
  downloadUpdate: async (
    _info: Pick<
      UpdateCheckResult,
      'apkUrl' | 'apkSha256' | 'apkSizeBytes' | 'latestVersionCode' | 'signerCertSha256'
    >,
    _onProgress?: (p: DownloadProgress) => void
  ): Promise<string> => {
    throw new Error('In-app updates are only supported on Android.');
  },
  cancelDownload: () => {},
  canInstallPackages: async (): Promise<boolean> => false,
  openInstallPermissionSettings: async (): Promise<boolean> => false,
  installApk: async (): Promise<InstallOutcome> => 'failed',
  cleanupUpdateCache: async (): Promise<void> => {},
};
