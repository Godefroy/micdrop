import { PassThrough, Readable, Transform } from 'stream'
import { type Agent, handoffConversation, type MicdropHandoff } from '../agent'
import type { Logger } from '../Logger'
import type { MetricsTurn } from '../metrics/MetricsCollector'
import type { STT } from '../stt'
import type { TTS } from '../tts'
import { DEFAULT_SAMPLE_RATE, MicdropConversationItem } from '../types'
import { PassiveAgent } from './PassiveAgent'
import { Pipeline, PipelineOptions } from './Pipeline'
import { drain, hasContent } from './streams'

export interface CascadePipelineOptions extends PipelineOptions {
  stt: STT
  agent?: Agent
  tts?: TTS
}

/** Transcribes the user with an STT, answers with an agent, speaks with a TTS */
export class CascadePipeline extends Pipeline {
  readonly answers: boolean
  private currentAgent: Agent
  // Every agent that took the call, released with it
  private agents = new Set<Agent>()
  // Bumped by every handoff whose agent answers, so the answer it ended does
  // not hand the turn back to the user
  private handoffs = 0

  private stt: STT
  private tts?: TTS
  private partialMessages: boolean

  private lastMessageSpeeched?: MicdropConversationItem
  // Bumped by every cancel, so an answer cancelled before its first word can
  // tell, and leave its message to the answer that replaces it
  private cancelRound = 0
  // Counts the assistant messages added, so the partial answer of one already
  // settled is not sent after it
  private assistantMessages = 0
  // Answers whose text is still being written
  private openAnswers = new Set<Readable>()
  // Turns handed to the STT whose transcript has not come yet. The STT gives
  // one per turn, in order, so a transcript of a turn the user spoke over
  // does not pass for the transcript of the turn that followed.
  private pendingTranscripts = 0

  constructor(options: CascadePipelineOptions) {
    super(options)
    this.stt = options.stt
    this.tts = options.tts
    this.currentAgent = options.agent ?? new PassiveAgent()
    this.answers = !!options.agent
    this.partialMessages = !!options.partialMessages
    this.metrics.options = { voiced: !!this.tts, spontaneous: false }

    this.stt.on('Transcript', this.onTranscript)
    this.stt.on('Failed', this.onSTTFailed)
    this.tts?.on('Audio', this.onAudio)
    this.tts?.on('Failed', this.onTTSFailed)
    this.bindAgent(this.currentAgent)
  }

  /** The agent answering, which changes with each handoff */
  get agent(): Agent {
    return this.currentAgent
  }

  get sampleRate(): number {
    return this.tts?.sampleRate ?? DEFAULT_SAMPLE_RATE
  }

  /** Whether the transcript of the turn has come, and is still unanswered */
  get isTurnReady(): boolean {
    const conversation = this.agent.conversation
    const lastMessage = conversation[conversation.length - 1]
    return (
      this.pendingTranscripts === 0 &&
      lastMessage?.role === 'user' &&
      this.lastMessageSpeeched !== lastMessage
    )
  }

  startTurn(stream: Readable) {
    this.pendingTranscripts++
    this.stt.transcribe(stream)
  }

  /** The STT may never transcribe a turn without speech */
  dropEmptyTurn() {
    if (this.pendingTranscripts > 0) this.pendingTranscripts--
  }

  /** The transcripts still to come answer nothing, or never come */
  forgetPendingTranscripts() {
    this.pendingTranscripts = 0
  }

  discardTurn() {
    this.forgetPendingTranscripts()
  }

  endTurn() {
    // The turn is over, with or without an agent to answer it
    this.classification.classify()
    this.answer()
  }

  cancel() {
    this.cancelRound++
    super.cancel()
    // An answer cut short may never finish its text
    this.openAnswers.clear()
  }

  get isBusy(): boolean {
    return super.isBusy || this.openAnswers.size > 0
  }

