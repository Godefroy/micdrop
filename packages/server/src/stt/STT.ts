import { EventEmitter } from 'eventemitter3'
import { Readable } from 'stream'
import { ComponentLogger, Logger, type MicdropLoggerInput } from '../Logger'

export interface STTEvents {
  Transcript: [string]
  Failed: [Buffer[]]
}

export abstract class STT extends EventEmitter<STTEvents> {
  /** Gives this component its logger, see `logger` */
  protected readonly componentLogger = new ComponentLogger(
    'stt',
    () => this.constructor.name
  )

  /**
   * Logs what the STT does. `MicdropServer` attaches it to the logger of the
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

  // Set stream of audio to transcribe
  abstract transcribe(audioStream: Readable): void

  /**
   * Logs at `debug` level
   * @deprecated Use `this.logger.debug()`, `info()`, `warn()` or `error()`
   */
  protected log(...message: any[]) {
    this.logger.log(...message)
  }

  destroy() {
    this.logger.debug('Destroyed')
    this.removeAllListeners()
  }
}
