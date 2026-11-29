import {
  MicdropClientMessage,
  MicdropServerMessage,
  MicdropTransport,
} from '@micdrop/server'

export interface TestTransportOptions {
  /**
   * Whether the far end detects the turns of its user and sends
   * `StartSpeaking` and `StopSpeaking`, as a browser or an app does. True by
   * default. Off, it behaves like a phone line, and the server needs
   * `turns.vad`.
   */
  clientTurns?: boolean

  /**
   * Whether the transport ends the call itself when the agent hangs up, as a
   * phone line does. False by default.
   */
  hangsUp?: boolean
}

/** A chunk of assistant voice, as it went out */
export interface TestAudioChunk {
  audio: Buffer
  sampleRate: number
  /** When it went out, in ms since the epoch */
  at: number
}

/** What follows the server output of a `TestTransport` */
export interface TestTransportObserver {
  message?: (message: MicdropServerMessage) => void
  audio?: (chunk: TestAudioChunk) => void
  /** The server asked to drop the voice not played yet */
  clear?: () => void
}

/**
 * The far end of a simulated call: records everything the server sends and
 * lets a test play the user, without any network.
 */
export class TestTransport extends MicdropTransport {
  readonly clientTurns: boolean
  readonly hangsUp: boolean
  /** Messages sent by the server, in order */
  readonly messages: MicdropServerMessage[] = []
  /** Assistant voice sent by the server, in order */
  readonly audio: TestAudioChunk[] = []
  /** Times the server asked to drop the voice not played yet */
  clears = 0
  /** How the call closed, once it did */
  closed?: { code?: number; reason?: string }
  private observers = new Set<TestTransportObserver>()

  constructor(options: TestTransportOptions = {}) {
    super()
    this.clientTurns = options.clientTurns ?? true
    this.hangsUp = options.hangsUp ?? false
  }

  /**
   * Follows what the server sends, as it goes out
   * @returns A function that stops following it
   */
  observe(observer: TestTransportObserver): () => void {
    this.observers.add(observer)
    return () => this.observers.delete(observer)
  }

  get isOpen() {
    return !this.closed
  }

  send(message: MicdropServerMessage) {
    this.messages.push(message)
    this.observers.forEach((observer) => observer.message?.(message))
  }

  sendAudio(audio: Buffer, sampleRate: number) {
    const chunk = { audio, sampleRate, at: Date.now() }
    this.audio.push(chunk)
    this.observers.forEach((observer) => observer.audio?.(chunk))
  }

  clearAudio() {
    this.clears++
    this.observers.forEach((observer) => observer.clear?.())
  }

  close(code?: number, reason?: string) {
    if (this.closed) return
    this.closed = { code, reason }
    this.emit('Close', code, reason)
  }

  /** Types of the messages sent so far, in order */
  get types(): MicdropServerMessage['type'][] {
    return this.messages.map((message) => message.type)
  }

  /** How many messages of this type the server sent */
  count(type: MicdropServerMessage['type']): number {
    return this.messages.filter((message) => message.type === type).length
  }

  /** Seconds of assistant voice sent so far */
  get audioSeconds(): number {
    return this.audio.reduce(
      (sum, { audio, sampleRate }) => sum + audio.length / 2 / sampleRate,
      0
    )
  }

  /** Sends a turn command, as a client that detects its turns does */
  command(type: MicdropClientMessage['type']) {
    this.emit('Command', { type } as MicdropClientMessage)
  }

  /** Sends audio of the user, PCM16 mono at 16 kHz */
  pushAudio(pcm: Buffer) {
    this.emit('Audio', pcm)
  }

  /** Sends the parameters of the call, as a client or a phone provider does */
  sendParams(params: unknown) {
    this.receiveParams(params)
  }

  /** Sends a key pressed on a phone keypad */
  pressKey(digit: string) {
    this.emit('Dtmf', digit)
  }
}
