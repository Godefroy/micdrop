import { AudioFilterChain } from '@micdrop/core'
import { EventEmitter } from 'eventemitter3'
import { PassThrough, Readable } from 'stream'
import type { WebSocket } from 'ws'
import { MicdropConfig, ResolvedMicdropConfig, resolveConfig } from './config'
import type { Agent } from './agent'
import { float32ToPcm16, Pcm16Aligner, pcm16ToFloat32 } from './audio'
import { serverLimits } from './limits'
import type { MicdropTurnContent } from './metrics/MetricsCollector'
import {
  deprecate,
  getDefaultLogger,
  Logger,
  type MicdropLoggerInput,
  toLogger,
} from './Logger'
import type { AfterAnswerAction } from './agent'
import type { StandardWebSocket } from './socket/StandardWebSocket'
import { CascadePipeline, Pipeline, RealtimePipeline } from './pipeline'
import {
  isMicdropTransport,
  MicdropClientMessage,
  MicdropServerMessage,
  MicdropTransport,
  WebSocketTransport,
} from './transport'
import { isStandardWebSocket } from './socket/StandardWebSocket'
import { ClientTurns, ServerTurns, Turns } from './turns'
import {
  DEFAULT_SAMPLE_RATE,
  MicdropAnswerMetadata,
  MicdropCallSummary,
  MicdropConversation,
  MicdropConversationItem,
  MicdropLlmUsage,
  MicdropToolCall,
  MicdropTurnMetrics,
} from './types'

export type { MicdropClassifierOptions } from './pipeline'
export type {
  MicdropClassificationConfig,
  MicdropConfig,
  MicdropPipelineConfig,
  MicdropRealtimeConfig,
  MicdropTurnsConfig,
} from './config'

export interface MicdropServerEvents {
  /** The call is over, with its conversation and its metrics */
  End: [MicdropCallSummary]
  /**
   * A turn is over: the answer was heard, skipped or interrupted. Carries
   * where its time went and what it consumed. `forwardMetrics()` sends it to
   * the client as well.
   *
   * The second argument holds what the agent read and wrote for the answer,
   * when it generated one. It stays on the server: `forwardMetrics()` sends
   * the metrics alone.
   */
  Metrics: [MicdropTurnMetrics, MicdropTurnContent | undefined]
  /** A message was added to the conversation, by the agent or by the server */
  Message: [MicdropConversationItem]
  /** Audio of the user, in PCM16 mono at 16 kHz */
  UserAudio: [Buffer]
  /** Voice of the assistant, in PCM16 mono at the rate given with it, in Hz */
  AssistantAudio: [Buffer, number]
  /** A turn of the user started, whoever detects it */
  UserStartSpeaking: []
  /** The turn of the user ended, and its answer is being prepared */
  UserStopSpeaking: []
}

export class MicdropServer extends EventEmitter<MicdropServerEvents> {
  /**
   * What carries the call, until it closes. Typed loosely, since a transport
   * can announce events of its own.
   */
  public transport: MicdropTransport<any> | null = null
  /** The config of the call, until it closes */
  public config: MicdropConfig | null = null
  /** Id of the call, in every line it logs */
  public readonly callId: string
  // Logs of the call, and of the server itself
  private callLogger: Logger
  private serverLogger: Logger

  // What hears, answers and speaks, kept once the call is over so its
  // conversation stays readable
  private pipeline: Pipeline
  private options: ResolvedMicdropConfig
  private isClosed = false

  // When the assistant voice last went out, to tell when an answer is over
  private lastAssistantAudioAt = 0
  private isHangingUp = false
  // Actions of the agent waiting for the answer to end, or running
  private runningActions = 0

  // Tells when the user speaks, whoever detects it
  private turns: Turns
  // Filters the audio of the user before anything hears it, when given any
  private audioFilters?: AudioFilterChain
  // Keeps a sample split between two chunks whole, for the filters
  private filterAligner = new Pcm16Aligner()
  // Audio of the turn under way, for the pipeline
  private currentUserStream?: PassThrough
  private userSpeechChunks = 0
  // The user muted during the turn, whose late transcripts go unanswered
  private isTurnDiscarded = false
  // Runs while an ended turn waits for its transcript
  private transcriptTimer?: ReturnType<typeof setTimeout>

