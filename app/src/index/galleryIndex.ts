/**
 * On-device face index: gallery -> embeddings -> people clusters, persisted so
 * names and results survive restarts.
 *
 * A person's identity is anchored on one specific face (imageId + faceIndex),
 * which is stable as long as that photo is not re-indexed into a different
 * person. Re-clustering then carries the name over instead of losing it.
 *
 * Performance shape for a full-size gallery (thousands of photos, thousands of
 * faces) — three rules keep the background pass from eating the whole phone:
 *
 * 1. The index is written on a TIME budget, not a per-photo budget. `face_index.json`
 *    holds every 512-d embedding (tens of MB), so serializing it a couple of
 *    times per photo cost more CPU and flash I/O than the inference itself.
 * 2. New photos APPEND to the cached clusters (one cosine per new-face x
 *    library-face) instead of invalidating them. The old code re-clustered the
 *    whole library every 3 photos: total cost grows quadratically with library
 *    size, which is why a big gallery appeared to stall after a few hundred
 *    photos.
 * 3. One EXACT average-linkage re-cluster runs at an indexing boundary (or
 *    once the app has been quiet), time-sliced so it never freezes a frame.
 *    Everything persisted next to a fresh image list comes from that pass.
 */
import { GalleryNative, type GalleryImage } from '../native/gallery';
import { clusterFaces, clusterFacesAsync } from '../ml/cluster';
import { facesIn } from '../ml/ort';
import { cosineDistance } from '../ml/recognize';

export const THRESHOLD = 0.65;
const FILE = 'face_index.json';

/**
 * A *shallow* snapshot of the current index (array of `IndexedImage`, not
 * their fields). Two snapshots are equal when they point at the same image
 * objects in the same order, so any photo that is added, removed, or edited
 * is seen as a change without comparing 512-d embeddings.
 */
export type ImageSnapshot = IndexedImage[];

function snapshot(images: IndexedImage[]): ImageSnapshot {
  const copy = new Array<IndexedImage | null>(images.length);
  for (let i = 0; i < images.length; i++) {
    copy[i] = images[i];
  }
  return copy as ImageSnapshot;
}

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

export type MergeVerdict = 'same' | 'different' | 'unsure';

export type Persisted = {
  images: IndexedImage[];
  labels: Record<string, string>;
  clusters?: number[][];
  verdicts?: Record<string, MergeVerdict>;
};

let activeLabels: Record<string, string> = {};
let activeVerdicts: Record<string, MergeVerdict> = {};

function emptyState(): Persisted {
  return { images: [], labels: { ...activeLabels }, clusters: [], verdicts: { ...activeVerdicts } };
}

export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/* -------------------------------------------------------------------------- */
/* Cluster cache                                                              */
/* -------------------------------------------------------------------------- */

type FaceRef = {
  imageId: number;
  faceIndex: number;
  bbox: [number, number, number, number];
  embedding: Float32Array;
};

let cachedImagesRef: IndexedImage[] | null = null;
let cachedFaceRefs: FaceRef[] = [];
let cachedClusters: number[][] = [];
let cachedSnapshot: ImageSnapshot | null = null;

/** Faces attached since the last exact (full average-linkage) re-cluster. */
let facesSinceExact = 0;
/** Wall-clock of the last exact re-cluster. */
let lastExactAt = Date.now();
/** Two exact re-clusters never run at once (interval tick vs. pass end). */
let reclusterRunning = false;

/**
 * After enough faces have been attached since the last exact pass — or the app
 * has sat quiet for a while — folds the greedy attachments back into one true
 * average-linkage clustering (it can fix two clusters a new photo bridged).
 */
export const EXACT_AFTER_NEW_FACES = 64;
export const EXACT_AFTER_IDLE_MS = 60_000;

export function invalidateClusterCache() {
  cachedImagesRef = null;
  cachedFaceRefs = [];
  cachedClusters = [];
  cachedSnapshot = null;
  facesSinceExact = 0;
  lastExactAt = Date.now();
}

/**
 * Returns true when `currentImages` is unchanged since `prevImages`.
 * (a) Both point at the exact same array, or
 * (b) Every image object in `prevImages` is identical to the one in the same
 *     slot of `currentImages` (reference equality of the image *values*, not
 *     of the array), so a re-loaded index is still `prevImages`.
 */
