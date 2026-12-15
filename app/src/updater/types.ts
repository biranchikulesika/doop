export type UpdateCheckResult = {
  updateAvailable: boolean;
  compatible: boolean;
  signatureVerified: boolean;
  currentVersionCode: number;
  currentVersionName: string;
  latestVersionCode: number;
  latestVersionName: string;
  minSdkVersion: number;
  mandatory: boolean;
  releaseNotes: string;
  apkUrl: string;
  apkSha256: string;
  apkSizeBytes: number;
  signerCertSha256: string;
  publishedAt: string;
};

export type CurrentAppInfo = {
  packageName: string;
  versionName: string;
  versionCode: number;
  sdkInt: number;
  updateManifestUrl: string;
  hasPinnedPublicKey: boolean;
  justUpdated: boolean;
  isDebug: boolean;
};

export type DownloadProgress = {
  downloadedBytes: number;
  totalBytes: number;
  progress: number;
};

export type InstallOutcome = 'installed' | 'cancelled' | 'failed';

export type UpdatePhase =
  | 'available'
  | 'downloading'
  | 'permission_required'
  | 'installing'
  | 'error';
