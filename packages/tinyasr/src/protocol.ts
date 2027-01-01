export interface WorkerData {
  /** Paths of the gzipped model files. */
  model: string
  vad: string
}

/** What the worker says of the model once loaded. */
export interface ModelInfo {
  /** Languages of the model, as its file names them. */
  languages: string[]
}

export interface WorkerRequest {
  /** Mono audio at 16 kHz, between -1 and 1. Handed over to the worker. */
  samples: Float32Array
  /** A code among the languages of the model. */
  language: string
  beam: number
  keyterms?: string
}
