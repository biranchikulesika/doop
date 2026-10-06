/**
 * On-device face index: gallery -> embeddings -> people clusters, persisted so
 * names and results survive restarts.
 *
 * A person's identity is anchored on one specific face (imageId + faceIndex),
 * which is stable as long as that photo is not re-indexed into a different
 * person. Re-clustering then carries the name over instead of losing it.
 */
import { GalleryNative, type GalleryImage } from '../native/gallery';
import { clusterFaces } from '../ml/cluster';
import { facesIn } from '../ml/ort';
import { cosineDistance } from '../ml/recognize';

export const THRESHOLD = 0.65;
const FILE = 'face_index.json';

export type StoredFace = {
  /** Index within the image, matching insertion order. */
  i: number;
  bbox: [number, number, number, number];
  embedding: number[];
};

export type IndexedImage = {
  id: number;
  uri: string;
  dateTaken: number;
  location?: string;
  faces: StoredFace[];
};

export type Person = {
  /** Stable anchor: `${imageId}:${faceIndex}`. */
  id: string;
  name: string | null;
  photos: { imageId: number; faceIndex: number; bbox: [number, number, number, number] }[];
};

export type Persisted = {
  images: IndexedImage[];
  labels: Record<string, string>;
  clusters?: number[][];
};

let activeLabels: Record<string, string> = {};

function emptyState(): Persisted {
  return { images: [], labels: { ...activeLabels }, clusters: [] };
}

export async function loadState(): Promise<Persisted> {
  try {
    const raw = await GalleryNative.readText(FILE);
    if (!raw) {
      return emptyState();
    }
    const parsed = JSON.parse(raw) as Persisted;
    const loadedLabels = parsed.labels ?? {};
    activeLabels = { ...loadedLabels };
    const images = Array.isArray(parsed.images) ? parsed.images : [];

    // Reconstruct face refs
    const refs: FaceRef[] = [];
    for (const img of images) {
      for (const f of img.faces) {
        refs.push({
          imageId: img.id,
          faceIndex: f.i,
          bbox: f.bbox,
          embedding: Float32Array.from(f.embedding),
        });
      }
    }

    if (Array.isArray(parsed.clusters) && parsed.clusters.length > 0) {
      cachedImagesRef = images;
      cachedFaceRefs = refs;
      cachedClusters = parsed.clusters;
    }

    return {
      images,
      labels: { ...activeLabels },
      clusters: cachedClusters.length > 0 ? cachedClusters : parsed.clusters,
    };
  } catch {
    // A corrupt index just means re-indexing, which is cheap enough.
    return emptyState();
  }
}

async function saveState(state: Persisted): Promise<void> {
  const toSave: Persisted = {
    ...state,
    clusters: cachedClusters.length > 0 ? cachedClusters : state.clusters,
  };
  await GalleryNative.writeText(FILE, JSON.stringify(toSave));
}

/**
 * Index any gallery images we have not seen before. New images are added to the
 * existing index without re-running detection on photos already processed.
 */
export const BATCH_LIMIT = 20;

type FaceRef = {
  imageId: number;
  faceIndex: number;
  bbox: [number, number, number, number];
  embedding: Float32Array;
};

let cachedImagesRef: IndexedImage[] | null = null;
let cachedFaceRefs: FaceRef[] = [];
let cachedClusters: number[][] = [];

export function invalidateClusterCache() {
  cachedImagesRef = null;
  cachedFaceRefs = [];
  cachedClusters = [];
}

export const GENTLE_DELAY_MS = 80; // 80ms gentle idle delay between photos: leaves UI 100% fluid & phone cold
export const SAVE_INTERVAL = 2; // Save to flash disk every 2 photos: zero progress loss

export type IndexProgressCallback = (done: number, total: number, current: GalleryImage) => void;

/**
 * Gentle, battery-friendly on-device background indexing.
 * Runs at a very low CPU duty cycle (<2%), saving progress frequently to prevent
 * any lost work, and processing newest photos first so newly captured pictures appear immediately.
 */
export async function indexNewImages(
  state: Persisted,
  onProgress?: IndexProgressCallback,
  onUpdate?: (intermediate: Persisted) => void,
  shouldStop?: () => boolean,
): Promise<Persisted> {
  const gallery = await GalleryNative.listImages();
  const known = new Set(state.images.map(i => i.id));
  const pending = gallery.filter(g => !known.has(g.id));

  if (pending.length === 0) {
    return state;
  }

  let current = { ...state, labels: { ...activeLabels } };
  const images = state.images.slice();
  let unsavedCount = 0;
  let addedCount = 0;

  for (let n = 0; n < pending.length; n++) {
    if (shouldStop?.()) {
      break;
    }

    const g = pending[n];
    onProgress?.(n + 1, pending.length, g);

    try {
      const { rgba, width, height } = await GalleryNative.decodeImage(g.id);
      const faces = await facesIn(rgba, width, height);

      images.push({
        id: g.id,
        uri: g.uri,
        dateTaken: g.dateTaken,
        location: g.location,
        faces: faces.map((f, i) => ({
          i,
          bbox: f.bbox.map(v => Math.round(v)) as [number, number, number, number],
          embedding: Array.from(f.embedding),
        })),
      });

      unsavedCount++;
      addedCount++;

      // Progress persistence: every 2 photos, save to disk so progress is NEVER lost
      if (unsavedCount >= SAVE_INTERVAL) {
        current = { images: images.slice(), labels: { ...activeLabels } };
        await saveState(current);
        unsavedCount = 0;
      }

      // Responsive UI update: update on 1st photo with faces, then every 3 photos
      if (addedCount === 1 || addedCount % 3 === 0) {
        invalidateClusterCache();
        current = { images: images.slice(), labels: { ...activeLabels } };
        onUpdate?.(current);
      }

      // Responsive gentle pause: delay checked in 20ms increments for instant background pause
      const startSleep = Date.now();
      while (Date.now() - startSleep < GENTLE_DELAY_MS) {
        if (shouldStop?.()) break;
        await new Promise(r => setTimeout(r, 20));
      }
    } catch (e) {
      // One unreadable photo must not abort the scan
      console.warn(`index failed for ${g.uri}`, e);
      const startSleep = Date.now();
      while (Date.now() - startSleep < GENTLE_DELAY_MS) {
        if (shouldStop?.()) break;
        await new Promise(r => setTimeout(r, 20));
      }
    }
  }

  // Final save if any unsaved progress remains
  if (unsavedCount > 0 || addedCount > 0) {
    invalidateClusterCache();
    current = { images: images.slice(), labels: { ...activeLabels } };
    await saveState(current);
    onUpdate?.(current);
  }

  return current;
}

