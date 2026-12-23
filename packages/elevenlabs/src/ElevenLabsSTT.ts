import {
  ReconnectingSocket,
  ReconnectingSocketHandshake,
  STT,
} from '@micdrop/server'
import { Readable } from 'stream'
import type { RawData } from 'ws'

/**
 * ElevenLabs realtime speech to text, with the Scribe models
 *
 * @see https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
 */

export type ElevenLabsSTTModel =
  'scribe_v3_live' | 'scribe_v2_realtime' | (string & {})

export type ElevenLabsSTTQueryValue =
  string | number | boolean | undefined | string[]

export interface ElevenLabsSTTOptions {
  apiKey: string
  /** Model to transcribe with, `scribe_v3_live` by default */
  model?: ElevenLabsSTTModel
  /**
   * Language spoken, as an ISO 639-1 or ISO 639-3 code such as `en` or `fra`.
   * Leave it out to detect it.
   */
  language?: string
  /** Other languages to expect, which limits the detection to them */
  secondaryLanguages?: string[]
  /**
   * Words and names to recognize better, up to 100 and 1000 characters in all.
   * ElevenLabs bills them on top of the transcription.
   */
  keyterms?: string[]
  /** Leaves out the filler words and the disfluencies */
  noVerbatim?: boolean
  /**
   * Any other query parameter of the endpoint, sent as is. It wins over the
   * ones above, except for the audio format and the commit strategy.
   */
  params?: Record<string, ElevenLabsSTTQueryValue>
  /** Receives the transcript of the utterance under way, as it grows */
  onPartial?: (transcript: string) => void
  /** Address of the API, for another region or a proxy */
  apiUrl?: string
  /** How long an utterance waits for its last words once it ended, 4000 ms by default */
  transcriptionTimeout?: number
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
 * Where an utterance stands.
 *
 * - `streaming`: its audio is still coming
 * - `ended`: its audio is complete, part of it may still have to be sent
 * - `committed`: all of it was sent and committed, it waits for its last words
 */
type UtteranceStatus = 'streaming' | 'ended' | 'committed'

/** One audio stream given to `transcribe()`, which gets exactly one transcript */
interface Utterance {
  status: UtteranceStatus
  /** Its audio in chunks, kept to send it again on a new session */
  chunks: Buffer[]
  /** Audio received and shorter than a chunk */
  rest: Buffer
  /** How many chunks were sent on the current session */
  sent: number
  /** Texts ElevenLabs committed on the current session */
  committed: string[]
  /** Text of the segment under way, which may still change */
  partial: string
  /** Runs once it is committed, in case its last words never come */
  timeout?: ReturnType<typeof setTimeout>
}

const DEFAULT_API_URL = 'wss://api.elevenlabs.io'
const DEFAULT_MODEL = 'scribe_v3_live'
const DEFAULT_TRANSCRIPTION_TIMEOUT = 4000
const DEFAULT_MAX_RETRY = 3
const MAX_KEYTERMS = 100
const MAX_KEYTERMS_LENGTH = 1000

const SAMPLE_RATE = 16000
const BYTES_PER_SECOND = SAMPLE_RATE * 2
// 100 ms of audio, the shortest chunk ElevenLabs recommends
const CHUNK_BYTES = BYTES_PER_SECOND / 10
// ElevenLabs refuses to commit less than 0.3 seconds of audio, and ends the
// session. A shorter one is completed with silence, with some margin.
const MIN_COMMIT_BYTES = BYTES_PER_SECOND / 2
// ElevenLabs commits on its own after about 36 seconds of audio, and advises
// to commit every 20 to 30 seconds. Doing it first, on a quiet chunk when there
// is one, means that every committed transcript answers a commit sent here.
const LONG_SEGMENT_BYTES = 20 * BYTES_PER_SECOND
const MAX_SEGMENT_BYTES = 30 * BYTES_PER_SECOND
const QUIET_LEVEL = 330 // RMS, -40 dB
// Audio sent faster than about 8 times real time overflows the queue of
// ElevenLabs, which ends the session. This is what limits the audio sent again
// after a reconnection, once a first second went out at once.
const MAX_BYTES_PER_MS = (6 * BYTES_PER_SECOND) / 1000
const BURST_BYTES = BYTES_PER_SECOND
const PACE_INTERVAL = 50 // ms
// ElevenLabs closes a connection that receives nothing for 15 seconds
const KEEP_ALIVE_INTERVAL = 10000

export class ElevenLabsSTT extends STT {
  private socket?: ReconnectingSocket
  // Utterances without a transcript yet, oldest first
  private utterances: Utterance[] = []
  // The utterance of each commit sent and not answered yet. ElevenLabs answers
  // them in order, without naming them.
  private commits: Utterance[] = []
  // Audio sent on the current session since its last commit
  private uncommittedBytes = 0
  // Audio that may go out now, negative while ahead of the pace
  private budget = BURST_BYTES
  private budgetTime = Date.now()
  private paceTimer?: ReturnType<typeof setTimeout>
  private keepAliveTimer?: ReturnType<typeof setTimeout>
  // Whether the current session gave a transcript, and how many in a row
  // dropped without giving one
  private proven = false
  private failures = 0
  private destroyed = false

