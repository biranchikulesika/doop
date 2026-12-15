import {
  compareSemver,
  formatUpdateBytes,
  isUpdateEligible,
  parseSemver,
  shouldPromptForUpdate,
} from '../src/updater/version';
import type { UpdateCheckResult } from '../src/updater/types';

const baseCheck: UpdateCheckResult = {
  updateAvailable: true,
  compatible: true,
  signatureVerified: true,
  currentVersionCode: 10000,
  currentVersionName: '1.0.0',
  latestVersionCode: 10001,
  latestVersionName: '1.0.1',
  minSdkVersion: 24,
  mandatory: false,
  releaseNotes: 'Bug fixes',
  apkUrl: 'https://github.com/biranchikulesika/doop/releases/download/v1.0.1/doop-v1.0.1-arm64-v8a.apk',
  apkSha256: 'a'.repeat(64),
  apkSizeBytes: 42 * 1024 * 1024,
  signerCertSha256: 'b'.repeat(64),
  publishedAt: '2026-12-15T10:00:00Z',
};

describe('updater version & eligibility logic', () => {
  test('parses and compares semver strings', () => {
    expect(parseSemver('v1.2.3')).toEqual([1, 2, 3]);
    expect(parseSemver('1.0')).toEqual([1, 0, 0]);
    expect(parseSemver('invalid')).toBeNull();
    expect(compareSemver('1.0.1', '1.0.0')).toBe(1);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('1.0.0', '1.1.0')).toBe(-1);
  });

  test('rejects downgrades, incompatible SDKs, non-HTTPS URLs, and invalid SHA-256', () => {
    expect(isUpdateEligible(baseCheck)).toBe(true);
    expect(isUpdateEligible({ ...baseCheck, updateAvailable: false })).toBe(false);
    expect(isUpdateEligible({ ...baseCheck, compatible: false })).toBe(false);
    expect(isUpdateEligible({ ...baseCheck, latestVersionCode: 10000 })).toBe(false);
    expect(isUpdateEligible({ ...baseCheck, latestVersionCode: 9999 })).toBe(false);
    expect(isUpdateEligible({ ...baseCheck, apkUrl: 'http://example.com/app.apk' })).toBe(false);
    expect(isUpdateEligible({ ...baseCheck, apkSha256: 'bad' })).toBe(false);
  });

  test('respects skipped versions unless manual check or mandatory update', () => {
    expect(shouldPromptForUpdate(baseCheck, 0, false)).toBe(true);
    expect(shouldPromptForUpdate(baseCheck, 10001, false)).toBe(false);
    expect(shouldPromptForUpdate(baseCheck, 10001, true)).toBe(true);
    expect(shouldPromptForUpdate({ ...baseCheck, mandatory: true }, 10001, false)).toBe(true);
  });

  test('formats byte sizes cleanly', () => {
    expect(formatUpdateBytes(0)).toBe('');
    expect(formatUpdateBytes(512 * 1024)).toBe('512 KB');
    expect(formatUpdateBytes(15 * 1024 * 1024)).toBe('15.0 MB');
  });
});
