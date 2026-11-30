import {
  cachedVoices,
  MicdropVoice,
  ReconnectingSocket,
  SentenceSplitter,
  TTS,
  voiceGender,
  voicesForLanguage,
} from '@micdrop/server'
import { Readable } from 'stream'
import type { RawData } from 'ws'
import {
  DEFAULT_API_URL,
  authHeaders,
  queryString,
  QueryValue,
  requireApiKey,
  toHttpUrl,
} from './api'
import { parseMessage } from './UtteranceSTT'

/**
 * Deepgram Aura-2 streaming text to speech
 *
 * @see https://developers.deepgram.com/reference/text-to-speech/speak-streaming
 */

export type DeepgramTTSSampleRate = 8000 | 16000 | 24000 | 32000 | 48000

export interface DeepgramTTSOptions {
  apiKey: string
  /**
   * Voice to speak with, as its Aura model, `aura-2-thalia-en` by default.
   * `DeepgramTTS.listVoices()` lists them, the language is the last part of
   * the name: `aura-2-agathe-fr`, `aura-2-celeste-es`, `aura-2-julius-de`.
   */
  voice?: string
  /** Rate of the audio, in Hz, 24000 by default */
  sampleRate?: DeepgramTTSSampleRate
  /** Speed of the voice, from 0.7 to 1.5, 1 by default */
  speed?: number
  /** Opts out of the Deepgram Model Improvement Program */
  mipOptOut?: boolean
  /**
   * Characters the answer gathers before they are spoken, once its first
   * sentence was, 200 by default. Deepgram synthesizes the text it holds on a
   * flush, and takes 20 flushes a minute: the first sentence goes out alone to
   * be heard soon, and the next ones in groups of this size.
   */
  flushChars?: number
  /**
   * Any other query parameter of the endpoint, sent as is. It wins over the
   * ones above.
   */
  params?: Record<string, QueryValue>
  /** Address of the API, to reach a dedicated or self-hosted deployment */
  apiUrl?: string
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

const DEFAULT_VOICE = 'aura-2-thalia-en'
const DEFAULT_SAMPLE_RATE: DeepgramTTSSampleRate = 24000
const DEFAULT_FLUSH_CHARS = 200
// Longest text a Speak message takes
const MAX_MESSAGE_CHARS = 2000
const SAMPLE_RATES: DeepgramTTSSampleRate[] = [8000, 16000, 24000, 32000, 48000]

/**
 * The answer Deepgram is speaking. While there is one the TTS is speaking, and
 * when there is none it is idle: every way out of it (all of its audio came,
 * cancel, text stream error, give up) clears it.
 */
interface DeepgramRequest {
  /** Text sent so far, sent again whole on a new connection */
  text: string
  /** Characters sent since the last flush */
  unflushed: number
  /** Flushes sent, and acknowledged by `Flushed` */
  flushes: number
  flushed: number
  /** The text stream ended, and its last flush went out */
  ended: boolean
}

/** A voice as the Deepgram models endpoint lists it, the fields read here */
export interface DeepgramVoiceModel {
  name: string
  canonical_name: string
  architecture?: string
  languages?: string[]
  metadata?: {
    accent?: string
    tags?: string[]
    sample?: string
    use_cases?: string[]
  }
}

export class DeepgramTTS extends TTS {
  /**
   * Lists the Aura-2 voices.
   *
   * `language`, such as `fr` or `es-MX`, keeps the voices that speak it.
   *
   * The list is fetched once and shared by every call of the process for a
   * day. `refresh` fetches it again.
   */
  static listVoices(options: {
    apiKey: string
    language?: string
    apiUrl?: string
    refresh?: boolean
  }): Promise<MicdropVoice[]> {
    const apiUrl = toHttpUrl(options.apiUrl ?? DEFAULT_API_URL)
    return cachedVoices(
      ['deepgram', apiUrl],
      options.apiKey,
      () => fetchVoices(options.apiKey, apiUrl),
      options.refresh
    ).then((voices) => voicesForLanguage(voices, options.language))
  }

  private socket?: ReconnectingSocket
  private request?: DeepgramRequest
  private splitter = new SentenceSplitter()
  // Bumped by every speak() and every cancel(), so a request claimed late can
  // tell whether it is still the one that should be heard
  private generation = 0
  // Clears sent and not confirmed yet: the audio and the flushes received
  // meanwhile belong to the text they cleared
  private clearing = 0
  private destroyed = false

  get sampleRate() {
    return this.options.sampleRate ?? DEFAULT_SAMPLE_RATE
  }

