import {
  DeepPartial,
  ReconnectingSocket,
  ReconnectingSocketClient,
  ReconnectingSocketHandshake,
  STT,
} from '@micdrop/server'
import { Readable } from 'stream'
import type { RawData } from 'ws'
import {
  SpeechmaticsLanguage,
  SpeechmaticsMessage,
  SpeechmaticsModel,
  SpeechmaticsRegion,
  SpeechmaticsStartRecognition,
  SpeechmaticsTranscriptionConfig,
} from './types'

/**
 * Speechmatics Realtime STT
 *
 * @see https://docs.speechmatics.com/speech-to-text/realtime/quickstart
 * @see https://docs.speechmatics.com/api-ref/realtime-transcription-websocket
 */

export interface SpeechmaticsSTTOptions {
  apiKey: string
  /**
   * Region of the endpoint, `eu` by default. `global` may route the session
   * to any region.
   */
  region?: SpeechmaticsRegion
  /**
   * Address of the WebSocket, in place of the region, for a container hosted
   * on your own servers
   */
  url?: string
  /** Language of the speech, `en` by default, `multi` for Melia and Oak */
  language?: SpeechmaticsLanguage
  /** Model transcribing the speech, `enhanced` by default */
  model?: SpeechmaticsModel
  /**
   * Longest delay before a word is final, 0.7 seconds by default, the
   * shortest one. Not sent to the multilingual models, which refuse it.
   */
  maxDelay?: number
  /** Any other field of `transcription_config`, which wins over the above */
  settings?: DeepPartial<SpeechmaticsTranscriptionConfig>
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
 * - `finishing`: its audio ended and `ForceEndOfUtterance` went out, it waits
 *   for the `EndOfUtterance` answering it
 * - `done`: its transcript was emitted. It stays in the queue until its
 *   `EndOfUtterance` arrives, so its late words land nowhere.
 */
interface Utterance {
  status: 'streaming' | 'finishing' | 'done'
  /** Audio sent so far, sent again whole on a new session */
  chunks: Buffer[]
  /** Final transcripts received for it, in order */
  segments: string[]
  timeout?: ReturnType<typeof setTimeout>
}

const SAMPLE_RATE = 16000 // Rate of the Micdrop client
const DEFAULT_REGION: SpeechmaticsRegion = 'eu'
const DEFAULT_LANGUAGE = 'en'
const DEFAULT_MODEL: SpeechmaticsModel = 'enhanced'
const DEFAULT_MAX_DELAY = 0.7
const DEFAULT_TRANSCRIPTION_TIMEOUT = 4000
// The server closes a session that hears neither audio nor ping for three
// minutes, and turns can be further apart than that
const PING_INTERVAL = 60_000

export class SpeechmaticsSTT extends STT {
  private socket: ReconnectingSocket
  // Utterances in the order their audio went out. Speechmatics answers in
  // that order, so every final transcript belongs to the first one
  private utterances: Utterance[] = []
  // Separates the words of two transcripts, empty for Chinese or Japanese
  private wordDelimiter = ' '
  // Socket of the current connection, to ping it where the socket can (a
  // `ws` client in Node, not a socket opened by a fetch on Workers)
  private ws?: ReconnectingSocketClient & { ping?: () => void }
  private pingTimer?: ReturnType<typeof setInterval>