  /**
   * @param transport - What carries the call, or the socket of a client that
   *   speaks the Micdrop protocol over a WebSocket: a `ws` socket, or a
   *   standard one such as the server half of a Cloudflare `WebSocketPair`
   * @param config - What hears, answers and speaks
   */
  constructor(
    transport: MicdropTransport<any> | WebSocket | StandardWebSocket,
    config: MicdropConfig
  ) {
    super()
    this.callId = config.callId ?? createCallId()
    this.callLogger = createCallLogger(config.logger, this.callId)
    this.serverLogger = this.callLogger.child({ component: 'server' })
    this.transport = isMicdropTransport(transport)
      ? transport
      : new WebSocketTransport(transport)
    this.config = config
    const options = resolveConfig(config)
    this.options = options

    if (!options.vad && !this.transport.clientTurns) {
      throw new Error(
        `${this.transport.constructor.name} carries no turns: set \`turns.vad\` in the config so the server detects them`
      )
    }

    this.pipeline = createPipeline(config, options)
    this.pipeline.metrics.on('Turn', this.logTurn)
    this.pipeline.on('Audio', this.onAssistantAudio)
    this.pipeline.on('PartialMessage', this.sendPartialAnswer)
    this.pipeline.on('Transcript', this.onTranscript)
    this.pipeline.on('SkipAnswer', () => this.send({ type: 'SkipAnswer' }))
    this.pipeline.metrics.on('Turn', (metrics, content) =>
      this.emit('Metrics', metrics, content)
    )

    // Setup agent, which a realtime model is too, and the ones it hands over to
    this.bindAgent(this.pipeline.agent)
    this.pipeline.on('Handoff', (from, to) => {
      this.unbindAgent(from)
      this.bindAgent(to)
    })

    // Setup classifier
    if (options.classifierOptions.sendToClient) {
      options.classifier?.on('Classification', (classification) =>
        this.send({ type: 'Classification', classification })
      )
    }

    // Detect the turns here, and tell the client before anything else
    this.turns = createTurns(options)
    this.turns.on('Start', this.onTurnStart)
    this.turns.on('Audio', this.onUserAudio)
    this.turns.on('Hold', () => this.send({ type: 'SkipAnswer' }))
    this.turns.on('Stop', this.onTurnStop)
    // Every component logs under the call from now on
    this.attachLoggers()
    this.serverLogger.info('Call started', describeCall(config, this.transport))

    if (this.turns instanceof ServerTurns) {
      this.send({ type: 'ServerTurns' })
      this.turns.start()
    }

    // Assistant speaks first
    // Deferred so consumers (e.g. MicdropRecorder) can subscribe to the server
    // events before the first message is added to the conversation.
    queueMicrotask(() => this.sendFirstMessage())

    // Filter the audio of the user before the turns hear it
    if (options.audioFilters.length > 0) {
      const filters = new AudioFilterChain(options.audioFilters)
      filters.on('Frames', (samples) =>
        this.turns.pushAudio(float32ToPcm16(samples))
      )
      filters.on('Error', (error) =>
        this.serverLogger.error('Audio filter failed', { error })
      )
      this.audioFilters = filters
    }

    // Listen to events
    this.transport.on('Close', this.onClose)
    this.transport.on('Audio', this.onAudio)
    this.transport.on('Command', this.onCommand)
  }

  /**
   * The socket of the call, when it travels over a WebSocket
   * @deprecated Use `transport`, which carries the call whatever it is
   */
  get socket(): WebSocket | null {
    deprecate('server.socket', 'use server.transport')
    if (!(this.transport instanceof WebSocketTransport)) return null
    const { socket } = this.transport
    return isStandardWebSocket(socket) ? null : (socket as WebSocket)
  }

  /**
   * Logs of the call: every line carries its id. Log through it to tie the
   * lines of the application to the call.
   */
  get logger(): Logger {
    return this.callLogger
  }