  constructor(private readonly options: DeepgramTTSOptions) {
    super()
    requireApiKey('DeepgramTTS', options.apiKey)
    if (options.sampleRate && !SAMPLE_RATES.includes(options.sampleRate)) {
      throw new Error(
        `DeepgramTTS: sampleRate must be one of ${SAMPLE_RATES.join(', ')}`
      )
    }
    if (
      options.speed !== undefined &&
      (options.speed < 0.7 || options.speed > 1.5)
    ) {
      throw new Error('DeepgramTTS: speed must be between 0.7 and 1.5')
    }
    if (options.flushChars !== undefined && options.flushChars < 1) {
      throw new Error('DeepgramTTS: flushChars must be positive')
    }
    this.connect()
  }

  /** Address of the session, with every option in the query */
  url(): string {
    const options = this.options
    const query = queryString({
      model: options.voice ?? DEFAULT_VOICE,
      encoding: 'linear16',
      sample_rate: this.sampleRate,
      speed: options.speed,
      mip_opt_out: options.mipOptOut,
      ...options.params,
    })
    return `${options.apiUrl ?? DEFAULT_API_URL}/v1/speak?${query}`
  }

  speak(textStream: Readable) {
    const generation = ++this.generation
    let request: DeepgramRequest | undefined

    // Claiming the request is deferred until there is something to say.
    //
    // Claiming it right away would silence the answer still playing, which a
    // new request clears. A stream that never carries a word, which is what an
    // answer skipped by a tool or by onBeforeAnswer hands over, would then cut
    // the assistant off mid-sentence for nothing.
    const claimRequest = () => {
      if (request) return request
      // Cancelled, or superseded by another speak(), before the first word
      if (this.generation !== generation) return
      // Deepgram tells no answer from another, so the one still being spoken
      // is cleared before the next one starts
      if (this.request) this.clear()
      request = { text: '', unflushed: 0, flushes: 0, flushed: 0, ended: false }
      this.request = request
      this.splitter.reset()
      // A connection that gave up gets a new chance with a new answer
      this.connect()
      return request
    }

    textStream.on('data', (chunk: Buffer) => {
      const request = claimRequest()
      if (!request || this.request !== request) return
      const text = chunk.toString('utf-8').replace(/[\r\n ]+/g, ' ')
      for (const sentence of this.splitter.push(text)) {
        this.sendText(request, sentence)
        // The first sentence is spoken alone, the next ones in groups
        const threshold =
          request.flushes === 0
            ? 1
            : (this.options.flushChars ?? DEFAULT_FLUSH_CHARS)
        if (request.unflushed >= threshold) this.flush(request)
      }
    })

    textStream.on('error', (error) => {
      if (!request || this.request !== request) return
      this.logger.warn('Error in text stream, cancelling the audio', { error })
      this.clear()
    })

    textStream.on('end', () => {
      // Nothing was ever said, so there is nothing to wait for
      if (!request || this.request !== request) return
      for (const sentence of this.splitter.flush()) {
        this.sendText(request, sentence)
      }
      request.ended = true
      if (request.unflushed > 0) this.flush(request)
      this.finishIfFlushed(request)
    })
  }

  cancel() {
    this.generation++
    if (!this.request) return
    this.logger.debug('Cancel')
    this.clear()
  }

  destroy() {
    this.destroyed = true
    super.destroy()
    this.socket?.send(JSON.stringify({ type: 'Close' }))
    this.socket?.destroy()
    this.socket = undefined
    this.request = undefined
  }

  private connect() {
    if (this.destroyed) return
    if (!this.socket) {
      const socket = new ReconnectingSocket({
        url: this.url(),
        clientOptions: { headers: authHeaders(this.options.apiKey) },
        connectionTimeout: this.options.connectionTimeout,
        retryDelay: this.options.retryDelay,
        maxRetry: this.options.maxRetry,
        logger: () => this.logger,
      })
      socket.on('Open', this.onOpen)
      socket.on('Message', this.onMessage)
      socket.on('Close', () => this.onClose(socket))
      socket.on('Failed', this.onFailed)
      this.socket = socket
    }
    this.socket.connect()
  }

  /** Drops the text and the audio Deepgram holds, and forgets the request */
  private clear() {
    this.request = undefined
    this.splitter.reset()
    if (this.socket?.send(JSON.stringify({ type: 'Clear' }))) {
      this.clearing++
      this.logger.debug('Sent Clear')
    }
  }

  private sendText(request: DeepgramRequest, text: string) {
    const spaced = (request.text ? ' ' : '') + text
    request.text += spaced
    request.unflushed += spaced.length
    // Without a connection the text waits, and goes out whole on open
    for (const part of splitText(spaced)) {
      if (this.socket?.send(JSON.stringify({ type: 'Speak', text: part }))) {
        this.logger.trace('Sent text', { text: part })
      }
    }
  }

