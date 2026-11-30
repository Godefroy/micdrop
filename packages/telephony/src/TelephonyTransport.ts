import {
  DEFAULT_SAMPLE_RATE,
  listenToWebSocket,
  MicdropServerMessage,
  MicdropTransport,
  MicdropTransportEvents,
  Pcm16Resampler,
  StandardWebSocket,
} from '@micdrop/server'
import type { RawData, WebSocket } from 'ws'
import { checkDtmfDigits, dtmfTones } from './dtmf'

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
  /**
   * Whether the call came in or went out, when known: the outbound helpers
   * of this package mark the calls they make
   */
  direction?: 'inbound' | 'outbound'
}

/** Who picked up an outbound call, as the provider detected it */
export type AnsweredBy = 'human' | 'machine' | 'fax' | 'unknown'

/** What the answering machine detection of the provider found */
export interface MachineDetection {
  /** Who picked up */
  answeredBy: AnsweredBy
  /**
   * Whether the greeting of the machine is over, the beep heard or the line
   * silent, so a message left now is recorded whole
   */
  greetingEnded: boolean
  /** What the provider sent, as it sent it */
  raw?: unknown
}

/** Where to send a call, and how */
export interface TransferOptions {
  /** Phone number in E.164 format, such as `+14155550100`, or a SIP URI */
  to: string
  /**
   * Number the person reached sees, one of your account. Each provider has
   * its own default, read on the page of its transport.
   */
  from?: string
  /** How long to let the phone ring, in seconds, 30 by default */
  timeout?: number
}

/** A transfer where the assistant reaches the person before the caller */
export interface WarmTransferOptions extends TransferOptions {
  /**
   * What the person reached hears before the caller joins them: who calls,
   * and what for. The voice of the provider speaks it.
   */
  briefing?: string
}

/** Why a warm transfer did not reach anybody */
export type WarmTransferFailure =
  'busy' | 'no-answer' | 'voicemail' | 'failed' | 'hung-up'

export type WarmTransferResult =
  { transferred: true } | { transferred: false; reason: WarmTransferFailure }

export interface TelephonyTransportEvents extends MicdropTransportEvents {
  /** The answering machine detection of the provider found who picked up */
  MachineDetection: [MachineDetection]
  /** The call left the assistant for another destination */
  Transferred: [to: string]
}

/**
 * How long a hang up waits for the goodbye to be played, at most. A provider
 * that never confirms the playback still sees the call end.
 */
const PLAYBACK_MAX_WAIT = 20000 // ms

/**
 * How long before the provider runs out of audio a frame left incomplete goes
 * out padded with silence. Until then it waits for the rest of the answer, so
 * no silence lands in the middle of a sentence.
 */
const FRAME_FLUSH_MARGIN = 40 // ms

/** How long a frame left incomplete waits at least, when nothing plays */
const FRAME_MIN_WAIT = 20 // ms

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
export abstract class TelephonyTransport extends MicdropTransport<TelephonyTransportEvents> {
  readonly clientTurns = false
  readonly hangsUp = true

  /** What the provider said about the call */
  public call: TelephonyCall = {}

  /**
   * What the answering machine detection of the provider found, once it
   * reported, for the outbound calls that asked for it
   */
  public machineDetection?: MachineDetection

  /** Where the call was transferred, once it left the assistant */
  public transferredTo?: string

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
  // When the audio sent so far will be done playing, at the pace of the line
  private playoutEnd = 0
  private markCounter = 0
  private playbackWaiters = new Map<string, () => void>()
  private closed = false
  private handedOff = false

  /**
   * @param socket - The socket the provider opened, as the `ws` server hands
   *   it, or a standard WebSocket, the server half of a Cloudflare
   *   `WebSocketPair` for instance
   */
  constructor(public readonly socket: WebSocket | StandardWebSocket) {
    super()
    listenToWebSocket(socket, {
      message: this.onSocketMessage,
      close: this.onSocketClose,
    })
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
    if (message.type === 'EndCall') {
      this.logger.debug('The assistant ends the call')
    }
  }

