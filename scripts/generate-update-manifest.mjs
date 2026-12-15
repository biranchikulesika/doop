#!/usr/bin/env node
/**
 * Generates and ECDSA-P256-signs `update.json` + `update.json.sig` for Doop releases.
 *
 * Usage:
 *   node scripts/generate-update-manifest.mjs --keygen
 *   node scripts/generate-update-manifest.mjs \
 *     --apk path/to/app.apk \
 *     --version 1.0.1 \
 *     --version-code 10001 \
 *     --apk-url https://github.com/owner/repo/releases/download/v1.0.1/doop-v1.0.1-arm64-v8a.apk \
 *     --signer-sha256 <64-hex> \
 *     --out-dir dist-release
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--keygen') {
      args.keygen = true;
    } else if (a === '--mandatory') {
      args.mandatory = true;
    } else if (a.startsWith('--') && i + 1 < argv.length) {
      args[a.slice(2)] = argv[++i];
    }
  }
  return args;
}

const args = parseArgs(process.argv);

if (args.keygen) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  console.log('=== UPDATE_PUBLIC_KEY (Base64 SPKI DER — safe to embed in Android BuildConfig) ===');
  console.log(publicKey.toString('base64'));
  console.log('\n=== UPDATE_MANIFEST_PRIVATE_KEY_PEM (Secret — store ONLY in GitHub Secrets) ===');
  console.log(privateKey);
  process.exit(0);
}

const required = ['apk', 'version', 'version-code', 'apk-url', 'out-dir'];
for (const key of required) {
  if (!args[key]) {
    console.error(`Missing required argument --${key}`);
    process.exit(1);
  }
}

const privateKeyPem = process.env.UPDATE_MANIFEST_PRIVATE_KEY_PEM;
if (!privateKeyPem || !privateKeyPem.includes('PRIVATE KEY')) {
  console.error('UPDATE_MANIFEST_PRIVATE_KEY_PEM environment variable is required.');
  process.exit(1);
}

const apkPath = path.resolve(args.apk);
const apkBytes = fs.readFileSync(apkPath);
const apkSha256 = crypto.createHash('sha256').update(apkBytes).digest('hex');

const manifest = {
  schemaVersion: 1,
  packageName: args['package-name'] || 'in.kulesika.doop',
  versionCode: Number(args['version-code']),
  versionName: args.version.replace(/^v/i, ''),
  minSdkVersion: Number(args['min-sdk'] || 24),
  mandatory: Boolean(args.mandatory),
  publishedAt: new Date().toISOString(),
  releaseNotes: args['release-notes'] || `Doop ${args.version}`,
  apkUrl: args['apk-url'],
  apkSha256,
  apkSizeBytes: apkBytes.length,
  signerCertSha256: (args['signer-sha256'] || '').toLowerCase(),
};

const outDir = path.resolve(args['out-dir']);
fs.mkdirSync(outDir, { recursive: true });

const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
const signature = crypto.sign('sha256', manifestBytes, privateKeyPem);

fs.writeFileSync(path.join(outDir, 'update.json'), manifestBytes);
fs.writeFileSync(path.join(outDir, 'update.json.sig'), signature.toString('base64') + '\n');
console.log(`Generated signed update.json and update.json.sig in ${outDir}`);
