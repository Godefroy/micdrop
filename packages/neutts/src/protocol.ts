/** Languages NeuTTS Mini 1 speaks. */
export const NEUTTS_LANGUAGES = [
  'en',
  'fr',
  'de',
  'es',
  'pt',
  'it',
  'ko',
  'zh',
  'ja',
] as const

export type NeuTTSLanguage = (typeof NEUTTS_LANGUAGES)[number]

/** What the runtime reads the text as, `en-GB` changing dates and numbers. */
export type NeuTTSLocale = NeuTTSLanguage | 'en-GB'

export interface WorkerData {
  /** Path of the NeuTTS library. */
  library: string
  /** Folder of the word lists the library reads the text with. */
  dataDir: string
  backbone: string
  decoder: string
  /** Chosen by the library when left out. */
  threads?: number
}

/** A voice the model can speak with. */
export interface VoiceFile {
  /** Path of its `.mtv` file. */
  path: string
  /** What the recording it was made from says. */
  transcript: string
  language: NeuTTSLanguage
}

export interface GenerateRequest {
  type: 'generate'
  voice: VoiceFile
  text: string
  language: NeuTTSLocale
  seed: number
}

export interface CreateVoiceRequest {
  type: 'createVoice'
  encoder: string
  samples: Float32Array
  sampleRate: number
  transcript: string
  language: NeuTTSLanguage
  /** Where the `.mtv` file is written. */
  outPath: string
}

export type WorkerRequest = GenerateRequest | CreateVoiceRequest

/** What may be wrong in the voice just made, nothing for a sentence. */
export type WorkerResult = string[]