  constructor(private readonly options: ElevenLabsSTTOptions) {
    super()
    if (!options.apiKey) {
      throw new Error(
        'ElevenLabsSTT: apiKey is required, get one at elevenlabs.io/app/settings/api-keys'
      )
    }
    const keyterms = options.keyterms ?? []
    if (keyterms.length > MAX_KEYTERMS) {
      throw new Error(
        `ElevenLabsSTT: keyterms takes at most ${MAX_KEYTERMS} terms`
      )
    }
    if (keyterms.join('').length > MAX_KEYTERMS_LENGTH) {
      throw new Error(
        `ElevenLabsSTT: keyterms takes at most ${MAX_KEYTERMS_LENGTH} characters in all`
      )
    }
    this.connect()
  }

  /** Address of the session, with every option in the query */
  url(): string {
    const options = this.options
    const params: Record<string, ElevenLabsSTTQueryValue> = {
      model_id: options.model ?? DEFAULT_MODEL,
      language_code: options.language,
      secondary_languages: options.secondaryLanguages,
      keyterms: options.keyterms,
      no_verbatim: options.noVerbatim,
      ...options.params,
      // The audio Micdrop hands over, and the turns it detects itself
      audio_format: `pcm_${SAMPLE_RATE}`,
      commit_strategy: 'manual',
    }
    const query = new URLSearchParams()
    for (const [name, value] of Object.entries(params)) {
      if (value === undefined) continue
      const values = Array.isArray(value) ? value : [value]
      for (const item of values) query.append(name, String(item))
    }
    const apiUrl = (options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, '')
    return `${apiUrl}/v1/speech-to-text/realtime?${query}`
  }

  transcribe(audioStream: Readable) {
    let utterance: Utterance | undefined

    audioStream.on('data', (chunk: Buffer) => {
      if (this.destroyed) return
      // The utterance starts with its first chunk. Voice detection opens a
      // stream on any noise, and a stream without audio expects no transcript.
      if (!utterance) {
        utterance = {
          status: 'streaming',
          chunks: [],
          rest: Buffer.alloc(0),
          sent: 0,
          committed: [],
          partial: '',
        }
        this.utterances.push(utterance)
        this.connect()
      }
      // Handed back by a failure
      if (!this.utterances.includes(utterance)) return
      utterance.rest = Buffer.concat([utterance.rest, chunk])
      while (utterance.rest.length >= CHUNK_BYTES) {
        utterance.chunks.push(utterance.rest.subarray(0, CHUNK_BYTES))
        utterance.rest = utterance.rest.subarray(CHUNK_BYTES)
      }
      this.sendPending()
    })

    const end = () => {
      if (!utterance || utterance.status !== 'streaming') return
      if (!this.utterances.includes(utterance)) return
      if (utterance.rest.length) {
        // Whole samples only
        const last = Buffer.alloc(
          utterance.rest.length + (utterance.rest.length % 2)
        )
        utterance.rest.copy(last)
        utterance.chunks.push(last)
        utterance.rest = Buffer.alloc(0)
      }
      utterance.status = 'ended'
      this.sendPending()
    }
    audioStream.on('end', end)
    // A stream destroyed before its end would hold back the next ones
    audioStream.on('close', end)
  }

  destroy() {
    this.destroyed = true
    super.destroy()
    this.closeSocket()
    this.utterances = []
  }

  /** Opens the connection, or gives one that gave up another chance */
  private connect() {
    if (!this.socket) {
      const socket = new ReconnectingSocket({
        url: this.url(),
        clientOptions: { headers: { 'xi-api-key': this.options.apiKey } },
        connectionTimeout: this.options.connectionTimeout,
        retryDelay: this.options.retryDelay,
        maxRetry: this.options.maxRetry,
        handshake: this.handshake,
        logger: () => this.logger,
      })
      socket.on('Open', this.onOpen)
      socket.on('Message', this.onMessage)
      socket.on('Close', this.onClose)
      socket.on('Failed', this.onFailed)
      this.socket = socket
    }
    this.socket.connect()
  }