  protected attachComponentLoggers(parent: Logger) {
    this.stt.attachLogger?.(parent)
    this.tts?.attachLogger?.(parent)
    this.agents.forEach((agent) => agent.attachLogger?.(parent))
  }

  protected stopSpeaking() {
    this.tts?.cancel()
  }

  protected destroyComponents() {
    this.stt.destroy()
    this.tts?.destroy()
    // The current one is destroyed by the pipeline
    this.agents.forEach((agent) => {
      if (agent !== this.currentAgent) agent.destroy()
    })
    this.agents.clear()
  }

  private bindAgent(agent: Agent) {
    this.agents.add(agent)
    agent.on('Message', this.onAgentMessage)
    agent.on('Handoff', this.onHandoff)
  }

  private unbindAgent(agent: Agent) {
    agent.off('Message', this.onAgentMessage)
    agent.off('Handoff', this.onHandoff)
  }

  private onAgentMessage = (message: MicdropConversationItem) => {
    if (message.role === 'assistant') this.assistantMessages++
  }

  /**
   * Moves the call to the next agent: the conversation goes along behind its
   * own system prompt, and it answers unless told otherwise.
   *
   * The agent handing over has finished its answer, so nothing it says
   * afterwards is lost.
   */
  private onHandoff = ({ to, history, answer }: MicdropHandoff) => {
    if (this.isDestroyed) return
    const from = this.currentAgent
    if (to === from) return
    this.logger.info('Handoff', {
      from: from.constructor.name,
      to: to.constructor.name,
    })
    to.conversation = handoffConversation(
      from.conversation,
      to.conversation,
      history
    )
    if (this.callLogger) to.attachLogger?.(this.callLogger)
    this.unbindAgent(from)
    this.currentAgent = to
    this.bindAgent(to)
    this.emit('Handoff', from, to)
    if (answer !== false) {
      this.handoffs++
      // A history ending on the question it was handed over for is still
      // to be answered, by this agent
      this.lastMessageSpeeched = undefined
      this.answer()
    }
  }

  private onTranscript = (transcript: string) => {
    if (this.isDestroyed) return
    if (this.pendingTranscripts > 0) this.pendingTranscripts--
    if (transcript === '') {
      this.logger.debug('Empty transcript, skipping')
      this.emit('SkipAnswer')
      return
    }
    this.metrics.transcript()
    this.agent.addUserMessage(transcript)
    this.emit('Transcript', transcript)
  }

  private onAudio = (audio: Buffer) => {
    this.emit('Audio', audio)
  }

  /**
   * The STT gave up on the turn, which a `FallbackSTT` would have handed to
   * the next one: nothing will answer it, so the user gets the turn back
   */
  private onSTTFailed = () => {
    if (this.isDestroyed) return
    this.logger.warn('Speech to text failed, the turn goes unanswered')
    if (this.pendingTranscripts > 0) this.pendingTranscripts--
    this.emit('SkipAnswer')
  }

  /**
   * The TTS gave up on the answer, which a `FallbackTTS` would have handed to
   * the next one: its text still reaches the client as a message, and the
   * client stops waiting for a voice
   */
  private onTTSFailed = () => {
    if (this.isDestroyed) return
    this.logger.warn('Text to speech failed, the answer goes unspoken')
    this.emit('SkipAnswer')
  }

