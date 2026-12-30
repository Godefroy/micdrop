export interface WorkerData {
  /** Paths of the gzipped model files. */
  model: string
  vad: string
}

export type WorkerRequest = {
  type: 'transcribe'
  id: number
  /** Mono audio at 16 kHz, between -1 and 1. */
  samples: Float32Array
  /** A code of the model, as `ready` listed them. */
  language: string
  beam: number
  keyterms?: string
}

export type WorkerReply =
  | { type: 'ready'; languages: string[] }
  | { type: 'loadFailed'; message: string }
  | { type: 'transcript'; id: number; text: string }
  | { type: 'failed'; id: number; message: string }