  sendAudio(audio: Buffer, sampleRate: number) {
    if (!(sampleRate > 0) || !Number.isFinite(sampleRate)) {
      throw new Error(
        `${this.constructor.name}: invalid sample rate ${sampleRate} for the assistant voice`
      )
    }
    if (!this.isOpen) return
    const pcm = this.toLineRate(audio, sampleRate)
    if (pcm.length === 0) return

    if (!this.frameDuration) {
      this.whenReady(() => this.writePacedAudio(pcm))
      return
    }

    // Whole frames go now, the rest waits for the next chunk
    const frameBytes = this.frameBytes
    let data = Buffer.concat([this.frameRemainder, pcm])
    while (data.length >= frameBytes) {
      const frame = data.subarray(0, frameBytes)
      this.whenReady(() => this.writePacedAudio(frame))
      data = data.subarray(frameBytes)
    }
    this.frameRemainder = data
    this.scheduleFrameFlush()
  }

  clearAudio() {
    this.cancelFrameFlush()
    this.frameRemainder = Buffer.alloc(0)
    this.playoutEnd = 0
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
        this.logger.warn('The provider never confirmed the playback')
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
   * others hang up through their API in `hangUp()`. A call transferred
   * elsewhere goes on without the assistant.
   */
  close(code = 1000, reason?: string) {
    if (this.closed) return
    this.cancelFrameFlush()
    if (!this.handedOff) {
      this.hangUp().catch((error) =>
        this.logger.error('Hang up failed', { error })
      )
    }
    if ((this.socket.readyState ?? 1) <= 1) this.socket.close(code, reason)
  }

  /**
   * Sends keys on the line, to navigate the menu of the phone system the
   * assistant called. Resolves once they have been sent.
   *
   * Providers that send keys through their API or their stream do it there.
   * The others carry them in the audio, as the dual tones of a keypad.
   *
   * @param digits - Keys among 0-9, *, # and A-D, with `w` for a pause of
   *   0.5 s and `W` for 1 s
   */
  async sendDtmf(digits: string): Promise<void> {
    checkDtmfDigits(digits)
    this.logger.debug('Sending DTMF in the audio', { digits })
    this.sendAudio(dtmfTones(digits, this.lineRate), this.lineRate)
    await this.waitForPlayback()
  }

  /**
   * Sends keys a piece at a time, waiting where they ask for a pause, for the
   * providers that take no pause in the keys they send
   * @param send - Sends keys without pauses
   */
  protected async sendDtmfWithPauses(
    digits: string,
    send: (keys: string) => Promise<void>
  ) {
    checkDtmfDigits(digits)
    for (const part of digits.split(/([wW]+)/)) {
      if (!part) continue
      if (/^[wW]+$/.test(part)) {
        let pause = 0
        for (const char of part) pause += char === 'w' ? 500 : 1000
        await new Promise((resolve) => setTimeout(resolve, pause))
      } else {
        await send(part)
      }
    }
  }

  /** The number of the account on the call, to call from in a transfer */
  protected get ownNumber(): string | undefined {
    return this.call.direction === 'outbound' ? this.call.from : this.call.to
  }

  /**
   * Sends the call to another number, and leaves it: the assistant is no
   * longer on the line once it resolves. Rejects when the provider refuses.
   *
   * @param options - Where to send the call
   */
  async transfer(options: TransferOptions): Promise<void> {
    throw new Error(
      `${this.constructor.name} cannot transfer calls (to ${options.to})`
    )
  }

  /**
   * Reaches a person first, tells them about the call, then connects the
   * caller to them and leaves. The assistant stays on the line with the
   * caller while the phone rings, and keeps it when nobody takes the call.
   *
   * @param options - Who to reach, and what to tell them
   * @returns Whether the caller was connected, or why not
   */
  async warmTransfer(
    options: WarmTransferOptions
  ): Promise<WarmTransferResult> {
    throw new Error(
      `${this.constructor.name} cannot make warm transfers (to ${options.to})`
    )
  }

  /**
   * Takes the result of the answering machine detection of the provider,
   * which reaches the server through a webhook for most of them.
   * `TelephonyCalls` routes the webhooks of a server to the right transport.
   */
  receiveMachineDetection(detection: MachineDetection) {
    // A greeting that ended belongs to the machine detected earlier
    const answeredBy =
      detection.answeredBy === 'unknown' && this.machineDetection
        ? this.machineDetection.answeredBy
        : detection.answeredBy
    this.machineDetection = { ...detection, answeredBy }
    this.logger.info('Machine detection', { ...this.machineDetection })
    this.emit('MachineDetection', this.machineDetection)
  }

  /**
   * Resolves with the result of the answering machine detection, as soon as
   * there is one, or undefined once `timeout` ms passed without any
   */
  waitForMachineDetection(
    timeout = 10000
  ): Promise<MachineDetection | undefined> {
    if (this.machineDetection) return Promise.resolve(this.machineDetection)
    return new Promise((resolve) => {
      const done = (detection?: MachineDetection) => {
        clearTimeout(timer)
        this.off('MachineDetection', done)
        this.off('Close', onClose)
        resolve(detection)
      }
      const onClose = () => done()
      const timer = setTimeout(done, timeout)
      this.on('MachineDetection', done)
      this.on('Close', onClose)
    })
  }

  /** Hangs up through the API of the provider, for those that need it */
  protected async hangUp(): Promise<void> {}

  /**
   * The call now goes on without the assistant: ends the stream without
   * hanging up
   * @param to - Where the call went
   */
  protected handOff(to: string) {
    this.logger.info('Call transferred', { to })
    this.handedOff = true
    this.transferredTo = to
    this.clearAudio()
    this.emit('Transferred', to)
    this.close(1000, 'Transferred')
  }

  /**
   * Ends the call on a misconfiguration that would leave it garbled or
   * silent, and says why where it cannot be missed
   * @param reason - What is wrong, and how to fix it
   */
  protected fail(reason: string) {
    this.logger.error('Misconfigured call', { reason })
    this.close(1011, reason.slice(0, 120))
  }

  /**
   * The stream has started: keeps what the provider said about the call and
   * sends the audio that waited for it
   * @param call - Identifiers and numbers of the call
   * @param params - Custom parameters of the call, if any
   */
  protected startStream(call: TelephonyCall, params?: any) {
    this.call = { ...this.call, ...call }
    this.logger.info('Stream started', { ...this.call })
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
  protected receiveDtmf(digit: unknown) {
    const key = String(digit ?? '')
    if (!/^[0-9A-D*#]$/i.test(key)) {
      this.logger.warn('Unreadable DTMF digit ignored', { key })
      return
    }
    this.logger.debug('DTMF', { key })
    this.emit('Dtmf', key.toUpperCase())
  }

  /** Writes audio, keeping track of when the provider will be done playing it */
  private writePacedAudio(pcm: Buffer) {
    const duration = (pcm.length / 2 / this.lineRate) * 1000
    this.playoutEnd = Math.max(this.playoutEnd, Date.now()) + duration
    this.writeAudio(pcm)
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
    this.whenReady(() => this.writePacedAudio(frame))
  }

  /**
   * Sends the incomplete frame left once the provider is about to run out of
   * audio, if the rest of the answer has not come by then
   */
  private scheduleFrameFlush() {
    this.cancelFrameFlush()
    if (this.frameRemainder.length === 0) return
    const delay = Math.max(
      this.playoutEnd - Date.now() - FRAME_FLUSH_MARGIN,
      FRAME_MIN_WAIT
    )
    this.frameTimer = setTimeout(() => this.flushFrame(), delay)
  }

  private cancelFrameFlush() {
    if (!this.frameTimer) return
    clearTimeout(this.frameTimer)
    this.frameTimer = undefined
  }

  private resolvePlayback() {
    for (const done of [...this.playbackWaiters.values()]) done()
  }

  private onSocketMessage = (buffer: Buffer, isBinary: boolean | undefined) => {
    try {
      this.onProviderMessage(buffer, isBinary ?? false)
    } catch (error) {
      this.logger.warn('Unreadable message from the provider', { error })
    }
  }

  private onSocketClose = (
    code: number | undefined,
    reason: string | undefined
  ) => {
    this.closed = true
    this.cancelFrameFlush()
    this.resolvePlayback()
    this.emit('Close', code, reason)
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