  // ElevenLabs opens the session with `session_started`, or sends an error
  // before it closes a connection it refused
  private handshake: ReconnectingSocketHandshake = {
    read: (data) => {
      const message = parseMessage(data)
      if (message?.error) {
        throw new Error(
          `Session refused: ${message.message_type} ${message.error}`
        )
      }
      if (message?.message_type !== 'session_started') return false
      this.logger.debug('Session started', { sessionId: message.session_id })
      return true
    },
  }

  private onOpen = () => {
    this.proven = false
    this.scheduleKeepAlive()
    if (this.utterances.length > 0) {
      this.logger.debug('Sending the audio of the pending utterances')
    }
    this.sendPending()
  }

  private onMessage = (data: RawData) => {
    const message = parseMessage(data)
    if (!message) {
      this.logger.warn('Ignoring a message that is not JSON')
      return
    }
    switch (message.message_type) {
      case 'partial_transcript':
        this.onPartialTranscript(message.text ?? '')
        break
      case 'committed_transcript':
        this.onCommittedTranscript(message.text ?? '')
        break
      case 'warning':
        this.logger.warn('Provider warning', { warning: message.warning })
        break
      default:
        // Every kind of error carries its description in `error`. ElevenLabs
        // closes the connection after it, which sends the audio again.
        if (message.error) {
          this.logger.warn('Provider error', {
            code: message.message_type,
            error: message.error,
          })
        }
    }
  }

  private onPartialTranscript(text: string) {
    // The segment under way is the one of the oldest commit not answered yet
    const utterance = this.commits[0] ?? this.utterances[0]
    // ElevenLabs may repeat a partial, or send an empty one, to keep the
    // connection alive
    if (!utterance || !text || text === utterance.partial) return
    utterance.partial = text
    this.options.onPartial?.(transcriptOf(utterance))
  }

  private onCommittedTranscript(text: string) {
    this.proven = true
    this.failures = 0
    // Without a commit to answer, ElevenLabs committed on its own
    const utterance = this.commits.shift() ?? this.utterances[0]
    if (!utterance) {
      if (text) this.logger.debug('Ignoring an unexpected transcript', { text })
      return
    }
    const before = transcriptOf(utterance)
    utterance.partial = ''
    if (text.trim()) {
      this.logger.debug('Received transcript', { text })
      utterance.committed.push(text.trim())
    }
    const transcript = transcriptOf(utterance)
    if (transcript && transcript !== before) {
      this.options.onPartial?.(transcript)
    }
    if (utterance.status === 'committed' && !this.commits.includes(utterance)) {
      this.complete(utterance)
    }
  }

  private onClose = () => {
    this.resetSession()
    // With no utterance waiting, the connection is dropped rather than opened
    // again for nothing, and the next utterance opens a new one
    if (this.utterances.length === 0) {
      this.logger.debug(
        'Idle connection closed, the next utterance opens a new one'
      )
      this.closeSocket()
      return
    }
    // A session may start fine then end with an error each time, on a quota
    // that ran out for instance. It counts as a failed attempt.
    if (this.proven) return
    this.failures++
    if (this.failures <= (this.options.maxRetry ?? DEFAULT_MAX_RETRY)) return
    this.closeSocket()
    this.onFailed(new Error('Every session closed before a transcript'))
  }

  private onFailed = (error: Error) => {
    this.logger.error('Connection failed', { error })
    this.failures = 0
    // Every pending utterance goes back to the caller, for another STT
    const chunks = this.utterances.flatMap(({ chunks, rest }) =>
      rest.length ? [...chunks, rest] : chunks
    )
    this.utterances = []
    this.emit('Failed', chunks)
  }

  /**
   * Sends the audio not sent yet, one utterance after the other, and commits
   * each one once complete. What exceeds the pace goes out a moment later.
   */
  private sendPending() {
    for (const utterance of this.utterances) {
      while (utterance.sent < utterance.chunks.length) {
        if (!this.socket?.isOpen || !this.takeBudget()) return
        const chunk = utterance.chunks[utterance.sent++]
        this.sendAudio(chunk)
        if (
          this.uncommittedBytes >= MAX_SEGMENT_BYTES ||
          (this.uncommittedBytes >= LONG_SEGMENT_BYTES && isQuiet(chunk))
        ) {
          this.commit(utterance)
        }
      }
      // The audio of the next utterance waits for the end of this one, so
      // each segment holds the words of a single one
      if (utterance.status === 'streaming' || !this.socket?.isOpen) return
      if (utterance.status === 'ended') this.finish(utterance)
    }
  }

