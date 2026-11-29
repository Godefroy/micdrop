import {
  cachedVoices,
  MicdropVoice,
  ReconnectingSocket,
  TTS,
  voiceGender,
  voicesForLanguage,
} from '@micdrop/server'
import { Readable } from 'stream'
import { RawData } from 'ws'
import {
  InworldCreateContext,
  InworldDeliveryMode,
  InworldModel,
  InworldResponse,
  InworldSampleRate,
} from './types'

/**
 * Inworld text to speech, over its bidirectional WebSocket
 *
 * @see https://docs.inworld.ai/tts/synthesize-speech-websocket
 * @see https://docs.inworld.ai/api-reference/ttsAPI/texttospeech/synthesize-speech-websocket
 */

export interface InworldTTSOptions {
  /** API key of the Inworld portal, already in its Basic form */
  apiKey: string
  /** Voice, such as `Dennis` or `Ashley`, or the id of a custom voice */
  voiceId?: string
  /** `inworld-tts-2` by default */
  modelId?: InworldModel
  /** Rate of the audio, in Hz, 24000 by default */
  sampleRate?: InworldSampleRate
  /** Language of the text, as a BCP-47 code, detected when unset */
  language?: string
  /** Speed of the voice, from 0.5 to 1.5 */
  speakingRate?: number
  /** How freely `inworld-tts-2` interprets the text, `BALANCED` by default */
  deliveryMode?: InworldDeliveryMode
  /** Randomness of the voice, from 0 to 2, read by the models before TTS 2 */
  temperature?: number
  /**
   * Reads numbers, dates and symbols as they are spoken. Left to the API
   * when unset, false brings the voice a little sooner.
   */
  textNormalization?: boolean
  /** How long a connection attempt may take, 5000 ms by default */
  connectionTimeout?: number
  /** How long to wait before a new attempt, 1000 ms by default */
  retryDelay?: number
  /**
   * How many attempts in a row may fail before giving up and emitting
   * `Failed`, 3 by default. The next utterance tries to connect again.
   */
  maxRetry?: number
}

/**
 * The context Inworld is synthesizing, one per answer. While there is one the
 * TTS is speaking, and every way out of it (closed, error, cancel, text stream
 * error, give up) clears it.
 */
interface InworldContext {
  id: string
  /** Every word received so far, sent again whole on a new connection */
  text: string
  /** Text sent since the last flush, for the models flushed here */
  unflushed: string
  /** The text stream ended, and the context was closed */
  ended: boolean
}

const DEFAULT_MODEL: InworldModel = 'inworld-tts-2'
const DEFAULT_VOICE = 'Dennis'
const DEFAULT_SAMPLE_RATE: InworldSampleRate = 24000
const WEBSOCKET_URL = 'wss://api.inworld.ai/tts/v1/voice:streamBidirectional'
// Longest text of a sendText message
const MAX_TEXT_LENGTH = 2000
// Earlier answers given to a new context, so the voice carries on, within
// the limits of the API
const MAX_HISTORY_ITEMS = 5
const MAX_HISTORY_LENGTH = 2000
const VOICES_PAGE_SIZE = 500

export class InworldTTS extends TTS {
  /**
   * Lists the voices of the account, its own and those of Inworld.
   *
   * `language`, such as `fr` or `fr-FR`, keeps the voices that speak it.
   *
   * The list is fetched once and shared by every call of the process for a
   * day. `refresh` fetches it again, for a voice added a moment ago.
   */
  static listVoices(options: {
    apiKey: string
    language?: string
    refresh?: boolean
  }): Promise<MicdropVoice[]> {
    return cachedVoices(
      ['inworld'],
      options.apiKey,
      () => fetchVoices(options.apiKey),
      options.refresh
    ).then((voices) => voicesForLanguage(voices, options.language))
  }

  private socket: ReconnectingSocket
  // Numbers the contexts, and only moves when there is something to say
  private counter = 0
  // Bumped by every speak() and every cancel(), so a context claimed late can
  // tell whether it is still the one that should be heard
  private generation = 0
  private context?: InworldContext
  // Text of the latest answers, oldest first
  private history: string[] = []

  get sampleRate() {
    return this.options.sampleRate ?? DEFAULT_SAMPLE_RATE
  }

