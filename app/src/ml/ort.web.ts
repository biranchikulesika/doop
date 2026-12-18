/**
 * Web mock for ONNX inference in browser preview.
 */

export type Face = {
  bbox: [number, number, number, number];
  score: number;
  kps: number[];
  embedding: Float32Array;
};

export async function facesIn(
  _rgba: Uint8Array,
  _width: number,
  _height: number,
): Promise<Face[]> {
  return [];
}

export async function releaseSessions(): Promise<void> {}

export async function detectPets(
  _rgba: Uint8Array,
  _width: number,
  _height: number,
): Promise<Array<{ bbox: [number, number, number, number]; species: string; score: number }>> {
  return [];
}

export async function detectExpression(
  _rgba: Uint8Array,
  _width: number,
  _height: number,
  _bbox: [number, number, number, number],
): Promise<{ label: string; confidence: number } | null> {
  return null;
}

export async function detectScene(
  _rgba: Uint8Array,
  _width: number,
  _height: number,
): Promise<{ label: string; confidence: number } | null> {
  return null;
}

export const CLIP_MODEL_ID = 'clip_vit_b32_v1';

export async function encodeClipImage(
  _rgba: Uint8Array,
  _width: number,
  _height: number,
): Promise<Float32Array | null> {
  return null;
}

export async function encodeClipText(_query: string): Promise<Float32Array | null> {
  return null;
}

export async function detectObjects(
  _rgba: Uint8Array,
  _width: number,
  _height: number,
): Promise<Array<{ label: string; score: number }>> {
  return [];
}
