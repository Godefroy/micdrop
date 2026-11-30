import {
  cachedModels,
  MicdropModel,
  ReconnectingSocketOptions,
} from '@micdrop/server'
import type { RawData } from 'ws'
import {
  DEFAULT_API_URL,
  authHeaders,
  queryString,
  QueryValue,
  requireApiKey,
  toHttpUrl,
} from './api'
import {
  parseMessage,
  SAMPLE_RATE,
  Utterance,
  UtteranceSTT,
  UtteranceSTTOptions,
} from './UtteranceSTT'

/**
 * Deepgram streaming speech to text, with Nova-3 and the other models of the
 * `/v1/listen` endpoint
 *
 * @see https://developers.deepgram.com/reference/speech-to-text/listen-streaming
 */

export type DeepgramSTTModel =
  | 'nova-3'
  | 'nova-3-general'
  | 'nova-3-medical'
  | 'nova-2'
  | 'nova-2-general'
  | 'nova-2-meeting'
  | 'nova-2-phonecall'
  | 'nova-2-conversationalai'
  | (string & {})

export interface DeepgramSTTOptions extends UtteranceSTTOptions {
  apiKey: string
  /** Model to transcribe with, `nova-3` by default */
  model?: DeepgramSTTModel
  /**
   * Language spoken, such as `en`, `fr` or `en-US`, `en` by default. `multi`
   * lets Nova-3 follow a speaker switching between its languages.
   */
  language?: string
  /**
   * Words and names to recognize better, a product or a person for instance.
   * Nova-3 reads them as key terms, the other models as keywords.
   */
  keyterms?: string[]
  /** Formats dates, numbers, amounts and the like, true by default */
  smartFormat?: boolean
  /** Adds punctuation and capitals, true by default */
  punctuate?: boolean
  /** Writes numbers as digits */
  numerals?: boolean
  /** Keeps the hesitations, such as "uh" and "um" */
  fillerWords?: boolean
  profanityFilter?: boolean
  /** Hides sensitive data, such as `pci`, `ssn` or `numbers` */
  redact?: string | string[]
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

// Deepgram closes a connection that receives nothing for 10 seconds, and
// takes a KeepAlive every 3 to 5 seconds in between utterances
const KEEP_ALIVE_INTERVAL = 4000
// 50 ms of audio, the size Deepgram recommends for low latency
const CHUNK_BYTES = (SAMPLE_RATE * 2) / 20

export class DeepgramSTT extends UtteranceSTT {
  /**
   * Lists the models that transcribe in real time, with their languages.
   *
   * The list is fetched once and shared by every call of the process for a
   * day. `refresh` fetches it again.
   */
  static listModels(options: {
    apiKey: string
    apiUrl?: string
    refresh?: boolean
  }): Promise<MicdropModel[]> {
    const apiUrl = toHttpUrl(options.apiUrl ?? DEFAULT_API_URL)
    return cachedModels(
      ['deepgram', 'stt', apiUrl],
      options.apiKey,
      async () => {
        const response = await fetch(`${apiUrl}/v1/models`, {
          headers: authHeaders(options.apiKey),
        })
        if (!response.ok) {
          throw new Error(`Deepgram answered ${response.status}`)
        }
        const { stt = [] } = (await response.json()) as {
          stt?: Array<{
            name: string
            canonical_name?: string
            languages?: string[]
            streaming?: boolean
          }>
        }
        // A model is listed once per version and language set
        const models = new Map<string, MicdropModel>()
        for (const model of stt) {
          if (model.streaming === false) continue
          const id = model.canonical_name || model.name
          const known = models.get(id)
          const languages = [
            ...new Set([
              ...(known?.languages ?? []),
              ...(model.languages ?? []),
            ]),
          ]
          models.set(id, {
            id,
            languages: languages.length ? languages : undefined,
          })
        }
        return [...models.values()]
      },
      options.refresh
    )
  }

  protected readonly chunkBytes = CHUNK_BYTES

  constructor(private readonly options: DeepgramSTTOptions) {
    super(options)
    requireApiKey('DeepgramSTT', options.apiKey)
    this.connect()
  }

  protected socketOptions(): ReconnectingSocketOptions {
    return {
      url: this.url(),
      clientOptions: { headers: authHeaders(this.options.apiKey) },
      connectionTimeout: this.options.connectionTimeout,
      retryDelay: this.options.retryDelay,
      maxRetry: this.options.maxRetry,
      keepAlive: {
        interval: KEEP_ALIVE_INTERVAL,
        message: JSON.stringify({ type: 'KeepAlive' }),
      },
    }
  }

  /** Address of the session, with every option in the query */
  url(): string {
    const options = this.options
    const model = options.model ?? 'nova-3'
    // Key terms belong to Nova-3, keywords to the models before it
    const terms = model.startsWith('nova-3')
      ? { keyterm: options.keyterms }
      : { keywords: options.keyterms }
    const query = queryString({
      model,
      language: options.language ?? 'en',
      encoding: 'linear16',
      sample_rate: SAMPLE_RATE,
      channels: 1,
      smart_format: options.smartFormat ?? true,
      punctuate: options.punctuate ?? true,
      numerals: options.numerals,
      filler_words: options.fillerWords,
      profanity_filter: options.profanityFilter,
      redact: options.redact,
      mip_opt_out: options.mipOptOut,
      tag: options.tag,
      // The words under way only matter to the one reading them as they come
      interim_results: !!options.onPartial,
      ...terms,
      ...options.params,
    })
    return `${options.apiUrl ?? DEFAULT_API_URL}/v1/listen?${query}`
  }

  // Finalize makes Deepgram transcribe the audio it holds right away, rather
  // than wait for a pause
  protected sendEndMessage() {
    this.socket?.send(JSON.stringify({ type: 'Finalize' }))
    this.logger.debug('Sent Finalize')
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
      case 'Results':
        this.onResults(message)
        break
      case 'Error':
        this.logger.warn('Provider error', {
          error: message.description ?? message,
        })
        break
    }
  }

  private onResults(message: DeepgramResults) {
    const text = message.channel?.alternatives?.[0]?.transcript ?? ''
    const start = message.start ?? 0
    const end = start + (message.duration ?? 0)
    // Interim results carry the words of a piece of audio until a final one
    // replaces them, so they share its start
    const key = String(start)
    const utterance = this.findUtterance(key, start)
    if (!utterance) {
      if (text) {
        this.logger.debug('Ignoring a result of a finished utterance', { text })
      }
      return
    }
    this.setSegment(utterance, key, { text, final: !!message.is_final })
    if (!message.is_final) return
    utterance.finalEnd = Math.max(utterance.finalEnd ?? 0, end)
    // Deepgram answers Finalize once it transcribed all the audio it held, but
    // says nothing when it had none left. A final result that reaches the end
    // of the utterance tells the same.
    if (message.from_finalize || this.reachesEnd(utterance, end)) {
      this.completeIfFinal(utterance)
    }
  }

  // Deepgram lags behind the audio: the end only completes an utterance whose
  // final results already reach it
  protected afterEnd(utterance: Utterance) {
    if (this.reachesEnd(utterance, utterance.finalEnd ?? -1)) {
      this.completeIfFinal(utterance)
    }
  }
}

/** A `Results` message, the fields read here */
interface DeepgramResults {
  type: 'Results'
  start?: number
  duration?: number
  is_final?: boolean
  speech_final?: boolean
  from_finalize?: boolean
  channel?: { alternatives?: Array<{ transcript?: string }> }
}
