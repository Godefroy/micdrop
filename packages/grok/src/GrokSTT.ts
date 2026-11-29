import {
  ReconnectingSocket,
  ReconnectingSocketHandshake,
  STT,
} from '@micdrop/server'
import { Readable } from 'stream'
import { RawData } from 'ws'

/**
 * Grok streaming speech to text
 *
 * @see https://docs.x.ai/developers/model-capabilities/audio/speech-to-text
 */

export interface GrokSTTOptions {
  apiKey: string
  /** `grok-voice-transcribe-2.0` by default */
  model?: string
  /** Language of the speech, such as `en` or `fr`, detected when unset */
  language?: string
  /** Names and terms the transcription should expect, 100 at most */
  keyterms?: string[]
  /**
   * Writes numbers, amounts and units in their written form. Needs
   * `language`.
   */
  format?: boolean
  /**
   * Silence after which the API ends an utterance on its own, in
   * milliseconds, from 0 to 5000. The Micdrop turns end each utterance
   * already, so it is 5000 by default, to keep a pause from splitting one.
   */
  endpointing?: number
  /** How long a connection attempt may take, 5000 ms by default */
  connectionTimeout?: number
  /** How long an utterance waits for its transcript once it ended */
  transcriptionTimeout?: number
  /** Delay between two connection attempts, 1000 ms by default */
  retryDelay?: number
  /** How many attempts in a row may fail before `Failed`, 3 by default */
  maxRetry?: number
}

/**
 * One audio stream given to `transcribe()`, from its first chunk to its
 * transcript.
 *
 * - `streaming`: its audio is still coming
 * - `finishing`: its audio ended and `finalize` went out, it waits for the
 *   final words answering it
 * - `done`: its transcript was emitted. It stays in the queue until its
 *   final words arrive, so they land nowhere.
 */
interface Utterance {
  status: 'streaming' | 'finishing' | 'done'
  /** Audio sent so far, sent again whole on a new connection */
  chunks: Buffer[]
  /** Final words received for it, in order */
  segments: string[]
  timeout?: ReturnType<typeof setTimeout>
}

/** Transcript event of the API, the fields read here */
interface GrokTranscriptMessage {
  type: string
  text?: string
  is_final?: boolean
  speech_final?: boolean
  message?: string
}

const SAMPLE_RATE = 16000 // Rate of the Micdrop client
const DEFAULT_ENDPOINTING = 5000
const DEFAULT_TRANSCRIPTION_TIMEOUT = 4000

export class GrokSTT extends STT {
  private socket: ReconnectingSocket
  // Utterances in the order their audio went out. The API answers in that
  // order, so every final transcript belongs to the first one
  private utterances: Utterance[] = []

  constructor(private readonly options: GrokSTTOptions) {
    super()
    this.socket = new ReconnectingSocket({
      url: this.url(),
      clientOptions: {
        headers: { Authorization: `Bearer ${options.apiKey}` },
      },
      connectionTimeout: options.connectionTimeout,
      retryDelay: options.retryDelay,
      maxRetry: options.maxRetry,
      // The API takes audio once it announces the transcript
      handshake: this.handshake,
      logger: () => this.logger,
    })
    this.socket.on('Open', this.onOpen)
    this.socket.on('Message', this.onMessage)
    this.socket.on('Failed', this.onFailed)
    this.socket.connect()
  }

  transcribe(audioStream: Readable) {
    let utterance: Utterance | undefined

    audioStream.on('data', (chunk: Buffer) => {
      // The utterance starts with its first chunk. Voice detection opens a
      // stream on any noise and many of them never carry a word, so they leave
      // no utterance behind.
      if (!utterance) {
        utterance = { status: 'streaming', chunks: [], segments: [] }
        this.utterances.push(utterance)
        // A connection that gave up gets a new chance with a new utterance
        this.socket.connect()
      }
      if (utterance.status !== 'streaming') return
      utterance.chunks.push(chunk)
      // Without a connection the audio waits, and goes out whole on open
      if (this.socket.send(chunk)) {
        this.logger.trace('Sent audio chunk', { bytes: chunk.byteLength })
      }
    })

    audioStream.on('end', () => {
      if (!utterance || utterance.status !== 'streaming') return
      const current = utterance
      current.status = 'finishing'
      // Not connected yet: the end goes out with the audio, on `Open`
      if (this.socket.isOpen) this.sendEnd()

      // With what it heard, if the API never ends the utterance
      current.timeout = setTimeout(() => {
        current.timeout = undefined
        this.logger.warn('Transcription timeout')
        this.emitTranscript(current)
      }, this.options.transcriptionTimeout ?? DEFAULT_TRANSCRIPTION_TIMEOUT)
    })
  }

