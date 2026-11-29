import { PassThrough, Readable } from 'stream'
import { TTS } from './TTS'
import type { Logger } from '../Logger'

export interface FallbackTTSOptions {
  factories: Array<() => TTS>
}

/** The utterance being spoken, and the stream its next text goes to */
interface CurrentUtterance {
  ended: boolean
  stream: PassThrough
}

export class FallbackTTS extends TTS {
  private tts: TTS | null = null
  // The logger of the call, for each TTS in turn
  private parentLogger?: Logger
  private ttsIndex = -1 // Start at -1 because we need to increment it before using it
  private current?: CurrentUtterance

  constructor(private readonly options: FallbackTTSOptions) {
    super()
    if (this.options.factories.length === 0) {
      throw new Error('FallbackTTS: No factories provided')
    }
    this.startNextTTS()
  }

  /** Rate of the TTS in use, which changes when it falls back to the next */
  get sampleRate(): number {
    return this.tts?.sampleRate ?? super.sampleRate
  }

  speak(textStream: Readable) {
    const utterance: CurrentUtterance = {
      ended: false,
      stream: new PassThrough(),
    }
    this.current = utterance
    textStream.on('data', (chunk) => utterance.stream.write(chunk))
    textStream.on('end', () => {
      utterance.ended = true
      utterance.stream.end()
    })
    this.tts?.speak(utterance.stream)
  }

  cancel() {
    this.current = undefined
    this.tts?.cancel()
  }

  attachLogger(parent: Logger) {
    super.attachLogger(parent)
    this.parentLogger = parent
    this.tts?.attachLogger?.(parent)
  }

  destroy() {
    super.destroy()
    this.tts?.destroy()
    this.tts = null
    this.ttsIndex = -1
  }

  private startNextTTS() {
    this.ttsIndex++
    if (this.ttsIndex >= this.options.factories.length) {
      this.ttsIndex = 0
    }
    this.tts?.destroy()
    this.tts = this.options.factories[this.ttsIndex]()
    this.tts.on('Audio', this.onAudio)
    this.tts.on('Failed', this.onFailed)
    if (this.parentLogger) this.tts.attachLogger?.(this.parentLogger)
  }

  private onAudio = (audio: Buffer) => {
    this.emit('Audio', audio)
  }

  /**
   * Hands the unspoken text to the next TTS. An utterance whose text is still
   * being written goes on there, so its end is spoken too.
   */
  private onFailed = (chunks: string[]) => {
    this.logger.warn('TTS failed, trying the next one', {
      failed: this.tts?.constructor.name,
    })
    this.startNextTTS()

    const utterance = this.current
    const continues = !!utterance && !utterance.ended
    if (chunks.length === 0 && !continues) return
    this.logger.debug('Sending the text again')
    const stream = new PassThrough()
    this.tts?.speak(stream)
    chunks.forEach((chunk) => stream.write(chunk))
    if (continues) utterance.stream = stream
    else stream.end()
  }
}
