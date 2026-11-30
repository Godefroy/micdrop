import {
  ReconnectingSocket,
  ReconnectingSocketOptions,
  STT,
} from '@micdrop/server'
import { Readable } from 'stream'
import type { RawData } from 'ws'

/** Rate of the audio Micdrop hands to a speech to text, PCM16 mono */
export const SAMPLE_RATE = 16000
const BYTES_PER_SECOND = SAMPLE_RATE * 2
// Two utterances in a row are told apart by the time of their audio. A result
// that ends this close to the end of an utterance covers all of it.
const TIME_TOLERANCE = 0.05 // s

/**
 * Where an utterance stands.
 *
 * - `streaming`: its audio is still coming
 * - `finishing`: its audio ended, it waits for its last words
 * - `done`: its transcript was emitted, or it was dropped
 */
export type UtteranceStatus = 'streaming' | 'finishing' | 'done'

/** A piece of transcript, a result or a turn of the provider */
export interface Segment {
  text: string
  final: boolean
}

/** One audio stream given to `transcribe()`, which gets exactly one transcript */
export interface Utterance {
  status: UtteranceStatus
  /** Audio sent so far, in the chunks sent, to send it again on a new session */
  chunks: Buffer[]
  /** Audio received and not sent yet, shorter than a chunk */
  rest: Buffer
  /** Seconds into the current session where its audio starts */
  audioStart?: number
  /** Seconds into the current session where its audio stops, once ended */
  audioEnd?: number
  /** Segments of the current session, in the order the provider gave them */
  segments: Map<string, Segment>
  /** Seconds into the current session the final segments reach */
  finalEnd?: number
  /** Runs once its end went out, in case the last words never come */
  timeout?: ReturnType<typeof setTimeout>
  /** Runs once every segment is final, in case another one is about to start */
  grace?: ReturnType<typeof setTimeout>
}

export interface UtteranceSTTOptions {
  /** How long an utterance waits for its last words once it ended */
  transcriptionTimeout?: number
  /** Receives the transcript of the utterance under way, as it grows */
  onPartial?: (transcript: string) => void
}

const DEFAULT_TRANSCRIPTION_TIMEOUT = 4000

/**
 * A speech to text that streams every utterance of a call on one connection,
 * and tells them apart by the time of their audio.
 *
 * It keeps what the streaming providers share: the audio cut into the chunks
 * the provider wants, the audio of the pending utterances sent again on a new
 * session, one transcript per utterance in the order they were spoken, and the
 * audio handed back on `Failed`. A connection the provider closes while no
 * utterance is pending is dropped, and the next utterance opens a new one.
 *
 * A subclass gives the connection, sends the end of an utterance, and reads
 * the messages into segments.
 */
export abstract class UtteranceSTT extends STT {
  protected socket?: ReconnectingSocket
  // Utterances not done yet, oldest first
  protected utterances: Utterance[] = []
  // Audio sent on the current session, to place the results the provider gives
  private sessionBytes = 0
  // Seconds into the current session up to which every utterance is done, so
  // a result starting before belongs to none of the pending ones
  private doneUntil = 0
  private destroyed = false

  constructor(private readonly utteranceOptions: UtteranceSTTOptions) {
    super()
  }

  /** Size of the audio chunks sent, in bytes */
  protected abstract readonly chunkBytes: number
  /** Smallest chunk the provider takes, the last one is padded with silence */
  protected readonly minChunkBytes: number = 0
  /** How long an utterance whose segments are all final waits for one more */
  protected readonly finalGrace: number = 0

  /** Options of the connection, read on every new socket */
  protected abstract socketOptions(): ReconnectingSocketOptions
  /** Sends what makes the provider finalize the utterance that just ended */
  protected abstract sendEndMessage(utterance: Utterance): void
  /** Reads a message of the provider */
  protected abstract onMessage(data: RawData): void
  /** Sends what closes the session cleanly, before the socket is destroyed */
  protected closeMessage(): string | undefined {
    return undefined
  }

