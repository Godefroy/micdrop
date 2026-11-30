import { EventEmitter } from 'eventemitter3'
import { ComponentLogger, Logger, type MicdropLoggerInput } from '../Logger'
import { MicdropClientMessage, MicdropServerMessage } from '@micdrop/core'

export interface MicdropTransportEvents {
  /** Audio of the user, in PCM16 mono at 16 kHz */
  Audio: [Buffer]
  /**
   * A turn command from a client that detects the turns of its user. Only
   * transports with `clientTurns` emit them.
   */
  Command: [MicdropClientMessage]
  /** Parameters of the call, from the client or from the phone provider */
  Params: [any]
  /** A key pressed on the keypad of a phone, from the transports that carry them */
  Dtmf: [digit: string]
  /** The connection closed, with the code and reason the far end gave */
  Close: [code: number | undefined, reason: string | undefined]
}

/**
 * Carries a call between the server and the far end: a browser or an app over
 * a WebSocket or WebRTC, a phone line through a telephony provider.
 *
 * A transport can announce events of its own on top of the shared ones, by
 * giving its event map as `Events`.
 *
 * `MicdropServer` only talks to this class. A transport turns what it receives
 * into user audio at 16 kHz and turn commands, and turns the messages and the
 * assistant voice of the server into whatever its far end understands.
 */
export abstract class MicdropTransport<
  Events extends MicdropTransportEvents = MicdropTransportEvents,
> extends EventEmitter<Events> {
  /** Gives this component its logger, see `logger` */
  protected readonly componentLogger = new ComponentLogger(
    'transport',
    () => this.constructor.name
  )

  /**
   * Logs what the transport does. `MicdropServer` attaches it to the logger of the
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
   * Tells a transport from a socket without `instanceof`, which fails when an
   * app ends up with two copies of this package
   */
  readonly isMicdropTransport = true

  /**
   * Whether the far end can detect the turns of its user and send
   * `StartSpeaking` and `StopSpeaking`. A phone line cannot: its audio comes
   * in one continuous stream, and the server needs a VAD to find the turns.
   */
  abstract readonly clientTurns: boolean

  /**
   * Whether the transport ends the call itself when the agent hangs up. A
   * client hears `EndCall` and stops when it sees fit, a phone line has
   * nobody to do it, so its transport hangs up once the goodbye is played.
   */
  readonly hangsUp: boolean = false

  /** Parameters of the call, once received */
  public params?: any

  /** Whether the far end is still connected */
  abstract get isOpen(): boolean

  /**
   * Sends a message of the server
   * @param message - The message, which the transport may drop when its far
   *   end has no use for it
   */
  abstract send(message: MicdropServerMessage): void

  /**
   * Sends the voice of the assistant
   * @param audio - PCM16 mono
   * @param sampleRate - Rate of `audio`, in Hz, which can change during a call
   */
  abstract sendAudio(audio: Buffer, sampleRate: number): void

  /**
   * Drops the assistant voice sent and not played yet, when the user speaks
   * over it. A client that detects turns stops its own speaker, so only the
   * transports that buffer audio on their side have something to do here.
   */
  clearAudio(): void {}

  /**
   * Resolves once the assistant voice sent so far has been played to the
   * user, or as soon as the transport cannot tell
   */
  async waitForPlayback(): Promise<void> {}

  /**
   * Ends the connection, and with it the call
   * @param code - Close code, for the transports that have one
   * @param reason - Why the call ends
   */
  abstract close(code?: number, reason?: string): void

  /** Keeps the parameters of the call and announces them */
  protected receiveParams(params: any) {
    this.params = params
    this.emitTransportEvent('Params', params)
  }

  /**
   * Emits one of the events every transport has.
   *
   * A subclass can add events of its own, and TypeScript then no longer knows
   * the shared ones are among them.
   */
  protected emitTransportEvent<Name extends keyof MicdropTransportEvents>(
    event: Name,
    ...args: MicdropTransportEvents[Name]
  ) {
    const emitter = this as unknown as EventEmitter<MicdropTransportEvents>
    emitter.emit(event, ...(args as any))
  }

  /**
   * Logs at `debug` level
   * @deprecated Use `this.logger.debug()`, `info()`, `warn()` or `error()`
   */
  protected log(...message: any[]) {
    this.logger.log(...message)
  }
}

/**
 * Whether a value is a transport, whichever copy of this package created it
 * @param value - A transport, or the socket of a call
 */
export function isMicdropTransport(
  value: unknown
): value is MicdropTransport<any> {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as MicdropTransport).isMicdropTransport === true
  )
}
