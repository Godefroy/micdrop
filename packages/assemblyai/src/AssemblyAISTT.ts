import {
  ReconnectingSocketHandshake,
  ReconnectingSocketOptions,
} from '@micdrop/server'
import type { RawData } from 'ws'
import {
  parseMessage,
  SAMPLE_RATE,
  Utterance,
  UtteranceSTT,
  UtteranceSTTOptions,
} from './UtteranceSTT'

/**
 * AssemblyAI Universal-Streaming speech to text, on the v3 streaming API
 *
 * @see https://www.assemblyai.com/docs/streaming/api-spec/streaming-websocket
 */

export type AssemblyAISpeechModel =
  | 'assemblyai-stt-3-7-realtime-agent'
  | 'assemblyai-stt-3-7-realtime'
  | 'universal-3-6-pro'
  | (string & {})

/**
 * How AssemblyAI ends a turn on its own.
 *
 * - `manual`: never, Micdrop ends each turn, for the `-agent` models only
 * - `min_latency`, `balanced`, `max_accuracy`: after a silence, the shortest
 *   to the longest
 */
export type AssemblyAITurnMode =
  'manual' | 'min_latency' | 'balanced' | 'max_accuracy'

/** Where the audio is processed and kept, the nearest region by default */
export type AssemblyAIRegion = 'us' | 'eu'

export type AssemblyAIQueryValue = string | number | boolean | undefined

export interface AssemblyAISTTOptions extends UtteranceSTTOptions {
  /** API key, sent in a header. Give it or `token`. */
  apiKey?: string
  /**
   * A temporary token, or a function giving a fresh one for each connection,
   * to open sessions without the API key. `AssemblyAISTT.createToken()` makes
   * one.
   */
  token?: string | (() => string | Promise<string>)
  /**
   * Model to transcribe with, `assemblyai-stt-3-7-realtime-agent` by default,
   * the one made for voice agents
   */
  speechModel?: AssemblyAISpeechModel
  /**
   * How AssemblyAI ends turns, `manual` by default with an `-agent` model:
   * Micdrop detects the turns and ends each one with `ForceEndpoint`. With
   * another mode, an utterance joins every turn AssemblyAI heard in it.
   */
  mode?: AssemblyAITurnMode
  /** Silence before AssemblyAI checks whether the turn ended, in ms */
  minTurnSilence?: number
  /** Silence after which AssemblyAI ends the turn whatever it heard, in ms */
  maxTurnSilence?: number
  /** Confidence needed to count a frame as speech, from 0 to 1 */
  vadThreshold?: number
  /** Words and names to recognize better, up to 100 of 50 characters each */
  keyterms?: string[]
  /** What the conversation is about, up to 1750 characters */
  prompt?: string
  /** Languages to expect, such as `en` and `fr`. Leave it out to detect them. */
  languageCodes?: string[]
  /** Region that processes the audio, the nearest one by default */
  region?: AssemblyAIRegion
  /**
   * Any other query parameter of the endpoint, sent as is. It wins over the
   * ones above.
   */
  params?: Record<string, AssemblyAIQueryValue>
  /** How long a connection attempt may take, 5000 ms by default */
  connectionTimeout?: number
  /** How long to wait before a new attempt, 1000 ms by default */
  retryDelay?: number
  /**
   * How many attempts in a row may fail before giving up and emitting
   * `Failed`, 3 by default. The next utterance tries to connect again.
   */
  maxRetry?: number
  /** Address of the streaming API, for a test or a proxy */
  apiUrl?: string
}

export interface AssemblyAITokenOptions {
  apiKey: string
  /** How long the token can open sessions, from 1 to 600 seconds, 60 by default */
  expiresInSeconds?: number
  /** Longest session the token opens, from 60 to 10800 seconds */
  maxSessionDurationSeconds?: number
  /** Region the sessions connect to, the token comes from the same one */
  region?: AssemblyAIRegion
}