  protected async generateAnswer() {
    // Nothing generates an answer, hand the turn back to the user
    if (!this.answers) {
      this.logger.debug('No agent, skipping answer')
      this.metrics.skip(this.metrics.turn)
      this.emit('SkipAnswer')
      return
    }

    // Prevent answering twice
    const conversation = this.agent.conversation
    const lastMessage = conversation[conversation.length - 1]
    if (this.lastMessageSpeeched === lastMessage) {
      this.logger.debug('Already answered, skipping')
      return
    }
    this.lastMessageSpeeched = lastMessage
    const round = this.cancelRound
    const turn = this.metrics.answerStart(true, conversation.length)
    const handoffs = this.handoffs

    try {
      // LLM: Generate answer
      const sentBefore = this.assistantMessages
      const stream = this.agent.answer()

      // TTS: Generate answer audio, unless there is nothing to say.
      //
      // An answer can be skipped after the fact: a tool with skipAnswer, or an
      // onBeforeAnswer hook returning true, ends the stream without a word in
      // it. Handing that empty stream to the TTS opens a synthesis request for
      // nothing, and a provider that stamps each request (Gradium multiplexes
      // this way) then drops the audio of the sentence still playing, so a
      // skipped answer cuts the assistant off mid-word.
      if (await hasContent(stream)) {
        this.metrics.firstToken(turn)
        await this.sayAnswer(
          this.partialMessages
            ? this.forwardPartialAnswer(stream, sentBefore)
            : stream,
          turn
        )
      } else if (round !== this.cancelRound) {
        // Cancelled before a word, so the message is still unanswered: the
        // answer that cancelled this one is free to answer it
        if (this.lastMessageSpeeched === lastMessage) {
          this.lastMessageSpeeched = undefined
        }
      } else if (handoffs === this.handoffs) {
        this.metrics.skip(turn)
        this.emit('SkipAnswer')
      }
      // Otherwise the agent handed over, and the answer of the next one
      // carries on the same turn
    } catch (error) {
      this.metrics.skip(turn)
      this.emit('SkipAnswer')
      throw error
    }
  }

  protected async say(message: string | Readable) {
    if (this.isDestroyed) return
    await this.sayAnswer(message, this.metrics.answerStart(false))
  }

  private async sayAnswer(message: string | Readable, turn: MetricsTurn) {
    if (this.isDestroyed) return

    // Convert message to stream if needed
    let textStream: Readable
    if (typeof message === 'string') {
      // Without an agent, nothing else records what the assistant says
      if (!this.answers) this.agent.addAssistantMessage(message)
      const stream = new PassThrough()
      stream.write(message)
      stream.end()
      textStream = stream
    } else {
      textStream = message
    }

    // Run TTS
    if (this.tts) {
      textStream = this.meter(textStream, turn)
      this.trackAnswer(textStream)
      this.tts.speak(textStream)
      return
    }

    // No voice to synthesize: read the answer to the end, then hand the turn
    // back, since it is the first audio chunk that normally tells the client
    // it can stop waiting.
    await drain(textStream)
    this.metrics.answerEnd(turn)
    this.emit('SkipAnswer')
  }

  /**
   * Sends the answer to the client as it is written, ahead of the voice.
   *
   * The stream reaches here a moment after the agent wrote it, so the agent
   * can record the complete message first, which the client then shows. A
   * partial answer arriving after it would show the answer twice, so the
   * forwarding stops once the message is sent.
   */
  private forwardPartialAnswer(stream: Readable, sentBefore: number): Readable {
    let content = ''
    const send = (text: string) => {
      if (this.assistantMessages === sentBefore) {
        this.emit('PartialMessage', text)
      }
    }
    const forward = new Transform({
      transform(chunk, _encoding, callback) {
        content += chunk.toString()
        send(content)
        callback(null, chunk)
      },
    })
    return stream.pipe(forward)
  }

  /**
   * Times the text on its way to the voice, and counts its characters: what
   * the text to speech is billed for
   */
  private meter(stream: Readable, turn: MetricsTurn): Readable {
    const metrics = this.metrics
    let characters = 0
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        const text = chunk.toString()
        if (text !== '') {
          metrics.firstToken(turn)
          characters += text.length
        }
        callback(null, chunk)
      },
      flush(callback) {
        metrics.answerEnd(turn, characters)
        callback()
      },
    })
    return stream.pipe(meter)
  }

  /** Counts the answer as under way until its text is fully written */
  private trackAnswer(stream: Readable) {
    if (stream.readableEnded || stream.destroyed) return
    this.openAnswers.add(stream)
    const settle = () => this.openAnswers.delete(stream)
    stream.once('end', settle)
    stream.once('close', settle)
    stream.once('error', settle)
  }
}