  /** Commits the end of an utterance, and starts waiting for its last words */
  private finish(utterance: Utterance) {
    if (this.uncommittedBytes < MIN_COMMIT_BYTES) {
      this.sendAudio(Buffer.alloc(MIN_COMMIT_BYTES - this.uncommittedBytes))
    }
    this.commit(utterance)
    utterance.status = 'committed'
    utterance.timeout = setTimeout(() => {
      this.logger.warn('Transcription timeout')
      this.complete(utterance)
      // A commit left without an answer would shift every transcript after it,
      // so the utterances that follow go to a new session
      this.resetSession()
      this.socket?.restart()
    }, this.options.transcriptionTimeout ?? DEFAULT_TRANSCRIPTION_TIMEOUT)
  }

  private complete(utterance: Utterance) {
    clearTimeout(utterance.timeout)
    this.utterances = this.utterances.filter((other) => other !== utterance)
    const transcript = transcriptOf(utterance)
    this.logger.debug('Utterance transcript', { text: transcript })
    this.emit('Transcript', transcript)
  }

  private commit(utterance: Utterance) {
    this.send('', true)
    this.commits.push(utterance)
    this.uncommittedBytes = 0
    this.logger.debug('Committed the audio')
  }

  private sendAudio(chunk: Buffer) {
    this.send(chunk.toString('base64'), false)
    this.budget -= chunk.length
    this.uncommittedBytes += chunk.length
  }

  private send(audio: string, commit: boolean) {
    this.socket?.send(
      JSON.stringify({
        message_type: 'input_audio_chunk',
        audio_base_64: audio,
        commit,
        sample_rate: SAMPLE_RATE,
      })
    )
    this.scheduleKeepAlive()
  }

  /** Whether audio may go out now, otherwise sends it in a moment */
  private takeBudget(): boolean {
    const now = Date.now()
    this.budget = Math.min(
      BURST_BYTES,
      this.budget + (now - this.budgetTime) * MAX_BYTES_PER_MS
    )
    this.budgetTime = now
    if (this.budget > 0) return true
    this.paceTimer ??= setTimeout(() => {
      this.paceTimer = undefined
      this.sendPending()
    }, PACE_INTERVAL)
    return false
  }

  // Only audio keeps the connection open, so a moment of silence goes out
  // when nothing else did for a while
  private scheduleKeepAlive() {
    clearTimeout(this.keepAliveTimer)
    this.keepAliveTimer = setTimeout(() => {
      if (this.socket?.isOpen) this.sendAudio(Buffer.alloc(CHUNK_BYTES))
    }, KEEP_ALIVE_INTERVAL)
  }

  /**
   * Forgets the session that ended. A new one knows nothing of it, so every
   * pending utterance is sent again in full and its transcript starts over.
   */
  private resetSession() {
    clearTimeout(this.paceTimer)
    this.paceTimer = undefined
    clearTimeout(this.keepAliveTimer)
    this.commits = []
    this.uncommittedBytes = 0
    for (const utterance of this.utterances) {
      clearTimeout(utterance.timeout)
      utterance.sent = 0
      utterance.committed = []
      utterance.partial = ''
      if (utterance.status === 'committed') utterance.status = 'ended'
    }
  }

  private closeSocket() {
    this.resetSession()
    this.socket?.destroy()
    this.socket = undefined
  }
}

/** What was heard of an utterance so far */
function transcriptOf({ committed, partial }: Utterance): string {
  return [...committed, partial.trim()].filter(Boolean).join(' ')
}

/** Whether a chunk of PCM16 audio holds no speech, going by its level */
function isQuiet(chunk: Buffer): boolean {
  let sum = 0
  for (let i = 0; i + 1 < chunk.length; i += 2) {
    sum += chunk.readInt16LE(i) ** 2
  }
  return Math.sqrt((sum * 2) / chunk.length) < QUIET_LEVEL
}

function parseMessage(data: RawData): any {
  try {
    return JSON.parse(data.toString())
  } catch {
    return undefined
  }
}