  /**
   * Replaces the logger of the call, and of every component not given one by
   * hand
   * @deprecated Pass `logger` in the config
   */
  set logger(input: MicdropLoggerInput | undefined) {
    deprecate('server.logger =', 'pass `logger` in the config of the call')
    this.callLogger = createCallLogger(input, this.callId)
    this.serverLogger = this.callLogger.child({ component: 'server' })
    this.attachLoggers()
  }

  /** Sends a message to the far end, while the call lasts */
  send(message: MicdropServerMessage) {
    this.transport?.send(message)
  }

  /**
   * Ends the call now, as if the far end had left
   * @param reason - Why, for the transports that pass it on
   */
  close(reason?: string) {
    this.transport?.close(1000, reason)
  }

  /**
   * The agent answering the call, the one of the config until it hands the
   * call over to another one
   */
  get agent(): Agent {
    return this.pipeline.agent
  }

  /** Everything said so far, whether an agent or the server keeps it */
  get conversation(): MicdropConversation {
    return this.pipeline.agent.conversation
  }

  /** Adds a message to the conversation and sends it to the client */
  public addUserMessage(text: string, metadata?: MicdropAnswerMetadata) {
    this.pipeline.agent.addUserMessage(text, metadata)
  }

  /** Adds a message to the conversation and sends it to the client */
  public addAssistantMessage(text: string, metadata?: MicdropAnswerMetadata) {
    this.pipeline.agent.addAssistantMessage(text, metadata)
  }

  /**
   * Adds an instruction to the conversation, which the agent reads with its
   * next answer
   */
  public addSystemMessage(text: string, metadata?: MicdropAnswerMetadata) {
    this.pipeline.agent.addMessage('system', text, metadata)
  }

  /** Generates an answer to the conversation and speaks it */
  public answer() {
    this.pipeline.answer()
  }

  /** Speaks a text, or a text stream, without generating it */
  public speak(message: string | Readable) {
    this.pipeline.speak(message)
  }

  /**
   * Speaks a text and adds it to the conversation as said by the assistant,
   * as the first message is
   */
  public say(text: string) {
    // Without an agent, speak() is the one adding it to the conversation
    if (this.pipeline.answers) this.pipeline.agent.addAssistantMessage(text)
    this.speak(text)
  }

  /** Stops the answer under way, and drops the ones waiting */
  public cancel() {
    this.pipeline.cancel()
  }

  /**
   * Ends the call once the answer under way has been spoken, as the agent
   * does with `endCallTool()`
   */
  public endCall() {
    this.pipeline.agent.endCall()
  }

  /**
   * Whether an answer or a speech is waiting, being written or spoken, or an
   * action of the agent runs after it, such as a transfer that rings
   */
  get isBusy(): boolean {
    return this.pipeline.isBusy || this.runningActions > 0
  }

  /** Whether the call is over */
  get isEnded(): boolean {
    return this.isClosed
  }

  /** Hands the logger of the call to everything that runs it */
  private attachLoggers() {
    this.pipeline.attachLogger(this.callLogger)
    this.turns.attachLogger(this.callLogger)
    this.transport?.attachLogger?.(this.callLogger)
  }

  private logTurn = (turn: MicdropTurnMetrics) => {
    if (!this.serverLogger.isEnabled('info')) return
    const { latency } = turn
    this.serverLogger.info('Turn ended', {
      turn: turn.index,
      trigger: turn.trigger,
      ...(turn.interrupted ? { interrupted: true } : {}),
      ...(latency.total !== undefined ? { latencyMs: latency.total } : {}),
      ...(latency.stt !== undefined ? { sttMs: latency.stt } : {}),
      ...(latency.llm !== undefined ? { llmMs: latency.llm } : {}),
      ...(latency.tts !== undefined ? { ttsMs: latency.tts } : {}),
    })
  }

