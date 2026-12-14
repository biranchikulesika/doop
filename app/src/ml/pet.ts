/**
 * Animal & Pet detection and Re-ID contracts (FUTURE_PLANS.md 2.3).
 *
 * Pet embeddings are strictly isolated from human face embeddings (`w600k_mbf`)
 * by `(modelId, modelVersion)`.
 */

export const PET_DETECT_MODEL_ID = 'pet_det_v1';
export const PET_EMBED_MODEL_ID = 'pet_reid_v1';
export const PET_MODEL_VERSION = 'v1';

export type PetDetection = {
  bbox: [number, number, number, number];
  species: string; // e.g. 'dog' | 'cat'
  score: number;
};

export type PetEntity = {
  id: string;
  name: string | null;
  species: string;
  photos: Array<{
    imageId: number;
    bbox: [number, number, number, number];
    score: number;
  }>;
};

// COCO class IDs for common animals/pets (cat=15, dog=16, bird=14)
export const PET_COCO_CLASSES: Record<number, string> = {
  14: 'bird',
  15: 'cat',
  16: 'dog',
};

let petSessionPromise: Promise<any | null> | null = null;

/**
 * Loads `models/pet_det_v1.onnx` if bundled in Android assets; returns null
 * gracefully when the model file is not yet present.
 */
export async function getPetSession(): Promise<any | null> {
  if (!petSessionPromise) {
    petSessionPromise = (async () => {
      try {
        const ort = require('./ort');
        if (typeof ort.loadSession === 'function') {
          return await ort.loadSession('models/pet_det_v1.onnx');
        }
        return null;
      } catch {
        return null;
      }
    })();
  }
  return petSessionPromise;
}
