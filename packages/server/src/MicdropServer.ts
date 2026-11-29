import type { VADConfig } from '@micdrop/vad'
import { EventEmitter } from 'eventemitter3'
import { PassThrough, Readable } from 'stream'
import type { WebSocket } from 'ws'
import type { Agent } from './agent'
import type { Classifier } from './classifier'
import { Logger } from './Logger'
import {
  CascadePipeline,
  type MicdropClassifierOptions,
  Pipeline,
  RealtimePipeline,
} from './pipeline'
import type { Realtime } from './realtime'
import type { STT } from './stt'
import {
  isMicdropTransport,
  MicdropClientMessage,
  MicdropServerMessage,
  MicdropTransport,
  WebSocketTransport,
} from './transport'
import type { TTS } from './tts'
import { ClientTurns, ServerTurns, Turns } from './turns'
import {
  MicdropAnswerMetadata,
  MicdropCallSummary,
  MicdropConversation,
  MicdropConversationItem,
  TurnDetector,
} from './types'

export type { MicdropClassifierOptions } from './pipeline'

/**
 * How long an answer waits once the detector asked for the rest of a sentence.
 *
 * The way out of a wrong verdict: a speaker who never comes back still gets an
 * answer instead of a call that goes quiet.
 */
const DEFAULT_TURN_MAX_WAIT = 4000 // ms

/**
 * How long the assistant voice has to stay quiet before an answer counts as
 * over, when a transport hangs up after the goodbye. A synthesis pauses
 * between two sentences, never this long.
 */
const ANSWER_SETTLE = 1000 // ms

/** How long a hang up waits for the goodbye, whatever holds it up */
const HANG_UP_MAX_WAIT = 30000 // ms

export interface MicdropServerEvents {
  End: [MicdropCallSummary]
  /** A message was added to the conversation, by the agent or by the server */
  Message: [MicdropConversationItem]
  /** Audio of the user, in PCM16 mono at 16 kHz */
  UserAudio: [Buffer]
  /** Voice of the assistant, in PCM16 mono at the rate given with it, in Hz */
  AssistantAudio: [Buffer, number]
}

export interface MicdropConfig {
  /**
   * Opening line, spoken before the user has said anything.
   *
   * It goes into the conversation like any other assistant message. Leaving it
   * out, along with `generateFirstMessage`, hands the first turn to the user.
   */
  firstMessage?: string

  /**
   * Asks the agent for its opening line instead of fixing one, so the greeting
   * can lean on the system prompt and on whatever the call was given.
   *
   * Ignored when `firstMessage` is set, and out of reach without an agent.
   */
  generateFirstMessage?: boolean

  /**
   * Generates the answers.
   *
   * Leaving it out turns the call into a one-way one: what the user says is
   * transcribed and sent to the client, and the assistant stays quiet unless
   * the application calls `speak()` itself.
   */
  agent?: Agent

  /**
   * Turns what the user says into text, the one component a call cannot do
   * without, unless a realtime model hears the user itself.
   *
   * It is fed the audio of each turn as it arrives, and the transcripts it
   * returns drive everything that follows.
   */
  stt?: STT

  /**
   * Gives the answers a voice.
   *
   * Leaving it out keeps the call textual: the answer reaches the client as a
   * message and nothing is synthesized.
   */
  tts?: TTS

  /**
   * Sends the answer to the client while it is still being written, on top of
   * the complete message that follows.
   *
   * Works with any agent, since the text is read from the stream it writes to.
   * Off by default, since a client that only displays finished messages has
   * nothing to do with it.
   */
  partialMessages?: boolean

  /**
   * Detects the turns of the user on the server, from the audio it receives,
   * instead of leaving them to the client.
   *
   * A phone line needs it, since its audio comes in one continuous stream. A
   * client over a WebSocket or WebRTC follows on its own: told `ServerTurns`,
   * it streams its whole microphone and stops running its own VAD.
   * `'silero'` needs the model, which `import '@micdrop/vad/node'` loads.
   */
  vad?: VADConfig

  /**
   * Waits for the rest of the sentence when the speaker paused in the middle
   * of one, instead of answering an unfinished question.
   *
   * With `vad`, it decides when each turn the server detects is over. Without
   * it, the client detects the turns, and running the detector in the client
   * reaches the same decision without the round trip and can then close its
   * turns sooner. The server one is for the browsers where the model has
   * nowhere to run.
   */
  turnDetector?: TurnDetector

  /** How long to wait for the rest of a sentence, 4000 ms by default */
  turnMaxWait?: number

  /**
   * Hears the user and answers with its own voice, in place of `stt`, `agent`
   * and `tts`, which are then ignored.
   *
   * The client does not change: it still detects when the user speaks, and the
   * turn it sends goes to the model as audio.
   */
  realtime?: Realtime