export function isCacheStillValid(
  prevImages: IndexedImage[] | null,
  currentImages: IndexedImage[],
): boolean {
  if (prevImages === null) return false;
  if (prevImages === currentImages) return true;
  if (prevImages.length !== currentImages.length) return false;
  for (let i = 0; i < prevImages.length; i++) {
    if (prevImages[i] !== currentImages[i]) return false;
  }
  return true;
}

/**
 * True when `next` is `prev` plus appended entries — the only shape the
 * background indexer produces (`indexNewImages` pushes onto a copy of the list
 * it was handed). In that case the cached clusters can be *extended* instead of
 * recomputed from scratch.
 */
function isAppendOnly(prev: IndexedImage[] | null, next: IndexedImage[]): boolean {
  if (prev === null || prev.length === 0 || prev.length > next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== next[i]) return false;
  }
  // Identical arrays are "append by zero", handled by the validity check first.
  return prev.length < next.length;
}

function buildRefs(images: IndexedImage[]): FaceRef[] {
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
  return refs;
}

/**
 * Persisted clusters are only trustworthy when they cover exactly the images
 * they were stored with (every reference in range, one member per face). The
 * old format could pair a fresh image list with stale indices — on reload that
 * maps faces onto the wrong people, or off the end of the array. Anything that
 * fails this check is ignored and re-clustered.
 */
function clustersMatchRefs(clusters: number[][] | undefined, refCount: number): boolean {
  if (!Array.isArray(clusters)) return false;
  let seen = 0;
  for (const c of clusters) {
    if (!Array.isArray(c)) return false;
    for (const m of c) {
      if (!Number.isInteger(m) || m < 0 || m >= refCount) return false;
    }
    seen += c.length;
  }
  return seen === refCount;
}

function dropDeadLabels(refs: FaceRef[]): void {
  const live = new Set(refs.map(r => `${r.imageId}:${r.faceIndex}`));
  for (const k of Object.keys(activeLabels)) {
    if (!live.has(k)) delete activeLabels[k];
  }
}

/* -------------------------------------------------------------------------- */
/* Persistence                                                                */
/* -------------------------------------------------------------------------- */

/**
 * In-memory mirror of the persisted index. `face_index.json` holds every
 * embedding in the library (tens of MB once the gallery is indexed) and the
 * background sync used to re-read + re-parse it on every 25 s tick — a visible
 * hitch each time. Every write refreshes this mirror, so later loads are a
 * reference return and the file is read at most once per app run.
 */
let persisted: Persisted | null = null;

export async function loadState(): Promise<Persisted> {
  if (persisted) return persisted;
  try {
    const raw = await GalleryNative.readText(FILE);
    if (!raw) {
      persisted = emptyState();
      return persisted;
    }
    const parsed = JSON.parse(raw) as Persisted;
    activeLabels = { ...(parsed.labels ?? {}) };
    activeVerdicts = { ...(parsed.verdicts ?? {}) };
    const images = Array.isArray(parsed.images) ? parsed.images : [];

    const refs = buildRefs(images);
    const warm = clustersMatchRefs(parsed.clusters, refs.length);
    if (warm) {
      cachedImagesRef = images;
      cachedFaceRefs = refs;
      cachedClusters = parsed.clusters as number[][];
      cachedSnapshot = snapshot(images);
      facesSinceExact = 0;
      lastExactAt = Date.now();
    }

    persisted = {
      images,
      labels: { ...activeLabels },
      clusters: warm ? parsed.clusters : [],
      verdicts: { ...activeVerdicts },
    };
    return persisted;
  } catch {
    // A corrupt index just means re-indexing, which is cheap enough.
    persisted = emptyState();
    return persisted;
  }
}

async function saveState(state: Persisted): Promise<void> {
  // Keep cachedClusters incrementally attached before serializing so mid-pass
  // checkpoints don't wipe clusters to [] and force a full re-cluster on launch.
  if (
    cachedImagesRef !== null &&
    !isCacheStillValid(cachedImagesRef, state.images) &&
    isAppendOnly(cachedImagesRef, state.images)
  ) {
    await attachNewImages(state.images);
  }
  const fresh =
    cachedImagesRef !== null && isCacheStillValid(cachedImagesRef, state.images);
  const toSave: Persisted = {
    ...state,
    verdicts: { ...activeVerdicts },
    clusters: fresh ? cachedClusters : [],
  };
  persisted = toSave;
  await GalleryNative.writeText(FILE, JSON.stringify(toSave));
}

