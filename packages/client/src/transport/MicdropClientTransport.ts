import { EventEmitter } from 'eventemitter3'
import {
  ComponentLogger,
  type Logger,
  type MicdropLoggerInput,
} from '@micdrop/vad'
import type {
  MicdropClientMessage,
  MicdropServerMessage,
} from '../../../server/src/transport/protocol'

export type {
  MicdropClientMessage,
  MicdropServerMessage,
} from '../../../server/src/transport/protocol'

/** Why a connection closed, as a WebSocket close event gives it */
export interface MicdropCloseEvent {
  code?: number
  reason?: string
}

export interface MicdropClientTransportEvents {
  Open: []
  /** A message of the server */
  Message: [MicdropServerMessage]
  /** A chunk of the assistant voice, in PCM16 mono at the rate given with it */
  Audio: [Int16Array, number]
  Close: [MicdropCloseEvent]
  Error: [Error | undefined]
}

/**
 * Carries a call between `MicdropClient` and the server: a WebSocket by
 * default, WebRTC with `@micdrop/webrtc`.
 *
 * One transport is one connection. The client creates a new one for each
 * attempt, a reconnection included, and drops the old one.
 */
export abstract class MicdropClientTransport extends EventEmitter<MicdropClientTransportEvents> {
  /**
   * Whether the transport carries the microphone itself, as a WebRTC track
   * does. The client then sends no audio chunks, only its turn commands.
   */
  readonly sendsMic: boolean = false

  /**
   * How long opening the connection may take before the attempt counts as
   * failed, unless the client options say otherwise. A WebRTC call gathers
   * candidates and negotiates before it opens, a WebSocket only connects.
   */
  readonly connectionTimeout: number = 5000

  /** Gives this component its logger, see `logger` */
  protected readonly componentLogger = new ComponentLogger(
    'transport',
    () => this.constructor.name
  )

  /** Logs what the transport does, under the logger of the client running it */
  get logger(): Logger {
    return this.componentLogger.logger
  }

  /**
   * Sets the logger by hand, which wins over the one of the client
   * @deprecated Pass `logger` to the options of the client
   */
  set logger(input: MicdropLoggerInput | undefined) {
    this.componentLogger.set(input)
  }

  /** Logs under a parent logger, the one of the client */
  attachLogger(parent: Logger) {
    this.componentLogger.attach(parent)
  }

  /** Whether the connection is open */
  abstract get isOpen(): boolean

  /** Whether the connection is being opened */
  abstract get isConnecting(): boolean

  /**
   * Opens the connection
   * @param params - Parameters of the call, sent once it is open
   */
  abstract connect(params?: Record<string, any>): void

  /** Sends a turn command */
  abstract send(message: MicdropClientMessage): void

  /**
   * Sends a chunk of the user speech, unless the transport carries the
   * microphone itself
   * @param pcm - PCM16 mono at 16 kHz
   */
  abstract sendAudio(pcm: Int16Array): void

  /** Closes the connection, without any close event to act on */
  abstract close(): void

  /**
   * Stops sending the microphone, for the transports that carry it: the call
   * is muted or paused, or the assistant speaks on a call without
   * interruptions. The others send no chunk then anyway.
   * @param muted - True to send silence
   */
  setMicMuted(_muted: boolean): void {}
}

/** Creates the transport of each connection attempt */
export type MicdropClientTransportFactory = () => MicdropClientTransport