  private onClose = (code?: number, reason?: string) => {
    this.turns.destroy()
    this.audioFilters?.destroy()
    this.audioFilters = undefined
    if (this.isClosed) return
    this.isClosed = true
    // Reports the turn still open before the call sums up
    const metrics = this.pipeline.metrics.end()
    const duration = Math.round(metrics.duration / 1000)
    // 1005 when the client stopped the call, 1001 when its page went away
    this.serverLogger.info('Call ended', {
      code,
      ...(reason ? { reason } : {}),
      durationS: duration,
      turns: metrics.turns,
      ...(metrics.interruptions
        ? { interruptions: metrics.interruptions }
        : {}),
      ...(metrics.latency.total
        ? { medianLatencyMs: metrics.latency.total.median }
        : {}),
    })
    const conversation = this.conversation

    // Everything the call holds goes now, whatever it was doing
    this.clearTranscriptTimer()
    this.endUserStream()
    this.pipeline.destroy()
    const transport = this.transport
    transport?.off('Close', this.onClose)
    transport?.off('Audio', this.onAudio)
    transport?.off('Command', this.onCommand)

    this.emit('End', { conversation, duration, metrics })
    this.removeAllListeners()

    this.transport = null
    this.config = null
  }

  private onCommand = (command: MicdropClientMessage) => {
    // Muting stops the turn whoever detects it
    if (command.type === 'Mute') this.onMute()
    else this.turns.command(command.type)
  }

  private onAudio = (chunk: Buffer) => {
    if (this.audioFilters) {
      const samples = pcm16ToFloat32(this.filterAligner.process(chunk))
      this.audioFilters.push(samples, DEFAULT_SAMPLE_RATE)
    } else {
      this.turns.pushAudio(chunk)
    }
  }

  private onUserAudio = (chunk: Buffer) => {
    if (!this.currentUserStream) return
    this.serverLogger.trace('User audio', { bytes: chunk.byteLength })
    this.currentUserStream.write(chunk)
    this.userSpeechChunks++
    this.pipeline.metrics.userAudio(chunk.byteLength)
    this.emit('UserAudio', chunk)
  }

  private onMute() {
    this.pipeline.metrics.mute()
    this.isTurnDiscarded = true
    this.clearTranscriptTimer()
    this.turns.reset()
    this.endUserStream()
    this.cancel()
    // A paused client stops playing, so does the far end of a transport that
    // buffers the voice
    this.transport?.clearAudio()
    this.pipeline.discardTurn()
  }

  private onTurnStart = () => {
    if (this.isClosed) return
    // Measured before the cancel, which tells whether the answer was cut short
    this.pipeline.metrics.userStart()
    if (this.turns.detectsOnServer) this.send({ type: 'UserStartSpeaking' })
    this.serverLogger.info('User started speaking')
    this.clearTranscriptTimer()
    this.emit('UserStartSpeaking')
    this.endUserStream()
    this.currentUserStream = new PassThrough()
    this.isTurnDiscarded = false
    // What the far end still holds of the previous answer goes
    this.transport?.clearAudio()
    this.cancel()
    this.pipeline.startTurn(this.currentUserStream)
  }

  private onTurnStop = () => {
    this.pipeline.metrics.userStop()
    if (this.turns.detectsOnServer) this.send({ type: 'UserStopSpeaking' })
    this.serverLogger.info('User stopped speaking')
    this.emit('UserStopSpeaking')
    const hasNoUserSpeech =
      !this.currentUserStream || this.userSpeechChunks === 0
    this.endUserStream()

    // If user is not speaking or no chunks were received, skip
    if (hasNoUserSpeech) {
      this.serverLogger.debug('No speech in the turn, skipping')
      this.pipeline.dropEmptyTurn()
      this.send({ type: 'SkipAnswer' })
      return
    }

    // A realtime model answers the audio, an STT may have its transcript ready
    if (this.pipeline.isTurnReady) {
      this.serverLogger.debug('Turn ready, answering')
      this.answerUserTurn()
      return
    }
    this.waitForTranscript()
  }

  /**
   * A transcript landed, which answers the turn if the user is done, and if
   * it is the transcript of their last turn rather than of one they spoke over
   */
  private onTranscript = () => {
    if (this.currentUserStream || this.isTurnDiscarded) return
    if (!this.pipeline.isTurnReady) return
    this.serverLogger.debug('Transcript ready, answering')
    this.answerUserTurn()
  }