  /**
   * Classifies each turn of the user when it ends, with a `MicdropTurnInput`:
   * the turn, and the turn before with its answer.
   *
   * It works next to the agent and leaves the answer to it. A classification
   * of the turn goes in the metadata of its last user message, under
   * `classification`, where `getTurnClassification()` reads it.
   */
  classifier?: Classifier<any, any>

  /** How the server uses the classifier */
  classifierOptions?: MicdropClassifierOptions
}

export class MicdropServer extends EventEmitter<MicdropServerEvents> {
  /** What carries the call, until it closes */
  public transport: MicdropTransport | null = null
  /** The config of the call, until it closes */
  public config: MicdropConfig | null = null
  private _logger?: Logger

  // What hears, answers and speaks, kept once the call is over so its
  // conversation stays readable
  private pipeline: Pipeline
  private options: MicdropConfig
  private isClosed = false

  private startTime = Date.now()
  // When the assistant voice last went out, to tell when an answer is over
  private lastAssistantAudioAt = 0
  private isHangingUp = false

  // Tells when the user speaks, whoever detects it
  private turns: Turns
  // Audio of the turn under way, for the pipeline
  private currentUserStream?: PassThrough
  private userSpeechChunks = 0
  // The user muted during the turn, whose late transcripts go unanswered
  private isTurnDiscarded = false

  /**
   * @param transport - What carries the call, or the socket of a client that
   *   speaks the Micdrop protocol over a WebSocket
   * @param config - What hears, answers and speaks
   */
  constructor(transport: MicdropTransport | WebSocket, config: MicdropConfig) {
    super()
    this.transport = isMicdropTransport(transport)
      ? transport
      : new WebSocketTransport(transport)
    this.config = config
    this.options = config
    this.log(`Call started`)

    if (!config.vad && !this.transport.clientTurns) {
      throw new Error(
        `${this.transport.constructor.name} carries no turns: set \`vad\` in the config so the server detects them`
      )
    }

    this.pipeline = createPipeline(config)
    this.pipeline.on('Audio', this.onAssistantAudio)
    this.pipeline.on('PartialMessage', this.sendPartialAnswer)
    this.pipeline.on('Transcript', this.onTranscript)
    this.pipeline.on('SkipAnswer', () => this.send({ type: 'SkipAnswer' }))

    // Setup agent, which a realtime model is too
    const agent = this.pipeline.agent
    agent.on('Message', this.sendMessage)
    agent.on('CancelLastUserMessage', () =>
      this.send({ type: 'CancelLastUserMessage' })
    )
    agent.on('SkipAnswer', () => this.send({ type: 'SkipAnswer' }))
    agent.on('EndCall', this.onEndCall)
    agent.on('ToolCall', (toolCall) =>
      this.send({ type: 'ToolCall', toolCall })
    )

    // Setup classifier
    if (config.classifierOptions?.sendToClient) {
      config.classifier?.on('Classification', (classification) =>
        this.send({ type: 'Classification', classification })
      )
    }

    // Detect the turns here, and tell the client before anything else
    this.turns = createTurns(config)
    this.turns.on('Start', this.onTurnStart)
    this.turns.on('Audio', this.onUserAudio)
    this.turns.on('Hold', () => this.send({ type: 'SkipAnswer' }))
    this.turns.on('Stop', this.onTurnStop)
    if (this.turns instanceof ServerTurns) {
      this.send({ type: 'ServerTurns' })
      this.turns.start()
    }

    // Assistant speaks first
    // Deferred so consumers (e.g. MicdropRecorder) can subscribe to the server
    // events before the first message is added to the conversation.
    queueMicrotask(() => this.sendFirstMessage())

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
    return this.transport instanceof WebSocketTransport
      ? this.transport.socket
      : null
  }

  get logger(): Logger | undefined {
    return this._logger
  }

