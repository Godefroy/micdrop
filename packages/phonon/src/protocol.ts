/** Language the text is normalized as, numbers and symbols included. */
export type PhononLanguage =
  | 'en'
  | 'fr'
  | 'de'
  | 'es'
  | 'pt'
  | 'it'
  | 'nl'
  | 'pl'
  | 'sv'
  | 'no'
  | 'fi'
  | 'ar'
  | 'hi'
  | 'ja'
  | 'ko'
  | 'none'

/** Weight precision the module runs the flow transformer at. */
export type PhononQuant = 'q8' | 'f32'

export interface WorkerData {
  weights: string
  tokenizer: string
  config: string
  quant: PhononQuant
  language: PhononLanguage
  rewrites?: string
  conditions?: string[]
}

/** What the worker says of the model once loaded. */
export interface ModelInfo {
  sampleRate: number
  /** Languages the model was trained for, as its config lists them. */
  languages: string[]
}

export interface WorkerRequest {
  /** No voice prompt when left out, for a model whose voice is a condition. */
  voicePath?: string
  text: string
  temperature: number
  seed: number
}
