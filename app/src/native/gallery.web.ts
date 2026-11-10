/**
 * Web implementation of GalleryNative for development and preview in browser/webview.
 * Stores index state in localStorage and serves rich demo data.
 */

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
    return [
      { id: 1, uri: DEMO_AVATARS["1:0"], width: 1200, height: 1600, dateTaken: Date.now() - 86400000 * 1 },
      { id: 2, uri: DEMO_AVATARS["2:0"], width: 1200, height: 1600, dateTaken: Date.now() - 86400000 * 3 },
      { id: 3, uri: DEMO_AVATARS["3:0"], width: 1200, height: 1600, dateTaken: Date.now() - 86400000 * 5 },
      { id: 4, uri: DEMO_AVATARS["4:0"], width: 1200, height: 1600, dateTaken: Date.now() - 86400000 * 8 },
      { id: 5, uri: DEMO_AVATARS["5:0"], width: 1200, height: 1600, dateTaken: Date.now() - 86400000 * 12 },
      { id: 6, uri: DEMO_AVATARS["6:0"], width: 1600, height: 1200, dateTaken: Date.now() - 86400000 * 15 },
      { id: 7, uri: DEMO_AVATARS["7:0"], width: 1200, height: 1600, dateTaken: Date.now() - 86400000 * 18 },
      { id: 8, uri: DEMO_AVATARS["8:0"], width: 1600, height: 900, dateTaken: Date.now() - 86400000 * 25 },
    ];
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
      if (val) return val;
      // Pre-seed default people state for instant preview on web
      if (name === "face_index.json") {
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
                { i: 0, bbox: [120, 100, 400, 480], embedding: new Array(512).fill(0.01) }
              ]
            },
            {
              id: 2,
              uri: DEMO_AVATARS["2:0"],
              dateTaken: Date.now() - 86400000 * 3,
              faces: [
                { i: 0, bbox: [150, 110, 420, 500], embedding: new Array(512).fill(0.05) }
              ]
            },
            {
              id: 3,
              uri: DEMO_AVATARS["3:0"],
              dateTaken: Date.now() - 86400000 * 5,
              faces: [
                { i: 0, bbox: [100, 90, 380, 460], embedding: new Array(512).fill(0.09) }
              ]
            },
            {
              id: 4,
              uri: DEMO_AVATARS["4:0"],
              dateTaken: Date.now() - 86400000 * 8,
              faces: [
                { i: 0, bbox: [110, 95, 390, 470], embedding: new Array(512).fill(0.15) }
              ]
            },
            {
              id: 5,
              uri: DEMO_AVATARS["5:0"],
              dateTaken: Date.now() - 86400000 * 12,
              faces: [
                { i: 0, bbox: [120, 100, 400, 480], embedding: new Array(512).fill(0.012) }
              ]
            },
            {
              id: 6,
              uri: DEMO_AVATARS["6:0"],
              dateTaken: Date.now() - 86400000 * 15,
              faces: [
                { i: 0, bbox: [80, 70, 240, 320], embedding: new Array(512).fill(0.011) }, // Biranchi
                { i: 1, bbox: [300, 80, 460, 330], embedding: new Array(512).fill(0.052) }  // Alex Morgan
              ]
            },
            {
              id: 7,
              uri: DEMO_AVATARS["7:0"],
              dateTaken: Date.now() - 86400000 * 18,
              faces: [
                { i: 0, bbox: [90, 85, 360, 430], embedding: new Array(512).fill(0.091) }  // Sarah Connor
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

  // Web stubs: the photo viewer calls these; browser preview has no native module.
  getMetadata: async (_id: number): Promise<Record<string, unknown>> => ({}),
  sharePhoto: async (_mimeType: string, _uri: string): Promise<void> => {},
  deletePhoto: async (_id: number): Promise<boolean> => true,
};