  constructor(private readonly options: SpeechmaticsSTTOptions) {
    super()
    const region = options.region ?? DEFAULT_REGION
    this.socket = new ReconnectingSocket({
      url: options.url ?? `wss://${region}.rt.speechmatics.com/v2`,
      clientOptions: {
        headers: { Authorization: `Bearer ${options.apiKey}` },
      },
      connectionTimeout: options.connectionTimeout,
      retryDelay: options.retryDelay,
      maxRetry: options.maxRetry,
      // The session only takes audio once it answers RecognitionStarted
      handshake: this.handshake,
      logger: () => this.logger,
    })
    this.socket.on('Open', this.onOpen)
    this.socket.on('Message', this.onMessage)
    this.socket.on('Failed', this.onFailed)
    this.socket.connect()

    this.pingTimer = setInterval(() => {
      if (this.socket.isOpen && this.ws?.readyState === 1) {
        this.ws.ping?.()
      }
    }, PING_INTERVAL)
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

      // With what it heard, if the server never ends the utterance
      current.timeout = setTimeout(() => {
        current.timeout = undefined
        this.logger.warn('Transcription timeout')
        this.emitTranscript(current)
      }, this.options.transcriptionTimeout ?? DEFAULT_TRANSCRIPTION_TIMEOUT)
    })
  }

  destroy() {
    super.destroy()
    clearInterval(this.pingTimer)
    this.pingTimer = undefined
    this.socket.destroy()
    this.ws = undefined
    this.utterances.forEach((utterance) => clearTimeout(utterance.timeout))
    this.utterances = []
  }

  private startMessage(): SpeechmaticsStartRecognition {
    const model = this.options.model ?? DEFAULT_MODEL
    const multilingual = model === 'melia-1' || model === 'oak-1'
    return {
      message: 'StartRecognition',
      audio_format: {
        type: 'raw',
        encoding: 'pcm_s16le',
        sample_rate: SAMPLE_RATE,
      },
      transcription_config: {
        language:
          this.options.language ?? (multilingual ? 'multi' : DEFAULT_LANGUAGE),
        model,
        ...(multilingual
          ? {}
          : { max_delay: this.options.maxDelay ?? DEFAULT_MAX_DELAY }),
        ...(this.options.settings as Partial<SpeechmaticsTranscriptionConfig>),
      },
    }
  }

  /** Starts the recognition, and waits for the server to accept it */
  private handshake: ReconnectingSocketHandshake = {
    start: (socket) => {
      this.ws = socket
      socket.send(JSON.stringify(this.startMessage()))
      this.logger.debug('Sent StartRecognition')
    },
    read: (data) => {
      const message = parseMessage(data)
      if (!message) return false
      if (message.message === 'Error') {
        throw new Error(`Session refused: ${message.type} ${message.reason}`)
      }
      if (message.message !== 'RecognitionStarted') return false
      this.wordDelimiter = message.language_pack_info?.word_delimiter ?? ' '
      this.logger.debug('Recognition started', { id: message.id })
      return true
    },
  }

  /** Asks the server to finalize every word heard so far, at once */
  private sendEnd() {
    this.socket.send(JSON.stringify({ message: 'ForceEndOfUtterance' }))
    this.logger.debug('Sent ForceEndOfUtterance')
  }

  private emitTranscript(utterance: Utterance) {
    if (utterance.status === 'done') return
    utterance.status = 'done'
    clearTimeout(utterance.timeout)
    utterance.timeout = undefined
    // Its audio is no longer needed, but the utterance stays in the queue
    // until its end returns, so the late words of a timed out utterance don't
    // land in the next one
    utterance.chunks = []
    let transcript = utterance.segments.join(this.wordDelimiter)
    if (this.wordDelimiter === ' ') transcript = transcript.replace(/\s+/g, ' ')
    transcript = transcript.trim()
    this.logger.debug('Received transcript', { text: transcript })
    this.emit('Transcript', transcript)
  }

  // A new session knows nothing of the utterances under way: the audio read
  // before the first connection opened, or lost with the previous one, goes
  // out again whole, and the server transcribes it from the start
  private onOpen = () => {
    // A new session never ends the utterances of the previous one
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

    switch (message.message) {
      case 'AddTranscript': {
        const text = message.metadata?.transcript?.trim()
        if (!text) break
        const utterance = this.utterances[0]
        if (!utterance || utterance.status === 'done') {
          this.logger.debug('Ignoring words of a finished utterance', { text })
          break
        }
        utterance.segments.push(text)
        this.logger.trace('Received final words', { text })
        break
      }

      case 'EndOfUtterance': {
        // An end the server found in a silence, with `conversation_config`
        // set, splits the speech but not the turn
        if (!message.forced) break
        // Ends the oldest utterance that asked for it, whose words all came
        const index = this.utterances.findIndex(
          (utterance) => utterance.status !== 'streaming'
        )
        if (index === -1) break
        const [ended] = this.utterances.splice(index, 1)
        this.emitTranscript(ended)
        break
      }

      case 'Warning':
        this.logger.warn('Provider warning', { reason: message.reason })
        break

      case 'Error':
        // The server closes the session after an error, which reconnects
        this.logger.warn('Provider error', { reason: message.reason })
        break

      default:
        break
    }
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

function parseMessage(data: RawData): SpeechmaticsMessage | undefined {
  try {
    return JSON.parse(data.toString())
  } catch {
    return undefined
  }
}
