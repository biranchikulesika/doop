import type { UpdateCheckResult } from './types';

export type SemverTuple = [number, number, number];

export function parseSemver(version: string): SemverTuple | null {
  const cleaned = version.trim().replace(/^v/i, '').split('-')[0];
  const parts = cleaned.split('.');
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map(p => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (nums.some(n => !Number.isFinite(n) || n < 0)) return null;
  return [nums[0], nums[1], nums[2] ?? 0];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function isUpdateEligible(
  check: Pick<
    UpdateCheckResult,
    'updateAvailable' | 'compatible' | 'currentVersionCode' | 'latestVersionCode' | 'apkUrl' | 'apkSha256'
  >
): boolean {
  if (!check.updateAvailable || !check.compatible) return false;
  if (check.latestVersionCode <= check.currentVersionCode) return false;
  if (!/^https:\/\/.+/i.test(check.apkUrl)) return false;
  if (!/^[a-f0-9]{64}$/i.test(check.apkSha256)) return false;
  return true;
}

export function shouldPromptForUpdate(
  check: UpdateCheckResult,
  skippedVersionCode: number,
  isManualCheck: boolean
): boolean {
  if (!isUpdateEligible(check)) return false;
  if (isManualCheck || check.mandatory) return true;
  return check.latestVersionCode > skippedVersionCode;
}

export function formatUpdateBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
