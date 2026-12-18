/**
 * Typed bridge to the Android native module (GalleryModule.kt).
 *
 * React Native cannot read image pixels itself, so the native side does the
 * MediaStore query and decoding and hands back raw RGBA.
 */
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';

const { Gallery } = NativeModules;

export type GalleryImage = {
  id: number;
  uri: string;
  thumbUri?: string;
  width: number;
  height: number;
  dateTaken: number;
  location?: string;
  mediaType?: 'image' | 'video';
  durationMs?: number;
};

export type DecodedImage = {
  width: number;
  height: number;
  rgba: Uint8Array;
};

/**
 * Long edge the decoder targets — and, on Android, the side of the exact
 * square letterbox decodeImage returns (width === height === 640): Kotlin now
 * does the downscale + letterbox natively (mirroring the old JS letterbox in
 * scrfd.ts), so JS only base64-decodes and normalizes. 640 matches SCRFD's
 * native input.
 */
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

function toBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    chunks.push(
      B64_CHARS[(n >> 18) & 63] +
        B64_CHARS[(n >> 12) & 63] +
        (has1 ? B64_CHARS[(n >> 6) & 63] : '=') +
        (has2 ? B64_CHARS[n & 63] : '='),
    );
  }
  return chunks.join('');
}


export const GalleryNative = {
  requiredPermission: (): Promise<string> => required(Gallery, 'Gallery').requiredPermission(),

  requestPermission: async (): Promise<boolean> => {
    try {
      const name = await required(Gallery, 'Gallery').requiredPermission();
      if (Platform.OS === 'android' && Platform.Version >= 33) {
        const results = await PermissionsAndroid.requestMultiple([
          'android.permission.READ_MEDIA_IMAGES' as never,
          'android.permission.READ_MEDIA_VIDEO' as never,
          'android.permission.ACCESS_MEDIA_LOCATION' as never,
        ]);
        return (
          results['android.permission.READ_MEDIA_IMAGES'] ===
          PermissionsAndroid.RESULTS.GRANTED
        );
      }
      if (Platform.OS === 'android' && Platform.Version >= 29) {
        const results = await PermissionsAndroid.requestMultiple([
          name as never,
          'android.permission.ACCESS_MEDIA_LOCATION' as never,
        ]);
        return results[name as never] === PermissionsAndroid.RESULTS.GRANTED;
      }
      const result = await PermissionsAndroid.request(name as never);
      return result === PermissionsAndroid.RESULTS.GRANTED;
    } catch {
      return false;
    }
  },

  listImages: (): Promise<GalleryImage[]> => required(Gallery, 'Gallery').listImages(),

  listImagesPage: (
    limit: number,
    offset: number
  ): Promise<{ items: GalleryImage[]; hasMore: boolean }> =>
    required(Gallery, 'Gallery').listImagesPage(limit, offset),

  getMediaFingerprint: (): Promise<string> =>
    required(Gallery, 'Gallery').getMediaFingerprint(),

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
    return r.uri || (r.jpeg ? `data:image/jpeg;base64,${r.jpeg}` : '');
  },

  sharePhoto: (mimeType: string, uri: string): Promise<void> =>
    required(Gallery, 'Gallery').sharePhoto(mimeType, uri),

  copyToClipboard: (uri: string): Promise<boolean> =>
    required(Gallery, 'Gallery').copyToClipboard(uri),

  extractMotionPhotoVideo: (
    id: number,
  ): Promise<{ isMotionPhoto: boolean; uri?: string }> =>
    required(Gallery, 'Gallery').extractMotionPhotoVideo(id),
  deletePhoto: (id: number): Promise<boolean> => required(Gallery, 'Gallery').deletePhoto(id),
  getMetadata: (id: number): Promise<Record<string, unknown>> =>
    required(Gallery, 'Gallery').getMetadata(id),
  readText: (name: string): Promise<string | null> => required(Gallery, 'Gallery').readText(name),
  writeText: (name: string, text: string): Promise<boolean> =>
    required(Gallery, 'Gallery').writeText(name, text),
  getModelPath: (name: string): Promise<string> =>
    required(Gallery, 'Gallery').getModelPath(name),

  async clusterEmbeddings(
    embeddings: Float32Array[],
    threshold: number,
  ): Promise<number[][] | null> {
    if (Platform.OS !== 'android' || !Gallery?.clusterEmbeddings) return null;
    if (embeddings.length === 0) return [];
    const n = embeddings.length;
    const dim = embeddings[0].length;
    const flat = new Float32Array(n * dim);
    for (let i = 0; i < n; i++) {
      flat.set(embeddings[i], i * dim);
    }
    const bytes = new Uint8Array(flat.buffer, flat.byteOffset, flat.byteLength);
    return Gallery.clusterEmbeddings(toBase64(bytes), n, dim, threshold);
  },

  syncMedia: (): Promise<{
    totalActive: number;
    inserted: number;
    updated: number;
    deleted: number;
  }> => required(Gallery, 'Gallery').syncMedia(),

  listMediaFromDb: (
    limit: number,
    offset: number,
  ): Promise<{ items: GalleryImage[]; hasMore: boolean }> =>
    required(Gallery, 'Gallery').listMediaFromDb(limit, offset),

  getPendingFaceJobsDb: (limit: number): Promise<GalleryImage[]> =>
    required(Gallery, 'Gallery').getPendingFaceJobsDb(limit),

  saveFaceObservationsDb: (
    mediaMsId: number,
    faces: { bbox: [number, number, number, number]; score: number; kps: number[] }[],
    embeddings: Float32Array[],
  ): Promise<boolean> => {
    const dim = embeddings[0]?.length ?? 512;
    const flat = new Float32Array(embeddings.length * dim);
    for (let i = 0; i < embeddings.length; i++) {
      flat.set(embeddings[i], i * dim);
    }
    const bytes = new Uint8Array(flat.buffer, flat.byteOffset, flat.byteLength);
    return required(Gallery, 'Gallery').saveFaceObservationsDb(
      mediaMsId,
      JSON.stringify(faces),
      embeddings.length > 0 ? toBase64(bytes) : '',
    );
  },

  failFaceJobDb: (mediaMsId: number, errorMsg: string): Promise<boolean> =>
    required(Gallery, 'Gallery').failFaceJobDb(mediaMsId, errorMsg),

  clusterFromDb: (threshold: number): Promise<number> =>
    required(Gallery, 'Gallery').clusterFromDb(threshold),

  getPeopleFromDb: (): Promise<
    {
      id: string;
      name: string | null;
      isFavorite?: boolean;
      photos: { imageId: number; faceIndex: number; bbox: [number, number, number, number] }[];
    }[]
  > => required(Gallery, 'Gallery').getPeopleFromDb(),

  setPersonNameDb: (stableUid: string, name: string): Promise<boolean> =>
    required(Gallery, 'Gallery').setPersonNameDb(stableUid, name),

  resolvePersonMatchDb: (uidA: string, uidB: string, verdict: string): Promise<boolean> =>
    required(Gallery, 'Gallery').resolvePersonMatchDb(uidA, uidB, verdict),
  getAmbiguousPairDb: (): Promise<{ aUid: string; bUid: string; distance: number } | null> =>
    required(Gallery, 'Gallery').getAmbiguousPairDb(),
  detachFacesFromPersonDb: (personUid: string, mediastoreIds: number[]): Promise<string | null> =>
    required(Gallery, 'Gallery').detachFacesFromPersonDb(personUid, mediastoreIds),
  getPersonMergeHistoryDb: (
    personUid: string,
  ): Promise<Array<{ id: number; sourceUid: string; sourceName?: string; faceCount: number; mergedAtMs: number }>> =>
    required(Gallery, 'Gallery').getPersonMergeHistoryDb(personUid),
  unmergePersonDb: (mergeId: number): Promise<boolean> =>
    required(Gallery, 'Gallery').unmergePersonDb(mergeId),

  getDeviceHealth: (): Promise<{
    thermalStatus: number;
    batteryPct: number;
    isCharging: boolean;
  }> => required(Gallery, 'Gallery').getDeviceHealth(),

  /** Moves or restores MediaStore items using Android 11+ `MediaStore.createTrashRequest`. */
  trashMedia: (ids: number[], isTrashed: boolean): Promise<boolean> =>
    required(Gallery, 'Gallery').trashMedia(ids, isTrashed),

  /** Samples video keyframes at `fps` (capped at `maxFrames`, scaled to `<= maxDim`). */
  extractVideoFrames: (
    id: number,
    fps?: number,
    maxFrames?: number,
    maxDim?: number
  ): Promise<Array<{ timestampMs: number; width: number; height: number; rgbaBase64: string }>> =>
    required(Gallery, 'Gallery').extractVideoFrames(id, fps ?? 1, maxFrames ?? 60, maxDim ?? 640),

  /** Returns persisted pet observations (`obs_type = 'pet'`) from SQLite. */
  getPetsFromDb: (): Promise<any[]> =>
    required(Gallery, 'Gallery').getPetsFromDb(),

  /** Persists pet detections for a MediaStore ID into `observations`. */
  savePetObservationsDb: (id: number, detectionsJson: string): Promise<boolean> =>
    required(Gallery, 'Gallery').savePetObservationsDb(id, detectionsJson),

  /** Extracts on-device OCR text via ML Kit and stores it under `obs_type = 'ocr_block'`. */
  extractTextFromMedia: (id: number): Promise<string> =>
    required(Gallery, 'Gallery').extractTextFromMedia(id),

  /** Searches `ocr_block` observations for a case-insensitive substring match. */
  searchOcrDb: (query: string): Promise<number[]> =>
    required(Gallery, 'Gallery').searchOcrDb(query),

  /** Persists a generic AI observation (`scene`, `doc_type`, `expression`, etc.) into SQLite. */
  saveObservationDb: (
    id: number,
    obsType: string,
    modelId: string,
    label: string,
    confidence: number
  ): Promise<boolean> =>
    required(Gallery, 'Gallery').saveObservationDb(id, obsType, modelId, label, confidence),

  /** Queries all indexed `observations` (`ocr_block`, `scene`, `doc_type`, `expression`, `outfit`, `pet`). */
  searchObservationsDb: (query: string): Promise<number[]> =>
    required(Gallery, 'Gallery').searchObservationsDb(query),

  /** Computes and stores a 64-bit perceptual `dHash` (`9x8` grayscale) for duplicate detection. */
  computeDHashDb: (id: number): Promise<string> =>
    required(Gallery, 'Gallery').computeDHashDb(id),

  /** Returns groups of `mediastore_id`s sharing an identical `dHash`. */
  getDuplicateGroupsDb: (): Promise<Array<{ dhash: string; mediaIds: number[]; suggestedKeepMediaId?: number }>> =>
    required(Gallery, 'Gallery').getDuplicateGroupsDb(),
  readModelText: (fileName: string): Promise<string> =>
    required(Gallery, 'Gallery').readModelText(fileName),
  saveMediaEmbeddingDb: (mediastoreId: number, modelId: string, vector: Float32Array): Promise<boolean> =>
    required(Gallery, 'Gallery').saveMediaEmbeddingDb(
      mediastoreId,
      modelId,
      toBase64(new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)),
    ),
  searchMediaByEmbeddingDb: (
    modelId: string,
    vector: Float32Array,
    limit = 100,
    minSimilarity = 0.22,
  ): Promise<Array<{ mediastoreId: number; score: number }>> =>
    required(Gallery, 'Gallery').searchMediaByEmbeddingDb(
      modelId,
      toBase64(new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength)),
      limit,
      minSimilarity,
    ),
  getMediaWithoutEmbeddingDb: (modelId: string, limit = 100): Promise<number[]> =>
    required(Gallery, 'Gallery').getMediaWithoutEmbeddingDb(modelId, limit),
  setMediaHiddenDb: (mediastoreIds: number[], hidden: boolean): Promise<boolean> =>
    required(Gallery, 'Gallery').setMediaHiddenDb(mediastoreIds, hidden),
  getHiddenMediaIdsDb: (): Promise<number[]> =>
    required(Gallery, 'Gallery').getHiddenMediaIdsDb(),

  /** Clusters media by 6-hour `date_taken_ms` gaps (`>= 4` items) into `collections`. */
  buildEventCollectionsDb: (): Promise<number> =>
    required(Gallery, 'Gallery').buildEventCollectionsDb(),

  /** Returns persisted event/memory collections with their `mediastore_id`s. */
  getCollectionsDb: (): Promise<Array<{ id: number; title: string; startMs: number; endMs: number; mediaIds: number[] }>> =>
    required(Gallery, 'Gallery').getCollectionsDb(),
};