  /** Hands the turn back to the client if its transcript never comes */
  private waitForTranscript() {
    this.clearTranscriptTimer()
    this.transcriptTimer = setTimeout(() => {
      this.transcriptTimer = undefined
      if (this.isClosed || this.currentUserStream) return
      this.serverLogger.warn('No transcript in time', {
        waitedMs: serverLimits.transcriptMaxWait,
      })
      this.pipeline.forgetPendingTranscripts()
      // What did come is answered, the turn goes back to the user otherwise
      if (this.pipeline.isTurnReady) this.answerUserTurn()
      else this.send({ type: 'SkipAnswer' })
    }, serverLimits.transcriptMaxWait)
  }

  private clearTranscriptTimer() {
    if (!this.transcriptTimer) return
    clearTimeout(this.transcriptTimer)
    this.transcriptTimer = undefined
  }

  private endUserStream() {
    this.currentUserStream?.end()
    this.currentUserStream = undefined
    this.userSpeechChunks = 0
  }

  private answerUserTurn() {
    this.clearTranscriptTimer()
    if (this.isClosed) return
    this.cancel()
    this.pipeline.endTurn()
  }

  private onAssistantAudio = (audio: Buffer) => {
    if (!this.transport) return
    const sampleRate = this.pipeline.sampleRate
    this.serverLogger.trace('Assistant audio', {
      bytes: audio.byteLength,
      sampleRate,
    })
    this.lastAssistantAudioAt = Date.now()
    this.pipeline.metrics.assistantAudio(audio.byteLength, sampleRate)
    this.transport.sendAudio(audio, sampleRate)
    this.emit('AssistantAudio', audio, sampleRate)
  }

  /**
   * The agent hangs up. A client hears of it and stops when it sees fit, a
   * transport with nobody at the far end to do it hangs up once the goodbye
   * has been played.
   */
  private onEndCall = () => {
    this.send({ type: 'EndCall' })
    if (!this.transport?.hangsUp || this.isHangingUp) return
    this.isHangingUp = true
    this.hangUpAfterAnswer()
  }

  /** Runs an action of the agent once the answer under way has been played */
  private async runAfterAnswer(action: AfterAnswerAction) {
    await this.waitForAnswerEnd()
    await this.transport?.waitForPlayback()
    if (!this.transport) return
    try {
      await action(this)
    } catch (error) {
      this.serverLogger.error('Action after the answer failed', { error })
    }
  }

  private async hangUpAfterAnswer() {
    await this.waitForAnswerEnd()
    const transport = this.transport
    if (!transport) return
    await transport.waitForPlayback()
    this.serverLogger.info('Hanging up')
    transport.close(1000, 'The assistant ended the call')
  }

