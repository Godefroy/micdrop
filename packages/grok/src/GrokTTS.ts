import {
  cachedVoices,
  MicdropVoice,
  ReconnectingSocket,
  TTS,
  voicesForLanguage,
} from '@micdrop/server'
import { Readable } from 'stream'
import { RawData } from 'ws'
import { GrokVoiceName } from './types'

/**
 * Grok streaming text to speech
 *
 * @see https://docs.x.ai/developers/model-capabilities/audio/text-to-speech
 */

export type GrokTTSSampleRate = 8000 | 16000 | 22050 | 24000 | 44100 | 48000

export interface GrokTTSOptions {
  apiKey: string
  /** `eve` by default, or the id of a custom voice */
  voice?: GrokVoiceName
  /**
   * Language of the text, as a BCP-47 code such as `en`, `fr` or `pt-BR`.
   * `auto` by default, which detects it.
   */
  language?: string
  /** Rate of the audio, in Hz, 24000 by default */
  sampleRate?: GrokTTSSampleRate
  /** Speed of the voice, from 0.7 to 1.5 */
  speed?: number
  /** Reads numbers, abbreviations and symbols as they are spoken */
  textNormalization?: boolean
  /**
   * Sends a shorter first chunk, so the voice starts sooner, true by default.
   * False favors the quality at the joints between chunks.
   */
  optimizeStreamingLatency?: boolean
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
 * The utterance being synthesized. The connection carries one at a time, and
 * cancel() closes it, so every message is about the current one.
 */
interface GrokUtterance {
  /** Every word received so far, sent again whole on a new connection */
  text: string
  /** The text stream ended, and `text.done` was sent */
  ended: boolean
}

const DEFAULT_SAMPLE_RATE: GrokTTSSampleRate = 24000
const DEFAULT_LANGUAGE = 'auto'

export class GrokTTS extends TTS {
  /**
   * Lists the voices of the Grok text to speech, which Grok Voice speaks too.
   *
   * `language`, such as `en` or `fr`, keeps the voices that speak it.
   *
   * The list is fetched once and shared by every call of the process for a
   * day. `refresh` fetches it again.
   */
  static listVoices(options: {
    apiKey: string
    language?: string
    refresh?: boolean
  }): Promise<MicdropVoice[]> {
    return cachedVoices(
      ['grok'],
      options.apiKey,
      () => fetchVoices(options.apiKey),
      options.refresh
    ).then((voices) => voicesForLanguage(voices, options.language))
  }

  private socket: ReconnectingSocket
  // Bumped by every speak() and every cancel(), so an utterance claimed late
  // can tell whether it is still the one that should be heard
  private generation = 0
  private utterance?: GrokUtterance

  get sampleRate() {
    return this.options.sampleRate ?? DEFAULT_SAMPLE_RATE
  }