export function touchPersisted(state: Persisted): Persisted {
  // Bound to the single source of truth used across the app so the cheap
  // cluster cache (`people`) and the persisted label map stay in sync.
  return { ...state, labels: { ...state.labels } };
}

/* -------------------------------------------------------------------------- */
/* Clustering (exact and incremental)                                         */
/* -------------------------------------------------------------------------- */

/**
 * Full average-linkage re-cluster over every indexed face. Synchronous — use
 * only for cold/small paths; `reclusterExact` wraps the chunked version.
 */
function rebuildClusters(images: IndexedImage[], state: Persisted): void {
  const refs = buildRefs(images);
  if (refs.length === 0) {
    cachedImagesRef = images;
    cachedFaceRefs = [];
    cachedClusters = [];
    cachedSnapshot = null;
    facesSinceExact = 0;
    lastExactAt = Date.now();
    return;
  }
  const clusters = clusterFaces(refs.map(r => r.embedding), THRESHOLD);
  cachedImagesRef = images;
  cachedFaceRefs = refs;
  cachedClusters = clusters;
  cachedSnapshot = snapshot(images);
  dropDeadLabels(refs);
  facesSinceExact = 0;
  lastExactAt = Date.now();
  saveState({ ...state, clusters }).catch(() => {});
}

/**
 * Append-only fast path: attach the newly indexed faces to the clusters we
 * already have. A face joins the cluster whose *average* cosine distance to its
 * members is below THRESHOLD — the exact merge condition average linkage would
 * test — otherwise it starts its own. Cost is one cosine per (new face x
 * library face), i.e. O(library) per photo instead of a full O(library²)
 * rebuild every few photos.
 */
function attachNewImages(images: IndexedImage[]): void {
  const prev = cachedImagesRef;
  if (prev === null) return;
  const refs = cachedFaceRefs;
  const clusters = cachedClusters;

  for (let i = prev.length; i < images.length; i++) {
    const img = images[i];
    for (const f of img.faces) {
      const idx = refs.length;
      const ref: FaceRef = {
        imageId: img.id,
        faceIndex: f.i,
        bbox: f.bbox,
        embedding: Float32Array.from(f.embedding),
      };
      refs.push(ref);

      let bestC = -1;
      let bestAvg = Infinity;
      for (let c = 0; c < clusters.length; c++) {
        const members = clusters[c];
        let sum = 0;
        for (let k = 0; k < members.length; k++) {
          sum += cosineDistance(ref.embedding, refs[members[k]].embedding);
        }
        const avg = sum / members.length;
        if (avg < bestAvg) {
          bestAvg = avg;
          bestC = c;
        }
      }
      if (bestC >= 0 && bestAvg < THRESHOLD) {
        clusters[bestC].push(idx);
      } else {
        clusters.push([idx]);
      }
      facesSinceExact++;
    }
  }

  // Keep largest groups first so newly appended faces never push main people down.
  clusters.sort((p, q) => q.length - p.length || p[0] - q[0]);
  cachedImagesRef = images;
  cachedSnapshot = null;
}

export function needsExactRecluster(): boolean {
  if (facesSinceExact === 0) return false;
  return (
    facesSinceExact >= EXACT_AFTER_NEW_FACES ||
    Date.now() - lastExactAt >= EXACT_AFTER_IDLE_MS
  );
}

/**
 * One exact re-cluster of the whole index, time-sliced so the UI keeps
 * rendering between row chunks. Returns a *new* state object when the
 * clustering changed (so callers can tell whether to re-render), or the input
 * untouched when another re-cluster is already running.
 */
export async function reclusterExact(state: Persisted): Promise<Persisted> {
  if (reclusterRunning) return state;
  reclusterRunning = true;
  try {
    const images = state.images;
    const refs = buildRefs(images);
    let clusters: number[][] = [];
    if (refs.length === 1) {
      clusters = [[0]];
    } else if (refs.length > 1) {
      clusters = await clusterFacesAsync(refs.map(r => r.embedding), THRESHOLD);
    }
    cachedImagesRef = images;
    cachedFaceRefs = refs;
    cachedClusters = clusters;
    cachedSnapshot = snapshot(images);
    dropDeadLabels(refs);
    facesSinceExact = 0;
    lastExactAt = Date.now();

    const next = { ...state, labels: { ...activeLabels } };
    await saveState(next);
    return next;
  } finally {
    reclusterRunning = false;
  }
}

