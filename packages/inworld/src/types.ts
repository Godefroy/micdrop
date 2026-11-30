/**
 * Types of the Inworld text to speech
 *
 * @see https://docs.inworld.ai/api-reference/ttsAPI/texttospeech/synthesize-speech-websocket
 */

/**
 * Model speaking the text. `inworld-tts-2` is the most natural, and
 * `inworld-tts-2-flash` the fastest and cheapest.
 *
 * @see https://docs.inworld.ai/tts/tts-models
 */
export type InworldModel =
  | 'inworld-tts-2'
  | 'inworld-tts-2-flash'
  | 'inworld-tts-1.5-max'
  | 'inworld-tts-1.5-mini'
  | (string & {})

/** Rates of the audio, in Hz, from 8 to 48 kHz */
export type InworldSampleRate =
  8000 | 16000 | 22050 | 24000 | 32000 | 44100 | 48000

/** How freely `inworld-tts-2` interprets the text */
export type InworldDeliveryMode = 'STABLE' | 'BALANCED' | 'CREATIVE'

/** Settings of a context, sent with `create` */
export interface InworldCreateContext {
  voiceId: string
  modelId: InworldModel
  audioConfig: {
    audioEncoding: 'PCM'
    sampleRateHertz: number
    speakingRate?: number
  }
  autoMode: boolean
  autoModeStrategy?: 'CLIENT_SEGMENTED' | 'SENTENCE_BOUNDARY'
  language?: string
  temperature?: number
  deliveryMode?: InworldDeliveryMode
  applyTextNormalization?: 'ON' | 'OFF'
  synthesisContext?: { previousRequests: Array<{ text: string }> }
}

/** A message of the server, the fields read here */
export interface InworldResponse {
  result?: {
    contextId?: string
    contextCreated?: object
    audioChunk?: { audioContent?: string }
    flushCompleted?: object
    contextClosed?: object
    status?: { code?: number; message?: string }
  }
  error?: { code?: number; message?: string }
}
