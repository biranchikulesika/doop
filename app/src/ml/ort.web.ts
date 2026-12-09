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
  return [
    {
      bbox: [50, 50, 200, 200],
      score: 0.95,
      kps: [70, 80, 120, 80, 95, 120, 80, 150, 110, 150],
      embedding: new Float32Array(512).fill(0.01),
    },
  ];
}

export async function releaseSessions(): Promise<void> {}