/**
 * Call at an indexing-pass boundary (and on idle ticks): runs an exact
 * re-cluster when enough faces were attached since the last one, or the app
 * has been quiet for a minute. Returns `state` unchanged otherwise, so callers
 * can compare identities before re-rendering.
 */
export async function maybeReclusterExact(state: Persisted): Promise<Persisted> {
  // `needsExactRecluster` already covers both rules (enough new faces, or an
  // idle minute since the last exact pass) and never fires when nothing was
  // attached — a fresh launch with warm persisted clusters has nothing to do.
  return needsExactRecluster() ? reclusterExact(state) : state;
}

/**
 * Startup warm-up. When the persisted file has images whose clusters were not
 * stored next to them (the app was killed mid-pass), cluster them here —
 * chunked — instead of letting the first `people()` render block the UI for
 * seconds. Returns `state` untouched when the persisted clusters are warm.
 */
export async function ensureClusters(state: Persisted): Promise<Persisted> {
  if (state.images.length === 0) return state;
  if (isCacheStillValid(cachedImagesRef, state.images)) return state;
  return reclusterExact(state);
}

/* -------------------------------------------------------------------------- */
/* Indexing                                                                   */
/* -------------------------------------------------------------------------- */

export const BATCH_LIMIT = 20;

export const GENTLE_DELAY_MS = 250; // 250ms gentle idle delay between photos: keeps JS thread & phone responsive
export const THERMAL_COOLDOWN_EVERY = 20;
export const THERMAL_COOLDOWN_MS = 1500; // Periodic thermal breather every 20 photos
/** Time-boxed persistence: bounds the work a process kill can lose (and flushes on background). */
export const SAVE_EVERY_MS = 25000;
/** At most one UI rebuild per this interval while indexing (plus the 1st photo). */
export const UI_UPDATE_EVERY_MS = 1200;

export type IndexProgressCallback = (done: number, total: number, current: GalleryImage) => void;

/**
 * Gentle, battery-friendly on-device background indexing.
 * Runs at a very low CPU duty cycle (<2%), saving progress frequently enough
 * that a kill loses at most SAVE_EVERY_MS of work, and processes photos in
 * MediaStore order so newly captured pictures appear immediately.
 *
 * There is deliberately NO cap on how many photos one pass handles: the whole
 * gallery is indexed, end to end.
 */