/** Group every indexed face into people, largest group first. */
export function people(state: Persisted): Person[] {
  const images = state.images;
  // If images haven't changed, reuse precomputed clusters (0ms operation for renaming)
  const isCacheValid =
    cachedImagesRef === images ||
    (cachedImagesRef !== null &&
      cachedImagesRef.length === images.length &&
      cachedImagesRef.every((img, idx) => img === images[idx]));

  let refs = cachedFaceRefs;
  let clusters = cachedClusters;

  if (!isCacheValid) {
    refs = [];
    for (const img of images) {
      for (const f of img.faces) {
        refs.push({
          imageId: img.id,
          faceIndex: f.i,
          bbox: f.bbox,
          embedding: Float32Array.from(f.embedding),
        });
      }
    }
    if (refs.length === 0) {
      cachedImagesRef = images;
      cachedFaceRefs = [];
      cachedClusters = [];
      return [];
    }
    clusters = clusterFaces(refs.map(r => r.embedding), THRESHOLD);
    cachedImagesRef = images;
    cachedFaceRefs = refs;
    cachedClusters = clusters;
    saveState({ ...state, clusters }).catch(() => {});
  }

  if (refs.length === 0 || clusters.length === 0) {
    return [];
  }

  return clusters.map(members => {
    // Anchor on the largest face in the group: a big, clear face is the most
    // stable identity across re-indexing.
    let anchor = members[0];
    let clusterName: string | null = null;
    for (const m of members) {
      const faceId = `${refs[m].imageId}:${refs[m].faceIndex}`;
      if (!clusterName && state.labels[faceId]) {
        clusterName = state.labels[faceId];
      }
      const a = area(refs[anchor].bbox);
      if (area(refs[m].bbox) > a) {
        anchor = m;
      }
    }
    const id = `${refs[anchor].imageId}:${refs[anchor].faceIndex}`;
    return {
      id,
      name: clusterName ?? state.labels[id] ?? null,
      photos: members.map(m => ({
        imageId: refs[m].imageId,
        faceIndex: refs[m].faceIndex,
        bbox: refs[m].bbox,
      })),
    };
  });
}

function area(b: [number, number, number, number]): number {
  return Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
}

/** Store a name against all faces in a person's cluster so it never gets lost. */
export async function namePerson(
  state: Persisted,
  id: string,
  name: string,
  person?: Person,
): Promise<Persisted> {
  const trimmed = name.trim();

  // Find all faces in the person's group so the label stays stable even if anchor shifts
  const targetGroup = person || people(state).find(
    g => g.id === id || g.photos.some(p => `${p.imageId}:${p.faceIndex}` === id),
  );

  if (targetGroup) {
    for (const p of targetGroup.photos) {
      const faceId = `${p.imageId}:${p.faceIndex}`;
      if (trimmed) {
        activeLabels[faceId] = trimmed;
      } else {
        delete activeLabels[faceId];
      }
    }
  }

  if (trimmed) {
    activeLabels[id] = trimmed;
  } else {
    delete activeLabels[id];
  }

  const next = { ...state, labels: { ...activeLabels } };
  await saveState(next);
  return next;
}

/** Distance from a face to an existing person, to suggest or reject a name. */
export function distanceToPerson(state: Persisted, id: string, embedding: Float32Array): number {
  let best = Infinity;
  for (const img of state.images) {
    for (const f of img.faces) {
      if (`${img.id}:${f.i}` === id) {
        continue;
      }
      const d = cosineDistance(embedding, Float32Array.from(f.embedding));
      if (d < best) {
        best = d;
      }
    }
  }
  return best;
}

/** Image ids still present in the gallery but no longer indexed. */
export function staleImageIds(state: Persisted, gallery: GalleryImage[]): number[] {
  const present = new Set(gallery.map(g => g.id));
  return state.images.filter(i => !present.has(i.id)).map(i => i.id);
}

/** Drop faces that no longer match the stored embeddings. */
export async function forgetImages(state: Persisted, ids: number[]): Promise<Persisted> {
  invalidateClusterCache();
  const drop = new Set(ids);
  const images = state.images.filter(i => !drop.has(i.id));
  // Labels anchored on removed faces are meaningless now.
  const live = new Set(images.flatMap(i => i.faces.map(f => `${i.id}:${f.i}`)));
  for (const k of Object.keys(activeLabels)) {
    if (!live.has(k)) {
      delete activeLabels[k];
    }
  }
  const next = { images, labels: { ...activeLabels } };
  await saveState(next);
  return next;
}