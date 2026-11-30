import { EventEmitter } from 'eventemitter3'
import { Readable } from 'stream'
import { ComponentLogger, Logger, type MicdropLoggerInput } from '../Logger'
import { DEFAULT_SAMPLE_RATE } from '../types'

export interface TTSEvents {
  /** Voice of the answer, in PCM16 mono at `sampleRate` */
  Audio: [Buffer]
  Failed: [string[]]
}

export abstract class TTS extends EventEmitter<TTSEvents> {
  /** Gives this component its logger, see `logger` */
  protected readonly componentLogger = new ComponentLogger(
    'tts',
    () => this.constructor.name
  )

  /**
   * Logs what the TTS does. `MicdropServer` attaches it to the logger of the
   * call, with the call id and the component in every line.
   */
  get logger(): Logger {
    return this.componentLogger.logger
  }

  /**
   * Sets the logger by hand, which wins over the one of the call
   * @deprecated Pass `logger` to `MicdropServer`, which gives every component
   * its own, or call `attachLogger()` on a component used on its own
   */
  set logger(input: MicdropLoggerInput | undefined) {
    this.componentLogger.set(input)
  }

  /**
   * Logs under a parent logger, adding the component and provider to its
   * fields. `MicdropServer` calls it with the logger of the call.
   */
  attachLogger(parent: Logger) {
    this.componentLogger.attach(parent)
  }

  /**
   * Rate of the audio emitted, in Hz.
   *
   * The server reads it with each chunk and tells the client when it changes,
   * so the audio reaches the client at the rate the provider produced it. A
   * provider that offers several rates takes the one chosen in its options.
   */
  get sampleRate(): number {
    return DEFAULT_SAMPLE_RATE
  }

  abstract speak(textStream: Readable): void
  abstract cancel(): void

  /**
   * Logs at `debug` level
   * @deprecated Use `this.logger.debug()`, `info()`, `warn()` or `error()`
   */
  protected log(...message: any[]) {
    this.logger.log(...message)
  }

  destroy() {
    this.logger.debug('Destroyed')
    this.cancel()
  }
}