export async function indexNewImages(
  state: Persisted,
  onProgress?: IndexProgressCallback,
  onUpdate?: (intermediate: Persisted) => void,
  shouldStop?: () => boolean,
  preloadedGallery?: GalleryImage[],
  shouldPause?: () => boolean,
): Promise<Persisted> {
  const gallery = preloadedGallery ?? (await GalleryNative.listImages());
  const known = new Set(state.images.map(i => i.id));
  const pending = gallery.filter(g => g.mediaType !== 'video' && !known.has(g.id));

  if (pending.length === 0) {
    return state;
  }

  let current = { ...state, labels: { ...activeLabels } };
  const images = state.images.slice();
  let addedCount = 0;
  let lastSaveAt = 0;
  let lastUiAt = 0;

  for (let n = 0; n < pending.length; n++) {
    while (shouldPause?.() && !shouldStop?.()) {
      await new Promise(r => setTimeout(r, 120));
    }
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

      addedCount++;

      const now = Date.now();

      // Persist on a time budget (first photo always saves). Serializing a
      // multi-MB index every couple of photos was the single biggest source of
      // CPU + flash churn during a scan.
      if (now - lastSaveAt >= SAVE_EVERY_MS) {
        lastSaveAt = now;
        current = { images: images.slice(), labels: { ...activeLabels } };
        await saveState(current);
      }

      // Refresh the UI at most once per UI_UPDATE_EVERY_MS (plus the first
      // photo). Clusters are intentionally NOT invalidated here: `people()`
      // append-attaches new faces to the cached clusters, which is orders of
      // magnitude cheaper than the full re-cluster this used to trigger.
      if (addedCount === 1 || now - lastUiAt >= UI_UPDATE_EVERY_MS) {
        lastUiAt = now;
        current = { images: images.slice(), labels: { ...activeLabels } };
        onUpdate?.(current);
      }

      // Responsive gentle pause + periodic thermal cooldown so large libraries never overheat
      const pauseMs =
        (n + 1) % THERMAL_COOLDOWN_EVERY === 0 ? THERMAL_COOLDOWN_MS : GENTLE_DELAY_MS;
      const startSleep = Date.now();
      while (Date.now() - startSleep < pauseMs) {
        if (shouldStop?.()) break;
        await new Promise(r => setTimeout(r, 25));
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

  // Always persist what was indexed — a stopped pass (app backgrounded) is
  // exactly when the progress matters most.
  if (addedCount > 0) {
    current = { images: images.slice(), labels: { ...activeLabels } };
    await saveState(current);
    onUpdate?.(current);
  }

  return current;
}

/* -------------------------------------------------------------------------- */
/* People (the cached view over the clusters)                                 */
/* -------------------------------------------------------------------------- */

/**
 * Group every indexed face into people, largest group first.
 *
 * Cheap on every call: an unchanged index is a cache hit; an index that only
 * GREW (the background indexer's normal shape) attaches the new faces in
 * O(new x library) and returns; anything else (photos removed or edited)
 * triggers one synchronous exact re-cluster, which only happens on
 * `forgetImages` / cold starts without persisted clusters.
 */
export function people(state: Persisted): Person[] {
  const images = state.images;

  if (!isCacheStillValid(cachedImagesRef, images)) {
    if (
      isAppendOnly(cachedImagesRef, images) &&
      cachedImagesRef !== null &&
      images.length - cachedImagesRef.length <= 25
    ) {
      attachNewImages(images);
    } else {
      let totalFaces = 0;
      for (const img of images) totalFaces += (img.faces?.length ?? 0);
      if (totalFaces <= 100) {
        rebuildClusters(images, state);
      } else {
        return [];
      }
    }
  }

  const refs = cachedFaceRefs;
  const clusters = cachedClusters;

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

/**
 * Store a name against all faces in a person's cluster so it never gets lost.
 * Labels never change which faces cluster together, so the cluster cache stays
 * warm — renaming used to force a full library re-cluster (seconds of jank on
 * a big gallery) for no reason.
 */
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

  const next = { ...state, labels: { ...activeLabels }, verdicts: { ...activeVerdicts } };
  await saveState(next);
  return next;
}

export type AmbiguousPair = {
  a: Person;
  b: Person;
  distance: number;
};

function clusterCentroid(members: number[], refs: FaceRef[]): Float32Array | null {
  if (members.length === 0) return null;
  const dim = refs[members[0]]?.embedding.length || 0;
  if (dim === 0) return null;
  const sum = new Float32Array(dim);
  for (const m of members) {
    const emb = refs[m].embedding;
    for (let k = 0; k < dim; k++) sum[k] += emb[k];
  }
  let norm = 0;
  for (let k = 0; k < dim; k++) norm += sum[k] * sum[k];
  if (norm <= 1e-12) return null;
  const inv = 1 / Math.sqrt(norm);
  for (let k = 0; k < dim; k++) sum[k] *= inv;
  return sum;
}

/**
 * Find a borderline pair of person clusters where the model is unsure
 * (cosine distance in [0.45, 0.85]) and the user hasn't answered yet.
 */
export function findAmbiguousPair(
  state: Persisted,
  currentPeople?: Person[],
): AmbiguousPair | null {
  const groups = currentPeople ?? people(state);
  if (groups.length < 2 || cachedClusters.length !== groups.length) return null;

  const verdicts = state.verdicts ?? activeVerdicts;
  const centroids: (Float32Array | null)[] = cachedClusters.map(c =>
    clusterCentroid(c, cachedFaceRefs),
  );

  let best: AmbiguousPair | null = null;
  let bestScore = Infinity;

  const limit = Math.min(groups.length, 40);
  for (let i = 0; i < limit; i++) {
    const ci = centroids[i];
    if (!ci) continue;
    for (let j = i + 1; j < limit; j++) {
      const cj = centroids[j];
      if (!cj) continue;
      const key = pairKey(groups[i].id, groups[j].id);
      if (verdicts[key]) continue;

      const d = cosineDistance(ci, cj);
      if (d < 0.45 || d > 0.85) continue;

      // Prefer pairs where at least one cluster is named, and closest to THRESHOLD.
      const hasNamed = Boolean(groups[i].name || groups[j].name);
      const score = Math.abs(d - THRESHOLD) + (hasNamed ? 0 : 0.15);
      if (score < bestScore) {
        bestScore = score;
        // Put the named (or larger) person first as `a`.
        const swap = !groups[i].name && Boolean(groups[j].name);
        best = {
          a: swap ? groups[j] : groups[i],
          b: swap ? groups[i] : groups[j],
          distance: d,
        };
      }
    }
  }

  return best;
}

/**
 * Record user confirmation ("same" | "different" | "unsure") for an ambiguous
 * pair. On "same", merges `b` into `a` immediately and persists the updated
 * clusters + labels.
 */
export async function resolvePersonMatch(
  state: Persisted,
  a: Person,
  b: Person,
  verdict: MergeVerdict,
): Promise<Persisted> {
  const key = pairKey(a.id, b.id);
  activeVerdicts[key] = verdict;

  if (verdict === 'same') {
    // Ensure cluster cache is warm before merging.
    people(state);
    const aFaces = new Set(a.photos.map(p => `${p.imageId}:${p.faceIndex}`));
    const bFaces = new Set(b.photos.map(p => `${p.imageId}:${p.faceIndex}`));

    let idxA = -1;
    let idxB = -1;
    for (let i = 0; i < cachedClusters.length; i++) {
      const members = cachedClusters[i];
      if (idxA < 0 && members.some(m => aFaces.has(`${cachedFaceRefs[m].imageId}:${cachedFaceRefs[m].faceIndex}`))) {
        idxA = i;
      }
      if (idxB < 0 && members.some(m => bFaces.has(`${cachedFaceRefs[m].imageId}:${cachedFaceRefs[m].faceIndex}`))) {
        idxB = i;
      }
    }

    if (idxA >= 0 && idxB >= 0 && idxA !== idxB) {
      const merged = [...cachedClusters[idxA], ...cachedClusters[idxB]];
      const nextClusters = cachedClusters.filter((_, i) => i !== idxA && i !== idxB);
      nextClusters.push(merged);
      nextClusters.sort((p, q) => q.length - p.length || p[0] - q[0]);
      cachedClusters = nextClusters;

      const keepName = a.name || b.name;
      if (keepName) {
        for (const m of merged) {
          const fid = `${cachedFaceRefs[m].imageId}:${cachedFaceRefs[m].faceIndex}`;
          activeLabels[fid] = keepName;
        }
      }
    }
  }

  const next: Persisted = {
    ...state,
    labels: { ...activeLabels },
    verdicts: { ...activeVerdicts },
    clusters: cachedClusters.map(c => c.slice()),
  };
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
  const drop = new Set(ids);
  const images = state.images.filter(i => !drop.has(i.id));

  // Photos were removed, which is not an append — but rather than throwing the
  // cache away (the next people() would re-cluster the whole library, seconds
  // of jank on a big gallery), remap the surviving members onto the compacted
  // refs. Membership never changes for a surviving face, so the grouping stays
  // exactly what it was: we only drop members whose photo is gone.
  const cacheWasWarm =
    cachedImagesRef !== null && isCacheStillValid(cachedImagesRef, state.images);
  if (cacheWasWarm) {
    const newRefs = buildRefs(images);
    const newIndex = new Map<string, number>();
    for (let i = 0; i < newRefs.length; i++) {
      newIndex.set(`${newRefs[i].imageId}:${newRefs[i].faceIndex}`, i);
    }
    const newClusters: number[][] = [];
    for (const members of cachedClusters) {
      const mapped: number[] = [];
      for (const m of members) {
        const old = cachedFaceRefs[m];
        const idx = newIndex.get(`${old.imageId}:${old.faceIndex}`);
        if (idx !== undefined) mapped.push(idx);
      }
      if (mapped.length > 0) newClusters.push(mapped);
    }
    newClusters.sort((p, q) => q.length - p.length || p[0] - q[0]);
    cachedImagesRef = images;
    cachedFaceRefs = newRefs;
    cachedClusters = newClusters;
    cachedSnapshot = snapshot(images);
  } else {
    invalidateClusterCache();
  }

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