const DEFAULT_SPEECH_MODEL = 'assemblyai-stt-3-7-realtime-agent'
// 50 ms of audio, the size AssemblyAI recommends, and the 20 ms it takes at
// the least
const CHUNK_BYTES = (SAMPLE_RATE * 2) / 20
const MIN_CHUNK_BYTES = (SAMPLE_RATE * 2) / 50
// With a mode that ends turns on silence, an utterance whose turns all ended
// waits this long for one more before it completes
const FINAL_GRACE = 300 // ms
const MAX_KEYTERMS = 100
const MAX_KEYTERM_LENGTH = 50

export class AssemblyAISTT extends UtteranceSTT {
  /**
   * Creates a temporary token that opens streaming sessions for a while,
   * without the API key. A token opens several sessions until it expires.
   *
   * @see https://www.assemblyai.com/docs/streaming/api-spec/generate-streaming-token
   */
  static async createToken(options: AssemblyAITokenOptions): Promise<string> {
    const host = options.region
      ? `token.${options.region}.assemblyai.com`
      : 'token.assemblyai.com'
    const response = await fetch(`https://${host}/v1/token`, {
      method: 'POST',
      headers: {
        Authorization: options.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        product: 'streaming',
        expires_in_seconds: options.expiresInSeconds ?? 60,
        max_session_duration_seconds: options.maxSessionDurationSeconds,
      }),
    })
    if (!response.ok) {
      throw new Error(
        `AssemblyAI token request failed: ${response.status} ${response.statusText}`
      )
    }
    const { token } = (await response.json()) as { token: string }
    return token
  }

  protected readonly chunkBytes = CHUNK_BYTES
  protected readonly minChunkBytes = MIN_CHUNK_BYTES
  protected readonly finalGrace = FINAL_GRACE
  private readonly mode?: AssemblyAITurnMode

  constructor(private readonly options: AssemblyAISTTOptions) {
    super(options)
    if (!options.apiKey && !options.token) {
      throw new Error(
        'AssemblyAISTT: give apiKey or token, get a key at assemblyai.com/dashboard'
      )
    }
    const speechModel = options.speechModel ?? DEFAULT_SPEECH_MODEL
    const agentModel = speechModel.endsWith('-agent')
    if (options.mode === 'manual' && !agentModel) {
      throw new Error(
        `AssemblyAISTT: the manual mode needs an -agent model, not ${speechModel}`
      )
    }
    this.mode = options.mode ?? (agentModel ? 'manual' : undefined)
    if (options.keyterms) {
      if (options.keyterms.length > MAX_KEYTERMS) {
        throw new Error(
          `AssemblyAISTT: keyterms takes at most ${MAX_KEYTERMS} terms`
        )
      }
      const long = options.keyterms.find(
        (term) => term.length > MAX_KEYTERM_LENGTH
      )
      if (long) {
        throw new Error(
          `AssemblyAISTT: the keyterm "${long}" is longer than ${MAX_KEYTERM_LENGTH} characters`
        )
      }
    }
    if (
      options.vadThreshold !== undefined &&
      (options.vadThreshold < 0 || options.vadThreshold > 1)
    ) {
      throw new Error('AssemblyAISTT: vadThreshold must be between 0 and 1')
    }
    this.connect()
  }

  protected socketOptions(): ReconnectingSocketOptions {
    const { apiKey, token } = this.options
    return {
      // A token goes in the address, and a function gives a fresh one for
      // each attempt
      url: token
        ? async () => {
            const value = typeof token === 'string' ? token : await token()
            return `${this.url()}&token=${encodeURIComponent(value)}`
          }
        : this.url(),
      clientOptions:
        apiKey && !token ? { headers: { Authorization: apiKey } } : undefined,
      connectionTimeout: this.options.connectionTimeout,
      retryDelay: this.options.retryDelay,
      maxRetry: this.options.maxRetry,
      handshake: this.handshake,
    }
  }

  /** Address of the session, with every option in the query */
  url(): string {
    const options = this.options
    const apiUrl =
      options.apiUrl ??
      (options.region
        ? `wss://streaming.${options.region}.assemblyai.com`
        : 'wss://streaming.assemblyai.com')
    const params: Record<string, AssemblyAIQueryValue> = {
      speech_model: options.speechModel ?? DEFAULT_SPEECH_MODEL,
      encoding: 'pcm_s16le',
      sample_rate: SAMPLE_RATE,
      mode: this.mode,
      min_turn_silence: options.minTurnSilence,
      max_turn_silence: options.maxTurnSilence,
      vad_threshold: options.vadThreshold,
      keyterms_prompt: options.keyterms?.length
        ? JSON.stringify(options.keyterms)
        : undefined,
      prompt: options.prompt,
      language_codes: options.languageCodes?.length
        ? JSON.stringify(options.languageCodes)
        : undefined,
      ...options.params,
    }
    const query = new URLSearchParams()
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined) query.append(name, String(value))
    }
    return `${apiUrl.replace(/\/+$/, '')}/v3/ws?${query}`
  }

  // AssemblyAI opens the session with `Begin`, and sends an `Error` before
  // closing a session it refused
  private handshake: ReconnectingSocketHandshake = {
    read: (data) => {
      const message = parseMessage(data)
      if (message?.type === 'Error') {
        throw new Error(
          `Session refused: ${message.error_code ?? ''} ${message.error ?? ''}`.trim()
        )
      }
      if (message?.type !== 'Begin') return false
      this.logger.debug('Session began', { sessionId: message.id })
      return true
    },
  }

  // Ends the turn under way, which AssemblyAI answers with its final
  // transcript, or an empty one when no word was spoken
  protected sendEndMessage() {
    this.socket?.send(JSON.stringify({ type: 'ForceEndpoint' }))
    this.logger.debug('Sent ForceEndpoint')
  }

  protected closeMessage() {
    return JSON.stringify({ type: 'Terminate' })
  }

  // In the manual mode, the answer to ForceEndpoint is the only end of the
  // utterance. Another mode may have ended the last turn already, and then
  // AssemblyAI does not always answer.
  protected afterEnd(utterance: Utterance) {
    if (this.mode !== 'manual') this.completeIfFinal(utterance)
  }

  protected onMessage(data: RawData) {
    const message = parseMessage(data)
    if (!message) {
      this.logger.warn('Ignoring a message that is not JSON')
      return
    }
    switch (message.type) {
      case 'Turn':
        this.onTurn(message)
        break
      case 'Error':
        this.logger.warn('Provider error', {
          code: message.error_code,
          error: message.error,
        })
        break
      case 'Termination':
        this.logger.debug('Session terminated')
        break
    }
  }

  private onTurn(message: AssemblyAITurn) {
    const key = String(message.turn_order)
    const text = message.transcript ?? ''
    const words = message.words ?? []
    const final = !!message.end_of_turn
    const utterance = words.length
      ? this.findUtterance(key, words[0].start / 1000)
      : // A turn without a word belongs to the utterance it began in, or is
        // the empty answer to the ForceEndpoint of the oldest one ending
        (this.utterances.find((u) => u.segments.has(key)) ??
        (final
          ? this.utterances.find((u) => u.status === 'finishing')
          : undefined))
    if (!utterance) {
      if (text) {
        this.logger.debug('Ignoring a turn of a finished utterance', { text })
      }
      return
    }
    // Each message carries the whole turn so far, and the final one is
    // formatted
    if (text || !utterance.segments.has(key)) {
      this.setSegment(utterance, key, { text, final })
    } else if (final) {
      this.setSegment(utterance, key, {
        text: utterance.segments.get(key)!.text,
        final,
      })
    }
    // In the manual mode, a final transcript after the end answers the
    // ForceEndpoint and closes the utterance, once no other turn is under way.
    // Another mode ends turns on silence, so the final of a turn may come
    // with another one about to start, and the grace period waits for it.
    if (this.mode !== 'manual' || !final || utterance.status !== 'finishing') {
      this.completeIfFinal(utterance)
      return
    }
    const segments = [...utterance.segments.values()]
    if (segments.every((segment) => segment.final)) {
      this.complete(utterance, true)
    }
  }
}

/** A `Turn` message, the fields read here */
interface AssemblyAITurn {
  type: 'Turn'
  turn_order: number
  turn_is_formatted?: boolean
  end_of_turn?: boolean
  transcript?: string
  words?: Array<{ start: number; end: number; text: string }>
}
