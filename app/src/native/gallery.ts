/**
 * Typed bridge to the Android native module (GalleryModule.kt).
 *
 * React Native cannot read image pixels itself, so the native side does the
 * MediaStore query and decoding and hands back raw RGBA.
 */
import { NativeModules, PermissionsAndroid } from 'react-native';

const { Gallery } = NativeModules;

export type GalleryImage = {
  id: number;
  uri: string;
  width: number;
  height: number;
  dateTaken: number;
};

export type DecodedImage = {
  width: number;
  height: number;
  rgba: Uint8Array;
};

/** Long edge the decoder targets. 640 matches SCRFD's native 640 input. */
export const DECODE_MAX_EDGE = 640;

function required<T>(value: T | undefined | null, what: string): T {
  if (!value) {
    throw new Error(`Native module missing: ${what}`);
  }
  return value;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_MAP = new Int32Array(256).fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_MAP[B64_CHARS.charCodeAt(i)] = i;
}

/** Decode base64 into bytes without pulling in a Buffer polyfill or running slow indexOf scans. */
function fromBase64(b64: string): Uint8Array {
  const len = b64.length;
  let validLen = len;
  while (validLen > 0 && b64.charCodeAt(validLen - 1) === 61) {
    validLen--;
  }
  const outLen = Math.floor((validLen * 3) / 4);
  const out = new Uint8Array(outLen);
  let o = 0;
  let i = 0;
  while (i < len && o < outLen) {
    const c0 = B64_MAP[b64.charCodeAt(i++)] ?? -1;
    const c1 = B64_MAP[b64.charCodeAt(i++)] ?? -1;
    const c2 = B64_MAP[b64.charCodeAt(i++)] ?? -1;
    const c3 = B64_MAP[b64.charCodeAt(i++)] ?? -1;
    if (c0 < 0 || c1 < 0) break;
    const n = (c0 << 18) | (c1 << 12) | (Math.max(0, c2) << 6) | Math.max(0, c3);
    out[o++] = (n >> 16) & 0xff;
    if (c2 >= 0 && o < outLen) out[o++] = (n >> 8) & 0xff;
    if (c3 >= 0 && o < outLen) out[o++] = n & 0xff;
  }
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] + (i + 1 < bytes.length ? chars[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? chars[n & 63] : '=');
  }
  return out;
}

export const GalleryNative = {
  requiredPermission: (): Promise<string> => required(Gallery, 'Gallery').requiredPermission(),

  requestPermission: async (): Promise<boolean> => {
    try {
      const name = await required(Gallery, 'Gallery').requiredPermission();
      const result = await PermissionsAndroid.request(name as never);
      return result === PermissionsAndroid.RESULTS.GRANTED;
    } catch {
      return false;
    }
  },

  listImages: (): Promise<GalleryImage[]> => required(Gallery, 'Gallery').listImages(),

  async decodeImage(id: number, maxEdge: number = DECODE_MAX_EDGE): Promise<DecodedImage> {
    const r = await required(Gallery, 'Gallery').decodeImage(id, maxEdge);
    return { width: r.width, height: r.height, rgba: fromBase64(r.rgba) };
  },

  async cropThumbnail(
    id: number,
    box: [number, number, number, number],
    maxEdge = 256,
  ): Promise<string> {
    const r = await required(Gallery, 'Gallery').cropThumbnail(
      id,
      Math.round(box[0]),
      Math.round(box[1]),
      Math.round(box[2]),
      Math.round(box[3]),
      maxEdge,
    );
    return `data:image/jpeg;base64,${r.jpeg}`;
  },

  readText: (name: string): Promise<string | null> => required(Gallery, 'Gallery').readText(name),
  writeText: (name: string, text: string): Promise<boolean> =>
    required(Gallery, 'Gallery').writeText(name, text),
  getModelPath: (name: string): Promise<string> =>
    required(Gallery, 'Gallery').getModelPath(name),
};