  /** Logs the call, and what carries it */
  set logger(logger: Logger | undefined) {
    this._logger = logger
    this.pipeline.logger = logger
    this.turns.logger = logger
    if (this.transport) this.transport.logger = logger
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

  /** Generates an answer to the conversation and speaks it */
  public answer() {
    this.pipeline.answer()
  }

  /** Speaks a text, or a text stream, without generating it */
  public speak(message: string | Readable) {
    this.pipeline.speak(message)
  }

  /** Stops the answer under way, and drops the ones waiting */
  public cancel() {
    this.pipeline.cancel()
  }

  private log(...message: any[]) {
    this.logger?.log(...message)
  }

  private onClose = (code?: number, reason?: string) => {
    this.turns.destroy()
    if (this.isClosed) return
    this.isClosed = true
    // 1005 when the client stopped the call, 1001 when its page went away
    this.log('Connection closed', { code, reason })
    const duration = Math.round((Date.now() - this.startTime) / 1000)
    const conversation = this.conversation

    this.pipeline.destroy()

    this.emit('End', { conversation, duration })

    this.transport = null
    this.config = null
  }

  private onCommand = (command: MicdropClientMessage) => {
    // Muting stops the turn whoever detects it
    if (command.type === 'Mute') this.onMute()
    else this.turns.command(command.type)
  }

  private onAudio = (chunk: Buffer) => {
    this.turns.pushAudio(chunk)
  }

  private onUserAudio = (chunk: Buffer) => {
    if (!this.currentUserStream) return
    this.log(`Received chunk (${chunk.byteLength} bytes)`)
    this.currentUserStream.write(chunk)
    this.userSpeechChunks++
    this.emit('UserAudio', chunk)
  }

  private onMute() {
    this.isTurnDiscarded = true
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
    if (this.turns.detectsOnServer) this.send({ type: 'UserStartSpeaking' })
    this.endUserStream()
    this.currentUserStream = new PassThrough()
    this.isTurnDiscarded = false
    // What the far end still holds of the previous answer goes
    this.transport?.clearAudio()
    this.cancel()
    this.pipeline.startTurn(this.currentUserStream)
  }

  private onTurnStop = () => {
    if (this.turns.detectsOnServer) this.send({ type: 'UserStopSpeaking' })
    const hasNoUserSpeech =
      !this.currentUserStream || this.userSpeechChunks === 0
    this.endUserStream()

    // If user is not speaking or no chunks were received, skip
    if (hasNoUserSpeech) {
      this.send({ type: 'SkipAnswer' })
      return
    }

    // A realtime model answers the audio, an STT may have its transcript ready
    if (this.pipeline.isTurnReady) {
      this.log('User stopped speaking and the turn is ready, answering')
      this.answerUserTurn()
    }
  }

  /** A transcript landed, which answers the turn if the user is done */
  private onTranscript = () => {
    if (this.currentUserStream || this.isTurnDiscarded) return
    this.log('User stopped speaking, answering')
    this.answerUserTurn()
  }

  private endUserStream() {
    this.currentUserStream?.end()
    this.currentUserStream = undefined
    this.userSpeechChunks = 0
  }

  private answerUserTurn() {
    if (this.isClosed) return
    this.cancel()
    this.pipeline.endTurn()
  }

  private onAssistantAudio = (audio: Buffer) => {
    if (!this.transport) return
    const sampleRate = this.pipeline.sampleRate
    this.log(`Send audio chunk (${audio.byteLength} bytes)`)
    this.lastAssistantAudioAt = Date.now()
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

  private async hangUpAfterAnswer() {
    await this.waitForAnswerEnd()
    const transport = this.transport
    if (!transport) return
    await transport.waitForPlayback()
    this.log('Hanging up')
    transport.close(1000, 'The assistant ended the call')
  }

  /** Resolves once no answer is being written nor spoken */
  private async waitForAnswerEnd() {
    let quietChecks = 0
    const deadline = Date.now() + HANG_UP_MAX_WAIT
    while (this.transport && Date.now() < deadline) {
      const busy =
        this.pipeline.isBusy ||
        Date.now() - this.lastAssistantAudioAt < ANSWER_SETTLE
      quietChecks = busy ? 0 : quietChecks + 1
      // Twice in a row, so an answer queued right after the first check counts
      if (quietChecks >= 2) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  private sendMessage = (message: MicdropConversationItem) => {
    this.send({ type: 'Message', message })
    this.emit('Message', message)
  }

  private sendPartialAnswer = (content: string) => {
    if (!this.transport || content === '') return
    this.log(`Send partial answer: "${content}"`)
    this.send({ type: 'PartialAssistantMessage', content })
  }

  private sendFirstMessage() {
    if (this.isClosed) return
    const { firstMessage, generateFirstMessage } = this.options
    if (firstMessage) {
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

/** Detects the turns on the server when given a VAD, leaves them to the client otherwise */
function createTurns(config: MicdropConfig): Turns {
  const maxWait = config.turnMaxWait ?? DEFAULT_TURN_MAX_WAIT
  return config.vad
    ? new ServerTurns(config.vad, config.turnDetector, maxWait)
    : new ClientTurns(config.turnDetector, maxWait)
}

/** Chains the components of the config, or hands everything to a realtime model */
function createPipeline(config: MicdropConfig): Pipeline {
  const { realtime, classifier, classifierOptions, partialMessages } = config
  if (realtime) {
    return new RealtimePipeline({
      realtime,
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
