import {
  DEFAULT_SAMPLE_RATE,
  MicdropServerMessage,
  MicdropTransport,
  Pcm16Resampler,
} from '@micdrop/server'
import type { RawData, WebSocket } from 'ws'

/** What the provider says about the call, once its stream has started */
export interface TelephonyCall {
  /** Identifier of the call at the provider, to act on it with its API */
  callId?: string
  /** Identifier of the media stream at the provider */
  streamId?: string
  /** Number of the caller, when the provider passes it */
  from?: string
  /** Number called, when the provider passes it */
  to?: string
}

/**
 * How long a hang up waits for the goodbye to be played, at most. A provider
 * that never confirms the playback still sees the call end.
 */
const PLAYBACK_MAX_WAIT = 20000 // ms

/**
 * How long a frame left incomplete waits for the rest of the answer before it
 * goes out padded with silence
 */
const FRAME_IDLE_FLUSH = 80 // ms

/**
 * A phone call carried over the media stream WebSocket of a telephony
 * provider.
 *
 * The provider streams the caller as audio at the rate of the line, 8 kHz for
 * most, and plays back what it is sent, buffering it on its side. This class
 * does what all of them need: audio brought to 16 kHz for the server and to
 * the rate of the line for the provider, frames of a fixed duration when the
 * provider wants them, playback confirmed by marks, and a hang up once the
 * goodbye is played. Each provider writes and reads its own messages.
 *
 * A phone line has no client to find the turns: the server needs `turns.vad`.
 */
export abstract class TelephonyTransport extends MicdropTransport {
  readonly clientTurns = false
  readonly hangsUp = true

  /** What the provider said about the call */
  public call: TelephonyCall = {}

  /**
   * Duration of the frames the provider wants, in ms. 0 sends the audio as it
   * comes, for the providers that take any size.
   */
  protected frameDuration = 20

  // The provider is ready for audio once its stream has started
  private ready = false
  private pendingWrites: (() => void)[] = []
  private inputResampler?: Pcm16Resampler
  private inputRate = 0
  private outputResampler?: Pcm16Resampler
  private outputRate = 0
  private frameRemainder = Buffer.alloc(0)
  private frameTimer?: ReturnType<typeof setTimeout>
  private markCounter = 0
  private playbackWaiters = new Map<string, () => void>()
  private closed = false

  /**
   * @param socket - The socket the provider opened, as the `ws` server hands it
   */
  constructor(public readonly socket: WebSocket) {
    super()
    socket.on('message', this.onSocketMessage)
    socket.on('close', this.onSocketClose)
  }

  /** Rate of the audio on the line, in Hz */
  protected abstract get lineRate(): number

  /**
   * Reads a message of the provider
   * @param data - The message, text or binary
   * @param isBinary - Whether it came as a binary frame
   */
  protected abstract onProviderMessage(data: Buffer, isBinary: boolean): void

  /**
   * Sends audio to be played
   * @param pcm - PCM16 mono at the rate of the line, one frame when
   *   `frameDuration` is set
   */
  protected abstract writeAudio(pcm: Buffer): void

  /** Asks the provider to drop the audio it holds and not played yet */
  protected abstract writeClear(): void

  /**
   * Asks the provider to say when the audio sent so far has been played
   * @param name - What the provider sends back, given to `markPlayed()`
   */
  protected abstract writeMark(name: string): void

  get isOpen(): boolean {
    return !this.closed && (this.socket.readyState ?? 1) === 1
  }

  // A phone line has nobody to read the messages of the server
  send(message: MicdropServerMessage) {
    if (message.type === 'EndCall') this.log('The assistant ends the call')
  }

  sendAudio(audio: Buffer, sampleRate: number) {
    if (!this.isOpen) return
    const pcm = this.toLineRate(audio, sampleRate)
    if (pcm.length === 0) return

    if (!this.frameDuration) {
      this.whenReady(() => this.writeAudio(pcm))
      return
    }

    // Whole frames go now, the rest waits for the next chunk
    const frameBytes = this.frameBytes
    let data = Buffer.concat([this.frameRemainder, pcm])
    while (data.length >= frameBytes) {
      const frame = data.subarray(0, frameBytes)
      this.whenReady(() => this.writeAudio(frame))
      data = data.subarray(frameBytes)
    }
    this.frameRemainder = data
    this.scheduleFrameFlush()
  }

  clearAudio() {
    this.cancelFrameFlush()
    this.frameRemainder = Buffer.alloc(0)
    // Audio queued before the stream started never reached the provider
    this.pendingWrites = []
    if (this.ready && this.isOpen) this.writeClear()
    // What was waiting for its playback has been dropped instead
    this.resolvePlayback()
  }