  transcribe(audioStream: Readable) {
    let utterance: Utterance | undefined

    audioStream.on('data', (chunk: Buffer) => {
      // The utterance starts with its first chunk. Voice detection opens a
      // stream on any noise, and a stream without audio expects no transcript.
      if (!utterance) {
        utterance = {
          status: 'streaming',
          chunks: [],
          rest: Buffer.alloc(0),
          segments: new Map(),
        }
        this.utterances.push(utterance)
        this.connect()
      }
      if (utterance.status !== 'streaming') return
      utterance.rest = Buffer.concat([utterance.rest, chunk])
      while (utterance.rest.length >= this.chunkBytes) {
        this.pushChunk(utterance, utterance.rest.subarray(0, this.chunkBytes))
        utterance.rest = utterance.rest.subarray(this.chunkBytes)
      }
    })

    audioStream.on('end', () => {
      if (!utterance || utterance.status !== 'streaming') return
      if (utterance.rest.length) {
        // Padded with silence up to the smallest chunk the provider takes
        const size = Math.max(utterance.rest.length, this.minChunkBytes)
        const last = Buffer.alloc(size + (size % 2))
        utterance.rest.copy(last)
        this.pushChunk(utterance, last)
        utterance.rest = Buffer.alloc(0)
      }
      utterance.status = 'finishing'
      // Not connected yet: the end goes out with the audio, on `Open`
      if (this.socket?.isOpen) this.sendEnd(utterance)
    })
  }

  destroy() {
    this.destroyed = true
    super.destroy()
    const close = this.closeMessage()
    if (close) this.socket?.send(close)
    this.socket?.destroy()
    this.socket = undefined
    this.utterances.forEach((utterance) => this.dropUtterance(utterance))
    this.utterances = []
  }

  /** Opens the connection, or gives one that gave up another chance */
  protected connect() {
    if (this.destroyed) return
    if (!this.socket) {
      const socket = new ReconnectingSocket({
        ...this.socketOptions(),
        logger: () => this.logger,
      })
      socket.on('Open', this.onOpen)
      socket.on('Message', (data) => this.onMessage(data))
      socket.on('Close', () => this.onClose(socket))
      socket.on('Failed', this.onFailed)
      this.socket = socket
    }
    this.socket.connect()
  }

  /** Seconds of audio sent on the current session */
  protected get sessionTime(): number {
    return this.sessionBytes / BYTES_PER_SECOND
  }

  /**
   * The utterance a segment belongs to: the one it was already given to, or
   * the oldest pending one whose audio reaches the segment's start.
   */
  protected findUtterance(key: string, start: number): Utterance | undefined {
    const owner = this.utterances.find((utterance) =>
      utterance.segments.has(key)
    )
    if (owner) return owner
    if (start < this.doneUntil - TIME_TOLERANCE) return undefined
    return this.utterances.find(
      (utterance) =>
        utterance.audioEnd === undefined ||
        start < utterance.audioEnd - TIME_TOLERANCE
    )
  }

  /** Records a segment, and tells the caller about the transcript so far */
  protected setSegment(utterance: Utterance, key: string, segment: Segment) {
    utterance.segments.set(key, segment)
    if (segment.final && segment.text) {
      this.logger.debug('Received transcript', { text: segment.text })
    }
    if (this.utteranceOptions.onPartial && segment.text) {
      this.utteranceOptions.onPartial(this.transcriptOf(utterance, false))
    }
  }

  /** Whether the provider has given words up to the end of the utterance */
  protected reachesEnd(utterance: Utterance, end: number): boolean {
    return (
      utterance.audioEnd !== undefined &&
      end >= utterance.audioEnd - TIME_TOLERANCE
    )
  }

  /**
   * Completes a finishing utterance whose segments are all final, after the
   * grace period if there is one. A new segment that is not final cancels it.
   */
  protected completeIfFinal(utterance: Utterance) {
    if (utterance.status !== 'finishing' || utterance.audioEnd === undefined)
      return
    const segments = [...utterance.segments.values()]
    const allFinal =
      segments.length > 0 && segments.every((segment) => segment.final)
    if (!allFinal) {
      clearTimeout(utterance.grace)
      utterance.grace = undefined
      return
    }
    if (!this.finalGrace) {
      this.complete(utterance, true)
      return
    }
    utterance.grace ??= setTimeout(() => {
      utterance.grace = undefined
      this.complete(utterance, true)
    }, this.finalGrace)
  }

