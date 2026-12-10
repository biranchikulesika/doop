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