  waitForPlayback(): Promise<void> {
    if (!this.isOpen) return Promise.resolve()
    this.flushFrame()
    const name = `micdrop-${++this.markCounter}`
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.log('The provider never confirmed the playback')
        done()
      }, PLAYBACK_MAX_WAIT)
      const done = () => {
        clearTimeout(timer)
        this.playbackWaiters.delete(name)
        resolve()
      }
      this.playbackWaiters.set(name, done)
      this.whenReady(() => this.writeMark(name))
    })
  }

  /**
   * Ends the stream, and the call with it: closing the socket is enough for
   * the providers that end the call when nothing follows the stream, the
   * others hang up through their API in `hangUp()`
   */
  close(code = 1000, reason?: string) {
    if (this.closed) return
    this.cancelFrameFlush()
    this.hangUp().catch((error) => this.log('Hang up failed:', error))
    if ((this.socket.readyState ?? 1) <= 1) this.socket.close(code, reason)
  }

  /** Hangs up through the API of the provider, for those that need it */
  protected async hangUp(): Promise<void> {}

  /**
   * The stream has started: keeps what the provider said about the call and
   * sends the audio that waited for it
   * @param call - Identifiers and numbers of the call
   * @param params - Custom parameters of the call, if any
   */
  protected startStream(call: TelephonyCall, params?: any) {
    this.call = { ...this.call, ...call }
    this.log('Stream started', this.call)
    this.ready = true
    const writes = this.pendingWrites
    this.pendingWrites = []
    for (const write of writes) write()
    this.receiveParams(params ?? {})
  }

  /**
   * Hands audio of the caller to the server
   * @param pcm - PCM16 mono at the rate of the line
   */
  protected receiveAudio(pcm: Buffer) {
    if (pcm.length === 0) return
    const rate = this.lineRate
    if (rate !== this.inputRate) {
      this.inputRate = rate
      this.inputResampler = new Pcm16Resampler(rate, DEFAULT_SAMPLE_RATE)
    }
    const audio = this.inputResampler!.process(pcm)
    if (audio.length) this.emit('Audio', audio)
  }

  /** The provider played the audio sent before a mark */
  protected markPlayed(name: string) {
    this.playbackWaiters.get(name)?.()
  }

  /** A key was pressed on the keypad of the phone */
  protected receiveDtmf(digit: string) {
    this.log(`DTMF ${digit}`)
    this.emit('Dtmf', digit)
  }

  /** Bytes in one outgoing frame */
  protected get frameBytes(): number {
    return Math.round((this.lineRate * this.frameDuration) / 1000) * 2
  }

  private toLineRate(audio: Buffer, sampleRate: number): Buffer {
    const rate = this.lineRate
    if (sampleRate === rate) return audio
    if (sampleRate !== this.outputRate) {
      this.outputRate = sampleRate
      this.outputResampler = new Pcm16Resampler(sampleRate, rate)
    }
    return this.outputResampler!.process(audio)
  }

  private whenReady(write: () => void) {
    if (this.ready) write()
    else this.pendingWrites.push(write)
  }

  /** Sends the incomplete frame left, padded with silence */
  private flushFrame() {
    this.cancelFrameFlush()
    if (this.frameRemainder.length === 0) return
    const frame = Buffer.alloc(this.frameBytes)
    this.frameRemainder.copy(frame)
    this.frameRemainder = Buffer.alloc(0)
    this.whenReady(() => this.writeAudio(frame))
  }

  private scheduleFrameFlush() {
    this.cancelFrameFlush()
    if (this.frameRemainder.length === 0) return
    this.frameTimer = setTimeout(() => this.flushFrame(), FRAME_IDLE_FLUSH)
  }

  private cancelFrameFlush() {
    if (!this.frameTimer) return
    clearTimeout(this.frameTimer)
    this.frameTimer = undefined
  }

  private resolvePlayback() {
    for (const done of [...this.playbackWaiters.values()]) done()
  }

  private onSocketMessage = (data: RawData, isBinary: boolean) => {
    const buffer = Buffer.isBuffer(data)
      ? data
      : Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.from(data)
    try {
      this.onProviderMessage(buffer, isBinary)
    } catch (error) {
      this.log('Unreadable message from the provider:', error)
    }
  }

  private onSocketClose = (code?: number, reason?: Buffer) => {
    this.closed = true
    this.cancelFrameFlush()
    this.resolvePlayback()
    this.socket.off('message', this.onSocketMessage)
    this.socket.off('close', this.onSocketClose)
    this.emit('Close', code, reason?.toString() || undefined)
  }
}

/** Reads a JSON text message, or nothing when it is not one */
export function parseJson(data: Buffer): any {
  try {
    return JSON.parse(data.toString())
  } catch {
    return undefined
  }
}
