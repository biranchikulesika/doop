/**
 * Web implementation of GalleryNative for development and preview in browser/webview.
 * Stores index state in localStorage and serves rich demo data.
 */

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

export const DECODE_MAX_EDGE = 1024;


const DEMO_AVATARS: Record<string, string> = {
  "1:0": "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80",
  "2:0": "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=400&q=80",
  "3:0": "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=400&q=80",
  "4:0": "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&w=400&q=80",
  "5:0": "https://images.unsplash.com/photo-1438761681033-6461ffad8d80?auto=format&fit=crop&w=400&q=80",
  "6:0": "https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?auto=format&fit=crop&w=600&q=80", // Group shot
  "7:0": "https://images.unsplash.com/photo-1517841905240-472988babdf9?auto=format&fit=crop&w=400&q=80",
  "8:0": "https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=600&q=80", // Landscape
};

export const GalleryNative = {
  requiredPermission: async (): Promise<string> => "granted",
  requestPermission: async (): Promise<boolean> => true,

  listImages: async (): Promise<GalleryImage[]> => {
    const now = Date.now();
    const day = 86400000;
    const extraSeeds: Array<{ id: number; uri: string; daysAgo: number; w?: number; h?: number }> = [
      { id: 9, uri: "https://images.unsplash.com/photo-1519681393784-d120267933ba?auto=format&fit=crop&w=600&q=80", daysAgo: 0, w: 1600, h: 1200 },
      { id: 10, uri: "https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=600&q=80", daysAgo: 0, w: 1600, h: 1200 },
      { id: 11, uri: "https://images.unsplash.com/photo-1501785888041-af3ef285b470?auto=format&fit=crop&w=600&q=80", daysAgo: 0, w: 1600, h: 1200 },
      { id: 12, uri: "https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&w=600&q=80", daysAgo: 0, w: 1600, h: 1200 },
      { id: 13, uri: "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=600&q=80", daysAgo: 1, w: 1600, h: 1200 },
      { id: 14, uri: "https://images.unsplash.com/photo-1472214103451-9374bd1c798e?auto=format&fit=crop&w=600&q=80", daysAgo: 1, w: 1600, h: 1200 },
      { id: 15, uri: "https://images.unsplash.com/photo-1426604966848-d7adac402bff?auto=format&fit=crop&w=600&q=80", daysAgo: 2, w: 1600, h: 1200 },
      { id: 16, uri: "https://images.unsplash.com/photo-1447752875215-b2761acb3c5d?auto=format&fit=crop&w=600&q=80", daysAgo: 2, w: 1600, h: 1200 },
      { id: 17, uri: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80", daysAgo: 2, w: 1600, h: 1200 },
      { id: 18, uri: "https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1?auto=format&fit=crop&w=600&q=80", daysAgo: 3, w: 1600, h: 1200 },
      { id: 19, uri: "https://images.unsplash.com/photo-1433086966358-54859d0ed716?auto=format&fit=crop&w=600&q=80", daysAgo: 3, w: 1200, h: 1600 },
      { id: 20, uri: "https://images.unsplash.com/photo-1518173946687-a4c8892bbd9f?auto=format&fit=crop&w=600&q=80", daysAgo: 5, w: 1200, h: 1600 },
      { id: 21, uri: "https://images.unsplash.com/photo-1465146344425-f00d5f5c8f07?auto=format&fit=crop&w=600&q=80", daysAgo: 5, w: 1600, h: 1200 },
      { id: 22, uri: "https://images.unsplash.com/photo-1505765050516-f72dcac9c60e?auto=format&fit=crop&w=600&q=80", daysAgo: 6, w: 1600, h: 1200 },
      { id: 23, uri: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?auto=format&fit=crop&w=600&q=80", daysAgo: 8, w: 1600, h: 1200 },
      { id: 24, uri: "https://images.unsplash.com/photo-1511884642898-4c92249e20b6?auto=format&fit=crop&w=600&q=80", daysAgo: 8, w: 1600, h: 1200 },
      { id: 25, uri: "https://images.unsplash.com/photo-1502082553048-f009c37129b9?auto=format&fit=crop&w=600&q=80", daysAgo: 10, w: 1600, h: 1200 },
      { id: 26, uri: "https://images.unsplash.com/photo-1493246507139-91e8fad9978e?auto=format&fit=crop&w=600&q=80", daysAgo: 12, w: 1600, h: 1200 },
      { id: 27, uri: "https://images.unsplash.com/photo-1510784722466-f2aa9c52fff6?auto=format&fit=crop&w=600&q=80", daysAgo: 12, w: 1600, h: 1200 },
      { id: 28, uri: "https://images.unsplash.com/photo-1513836279014-a89f7a76ae86?auto=format&fit=crop&w=600&q=80", daysAgo: 14, w: 1200, h: 1600 },
      { id: 29, uri: "https://images.unsplash.com/photo-1475924156734-496f6cac6ec1?auto=format&fit=crop&w=600&q=80", daysAgo: 15, w: 1600, h: 1200 },
      { id: 30, uri: "https://images.unsplash.com/photo-1418065460487-3e41a6c84dc5?auto=format&fit=crop&w=600&q=80", daysAgo: 18, w: 1600, h: 1200 },
      { id: 31, uri: "https://images.unsplash.com/photo-1504608524841-42fe6f032b4b?auto=format&fit=crop&w=600&q=80", daysAgo: 18, w: 1600, h: 1200 },
      { id: 32, uri: "https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?auto=format&fit=crop&w=600&q=80", daysAgo: 21, w: 1600, h: 1200 },
      { id: 33, uri: "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=600&q=80", daysAgo: 25, w: 1600, h: 1200 },
      { id: 34, uri: "https://images.unsplash.com/photo-1506748686214-e9df14d4d9d0?auto=format&fit=crop&w=600&q=80", daysAgo: 25, w: 1600, h: 1200 },
      { id: 35, uri: "https://images.unsplash.com/photo-1434725039720-aaad6dd32dfe?auto=format&fit=crop&w=600&q=80", daysAgo: 30, w: 1600, h: 1200 },
      { id: 36, uri: "https://images.unsplash.com/photo-1490730141103-6cac27aaab94?auto=format&fit=crop&w=600&q=80", daysAgo: 35, w: 1600, h: 1200 },
    ];

    const demoVideos: GalleryImage[] = [
      {
        id: 101,
        uri: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
        thumbUri: "https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=600&q=80",
        width: 1280,
        height: 720,
        dateTaken: now - day * 0 + 3600_000,
        mediaType: 'video',
        durationMs: 15_000,
      },
      {
        id: 102,
        uri: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
        thumbUri: "https://images.unsplash.com/photo-1469474968028-56623f02e42e?auto=format&fit=crop&w=600&q=80",
        width: 1280,
        height: 720,
        dateTaken: now - day * 2 - 1800_000,
        mediaType: 'video',
        durationMs: 80_000,
      },
      {
        id: 103,
        uri: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
        thumbUri: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=600&q=80",
        width: 1280,
        height: 720,
        dateTaken: now - day * 6,
        mediaType: 'video',
        durationMs: 60_000,
      },
    ];

    const base: GalleryImage[] = [
      { id: 1, uri: DEMO_AVATARS["1:0"], width: 1200, height: 1600, dateTaken: now - day * 1, location: 'Bhubaneswar', mediaType: 'image' },
      { id: 2, uri: DEMO_AVATARS["2:0"], width: 1200, height: 1600, dateTaken: now - day * 3, location: 'Camera', mediaType: 'image' },
      { id: 3, uri: DEMO_AVATARS["3:0"], width: 1200, height: 1600, dateTaken: now - day * 5, location: 'Puri Beach', mediaType: 'image' },
      { id: 4, uri: DEMO_AVATARS["4:0"], width: 1200, height: 1600, dateTaken: now - day * 8, location: 'Bhubaneswar', mediaType: 'image' },
      { id: 5, uri: DEMO_AVATARS["5:0"], width: 1200, height: 1600, dateTaken: now - day * 12, location: 'Camera', mediaType: 'image' },
      { id: 6, uri: DEMO_AVATARS["6:0"], width: 1600, height: 1200, dateTaken: now - day * 15, location: 'Puri Beach', mediaType: 'image' },
      { id: 7, uri: DEMO_AVATARS["7:0"], width: 1200, height: 1600, dateTaken: now - day * 18, location: 'Bhubaneswar', mediaType: 'image' },
      { id: 8, uri: DEMO_AVATARS["8:0"], width: 1600, height: 900, dateTaken: now - day * 25, location: 'Konark', mediaType: 'image' },
      ...extraSeeds.map(s => ({
        id: s.id,
        uri: s.uri,
        width: s.w ?? 1200,
        height: s.h ?? 1200,
        dateTaken: now - day * s.daysAgo,
        mediaType: 'image' as const,
      })),
      ...demoVideos,
    ];

    return base.sort((a, b) => b.dateTaken - a.dateTaken);
  },

  listImagesPage: async (
    limit: number,
    offset: number
  ): Promise<{ items: GalleryImage[]; hasMore: boolean }> => {
    const all = await GalleryNative.listImages();
    const items = all.slice(offset, offset + limit);
    return { items, hasMore: offset + limit < all.length };
  },

  getMediaFingerprint: async (): Promise<string> => {
    const all = await GalleryNative.listImages();
    return `${all.length}`;
  },

  decodeImage: async (_id: number, _maxEdge: number = DECODE_MAX_EDGE): Promise<DecodedImage> => {
    return { width: 100, height: 100, rgba: new Uint8Array(100 * 100 * 4) };
  },

  cropThumbnail: async (
    id: number,
    _box: [number, number, number, number],
    _maxEdge = 256
  ): Promise<string> => {
    return DEMO_AVATARS[`${id}:0`] || DEMO_AVATARS["1:0"];
  },

  readText: async (name: string): Promise<string | null> => {
    try {
      const val = localStorage.getItem(`facegallery_${name}`);
      if (val) {
        if (name === "face_index.json") {
          try {
            const parsed = JSON.parse(val);
            const hasFaces =
              Array.isArray(parsed?.images) &&
              parsed.images.some((img: any) => Array.isArray(img?.faces) && img.faces.length > 0);
            if (hasFaces) return val;
          } catch {
            // Fall through to pre-seeded demo data.
          }
        } else {
          return val;
        }
      }
      // Pre-seed default people state for instant preview on web
      if (name === "face_index.json") {
        const vec = (weights: Record<number, number>) => {
          const v = new Array(512).fill(0);
          for (const [idx, w] of Object.entries(weights)) v[Number(idx)] = w;
          return v;
        };
        const initial = {
          labels: {
            "1:0": "Biranchi (You)",
            "2:0": "Alex Morgan",
            "3:0": "Sarah Connor",
          },
          images: [
            {
              id: 1,
              uri: DEMO_AVATARS["1:0"],
              dateTaken: Date.now() - 86400000 * 1,
              faces: [
                { i: 0, bbox: [120, 100, 400, 480], embedding: vec({ 0: 1 }) }
              ]
            },
            {
              id: 2,
              uri: DEMO_AVATARS["2:0"],
              dateTaken: Date.now() - 86400000 * 3,
              faces: [
                { i: 0, bbox: [150, 110, 420, 500], embedding: vec({ 1: 1 }) }
              ]
            },
            {
              id: 3,
              uri: DEMO_AVATARS["3:0"],
              dateTaken: Date.now() - 86400000 * 5,
              faces: [
                { i: 0, bbox: [100, 90, 380, 460], embedding: vec({ 2: 1 }) }
              ]
            },
            {
              id: 4,
              uri: DEMO_AVATARS["4:0"],
              dateTaken: Date.now() - 86400000 * 8,
              faces: [
                // Borderline cosine distance (~0.68) to Biranchi so "Same person?" banner shows
                { i: 0, bbox: [110, 95, 390, 470], embedding: vec({ 0: 0.32, 3: 0.947 }) }
              ]
            },
            {
              id: 5,
              uri: DEMO_AVATARS["5:0"],
              dateTaken: Date.now() - 86400000 * 12,
              faces: [
                { i: 0, bbox: [120, 100, 400, 480], embedding: vec({ 0: 0.98, 4: 0.19 }) }
              ]
            },
            {
              id: 6,
              uri: DEMO_AVATARS["6:0"],
              dateTaken: Date.now() - 86400000 * 15,
              faces: [
                { i: 0, bbox: [80, 70, 240, 320], embedding: vec({ 0: 0.99, 5: 0.14 }) }, // Biranchi
                { i: 1, bbox: [300, 80, 460, 330], embedding: vec({ 1: 0.99, 6: 0.14 }) }  // Alex Morgan
              ]
            },
            {
              id: 7,
              uri: DEMO_AVATARS["7:0"],
              dateTaken: Date.now() - 86400000 * 18,
              faces: [
                { i: 0, bbox: [90, 85, 360, 430], embedding: vec({ 2: 0.99, 7: 0.14 }) }  // Sarah Connor
              ]
            },
            {
              id: 8,
              uri: DEMO_AVATARS["8:0"],
              dateTaken: Date.now() - 86400000 * 25,
              faces: [] // No faces
            }
          ]
        };
        return JSON.stringify(initial);
      }
      return null;
    } catch {
      return null;
    }
  },

  writeText: async (name: string, text: string): Promise<boolean> => {
    try {
      localStorage.setItem(`facegallery_${name}`, text);
      return true;
    } catch {
      return false;
    }
  },

  getModelPath: async (name: string): Promise<string> => name,

  // Web metadata mock for browser preview
  getMetadata: async (id: number): Promise<Record<string, unknown>> => {
    const now = Date.now();
    const day = 86400000;
    const isEven = id % 2 === 0;
    const hasGps = id % 3 !== 0;
    return {
      name: `IMG_${20261200 + id}.jpg`,
      path: `/Internal storage/DCIM/Camera/IMG_${20261200 + id}.jpg`,
      dateTimeMs: now - day * (id % 15),
      cameraMake: 'Samsung',
      cameraModel: isEven ? 'Galaxy S24 Ultra' : 'Galaxy S23',
      lens: isEven ? 'Wide Camera' : 'Main Camera',
      focalLength: isEven ? 24 : 23,
      fileSize: 2_840_000 + (id * 173_000) % 2_400_000,
      width: isEven ? 4000 : 3000,
      height: isEven ? 3000 : 4000,
      iso: isEven ? 80 : 125,
      exposure: 0,
      aperture: isEven ? 1.7 : 1.8,
      exposureTime: isEven ? 0.01 : 0.008,
      ...(hasGps
        ? {
            gpsLat: 20.2961 + (id % 5) * 0.004,
            gpsLon: 85.8245 + (id % 4) * 0.004,
            gpsAddress: 'Bhubaneswar, Odisha, India',
          }
        : {}),
    };
  },
  sharePhoto: async (_mimeType: string, _uri: string): Promise<void> => {},
  copyToClipboard: async (uri: string): Promise<boolean> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(uri);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },
  extractMotionPhotoVideo: async (_id: number): Promise<{ isMotionPhoto: boolean; uri?: string }> => ({
    isMotionPhoto: false,
  }),
  deletePhoto: async (_id: number): Promise<boolean> => true,
  clusterEmbeddings: async () => null,
  syncMedia: async () => ({
    totalActive: 0,
    inserted: 0,
    updated: 0,
    deleted: 0,
  }),
  listMediaFromDb: async (_limit: number, _offset: number) => ({ items: [], hasMore: false }),
  getPendingFaceJobsDb: async (_limit: number) => [],
  saveFaceObservationsDb: async () => true,
  failFaceJobDb: async () => true,
  clusterFromDb: async () => 0,
  getPeopleFromDb: async () => [],
  setPersonNameDb: async () => true,
  resolvePersonMatchDb: async () => true,
  getAmbiguousPairDb: async () => null,
  detachFacesFromPersonDb: async () => null,
  getPersonMergeHistoryDb: async () => [],
  unmergePersonDb: async () => false,
  getDeviceHealth: async () => ({ thermalStatus: 0, batteryPct: 100, isCharging: true }),
  trashMedia: async (_ids: number[], _isTrashed: boolean) => true,
  extractVideoFrames: async (_id: number, _fps?: number, _maxFrames?: number, _maxDim?: number) => [],
  getPetsFromDb: async () => [],
  savePetObservationsDb: async (_id: number, _detectionsJson: string) => true,
  extractTextFromMedia: async (_id: number) => '',
  searchOcrDb: async (_query: string) => [],
  saveObservationDb: async () => true,
  searchObservationsDb: async (_query: string) => [],
  computeDHashDb: async (_id: number) => '',
  getDuplicateGroupsDb: async () => [],
  readModelText: async () => '',
  saveMediaEmbeddingDb: async () => false,
  searchMediaByEmbeddingDb: async () => [],
  getMediaWithoutEmbeddingDb: async () => [],
  setMediaHiddenDb: async () => true,
  getHiddenMediaIdsDb: async () => [],
  buildEventCollectionsDb: async () => 0,
  getCollectionsDb: async () => [],
};
