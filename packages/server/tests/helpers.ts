import { Readable } from 'node:stream'
import { floatToPcm16 } from '@micdrop/core'
import {
  MicdropClientMessage,
  MicdropServerMessage,
  MicdropTransport,
  SentenceTTS,
  STT,
} from '../src/index'
import { silence, sine } from '../../core/tests/fakes'

export { silence, sine }

/**
 * The far end of a call, whatever it is: records what the server sends and
 * lets a test play the user. Shared by the tests of every transport package,
 * which check their own wire format against the same server behaviour.
 */
export class FakeTransport extends MicdropTransport {
  public messages: MicdropServerMessage[] = []
  public audio: { audio: Buffer; sampleRate: number }[] = []
  public clears = 0
  public closed?: { code?: number; reason?: string }
  public playbackWaits = 0

  constructor(
    public readonly clientTurns = true,
    public readonly hangsUp = false
  ) {
    super()
  }

  get isOpen() {
    return !this.closed
  }

  send(message: MicdropServerMessage) {
    this.messages.push(message)
  }

  sendAudio(audio: Buffer, sampleRate: number) {
    this.audio.push({ audio, sampleRate })
  }

  clearAudio() {
    this.clears++
  }

  async waitForPlayback() {
    this.playbackWaits++
  }

  close(code?: number, reason?: string) {
    if (this.closed) return
    this.closed = { code, reason }
    this.emit('Close', code, reason)
  }

  /** Types of the messages sent so far, in order */
  get types(): string[] {
    return this.messages.map((message) => message.type)
  }

  count(type: MicdropServerMessage['type']): number {
    return this.messages.filter((message) => message.type === type).length
  }

  /** Conversation messages sent so far, as `role: content` */
  get conversation(): string[] {
    return this.messages.flatMap((message) =>
      message.type === 'Message' && 'content' in message.message
        ? [`${message.message.role}: ${message.message.content}`]
        : []
    )
  }

  command(type: MicdropClientMessage['type']) {
    this.emit('Command', { type })
  }

  /** Sends samples as the far end would, in PCM16 at 16 kHz */
  pushAudio(samples: Float32Array) {
    const pcm = floatToPcm16(samples)
    this.emit('Audio', Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength))
  }

  /**
   * Plays the user: `seconds` of a loud tone or of silence, in 20 ms frames,
   * letting the event loop breathe as a real stream would
   */
  async play(seconds: number, loud: boolean) {
    const frames = Math.round(seconds * 50)
    for (let i = 0; i < frames; i++) {
      this.pushAudio(loud ? sine(0.02, { amplitude: 0.4 }) : silence(0.02))
      if (i % 5 === 0) await new Promise((resolve) => setImmediate(resolve))
    }
  }

  setParams(params: any) {
    this.receiveParams(params)
  }
}

/**
 * Transcribes how much audio it was given once the turn ends, so a test can
 * tell the user audio reached the server whole
 */
export class CountingSTT extends STT {
  public bytes: number[] = []

  transcribe(audioStream: Readable) {
    let bytes = 0
    audioStream.on('data', (chunk: Buffer) => {
      bytes += chunk.byteLength
    })
    audioStream.on('end', () => {
      this.bytes.push(bytes)
      this.emit('Transcript', bytes > 0 ? `${bytes} bytes of speech` : '')
    })
  }
}

/** Speaks any sentence as a tone, 100 ms per word, at the rate it is given */
export class ToneTTS extends SentenceTTS {
  constructor(private readonly rate = 16000) {
    super()
  }

  get sampleRate() {
    return this.rate
  }

  protected async synthesize(text: string) {
    const words = text.split(/\s+/).filter(Boolean).length || 1
    const samples = sine(0.1 * words, {
      amplitude: 0.3,
      frequency: 440,
      sampleRate: this.rate,
    })
    const pcm = floatToPcm16(samples)
    return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  }
}

/** Waits for a condition, so a test does not depend on fixed delays */
export async function waitFor(
  check: () => boolean,
  message: string,
  timeout = 3000
): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeout) {
      throw new Error(`Timed out waiting for ${message}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