  private flush(request: DeepgramRequest) {
    request.unflushed = 0
    request.flushes++
    if (this.socket?.send(JSON.stringify({ type: 'Flush' }))) {
      this.logger.debug('Sent Flush')
    }
  }

  /** The request is over once its text ended and all of its audio came */
  private finishIfFlushed(request: DeepgramRequest) {
    if (this.request !== request || !request.ended) return
    if (request.flushed < request.flushes) return
    this.logger.debug('Audio ended')
    this.request = undefined
  }

  // A new connection knows nothing of the answer under way: its text goes out
  // again whole, and is spoken again from the start
  private onOpen = () => {
    this.clearing = 0
    const request = this.request
    if (!request) return
    request.flushed = 0
    request.flushes = 0
    request.unflushed = 0
    const text = request.text
    request.text = ''
    if (text) {
      this.logger.debug('Sending text again')
      this.sendText(request, text)
    }
    if (request.unflushed > 0) this.flush(request)
    this.finishIfFlushed(request)
  }

  private onMessage = (data: RawData, isBinary: boolean) => {
    if (isBinary) {
      // Audio of a cleared answer, or arriving after the answer was done
      if (this.clearing > 0 || !this.request) return
      const chunk = data as Buffer
      this.logger.trace('Received audio chunk', { bytes: chunk.length })
      this.emit('Audio', chunk)
      return
    }

    const message = parseMessage(data)
    switch (message?.type) {
      case 'Flushed': {
        if (this.clearing > 0 || !this.request) return
        this.request.flushed++
        this.finishIfFlushed(this.request)
        break
      }
      case 'Cleared':
        this.clearing = Math.max(0, this.clearing - 1)
        break
      case 'Warning':
        this.logger.warn('Provider warning', {
          code: message.code,
          error: message.description,
        })
        break
      case 'Metadata':
        break
      case undefined:
        this.logger.warn('Ignoring a message that is not JSON')
        break
      default:
        this.logger.warn('Unexpected message', { type: message.type, message })
    }
  }

  // Deepgram closes a connection idle for a while. With nothing to say, it is
  // dropped rather than opened again for nothing, and the next answer opens a
  // new one.
  private onClose(socket: ReconnectingSocket) {
    if (this.request || this.socket !== socket) return
    this.logger.debug('Idle connection closed, the next answer opens a new one')
    socket.destroy()
    this.socket = undefined
  }

  private onFailed = (error: Error) => {
    this.logger.error('Connection failed', { error })
    const text = this.request?.text
    this.request = undefined
    this.emit('Failed', text ? [text] : [])
  }
}

/** Cuts a text into the pieces a Speak message takes, at a space if it can */
function splitText(text: string): string[] {
  const parts: string[] = []
  let rest = text
  while (rest.length > MAX_MESSAGE_CHARS) {
    const space = rest.lastIndexOf(' ', MAX_MESSAGE_CHARS)
    const cut = space > 0 ? space : MAX_MESSAGE_CHARS
    parts.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest) parts.push(rest)
  return parts
}

async function fetchVoices(
  apiKey: string,
  apiUrl: string
): Promise<MicdropVoice[]> {
  const response = await fetch(`${apiUrl}/v1/models`, {
    headers: authHeaders(apiKey),
  })
  if (!response.ok) throw new Error(`Deepgram answered ${response.status}`)
  const { tts = [] } = (await response.json()) as {
    tts?: DeepgramVoiceModel[]
  }
  const voices = new Map<string, MicdropVoice>()
  for (const model of tts) {
    if (!model.canonical_name?.startsWith('aura-2-')) continue
    if (voices.has(model.canonical_name)) continue
    voices.set(model.canonical_name, toMicdropVoice(model))
  }
  return [...voices.values()]
}

export function toMicdropVoice(model: DeepgramVoiceModel): MicdropVoice {
  const tags = model.metadata?.tags ?? []
  const gender = tags.map(voiceGender).find(Boolean)
  const description = [
    model.metadata?.accent,
    ...tags.filter((tag) => !voiceGender(tag)),
  ]
    .filter(Boolean)
    .join(', ')
  return {
    id: model.canonical_name,
    name: model.name.charAt(0).toUpperCase() + model.name.slice(1),
    languages: model.languages?.length ? model.languages : undefined,
    gender,
    description: description || undefined,
    previewUrl: model.metadata?.sample || undefined,
  }
}