  constructor(private readonly options: GrokTTSOptions) {
    super()
    this.socket = new ReconnectingSocket({
      url: this.url(),
      clientOptions: {
        headers: { Authorization: `Bearer ${options.apiKey}` },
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
    let utterance: GrokUtterance | undefined

    // Claiming the utterance is deferred until there is something to say, so
    // a stream that never carries a word does not cut off the one playing
    const claimUtterance = () => {
      if (utterance) return utterance
      // Cancelled, or superseded by another speak(), before the first word
      if (this.generation !== generation) return
      // The one still playing is dropped, its audio would come first
      if (this.utterance) this.socket.restart()
      utterance = { text: '', ended: false }
      this.utterance = utterance
      // A connection that gave up gets a new chance with a new utterance
      this.socket.connect()
      return utterance
    }

    textStream.on('data', (chunk: Buffer) => {
      const utterance = claimUtterance()
      if (!utterance || this.utterance !== utterance) return
      const text = chunk.toString('utf-8').replace(/[\r\n ]+/g, ' ')
      utterance.text += text
      // Without a connection the text waits, and goes out whole on open
      if (this.sendText(text)) this.logger.trace('Sent text', { text })
    })

    textStream.on('error', (error) => {
      if (!utterance || this.utterance !== utterance) return
      this.logger.warn('Error in text stream, cancelling the audio', { error })
      this.stopUtterance()
    })

    textStream.on('end', () => {
      // Nothing was ever said, so there is no audio to wait for
      if (!utterance || this.utterance !== utterance) return
      utterance.ended = true
      this.sendDone()
    })
  }

  /**
   * Stops the current utterance. The API can only stop a synthesis by closing
   * its connection, so a new one opens right away.
   */
  cancel() {
    this.generation++
    if (!this.utterance) return
    this.logger.debug('Cancel')
    this.stopUtterance()
  }

  destroy() {
    // Destroyed first, so the cancel() that super.destroy() runs opens no new
    // connection
    this.socket.destroy()
    super.destroy()
    this.utterance = undefined
  }

  /** Address of the WebSocket, with the settings as parameters */
  protected url() {
    const params = new URLSearchParams({
      voice: this.options.voice ?? 'eve',
      language: this.options.language ?? DEFAULT_LANGUAGE,
      codec: 'pcm',
      sample_rate: String(this.sampleRate),
      optimize_streaming_latency:
        this.options.optimizeStreamingLatency === false ? '0' : '1',
    })
    if (this.options.speed !== undefined) {
      params.set('speed', String(this.options.speed))
    }
    if (this.options.textNormalization !== undefined) {
      params.set('text_normalization', String(this.options.textNormalization))
    }
    return `wss://api.x.ai/v1/tts?${params}`
  }

  /** Forgets the current utterance, and closes the connection carrying it */
  private stopUtterance() {
    this.utterance = undefined
    // Free of charge on the retry budget, and a speak() that follows lands its
    // text on the new connection
    this.socket.restart()
  }

  private sendText(delta: string) {
    return this.socket.send(JSON.stringify({ type: 'text.delta', delta }))
  }

  private sendDone() {
    if (this.socket.send(JSON.stringify({ type: 'text.done' }))) {
      this.logger.debug('Sent text.done')
    }
  }

  // A new connection knows nothing of the utterance under way: the text read
  // before it opened, or lost with the previous one, goes out again whole
  private onOpen = () => {
    const utterance = this.utterance
    if (!utterance) return
    if (utterance.text) {
      this.logger.debug('Sending text again')
      this.sendText(utterance.text)
    }
    if (utterance.ended) this.sendDone()
  }

  private onMessage = (data: RawData) => {
    let message: { type?: string; delta?: string; message?: string }
    try {
      message = JSON.parse(data.toString())
    } catch {
      this.logger.warn('Error parsing message', { text: data.toString() })
      return
    }

    switch (message.type) {
      case 'audio.delta': {
        if (!this.utterance || !message.delta) break
        const chunk = Buffer.from(message.delta, 'base64')
        this.logger.trace('Received audio chunk', { bytes: chunk.length })
        this.emit('Audio', chunk)
        break
      }

      case 'audio.done':
        if (!this.utterance) break
        this.logger.debug('Audio ended')
        this.utterance = undefined
        break

      case 'error':
        // The utterance gets no more audio. Its text is handed over, so a
        // FallbackTTS can speak it instead, and a fresh connection keeps the
        // next utterance clear of it.
        this.logger.error('Provider error', { error: message.message })
        if (!this.utterance) break
        this.onFailed()
        this.socket.restart()
        break
    }
  }

  private onFailed = () => {
    const text = this.utterance?.text
    this.utterance = undefined
    this.emit('Failed', text ? [text] : [])
  }
}

async function fetchVoices(apiKey: string): Promise<MicdropVoice[]> {
  const response = await fetch('https://api.x.ai/v1/tts/voices', {
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  if (!response.ok) throw new Error(`xAI answered ${response.status}`)
  const { voices } = (await response.json()) as {
    voices: Array<{ voice_id: string; name: string; language?: string | null }>
  }
  return voices.map((voice) => ({
    id: voice.voice_id,
    name: voice.name,
    languages: voice.language ? [voice.language] : undefined,
  }))
}