  /** Resolves once no answer is being written nor spoken */
  private async waitForAnswerEnd() {
    let quietChecks = 0
    const deadline = Date.now() + serverLimits.hangUpMaxWait
    while (this.transport && Date.now() < deadline) {
      const busy =
        this.pipeline.isBusy ||
        Date.now() - this.lastAssistantAudioAt < serverLimits.answerSettle
      quietChecks = busy ? 0 : quietChecks + 1
      // Twice in a row, so an answer queued right after the first check counts
      if (quietChecks >= 2) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  private bindAgent(agent: Agent) {
    agent.on('Message', this.sendMessage)
    agent.on('CancelLastUserMessage', this.sendCancelLastUserMessage)
    agent.on('SkipAnswer', this.sendSkipAnswer)
    agent.on('EndCall', this.onEndCall)
    agent.on('ToolCall', this.sendToolCall)
    agent.on('Usage', this.onAgentUsage)
    agent.on('AfterAnswer', this.onAfterAnswer)
  }

  private unbindAgent(agent: Agent) {
    agent.off('Message', this.sendMessage)
    agent.off('CancelLastUserMessage', this.sendCancelLastUserMessage)
    agent.off('SkipAnswer', this.sendSkipAnswer)
    agent.off('EndCall', this.onEndCall)
    agent.off('ToolCall', this.sendToolCall)
    agent.off('Usage', this.onAgentUsage)
    agent.off('AfterAnswer', this.onAfterAnswer)
  }

  private onAfterAnswer = (action: AfterAnswerAction) => {
    this.runningActions++
    this.runAfterAnswer(action).finally(() => this.runningActions--)
  }

  private onAgentUsage = (usage: MicdropLlmUsage) => {
    this.pipeline.metrics.llmUsage(usage)
  }

  private sendCancelLastUserMessage = () => {
    this.send({ type: 'CancelLastUserMessage' })
  }

  private sendSkipAnswer = () => {
    this.send({ type: 'SkipAnswer' })
  }

  private sendToolCall = (toolCall: MicdropToolCall) => {
    this.send({ type: 'ToolCall', toolCall })
  }

  private sendMessage = (message: MicdropConversationItem) => {
    logMessage(this.serverLogger, message)
    this.send({ type: 'Message', message })
    this.emit('Message', message)
  }

  private sendPartialAnswer = (content: string) => {
    if (!this.transport || content === '') return
    this.serverLogger.trace('Partial answer', { text: content })
    this.send({ type: 'PartialAssistantMessage', content })
  }

  private sendFirstMessage() {
    if (this.isClosed) return
    const { firstMessage, generateFirstMessage } = this.options
    const { agent } = this.pipeline
    if (agent.isResumed) {
      // The user most likely missed the end of the last answer, if any
      const last = agent.conversation.at(-1)
      if (last?.role === 'assistant') {
        this.speak(last.content)
      } else {
        this.send({ type: 'SkipAnswer' })
      }
    } else if (firstMessage) {
      // Without an agent, speak() is the one adding it to the conversation
      if (this.pipeline.answers) {
        this.pipeline.agent.addAssistantMessage(firstMessage)
      }
      this.speak(firstMessage)
    } else if (generateFirstMessage && this.pipeline.answers) {
      this.answer()
    } else {
      // Skip answer if no first message is provided
      // to avoid keeping the client in a processing state
      this.send({ type: 'SkipAnswer' })
    }
  }
}

/** A short random id, to tell the lines of concurrent calls apart */
function createCallId(): string {
  const crypto = (globalThis as any).crypto
  if (typeof crypto?.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 8)
  }
  return Math.random().toString(16).slice(2, 10).padEnd(8, '0')
}

function createCallLogger(
  input: MicdropLoggerInput | undefined,
  callId: string
): Logger {
  const root = input === undefined ? getDefaultLogger() : toLogger(input)
  return root.child({ callId })
}

/** What runs the call, for its first log line */
function describeCall(
  config: MicdropConfig,
  transport: MicdropTransport<any>
): Record<string, string> {
  const name = (component: object | undefined) =>
    component?.constructor?.name ?? 'none'
  if (config.realtime) {
    return {
      transport: name(transport),
      realtime: name(config.realtime),
    }
  }
  return {
    transport: name(transport),
    stt: name(config.stt),
    agent: name(config.agent),
    tts: name(config.tts),
  }
}

/** Logs what is said: what the user and assistant say at info level */
function logMessage(logger: Logger, message: MicdropConversationItem) {
  switch (message.role) {
    case 'user':
      logger.info('User', { text: message.content })
      break
    case 'assistant':
      logger.info('Assistant', { text: message.content })
      break
    case 'tool_call':
      logger.info('Tool call', {
        tool: message.toolName,
        parameters: message.parameters,
      })
      break
    case 'tool_result':
      logger.debug('Tool result', {
        tool: message.toolName,
        output: message.output,
      })
      break
    default:
      logger.debug('System message', { text: message.content })
  }
}

/** Detects the turns on the server when given a VAD, leaves them to the client otherwise */
function createTurns(options: ResolvedMicdropConfig): Turns {
  const { vad, turnDetector, turnMaxWait } = options
  return vad
    ? new ServerTurns(vad, turnDetector, turnMaxWait)
    : new ClientTurns(turnDetector, turnMaxWait)
}

/** Chains the components of the config, or hands everything to a realtime model */
function createPipeline(
  config: MicdropConfig,
  options: ResolvedMicdropConfig
): Pipeline {
  const { classifier, classifierOptions, partialMessages } = options
  if (config.realtime) {
    return new RealtimePipeline({
      realtime: config.realtime,
      classifier,
      classifierOptions,
      partialMessages,
    })
  }
  if (!config.stt) {
    throw new Error('MicdropServer needs an stt, or a realtime model')
  }
  return new CascadePipeline({
    stt: config.stt,
    agent: config.agent,
    tts: config.tts,
    classifier,
    classifierOptions,
    partialMessages,
  })
}
