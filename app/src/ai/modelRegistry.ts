/**
 * Minimal shared AI model contract & registry for local-first media intelligence.
 *
 * Face detection and embedding are the first consumers; future tasks
 * (expressions, scenes, OCR, animal recognition) implement this same contract
 * and persist outputs tagged with `(id, version)`.
 */
export interface AIModel<Input, Output> {
  readonly id: string;
  readonly version: string;
  readonly task: string;

  initialize(): Promise<void>;
  predict(input: Input): Promise<Output>;
  dispose(): Promise<void>;
}

export type ModelDescriptor = {
  readonly id: string;
  readonly version: string;
  readonly task: string;
  readonly embeddingDim?: number;
};

const registry = new Map<string, ModelDescriptor>();

export function registerModel(desc: ModelDescriptor): void {
  registry.set(`${desc.id}@${desc.version}`, desc);
}

export function listRegisteredModels(): ModelDescriptor[] {
  return Array.from(registry.values());
}

// Seed the active face pipeline models.
registerModel({ id: 'det_500m', version: 'v1', task: 'face_detect' });
registerModel({ id: 'w600k_mbf', version: 'v1', task: 'face_embed', embeddingDim: 512 });
