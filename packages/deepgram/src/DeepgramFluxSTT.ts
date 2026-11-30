import {
  ReconnectingSocketHandshake,
  ReconnectingSocketOptions,
} from '@micdrop/server'
import type { RawData } from 'ws'
import {
  DEFAULT_API_URL,
  authHeaders,
  queryString,
  QueryValue,
  requireApiKey,
} from './api'
import {
  parseMessage,
  SAMPLE_RATE,
  UtteranceSTT,
  UtteranceSTTOptions,
} from './UtteranceSTT'

/**
 * Deepgram Flux, the conversational speech to text of the `/v2/listen`
 * endpoint, which tells when a turn ends
 *
 * @see https://developers.deepgram.com/reference/speech-to-text/listen-flux
 */

export type DeepgramFluxModel =
  'flux-general-en' | 'flux-general-multi' | (string & {})

export interface DeepgramFluxSTTOptions extends UtteranceSTTOptions {
  apiKey: string
  /**
   * Model to transcribe with, `flux-general-en` by default.
   * `flux-general-multi` reads English, Spanish, French, German, Hindi,
   * Russian, Portuguese, Japanese, Italian and Dutch.
   */
  model?: DeepgramFluxModel
  /** Languages to expect, for `flux-general-multi` only */
  languageHints?: string[]
  /** Words and names to recognize better, up to 100 */
  keyterms?: string[]
  /**
   * Confidence Flux needs to end a turn on its own, from 0.5 to 1.
   *
   * 1 by default: Micdrop detects the turns, with its voice activity detection
   * and its turn detector, and ends each one with `ForceEndTurn`. A lower
   * value lets Flux end turns too, and an utterance then joins every turn Flux
   * heard in it.
   */
  eotThreshold?: number
  /**
   * Silence after which Flux ends a turn whatever its confidence, from 500 to
   * 60000 ms, 5000 ms by default
   */
  eotTimeoutMs?: number
  /** Writes numbers as digits */
  numerals?: boolean
  profanityFilter?: boolean
  /** Hides numbers, `numbers` or `aggressive_numbers` */
  redact?: 'numbers' | 'aggressive_numbers'
  /** Opts out of the Deepgram Model Improvement Program */
  mipOptOut?: boolean
  /** Labels the requests in the Deepgram console */
  tag?: string | string[]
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

// 80 ms of audio, the chunk size Flux is tuned for
const CHUNK_BYTES = (SAMPLE_RATE * 2 * 80) / 1000
// Flux ends a turn it was already done with without a word. An utterance
// whose turns all ended waits this long for one more before it completes.
const FINAL_GRACE = 300 // ms

export class DeepgramFluxSTT extends UtteranceSTT {
  protected readonly chunkBytes = CHUNK_BYTES
  protected readonly finalGrace = FINAL_GRACE

  constructor(private readonly options: DeepgramFluxSTTOptions) {
    super(options)
    requireApiKey('DeepgramFluxSTT', options.apiKey)
    const { eotThreshold, eotTimeoutMs, languageHints, model } = options
    if (
      eotThreshold !== undefined &&
      (eotThreshold < 0.5 || eotThreshold > 1)
    ) {
      throw new Error('DeepgramFluxSTT: eotThreshold must be between 0.5 and 1')
    }
    if (
      eotTimeoutMs !== undefined &&
      (eotTimeoutMs < 500 || eotTimeoutMs > 60000)
    ) {
      throw new Error(
        'DeepgramFluxSTT: eotTimeoutMs must be between 500 and 60000'
      )
    }
    if (languageHints?.length && model !== 'flux-general-multi') {
      throw new Error(
        'DeepgramFluxSTT: languageHints needs the flux-general-multi model'
      )
    }
    this.connect()
  }

  protected socketOptions(): ReconnectingSocketOptions {
    return {
      url: this.url(),
      clientOptions: { headers: authHeaders(this.options.apiKey) },
      connectionTimeout: this.options.connectionTimeout,
      retryDelay: this.options.retryDelay,
      maxRetry: this.options.maxRetry,
      handshake: this.handshake,
    }
  }

  /** Address of the session, with every option in the query */
  url(): string {
    const options = this.options
    const query = queryString({
      model: options.model ?? 'flux-general-en',
      encoding: 'linear16',
      sample_rate: SAMPLE_RATE,
      eot_threshold: options.eotThreshold ?? 1,
      eot_timeout_ms: options.eotTimeoutMs,
      keyterm: options.keyterms,
      language_hint: options.languageHints,
      numerals: options.numerals,
      profanity_filter: options.profanityFilter,
      redact: options.redact,
      mip_opt_out: options.mipOptOut,
      tag: options.tag,
      ...options.params,
    })
    return `${options.apiUrl ?? DEFAULT_API_URL}/v2/listen?${query}`
  }

  // Flux confirms the session with `Connected` before anything else
  private handshake: ReconnectingSocketHandshake = {
    read: (data) => {
      const message = parseMessage(data)
      if (message?.type === 'Error') {
        throw new Error(
          `Session refused: ${message.code ?? ''} ${message.description ?? ''}`.trim()
        )
      }
      return message?.type === 'Connected'
    },
  }

  // Ends the turn under way, which Flux answers with its EndOfTurn
  protected sendEndMessage() {
    this.socket?.send(JSON.stringify({ type: 'ForceEndTurn' }))
    this.logger.debug('Sent ForceEndTurn')
  }

  protected closeMessage() {
    return JSON.stringify({ type: 'CloseStream' })
  }

  protected onMessage(data: RawData) {
    const message = parseMessage(data)
    if (!message) {
      this.logger.warn('Ignoring a message that is not JSON')
      return
    }
    switch (message.type) {
      case 'TurnInfo':
        this.onTurnInfo(message)
        break
      case 'Warning':
        this.logger.warn('Provider warning', {
          code: message.code,
          error: message.description,
        })
        break
      case 'Error':
        this.logger.warn('Provider error', {
          code: message.code,
          error: message.description,
        })
        break
    }
  }

  private onTurnInfo(message: DeepgramFluxTurnInfo) {
    const key = String(message.turn_index)
    const start = message.audio_window_start ?? 0
    const text = message.transcript ?? ''
    const utterance = this.findUtterance(key, start)
    if (!utterance) {
      if (text) {
        this.logger.debug('Ignoring a turn of a finished utterance', { text })
      }
      return
    }
    const final = message.event === 'EndOfTurn'
    // An empty turn ended by force adds nothing, and leaves the text of the
    // turn as it was
    if (text || !utterance.segments.has(key)) {
      this.setSegment(utterance, key, { text, final })
    } else if (final) {
      this.setSegment(utterance, key, {
        text: utterance.segments.get(key)!.text,
        final,
      })
    }
    if (!final) {
      // A turn under way holds the utterance back
      this.completeIfFinal(utterance)
      return
    }
    // The turn ended by ForceEndTurn closes the utterance right away
    if (message.trigger === 'manual' && utterance.status === 'finishing') {
      this.complete(utterance, true)
      return
    }
    this.completeIfFinal(utterance)
  }
}

/** A `TurnInfo` message, the fields read here */
interface DeepgramFluxTurnInfo {
  type: 'TurnInfo'
  event:
    | 'Update'
    | 'StartOfTurn'
    | 'EagerEndOfTurn'
    | 'TurnResumed'
    | 'EndOfTurn'
    | (string & {})
  turn_index: number
  audio_window_start?: number
  audio_window_end?: number
  transcript?: string
  end_of_turn_confidence?: number
  trigger?: 'model' | 'manual' | 'timeout' | (string & {})
}