  constructor(private readonly options: InworldTTSOptions) {
    super()
    this.socket = new ReconnectingSocket({
      url: this.url(),
      clientOptions: {
        headers: { Authorization: `Basic ${options.apiKey}` },
      },
      connectionTimeout: options.connectionTimeout,
      retryDelay: options.retryDelay,
      maxRetry: options.maxRetry,
      logger: () => this.logger,
    })
    this.socket.on('Open', this.onOpen)
    this.socket.on('Message', this.onMessage)
    this.socket.on('Failed', this.onFailed)
    this.socket.connect()
  }

  speak(textStream: Readable) {
    const generation = ++this.generation
    let context: InworldContext | undefined

    // Claiming the context is deferred until there is something to say.
    // Incoming audio is matched against the current context, so taking a new
    // one for a stream that never carries a word would cut off the answer
    // still playing for nothing.
    const claimContext = () => {
      if (context) return context
      // Cancelled, or superseded by another speak(), before the first word
      if (this.generation !== generation) return
      // The one still playing stops, its audio would come first
      if (this.context) this.stopContext()
      context = {
        id: `micdrop-${++this.counter}`,
        text: '',
        unflushed: '',
        ended: false,
      }
      this.context = context
      // Without a connection, the context is created on open
      this.sendCreate(context)
      // A connection that gave up gets a new chance with a new utterance
      this.socket.connect()
      return context
    }

    textStream.on('data', (chunk: Buffer) => {
      const context = claimContext()
      if (!context || this.context !== context) return
      const text = chunk.toString('utf-8').replace(/[\r\n ]+/g, ' ')
      context.text += text
      // Without a connection the text waits, and goes out whole on open
      if (this.sendText(context, text)) this.logger.trace('Sent text', { text })
    })

    textStream.on('error', (error) => {
      if (!context || this.context !== context) return
      this.logger.warn('Error in text stream, cancelling the audio', { error })
      this.stopContext()
    })

    textStream.on('end', () => {
      // Nothing was ever said, so there is no context to close
      if (!context || this.context !== context) return
      context.ended = true
      this.remember(context.text)
      this.sendClose(context)
    })
  }

  cancel() {
    this.generation++
    if (!this.context) return
    this.logger.debug('Cancel')
    this.stopContext()
  }

  destroy() {
    super.destroy()
    this.socket.destroy()
    this.context = undefined
  }

  /** Address of the WebSocket */
  protected url() {
    return WEBSOCKET_URL
  }

  /**
   * The models of TTS 2 find the sentences in the text themselves. The older
   * ones are flushed here, at the end of each sentence.
   */
  private get findsSentences() {
    return (this.options.modelId ?? DEFAULT_MODEL).startsWith('inworld-tts-2')
  }

  /** Asks Inworld to drop the current context, and forgets it */
  private stopContext() {
    const context = this.context
    if (!context) return
    this.context = undefined
    this.socket.send(
      JSON.stringify({ contextId: context.id, cancelContext: {} })
    )
  }

  private sendCreate(context: InworldContext) {
    const { options } = this
    const create: InworldCreateContext = {
      voiceId: options.voiceId ?? DEFAULT_VOICE,
      modelId: options.modelId ?? DEFAULT_MODEL,
      audioConfig: {
        audioEncoding: 'PCM',
        sampleRateHertz: this.sampleRate,
        ...(options.speakingRate !== undefined
          ? { speakingRate: options.speakingRate }
          : {}),
      },
      ...(this.findsSentences
        ? { autoMode: true, autoModeStrategy: 'SENTENCE_BOUNDARY' }
        : { autoMode: false }),
      ...(options.language ? { language: options.language } : {}),
      ...(options.deliveryMode ? { deliveryMode: options.deliveryMode } : {}),
      ...(options.temperature !== undefined
        ? { temperature: options.temperature }
        : {}),
      ...(options.textNormalization !== undefined
        ? { applyTextNormalization: options.textNormalization ? 'ON' : 'OFF' }
        : {}),
      ...(this.history.length
        ? {
            synthesisContext: {
              previousRequests: this.history.map((text) => ({ text })),
            },
          }
        : {}),
    }
    if (this.socket.send(JSON.stringify({ contextId: context.id, create }))) {
      this.logger.debug('Created context', { contextId: context.id })
    }
  }

