import {
  Agent,
  Logger,
  MicdropCallSummary,
  MicdropConfig,
  MicdropConversation,
  MicdropConversationItem,
  MicdropServer,
  MicdropServerMessage,
  MicdropTurnMetrics,
} from '@micdrop/server'
import {
  ConversationRecord,
  formatTranscript,
  HandoffRecord,
  toolCalls,
  ToolCallRecord,
  TurnRecord,
} from './records'
import { TestTransport } from './TestTransport'
import { waitFor } from './wait'

export interface SimulatedCallOptions {
  /**
   * How long a turn may take to settle before the test fails, in ms. 30 s by
   * default, which leaves room for a real model and its tools.
   */
  timeout?: number

  /**
   * Ends the call once the agent hangs up and its goodbye is over, as a
   * client does. True by default.
   */
  endOnEndCall?: boolean

  /** Logs what the server does, with this logger or with one of its own */
  logger?: Logger | boolean
}

/** A config, or what builds a fresh one for each call */
export type ConfigSource<Config extends MicdropConfig = MicdropConfig> =
  Config | (() => Config | Promise<Config>)

/** Reads a config, building it when given a factory */
export async function resolveConfigSource<Config extends MicdropConfig>(
  source: ConfigSource<Config>
): Promise<Config> {
  return typeof source === 'function' ? await source() : source
}

const DEFAULT_TIMEOUT = 30000

/**
 * A call between a `MicdropServer` and a far end played by the test, which
 * records what happens turn by turn. `TestCall` drives it with text,
 * `AudioTestCall` with audio.
 */
export class SimulatedCall implements ConversationRecord {
  readonly transport: TestTransport
  readonly server: MicdropServer
  /** Metrics of every turn the server reported, in order */
  readonly metrics: MicdropTurnMetrics[] = []
  /** What the server gave when the call ended */
  summary?: MicdropCallSummary

  protected readonly options: Required<Omit<SimulatedCallOptions, 'logger'>>
  /** Whether the far end waits for an answer, as a client shows it */
  protected isProcessing = true
  private records: TurnRecord[] = []
  // When the voice sent so far is done playing at the far end, in ms
  private playbackEndsAt = 0
  // The conversation, kept once the server releases its agent
  private lastConversation?: MicdropConversation

  constructor(
    transport: TestTransport,
    config: MicdropConfig,
    options: SimulatedCallOptions = {}
  ) {
    this.options = {
      timeout: options.timeout ?? DEFAULT_TIMEOUT,
      endOnEndCall: options.endOnEndCall ?? true,
    }
    this.transport = transport
    this.records.push(new TurnRecord(0))
    transport.observe({
      message: this.onServerMessage,
      audio: ({ audio, sampleRate, at }) => {
        this.isProcessing = false
        const duration = (audio.length / 2 / sampleRate) * 1000
        this.playbackEndsAt = Math.max(this.playbackEndsAt, at) + duration
      },
      clear: () => (this.playbackEndsAt = 0),
    })

    // Given with the config, so the call logs through it from its first line
    const logger = options.logger === true ? 'debug' : options.logger
    this.server = new MicdropServer(
      transport,
      logger && config.logger === undefined ? { ...config, logger } : config
    )
    // A server older than the call loggers reads it once created
    if (logger && !('callId' in this.server)) {
      ;(this.server as any).logger =
        logger === 'debug' ? new Logger('MicdropServer') : logger
    }
    this.server.on('Message', this.onMessage)
    this.server.on('Metrics', this.onMetrics)
    this.server.on('End', (summary) => {
      this.summary = summary
      this.lastConversation = summary.conversation
      this.currentTurn.settledAt ??= Date.now()
    })
    // Not part of the public interface of the server, read when present
    const pipeline = (this.server as any).pipeline
    pipeline?.on?.('Handoff', this.onHandoff)
  }

  /** The turns of the user, in order */
  get turns(): TurnRecord[] {
    return this.records.slice(1)
  }

  /** What happened before the user first spoke: the opening line */
  get opening(): TurnRecord {
    return this.records[0]
  }

  /** The turn under way, or the last one */
  get lastTurn(): TurnRecord {
    return this.records[this.records.length - 1]
  }

  /** The agent answering, the one of the config until it hands over */
  get agent(): Agent {
    return this.server.agent
  }

  /** The whole conversation, system prompts included */
  get conversation(): MicdropConversation {
    return this.lastConversation ?? this.server.conversation
  }

  get messages(): MicdropConversationItem[] {
    return this.records.flatMap((turn) => turn.messages)
  }

  get toolCalls(): ToolCallRecord[] {
    return toolCalls(this.messages)
  }

  get handoffs(): HandoffRecord[] {
    return this.records.flatMap((turn) => turn.handoffs)
  }

  get assistantMessages(): string[] {
    return this.records.flatMap((turn) => turn.assistantMessages)
  }

  get endedCall(): boolean {
    return this.records.some((turn) => turn.endedCall)
  }

  get transcript(): string {
    return formatTranscript(this.messages)
  }