  /** Emits the transcript of an utterance, and of the earlier ones first */
  protected complete(utterance: Utterance, finalOnly: boolean) {
    if (utterance.status === 'done') return
    // The provider transcribes in order: once it is done with this utterance,
    // it is done with the earlier ones too, so they go first with what they
    // have and the transcripts keep the order of the speech
    for (const earlier of [...this.utterances]) {
      if (earlier === utterance) break
      if (earlier.status === 'finishing') this.complete(earlier, true)
    }
    const transcript = this.transcriptOf(utterance, finalOnly)
    if (utterance.audioEnd !== undefined) {
      this.doneUntil = Math.max(this.doneUntil, utterance.audioEnd)
    }
    this.removeUtterance(utterance)
    this.logger.debug('Utterance transcript', { text: transcript })
    this.emit('Transcript', transcript)
  }

  private transcriptOf(utterance: Utterance, finalOnly: boolean): string {
    return [...utterance.segments.values()]
      .filter((segment) => !finalOnly || segment.final)
      .map((segment) => segment.text.trim())
      .filter(Boolean)
      .join(' ')
  }

  private pushChunk(utterance: Utterance, chunk: Buffer) {
    utterance.chunks.push(chunk)
    // A chunk that does not go out now goes with the others once connected
    this.sendAudio(utterance, chunk)
  }

  private sendAudio(utterance: Utterance, chunk: Buffer): boolean {
    if (!this.socket?.send(chunk)) return false
    utterance.audioStart ??= this.sessionTime
    this.sessionBytes += chunk.byteLength
    return true
  }

  // Marks where the utterance stops, and asks the provider to finalize it
  private sendEnd(utterance: Utterance) {
    utterance.audioEnd = this.sessionTime
    this.sendEndMessage(utterance)

    // Gives up waiting for the last words, with what was heard
    clearTimeout(utterance.timeout)
    utterance.timeout = setTimeout(() => {
      this.logger.warn('Transcription timeout')
      this.complete(utterance, false)
    }, this.utteranceOptions.transcriptionTimeout ?? DEFAULT_TRANSCRIPTION_TIMEOUT)

    this.afterEnd(utterance)
  }

  /**
   * Runs once the end of an utterance went out. Its last words may have been
   * final before, which completes it after the grace period.
   */
  protected afterEnd(utterance: Utterance) {
    this.completeIfFinal(utterance)
  }

  // A new session knows nothing of the previous one: every pending utterance
  // is sent again in full, and its segments start over
  private onOpen = ({ reconnected }: { reconnected: boolean }) => {
    this.sessionBytes = 0
    this.doneUntil = 0
    if (this.utterances.length === 0) return
    this.logger.debug(
      reconnected ? 'Sending audio chunks again' : 'Sending queued audio chunks'
    )
    for (const utterance of this.utterances) {
      clearTimeout(utterance.grace)
      utterance.grace = undefined
      utterance.segments.clear()
      utterance.finalEnd = undefined
      utterance.audioStart = undefined
      utterance.audioEnd = undefined
      utterance.chunks.forEach((chunk) => this.sendAudio(utterance, chunk))
      if (utterance.status === 'finishing') this.sendEnd(utterance)
    }
  }

  // A provider closes a connection that carries no audio for a while. With no
  // utterance waiting, it is dropped rather than opened again for nothing, and
  // the next utterance opens a new one.
  private onClose(socket: ReconnectingSocket) {
    if (this.utterances.length > 0 || this.socket !== socket) return
    this.logger.debug(
      'Idle connection closed, the next utterance opens a new one'
    )
    socket.destroy()
    this.socket = undefined
  }

  private onFailed = (error: Error) => {
    this.logger.error('Connection failed', { error })
    // Every pending utterance goes back to the caller, for another STT
    const chunks = this.utterances.flatMap((utterance) => [
      ...utterance.chunks,
      ...(utterance.rest.length ? [utterance.rest] : []),
    ])
    this.utterances.forEach((utterance) => this.dropUtterance(utterance))
    this.utterances = []
    this.emit('Failed', chunks)
  }

  private removeUtterance(utterance: Utterance) {
    this.dropUtterance(utterance)
    this.utterances = this.utterances.filter((u) => u !== utterance)
  }

  private dropUtterance(utterance: Utterance) {
    utterance.status = 'done'
    clearTimeout(utterance.timeout)
    utterance.timeout = undefined
    clearTimeout(utterance.grace)
    utterance.grace = undefined
  }
}

/** Parses a JSON message, or returns undefined */
export function parseMessage(data: RawData): any {
  try {
    return JSON.parse(data.toString())
  } catch {
    return undefined
  }
}