  private sendText(context: InworldContext, text: string): boolean {
    let sent = true
    for (let i = 0; i < text.length; i += MAX_TEXT_LENGTH) {
      sent =
        this.socket.send(
          JSON.stringify({
            contextId: context.id,
            sendText: { text: text.slice(i, i + MAX_TEXT_LENGTH) },
          })
        ) && sent
    }
    if (!sent || this.findsSentences) return sent
    // A sentence that ends goes to the voice at once
    context.unflushed += text
    if (/[.!?…。！？]["')\]]?\s*$/.test(context.unflushed)) {
      context.unflushed = ''
      this.socket.send(
        JSON.stringify({ contextId: context.id, flushContext: {} })
      )
    }
    return sent
  }

  /** Closes the context, which speaks what is left of its text */
  private sendClose(context: InworldContext) {
    context.unflushed = ''
    if (
      this.socket.send(
        JSON.stringify({ contextId: context.id, closeContext: {} })
      )
    ) {
      this.logger.debug('Closed context', { contextId: context.id })
    }
  }

  /** Keeps the text of an answer for the contexts that follow */
  private remember(text: string) {
    const trimmed = text.trim()
    if (!trimmed) return
    this.history.push(trimmed.slice(-MAX_HISTORY_LENGTH))
    while (
      this.history.length > MAX_HISTORY_ITEMS ||
      this.history.join('').length > MAX_HISTORY_LENGTH
    ) {
      this.history.shift()
    }
  }

  // A new connection knows nothing of the context under way: it is created
  // again, and its text read so far goes out whole
  private onOpen = () => {
    const context = this.context
    if (!context) return
    this.logger.debug('Sending the context again')
    this.sendCreate(context)
    if (context.text) this.sendText(context, context.text)
    if (context.ended) this.sendClose(context)
  }

  private onMessage = (data: RawData) => {
    let message: InworldResponse
    try {
      message = JSON.parse(data.toString())
    } catch {
      this.logger.warn('Error parsing message', { text: data.toString() })
      return
    }

    const { result, error } = message
    const failure = error ?? (result?.status?.code ? result.status : undefined)
    if (failure) {
      this.logger.error('Provider error', {
        error: failure.message,
        code: failure.code,
      })
      // An error naming another context, or none while idle, is not about
      // the utterance under way
      if (!this.context) return
      if (result?.contextId && result.contextId !== this.context.id) return
      // Inworld drops the context it failed. Its text is handed over, so a
      // FallbackTTS can speak it instead.
      this.onFailed()
      return
    }

    // Ignore messages from previous contexts
    if (!result || !this.context || result.contextId !== this.context.id) {
      return
    }

    const audio = result.audioChunk?.audioContent
    if (audio) {
      const chunk = Buffer.from(audio, 'base64')
      this.logger.trace('Received audio chunk', { bytes: chunk.length })
      this.emit('Audio', chunk)
    }
    if (result.contextClosed) {
      this.logger.debug('Audio ended')
      this.context = undefined
    }
  }

  private onFailed = () => {
    const text = this.context?.text
    this.context = undefined
    this.emit('Failed', text ? [text] : [])
  }
}

/** A voice as the Inworld API lists it, the fields read here */
interface InworldVoice {
  voiceId: string
  displayName?: string
  description?: string
  languageCode?: string
  promptLanguages?: string[]
  gender?: string
  source?: string
}

/** Reads every page of the voices of the account */
async function fetchVoices(apiKey: string): Promise<MicdropVoice[]> {
  const voices = new Map<string, MicdropVoice>()
  let pageToken = ''
  do {
    const params = new URLSearchParams({ pageSize: String(VOICES_PAGE_SIZE) })
    if (pageToken) params.set('pageToken', pageToken)
    const response = await fetch(
      `https://api.inworld.ai/voices/v1/voices?${params}`,
      { headers: { Authorization: `Basic ${apiKey}` } }
    )
    if (!response.ok) throw new Error(`Inworld answered ${response.status}`)
    const page = (await response.json()) as {
      voices?: InworldVoice[]
      nextPageToken?: string
    }
    // The pages move with the catalog, so a voice can show up twice
    for (const voice of page.voices ?? []) {
      const languages = [
        ...new Set(
          [voice.languageCode, ...(voice.promptLanguages ?? [])].filter(
            (code): code is string => !!code
          )
        ),
      ]
      voices.set(voice.voiceId, {
        id: voice.voiceId,
        name: voice.displayName || voice.voiceId,
        languages: languages.length ? languages : undefined,
        gender: voiceGender(voice.gender),
        description: voice.description || undefined,
        custom: !!voice.source && voice.source !== 'SYSTEM',
      })
    }
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  return [...voices.values()]
}