  /** Whether the call is over */
  get isEnded(): boolean {
    return !!this.transport.closed
  }

  /**
   * Whether nothing is being answered, and the far end no longer waits for
   * an answer
   */
  get isSettled(): boolean {
    if (this.isEnded) return true
    const pipeline = (this.server as any).pipeline
    const isBusy = !!pipeline?.isBusy
    return !isBusy && !this.isProcessing
  }

  /** Whether the far end still plays assistant voice */
  get isAssistantSpeaking(): boolean {
    return Date.now() < this.playbackEndsAt
  }

  /** Waits for the call to settle */
  async waitUntilSettled(label = 'the call to settle'): Promise<void> {
    await waitFor(() => this.isSettled, label, this.options.timeout)
    this.currentTurn.settledAt ??= Date.now()
  }

  /**
   * Waits for some assistant voice to go out, beyond what was sent before
   * @param after - Seconds of voice already sent, now by default
   */
  async waitForAssistantSpeech(
    after = this.transport.audioSeconds
  ): Promise<void> {
    await waitFor(
      () => this.transport.audioSeconds > after,
      'the assistant to speak',
      this.options.timeout
    )
  }

  /**
   * Waits for the metrics of a turn, which the server reports once its
   * answer has been heard
   * @param turn - The turn, the last one by default
   */
  async waitForMetrics(
    turn: TurnRecord = this.lastTurn
  ): Promise<MicdropTurnMetrics> {
    await waitFor(
      () => !!turn.metrics || this.isEnded,
      `the metrics of turn ${turn.index}`,
      this.options.timeout
    )
    if (!turn.metrics) {
      throw new Error(`Turn ${turn.index} reported no metrics`)
    }
    return turn.metrics
  }

  /**
   * Ends the call, as the user hanging up does
   * @returns The summary of the call, with its conversation and metrics
   */
  async end(): Promise<MicdropCallSummary> {
    if (!this.transport.closed) {
      this.transport.close(1000, 'The test ended the call')
    }
    await waitFor(() => !!this.summary, 'the end of the call', 1000)
    return this.summary!
  }

  /** The turn under way */
  protected get currentTurn(): TurnRecord {
    return this.lastTurn
  }

  /**
   * Opens a turn of the user. The one before it, still under way, was
   * interrupted.
   */
  protected openTurn(user?: string): TurnRecord {
    const previous = this.currentTurn
    if (previous.index > 0) {
      // Still answering, or its voice still heard
      previous.interrupted =
        (!previous.settledAt && !this.isSettled) || this.isAssistantSpeaking
      previous.settledAt ??= Date.now()
    }
    const turn = new TurnRecord(this.records.length, user)
    this.records.push(turn)
    return turn
  }

  /** Waits for a turn to settle, unless the user speaks again first */
  protected async settle(turn: TurnRecord): Promise<void> {
    await waitFor(
      () => this.isSettled || this.currentTurn !== turn,
      `an answer to turn ${turn.index}${turn.user ? ` ("${turn.user}")` : ''}`,
      this.options.timeout
    )
    if (this.currentTurn !== turn) return
    turn.settledAt ??= Date.now()
    if (turn.endedCall && this.options.endOnEndCall && !this.isEnded) {
      await this.end()
    }
  }

  protected assertOpen() {
    if (this.isEnded) {
      throw new Error(
        `The call is over${this.endedCall ? ': the agent ended it' : ''}`
      )
    }
  }

  private onServerMessage = (message: MicdropServerMessage) => {
    switch (message.type) {
      case 'SkipAnswer':
      case 'CancelLastUserMessage':
        this.isProcessing = false
        break
      case 'UserStopSpeaking':
        this.isProcessing = true
        break
    }
    if (message.type === 'CancelLastUserMessage') {
      this.currentTurn.cancelled = true
    } else if (message.type === 'EndCall') {
      this.currentTurn.endedCall = true
    }
    this.onMessageSent(message)
  }

  /** A message the server sent, for the calls that act on it */
  protected onMessageSent(_message: MicdropServerMessage) {}

  private onMessage = (message: MicdropConversationItem) => {
    this.currentTurn.messages.push(message)
  }

  private onHandoff = (from: Agent<any, any>, to: Agent<any, any>) => {
    const turn = this.currentTurn
    const transfer = [...turn.messages]
      .reverse()
      .find(
        (message) =>
          message.role === 'tool_call' &&
          message.toolName.startsWith('transfer_to_')
      )
    turn.handoffs.push({
      from,
      to,
      tool: transfer?.role === 'tool_call' ? transfer.toolName : undefined,
    })
  }

  private onMetrics = (metrics: MicdropTurnMetrics) => {
    this.metrics.push(metrics)
    const start = metrics.timestamps.userStart ?? metrics.timestamps.start
    for (let i = this.records.length - 1; i >= 0; i--) {
      const turn = this.records[i]
      if (turn.startedAt > start) continue
      if (!turn.metrics) turn.metrics = metrics
      return
    }
  }
}
