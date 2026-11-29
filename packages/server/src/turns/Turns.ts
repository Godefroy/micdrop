import { EventEmitter } from 'eventemitter3'
import { ComponentLogger, Logger, type MicdropLoggerInput } from '../Logger'

export interface TurnsEvents {
  /** The user started a turn */
  Start: []
  /** Audio of the turn, in PCM16 mono at 16 kHz */
  Audio: [Buffer]
  /**
   * The user paused in the middle of a sentence: the turn stays open, and no
   * answer comes for now
   */
  Hold: []
  /** The turn is over, and can be answered */
  Stop: []
}

/**
 * Tells `MicdropServer` when the user speaks, whoever detects it.
 *
 * Both sources close a turn the same way: when the turn detector hears an
 * unfinished sentence, the turn stays open until the speaker picks it back up
 * or `turns.maxWait` runs out, and its audio goes on in the same stream.
 */
export abstract class Turns extends EventEmitter<TurnsEvents> {
  /** Gives this component its logger, see `logger` */
  protected readonly componentLogger = new ComponentLogger(
    'turns',
    () => this.constructor.name
  )

  /**
   * Logs what the turn detection does. `MicdropServer` attaches it to the logger of the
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

  /** Whether the server detects the turns, and tells the client about them */
  abstract readonly detectsOnServer: boolean

  /** Audio received from the transport, PCM16 mono at 16 kHz */
  abstract pushAudio(chunk: Buffer): void

  /** A turn command sent by a client that detects the turns of its user */
  abstract command(type: 'StartSpeaking' | 'StopSpeaking'): void

  /** Forgets the turn under way, without closing it, for a muted call */
  abstract reset(): void

  destroy() {
    this.removeAllListeners()
  }

  /**
   * Logs at `debug` level
   * @deprecated Use `this.logger.debug()`, `info()`, `warn()` or `error()`
   */
  protected log(...message: any[]) {
    this.logger.log(...message)
  }
}
