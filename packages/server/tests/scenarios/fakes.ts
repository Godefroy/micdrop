import assert from 'node:assert/strict'
import { PassThrough, Readable } from 'node:stream'
import {
  Agent,
  AgentOptions,
  MicdropCallSummary,
  MicdropPipelineConfig,
  MicdropServer,
  MicdropServerMessage,
  SentenceTTS,
  STT,
  Tool,
} from '../../src/index'
import { FakeTransport, waitFor } from '../helpers'

export { waitFor }

/** Lets the event loop run for a while */
export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms))

/** A promise that never settles: a model, a tool or a provider that hangs */
export const never = () => new Promise<never>(() => {})

/**
 * Hears what the test says was said. Each turn gets its transcript once its
 * audio ends, after `delay`, from `transcripts` in order, or when the test
 * calls `hear()` itself in manual mode.
 */
export class ScriptedSTT extends STT {
  public streams: Readable[] = []
  public destroyed = false
  /** Transcripts given to the turns, in order */
  public transcripts: string[] = []
  /** Transcribes nothing on its own, the test calls `hear()` or `fail()` */
  public manual = false
  /** Turns its next turn into a failure instead of a transcript */
  public failNext = false
  /** Never transcribes its next turn */
  public hangNext = false
  public delay = 20
  private turn = 0
  private timers = new Set<ReturnType<typeof setTimeout>>()

  transcribe(audioStream: Readable) {
    this.streams.push(audioStream)
    const turn = this.turn++
    audioStream.on('data', () => {})
    audioStream.on('end', () => {
      if (this.manual || this.destroyed) return
      if (this.hangNext) {
        this.hangNext = false
        return
      }
      const timer = setTimeout(() => {
        this.timers.delete(timer)
        if (this.failNext) {
          this.failNext = false
          this.emit('Failed', [])
          return
        }
        this.emit('Transcript', this.transcripts[turn] ?? `Turn ${turn}`)
      }, this.delay)
      this.timers.add(timer)
    })
  }

  hear(transcript: string) {
    this.emit('Transcript', transcript)
  }

  fail() {
    this.emit('Failed', [])
  }

  destroy() {
    this.destroyed = true
    this.timers.forEach(clearTimeout)
    this.timers.clear()
    super.destroy()
  }
}

/**
 * Speaks each word as a 20 ms chunk, one every `wordDelay`, the way a
 * streaming voice provider does. It can be told to fail, or to hang.
 */
export class ScriptedTTS extends SentenceTTS {
  public sentences: string[] = []
  public cancels = 0
  public destroyed = false
  public wordDelay = 10
  /** Fails its next sentence */
  public failNext = false
  /** Never returns its next sentence */
  public hangNext = false

  protected async synthesize(text: string, signal: AbortSignal) {
    this.sentences.push(text)
    if (this.failNext) {
      this.failNext = false
      throw new Error('The voice provider refused the request')
    }
    if (this.hangNext) {
      this.hangNext = false
      return never()
    }
    for (const _word of text.split(/\s+/).filter(Boolean)) {
      await sleep(this.wordDelay)
      if (signal.aborted) return undefined
      if (!this.emitAudio(Buffer.alloc(640))) return undefined
    }
    return undefined
  }

  cancel() {
    this.cancels++
    super.cancel()
  }

  destroy() {
    this.destroyed = true
    super.destroy()
  }
}

/** What a scripted answer does, step by step */
export type AnswerStep =
  /** Writes a text, word by word */
  | { say: string }
  /** Calls a tool, the way a model does */
  | { tool: string; args?: Record<string, unknown> }
  /** Thinks for a while */
  | { wait: number }
  /** Never returns, and ignores the cancel: a model that hangs */
  | { hang: true }
  /** Fails, as a request to the model does */
  | { throw: string }

/**
 * Answers each turn with the next script of `answers`, and with
 * `Answer <n>` once they run out. It respects the cancel the way the agents
 * of the provider packages do: it stops writing, and records nothing.
 */
export class ScriptedAgent extends Agent {
  public started = 0
  public completed = 0
  public destroyed = false
  private toolCalls = 0

  constructor(
    public answers: AnswerStep[][] = [],
    options: Partial<AgentOptions> = {}
  ) {
    super({ systemPrompt: 'You are a test', ...options })
  }

  protected async generateAnswer(
    stream: PassThrough,
    signal: AbortSignal
  ): Promise<void> {
    const index = this.started++
    const steps = this.answers[index] ?? [{ say: `Answer ${index}` }]
    let text = ''
    for (const step of steps) {
      if (signal.aborted) return
      if ('say' in step) {
        for (const word of step.say.split(/(?<= )/)) {
          if (signal.aborted) return
          stream.write(word)
          text += word
          await sleep(1)
        }
      } else if ('tool' in step) {
        const result = await this.executeTool({
          role: 'tool_call',
          toolCallId: `call_${this.toolCalls++}`,
          toolName: step.tool,
          parameters: JSON.stringify(step.args ?? {}),
        })
        if (result.skipAnswer) return
      } else if ('wait' in step) {
        await sleep(step.wait)
      } else if ('hang' in step) {
        await never()
      } else if ('throw' in step) {
        throw new Error(step.throw)
      }
    }
    if (signal.aborted) return
    this.addAssistantMessage(text)
    this.completed++
  }

  destroy() {
    this.destroyed = true
    super.destroy()
  }
}