  destroy() {
    super.destroy()
    this.socket.destroy()
    this.utterances.forEach((utterance) => clearTimeout(utterance.timeout))
    this.utterances = []
  }

  /** Address of the WebSocket, with the settings as parameters */
  protected url() {
    const params = new URLSearchParams({
      sample_rate: String(SAMPLE_RATE),
      encoding: 'pcm',
      endpointing: String(this.options.endpointing ?? DEFAULT_ENDPOINTING),
    })
    if (this.options.model) params.set('model', this.options.model)
    if (this.options.language) params.set('language', this.options.language)
    if (this.options.format) params.set('format', 'true')
    for (const term of this.options.keyterms ?? []) {
      params.append('keyterm', term)
    }
    return `wss://api.x.ai/v1/stt?${params}`
  }

  /** Waits for the API to be ready for audio */
  private handshake: ReconnectingSocketHandshake = {
    read: (data) => {
      const message = parseMessage(data)
      if (message?.type === 'error') {
        throw new Error(`Session refused: ${message.message}`)
      }
      return message?.type === 'transcript.created'
    },
  }

  /** Asks the API to finalize every word heard so far, at once */
  private sendEnd() {
    this.socket.send(JSON.stringify({ type: 'finalize' }))
    this.logger.debug('Sent finalize')
  }

  private emitTranscript(utterance: Utterance) {
    if (utterance.status === 'done') return
    utterance.status = 'done'
    clearTimeout(utterance.timeout)
    utterance.timeout = undefined
    // Its audio is no longer needed, but the utterance stays in the queue
    // until its final words return, so they don't land in the next one
    utterance.chunks = []
    const transcript = utterance.segments.join(' ').replace(/\s+/g, ' ').trim()
    this.logger.debug('Received transcript', { text: transcript })
    this.emit('Transcript', transcript)
  }

  // A new connection knows nothing of the utterances under way: the audio read
  // before the first connection opened, or lost with the previous one, goes
  // out again whole, and the API transcribes it from the start
  private onOpen = () => {
    this.utterances = this.utterances.filter(
      (utterance) => utterance.status !== 'done'
    )
    if (this.utterances.length === 0) return
    this.logger.debug('Sending audio chunks again')
    for (const utterance of this.utterances) {
      utterance.segments = []
      utterance.chunks.forEach((chunk) => this.socket.send(chunk))
      if (utterance.status === 'finishing') this.sendEnd()
    }
  }

  private onMessage = (data: RawData) => {
    const message = parseMessage(data)
    if (!message) {
      this.logger.warn('Ignoring a message that is not JSON')
      return
    }

    if (message.type === 'error') {
      // Most errors close the connection, which reconnects
      this.logger.warn('Provider error', { error: message.message })
      return
    }
    if (message.type !== 'transcript.partial' || !message.is_final) return

    const utterance = this.utterances[0]
    const text = message.text?.trim()
    if (text) {
      if (!utterance || utterance.status === 'done') {
        this.logger.debug('Ignoring words of a finished utterance', { text })
      } else {
        utterance.segments.push(text)
        this.logger.trace('Received final words', { text })
      }
    }

    // The end of an utterance closes the oldest one whose audio ended. One
    // still streaming goes on, the speaker only paused.
    if (!message.speech_final || !utterance) return
    if (utterance.status === 'streaming') return
    this.utterances.shift()
    this.emitTranscript(utterance)
  }

  private onFailed = () => {
    // The audio of every utterance still waiting for its transcript, for a
    // fallback to transcribe it instead
    const pending = this.utterances.filter(
      (utterance) => utterance.status !== 'done'
    )
    this.utterances.forEach((utterance) => clearTimeout(utterance.timeout))
    this.utterances = []
    this.emit(
      'Failed',
      pending.flatMap((utterance) => utterance.chunks)
    )
  }
}

function parseMessage(data: RawData): GrokTranscriptMessage | undefined {
  try {
    return JSON.parse(data.toString())
  } catch {
    return undefined
  }
}