/** A tool that records its calls, and runs what the test gives it */
export function scriptedTool(
  name: string,
  execute: Tool['execute'],
  options: Partial<Tool> = {}
): Tool & { calls: number } {
  const tool: Tool & { calls: number } = {
    name,
    description: `The ${name} tool`,
    calls: 0,
    ...options,
    execute: (input, agent, context) => {
      tool.calls++
      return execute?.(input, agent, context)
    },
  }
  return tool
}

/**
 * A call on the server, with the far end played by the test. It follows what
 * the client would show: whether it waits for an answer, the way
 * `MicdropClient` reads the messages of the server.
 */
export class Call {
  readonly transport: FakeTransport
  readonly server: MicdropServer
  summary?: MicdropCallSummary
  /** The client shows that the assistant prepares an answer */
  isProcessing = true

  constructor(
    readonly config: MicdropPipelineConfig & {
      stt: ScriptedSTT
    },
    options: { hangsUp?: boolean } = {}
  ) {
    this.transport = new FakeTransport(true, options.hangsUp ?? false)
    const send = this.transport.send.bind(this.transport)
    this.transport.send = (message: MicdropServerMessage) => {
      send(message)
      if (
        message.type === 'SkipAnswer' ||
        message.type === 'CancelLastUserMessage'
      ) {
        this.isProcessing = false
      }
    }
    const sendAudio = this.transport.sendAudio.bind(this.transport)
    this.transport.sendAudio = (audio, sampleRate) => {
      sendAudio(audio, sampleRate)
      this.isProcessing = false
    }
    this.server = new MicdropServer(this.transport, config)
    this.server.on('End', (summary) => (this.summary = summary))
  }

  /**
   * Starts a call, once the server has had its first word: the opening line,
   * or a `SkipAnswer` that hands the first turn to the user
   */
  static async start(
    config: MicdropPipelineConfig & { stt: ScriptedSTT },
    options: { hangsUp?: boolean } = {}
  ): Promise<Call> {
    const call = new Call(config, options)
    await sleep(0)
    return call
  }

  get stt() {
    return this.config.stt
  }

  get agent() {
    return this.config.agent as ScriptedAgent
  }

  get tts() {
    return this.config.tts as ScriptedTTS
  }

  /** Bytes of assistant voice sent so far */
  get audioBytes() {
    return this.transport.audio.reduce(
      (sum, { audio }) => sum + audio.length,
      0
    )
  }

  /** Whether the server still writes or speaks an answer */
  get isBusy() {
    return (this.server as any).pipeline.isBusy as boolean
  }

  startSpeaking() {
    this.isProcessing = false
    this.transport.command('StartSpeaking')
  }

  /** Audio of the user, 10 ms per chunk */
  sendAudio(chunks = 5) {
    for (let i = 0; i < chunks; i++)
      this.transport.emit('Audio', Buffer.alloc(320))
  }

  stopSpeaking() {
    this.isProcessing = true
    this.transport.command('StopSpeaking')
  }

  /** A whole turn of the user, whose transcript the STT gives */
  say(transcript?: string, chunks = 5) {
    if (transcript !== undefined) {
      this.stt.transcripts[this.stt.streams.length] = transcript
    }
    this.startSpeaking()
    this.sendAudio(chunks)
    this.stopSpeaking()
  }

  hangUp() {
    this.transport.close(1000, 'The user hung up')
  }

  /** Waits for some voice to go out, beyond what was sent before */
  async waitForVoice(
    after = this.audioBytes,
    label = 'the assistant to speak'
  ) {
    await waitFor(() => this.audioBytes > after, label)
  }

  /**
   * Waits for the call to settle: nothing is being answered, and the client
   * no longer waits for an answer
   */
  async waitUntilSettled(label = 'the call to settle') {
    await waitFor(() => !this.isBusy && !this.isProcessing, label)
  }

  /** Messages of the conversation, as `role: content` */
  get conversation(): string[] {
    return this.server.conversation.flatMap((message) => {
      if (message.role === 'system') return []
      if ('content' in message) return [`${message.role}: ${message.content}`]
      if (message.role === 'tool_call')
        return [`tool_call: ${message.toolName}`]
      return [`tool_result: ${message.output}`]
    })
  }

  /** Answers spoken or written, in order */
  get assistantMessages(): string[] {
    return this.conversation
      .filter((line) => line.startsWith('assistant: '))
      .map((line) => line.substring('assistant: '.length))
  }

  /**
   * The call is still alive: one more turn of the user gets a spoken answer,
   * whatever happened before
   */
  async expectAnswersNextTurn(
    transcript = 'Are you still there?',
    { settleFirst = true } = {}
  ) {
    if (settleFirst) {
      await this.waitUntilSettled('the call to settle before the next turn')
    }
    const before = this.audioBytes
    const answers = this.assistantMessages.length
    this.say(transcript)
    await this.waitForVoice(before, 'an answer to the next turn')
    await waitFor(
      () => this.assistantMessages.length > answers,
      'the answer to the next turn to be recorded'
    )
    await this.waitUntilSettled()
  }
}

/** Every tool call of the conversation got a result, right after it */
export function assertEveryToolCallAnswered(call: Call) {
  const conversation = call.server.conversation
  conversation.forEach((message, index) => {
    if (message.role !== 'tool_call') return
    const next = conversation[index + 1]
    assert.ok(
      next?.role === 'tool_result' && next.toolCallId === message.toolCallId,
      `the call of ${message.toolName} has its result right after it`
    )
  })
}
