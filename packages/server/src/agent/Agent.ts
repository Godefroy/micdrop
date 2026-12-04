import { EventEmitter } from 'eventemitter3'
import { PassThrough, Readable, Writable } from 'stream'
import type { z } from 'zod'
import {
  ComponentLogger,
  deprecate,
  Logger,
  type MicdropLoggerInput,
} from '../Logger'
import type { MicdropServer } from '../MicdropServer'
import {
  MicdropAnswerMetadata,
  MicdropConversation,
  MicdropConversationItem,
  MicdropConversationMessage,
  MicdropConversationToolCall,
  MicdropConversationToolResult,
  MicdropLlmUsage,
  MicdropToolCall,
} from '../types'
import type { HandoffOptions, MicdropHandoff } from './handoff'
import {
  endCallTool,
  ignoreNoiseTool,
  semanticTurnTool,
  Tool,
  ToolContext,
} from './tools'
import { AnswerTransform, ExtractOptions, extractJson } from './transforms'

export interface AgentOptions {
  systemPrompt: string

  /**
   * A saved conversation to carry on with, as the `Message` events or the
   * `End` summary gave it. Its leading system messages are left out, in favor
   * of `systemPrompt`.
   *
   * Nothing restored emits `Message`, so it is not saved a second time. A
   * tool call that never got its result, because the process stopped, gets
   * one: the tool runs again when it is `idempotent`, and the model reads that
   * the outcome is unknown otherwise. In a `MicdropServer`, a resumed
   * conversation replaces the first message: the assistant repeats its last
   * message when the conversation ended on it, and waits for the user
   * otherwise.
   */
  conversation?: MicdropConversation

  /**
   * Tools the model can call, the built-in ones included: `endCallTool()`,
   * `semanticTurnTool()` and `ignoreNoiseTool()`. More can come later with
   * `addTool()`.
   */
  tools?: Tool[]

  /** @deprecated Add `endCallTool()` to `tools`, with a `description` to reword it */
  autoEndCall?: boolean | string

  /** @deprecated Add `semanticTurnTool()` to `tools`, with a `description` to reword it */
  autoSemanticTurn?: boolean | string

  /** @deprecated Add `ignoreNoiseTool()` to `tools`, with a `description` to reword it */
  autoIgnoreUserNoise?: boolean | string

  /**
   * Rework the answers, the speech while they are written and the message
   * once they are complete. `extractJson()` reads a JSON value the model
   * writes at the end of its answer.
   */
  transforms?: AnswerTransform[]

  /** @deprecated Add `extractJson()` to `transforms`, with the same options */
  extract?: ExtractOptions

  /**
   * How long an answer may take to write its first word, tool calls included,
   * in milliseconds. No limit by default.
   *
   * Past it the answer is abandoned and the agent emits `Failed`: a
   * `FallbackAgent` moves on to its next agent, and otherwise the turn goes
   * back to the user instead of leaving them waiting on a model that hangs.
   */
  answerTimeout?: number

  // Function called before any answer is generated
  // Return true to skip generation, or a text to answer it instead
  onBeforeAnswer?: (
    this: Agent,
    stream: Writable
  ) => void | boolean | string | Promise<void | boolean | string>
}

/**
 * Something to do on the call once the answer under way has been spoken, given
 * the server that runs the call
 */
export type AfterAnswerAction = (server: MicdropServer) => void | Promise<void>

export interface AgentEvents {
  Message: [MicdropConversationItem]
  CancelLastUserMessage: []
  SkipAnswer: []
  EndCall: []
  ToolCall: [MicdropToolCall]
  /**
   * What a request to the model consumed, once per request, from the agents
   * whose provider reports it. The server adds it to the metrics of the turn.
   */
  Usage: [MicdropLlmUsage]
  /** An action to run once the answer under way has been spoken */
  AfterAnswer: [AfterAnswerAction]
  // Emitted when the agent gives up generating an answer (e.g. after exhausting
  // its retries). Used by FallbackAgent to switch to the next agent.
  Failed: []
  /**
   * The agent hands the call over to another one, once its answer is over.
   * The pipeline moves the conversation to it.
   */
  Handoff: [MicdropHandoff]
}

export abstract class Agent<
  Options extends AgentOptions = AgentOptions,
  Events extends AgentEvents = AgentEvents,
> extends EventEmitter<Events> {
  /** Gives this component its logger, see `logger` */
  protected readonly componentLogger = new ComponentLogger(
    'agent',
    () => this.constructor.name
  )

  /**
   * Logs what the agent does. `MicdropServer` attaches it to the logger of the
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
  public conversation: MicdropConversation
  public tools: Tool[]
  /** What reworks the answers, in order */
  public transforms: AnswerTransform[]

  // Aborted when the answer is cancelled, or replaced by the next one
  private answerController?: AbortController
  // Asked during an answer, applied once it is over
  private pendingHandoff?: MicdropHandoff
  // Aborted when the agent is destroyed, at the end of the call
  private readonly callController = new AbortController()

  private resumed = false

  /**
   * @deprecated Read the signal given to `generateAnswer` instead. Still
   * bumped by every answer and every cancel, for agents written before it.
   */
  protected answerCount = 0

  constructor(protected options: Options) {
    super()
    this.conversation = [{ role: 'system', content: options.systemPrompt }]
    this.tools = [...this.getDefaultTools(), ...(options.tools ?? [])]
    this.transforms = [
      ...(options.extract ? [extractJson(options.extract)] : []),
      ...(options.transforms ?? []),
    ]
    if (options.conversation) {
      this.resumed = this.restore(options.conversation)
    }
  }

  /**
   * Puts a saved conversation back, each tool call followed by its result.
   * @returns Whether anything was said in it
   */
  private restore(saved: MicdropConversation): boolean {
    const results = new Map<string, MicdropConversationToolResult>()
    for (const item of saved) {
      if (item.role === 'tool_result') results.set(item.toolCallId, item)
    }
    const start = saved.findIndex((item) => item.role !== 'system')
    let isResumed = false
    for (const item of start === -1 ? [] : saved.slice(start)) {
      if (item.role === 'tool_result') continue
      if (item.role === 'tool_call') {
        this.conversation.push(item)
        // Most models refuse a tool call without its result right after it
        this.conversation.push(
          results.get(item.toolCallId) ?? this.resumeToolCall(item)
        )
        continue
      }
      if (item.content.trim() === '') continue
      this.conversation.push(item)
      if (item.role !== 'system') isResumed = true
    }
    if (isResumed) {
      this.logger.debug('Conversation resumed', {
        messages: this.conversation.length - 1,
      })
    }
    return isResumed
  }

  /**
   * Gives a result to a tool call that never returned. An idempotent tool
   * runs again with the same id, once the agent is fully constructed, and its
   * result replaces the error.
   */
  private resumeToolCall(
    toolCall: MicdropConversationToolCall
  ): MicdropConversationToolResult {
    const result: MicdropConversationToolResult = {
      role: 'tool_result',
      toolCallId: toolCall.toolCallId,
      toolName: toolCall.toolName,
      output: JSON.stringify({
        error:
          'The call stopped before the tool returned, its outcome is unknown',
      }),
    }
    queueMicrotask(async () => {
      const tool = this.getTool(toolCall.toolName)
      if (!tool?.idempotent || !tool.execute) return
      this.logger.info('Running a tool again', { tool: toolCall.toolName })
      let output: unknown
      try {
        output = await tool.execute(
          JSON.parse(toolCall.parameters),
          this as unknown as Agent,
          this.toolContext(toolCall)
        )
      } catch (error: any) {
        this.logger.error('Tool failed', { tool: toolCall.toolName, error })
        output = { error: error?.message ?? String(error) }
      }
      if (this.callController.signal.aborted) return
      result.output = JSON.stringify(output ?? null)
      this.emitAgentEvent('Message', result)
    })
    return result
  }

  private toolContext(toolCall: MicdropConversationToolCall): ToolContext {
    return {
      toolCallId: toolCall.toolCallId,
      signal: this.callController.signal,
    }
  }

  /**
   * Writes the answer to the stream, and records it in the conversation.
   *
   * The signal is aborted when the answer is cancelled or replaced by the next
   * one. From then on nothing may be written nor recorded: hand it to the
   * request, and check it before a retry and before adding a message.
   */
  protected abstract generateAnswer(
    stream: PassThrough,
    signal: AbortSignal
  ): Promise<void>

  /**
   * Whether the agent carries on with a saved conversation, given with the
   * `conversation` option, in which something was said
   */
  get isResumed(): boolean {
    return this.resumed
  }

  /** Whether an answer is being generated */
  get isAnswering(): boolean {
    return !!this.answerController
  }

  /** @deprecated Read `isAnswering` instead */
  protected get answering(): boolean {
    return this.isAnswering
  }

  /** @deprecated The answer is over once its stream ends or it is cancelled */
  protected set answering(_value: boolean) {}

  /**
   * Stops the answer being generated, by aborting its signal.
   *
   * An agent overriding it to stop more than the signal does calls
   * `super.cancel()`.
   */
  cancel() {
    this.answerCount++
    if (!this.answerController) return
    this.logger.debug('Answer cancelled')
    this.answerController.abort()
    this.answerController = undefined
  }

  answer(): Readable {
    this.logger.debug('Answering')
    this.answerCount++
    // One answer at a time: the previous one is no longer wanted
    this.answerController?.abort()
    const controller = new AbortController()
    this.answerController = controller
    const { signal } = controller

    // What the agent writes goes through `writer`, what the pipeline reads is
    // `stream`. The answer ends the moment it is cancelled, even when the
    // model or a tool never returns, so nothing downstream waits on it, and
    // what a late generation still writes is dropped.
    const stream = new PassThrough()
    const writer = new PassThrough()
    let hasWritten = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const end = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      if (!stream.writableEnded) stream.end()
    }
    writer.on('data', (chunk) => {
      if (signal.aborted || stream.writableEnded) return
      if (!hasWritten) {
        hasWritten = true
        clearTimeout(timer)
      }
      stream.write(chunk)
    })
    writer.on('end', end)
    // A write after the end of an abandoned answer is not worth a crash
    writer.on('error', () => {})
    signal.addEventListener('abort', end)

    const { answerTimeout } = this.options
    if (answerTimeout) {
      timer = setTimeout(() => {
        if (hasWritten || signal.aborted) return
        this.logger.warn('No answer in time, giving up', {
          timeoutMs: answerTimeout,
        })
        if (this.answerController === controller) {
          this.answerController = undefined
        }
        // Failed first, so a FallbackAgent knows why the stream ends
        this.emitAgentEvent('Failed')
        controller.abort()
      }, answerTimeout)
    }

    Promise.resolve()
      // Call hook onBeforeAnswer
      .then(() =>
        this.options.onBeforeAnswer?.bind(this as unknown as Agent)(writer)
      )
      // Generate answer (if not skipped or given)
      .then((result) => {
        if (signal.aborted) return
        if (typeof result === 'string') {
          writer.write(result)
          this.addAssistantMessage(result)
          return
        }
        if (result) return
        return this.generateAnswer(writer, signal)
      })
      .catch((error) => {
        if (!signal.aborted) this.logger.error('Answer failed', { error })
      })
      // End stream
      .finally(() => {
        // Handed over before the end of the stream, so the pipeline knows the
        // empty answer is not a skipped one
        this.emitPendingHandoff(signal)
        if (!writer.writableEnded) writer.end()
        if (this.answerController === controller) {
          this.answerController = undefined
        }
      })

    return stream
  }

  /**
   * Hands the call over to another agent, which carries on with the
   * conversation and answers right away.
   *
   * Asked during an answer, from a tool for instance, the handoff waits for
   * the answer to be over, so everything this agent said and did goes along.
   * A cancelled answer still hands over, but the next agent waits for the
   * user to finish speaking.
   */
  handoff(to: Agent<any, any>, options: HandoffOptions = {}) {
    if (to === this) {
      throw new Error('An agent cannot hand the call over to itself')
    }
    const handoff: MicdropHandoff = { ...options, to }
    if (this.isAnswering) {
      this.logger.debug('Handoff after the answer', { to: to.constructor.name })
      this.pendingHandoff = handoff
      return
    }
    this.logger.debug('Handoff', { to: to.constructor.name })
    this.emitAgentEvent('Handoff', handoff)
  }

  addUserMessage(text: string, metadata?: MicdropAnswerMetadata) {
    this.addMessage('user', text, metadata)
  }

  addAssistantMessage(text: string, metadata?: MicdropAnswerMetadata) {
    this.addMessage('assistant', text, metadata)
  }

  addTool<Schema extends z.ZodObject>(tool: Tool<Schema>) {
    this.tools.push(tool)
  }

  removeTool(name: string) {
    const index = this.tools.findIndex((tool) => tool.name === name)
    if (index !== -1) {
      this.tools.splice(index, 1)
    }
  }

  getTool(name: string): Tool | undefined {
    return this.tools.find((tool) => tool.name === name)
  }

  addMessage(
    role: 'user' | 'assistant' | 'system',
    text: string,
    metadata?: MicdropAnswerMetadata
  ) {
    // A turn can carry no text at all, typically when the LLM answered with a
    // tool call only. Keeping it would send an empty message back to the LLM on
    // the next turn, and emit a Message event that consumers store as an empty
    // exchange in their transcripts.
    if (text.trim() === '') {
      this.logger.debug('Empty message skipped', { role })
      return
    }

    this.logger.debug('Message added', { role, text })
    const message: MicdropConversationMessage = {
      role,
      content: text,
      metadata,
    }
    this.conversation.push(message)
    this.emitAgentEvent('Message', message)
  }

  addToolMessage(
    message: MicdropConversationToolCall | MicdropConversationToolResult
  ) {
    this.logger.debug('Tool message added', { role: message.role })
    this.conversation.push(message)
    this.emitAgentEvent('Message', message)
  }

  /**
   * Ends the call. A client hears of it and stops when it sees fit, a phone
   * line hangs up once the goodbye has been played.
   */
  endCall() {
    this.logger.info('Ending the call')
    this.emitAgentEvent('EndCall')
  }

  /**
   * Drops the last user message, from the conversation and from the client,
   * when it carried nothing worth an answer
   */
  cancelLastUserMessage() {
    this.logger.debug('Last user message cancelled')
    const lastMessageIndex = this.conversation.findLastIndex(
      (message) => message.role === 'user'
    )
    if (lastMessageIndex !== -1) {
      this.conversation.splice(lastMessageIndex, 1)
    }
    this.emitAgentEvent('CancelLastUserMessage')
  }

  /**
   * Reports what a request to the model consumed, for the metrics of the
   * turn. Call it once per request, with what the provider returned: an
   * answer that takes several requests, to run tools, reports each one.
   */
  protected reportUsage(usage: MicdropLlmUsage) {
    this.emitAgentEvent('Usage', usage)
  }

  /**
   * Runs an action on the call once the answer under way has been written,
   * spoken and played, so it comes after the words that announce it. A tool
   * uses it to transfer the call, press keys or leave a voicemail.
   *
   * The server of the call runs it, and hands itself to the action. An agent
   * that runs without a server has no call to act on, and drops it.
   */
  afterAnswer(action: AfterAnswerAction) {
    const emitter = this as unknown as EventEmitter<AgentEvents>
    if (emitter.listenerCount('AfterAnswer') === 0) {
      this.logger.error(
        'afterAnswer() needs the agent to run in a MicdropServer, the action is dropped'
      )
      return
    }
    this.logger.debug('Action queued after the answer')
    this.emitAgentEvent('AfterAnswer', action)
  }

  /** Hands the turn back to the user without answering */
  skipAnswer() {
    this.logger.debug('Answer skipped')
    this.emitAgentEvent('SkipAnswer')
  }

  /** The tools of the deprecated `auto*` options */
  protected getDefaultTools() {
    const { autoEndCall, autoSemanticTurn, autoIgnoreUserNoise } = this.options
    if (autoEndCall !== undefined) {
      deprecate('autoEndCall', 'add endCallTool() to `tools`')
    }
    if (autoSemanticTurn !== undefined) {
      deprecate('autoSemanticTurn', 'add semanticTurnTool() to `tools`')
    }
    if (autoIgnoreUserNoise !== undefined) {
      deprecate('autoIgnoreUserNoise', 'add ignoreNoiseTool() to `tools`')
    }
    const description = (option: boolean | string) =>
      typeof option === 'string' ? option : undefined
    const tools: Tool[] = []
    if (autoEndCall) {
      tools.push(endCallTool({ description: description(autoEndCall) }))
    }
    if (autoSemanticTurn) {
      tools.push(
        semanticTurnTool({ description: description(autoSemanticTurn) })
      )
    }
    if (autoIgnoreUserNoise) {
      tools.push(
        ignoreNoiseTool({ description: description(autoIgnoreUserNoise) })
      )
    }
    return tools
  }

  /**
   * Runs a tool the model called, and records the call and its result in the
   * conversation.
   *
   * The call always gets a result right after it, which the next request of
   * most models requires: an error when the tool throws or gets invalid
   * parameters, and when it outlasts its `timeout` or the answer is cancelled
   * before it returns. A tool still running in those last two cases goes on,
   * and what it returns then replaces the error, so the model knows the
   * outcome on the next turn.
   */
  protected async executeTool(toolCall: MicdropConversationToolCall) {
    // The answer under way, whose cancel stops waiting for the tool
    const signal = this.answerController?.signal
    const recordResult = (output: unknown) => {
      const result: MicdropConversationToolResult = {
        role: 'tool_result',
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        output: JSON.stringify(output ?? null),
      }
      this.addToolMessage(result)
      return result
    }

    const tool = this.getTool(toolCall.toolName)
    if (!tool) {
      const error = `Tool not found "${toolCall.toolName}"`
      this.logger.warn('Unknown tool', { tool: toolCall.toolName })
      return { output: { error } }
    }

    this.logger.debug('Running tool', { tool: toolCall.toolName })

    // Save tool call in conversation
    this.addToolMessage(toolCall)

    let parameters: any
    try {
      parameters = JSON.parse(toolCall.parameters)
    } catch (error: any) {
      const output = { error: `Invalid parameters: ${error.message}` }
      recordResult(output)
      return { output }
    }

    const execution = Promise.resolve().then(
      () => tool.execute?.(parameters, this, this.toolContext(toolCall)) ?? {}
    )
    const emitOutput = (output: unknown) => {
      if (!tool.emitOutput) return
      this.emitAgentEvent('ToolCall', {
        name: toolCall.toolName,
        parameters,
        output,
      })
    }

    try {
      const output = await raceTool(execution, tool, signal)
      recordResult(output)
      emitOutput(output)
      return {
        output,
        skipAnswer: tool.skipAnswer,
      }
    } catch (error: any) {
      const isLate = error instanceof ToolLateError
      if (isLate) {
        this.logger.warn('Tool too slow', { tool: toolCall.toolName })
      } else {
        this.logger.error('Tool failed', { tool: toolCall.toolName, error })
      }
      const output = { error: error?.message ?? String(error) }
      const result = recordResult(output)
      if (isLate) {
        // The result it returns later takes the place of the error
        execution.then(
          (lateOutput) => {
            this.logger.debug('Tool returned late', { tool: toolCall.toolName })
            result.output = JSON.stringify(lateOutput ?? null)
            emitOutput(lateOutput)
          },
          (lateError) => {
            result.output = JSON.stringify({
              error: lateError?.message ?? String(lateError),
            })
          }
        )
      }
      return { output }
    }
  }

  /**
   * Writes the answer to the stream as it is generated, through the speech of
   * the transforms. Called once per answer, with every piece of its text.
   *
   * What the transforms keep out of the speech, a JSON value to extract for
   * instance, is cut from the message once the answer is complete, by
   * `extract()`.
   */
  protected answerWriter(stream: Writable): (text: string) => void {
    const filters = this.transforms.flatMap((transform) =>
      transform.speech ? [transform.speech()] : []
    )
    return (text) => {
      for (const filter of filters) {
        if (!text) return
        text = filter(text)
      }
      if (text) stream.write(text)
    }
  }

  /**
   * Runs the transforms on a complete answer, before it goes in the
   * conversation
   * @returns The message to record, and the metadata the transforms added
   */
  public extract(message: string): {
    message: string
    metadata?: MicdropAnswerMetadata
  } {
    let metadata: MicdropAnswerMetadata | undefined
    for (const transform of this.transforms) {
      if (!transform.message) continue
      const result = transform.message(message, { logger: this.logger })
      message = result.message
      if (result.metadata) metadata = { ...metadata, ...result.metadata }
    }
    return { message, metadata }
  }

  private emitPendingHandoff(signal: AbortSignal) {
    const handoff = this.pendingHandoff
    if (!handoff) return
    this.pendingHandoff = undefined
    this.logger.debug('Handoff', { to: handoff.to.constructor.name })
    this.emitAgentEvent(
      'Handoff',
      signal.aborted ? { ...handoff, answer: false } : handoff
    )
  }

  /**
   * Emits one of the events every agent has.
   *
   * A subclass can add events of its own, and TypeScript then no longer knows
   * the shared ones are among them.
   */
  protected emitAgentEvent<Name extends keyof AgentEvents>(
    event: Name,
    ...args: AgentEvents[Name]
  ) {
    const emitter = this as unknown as EventEmitter<AgentEvents>
    emitter.emit(event, ...(args as any))
  }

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
    this.cancel()
    this.callController.abort()
  }
}

/**
 * The tool has not returned yet, and the answer stopped waiting for it: past
 * its timeout, or because the answer was cancelled
 */
class ToolLateError extends Error {}

/**
 * Waits for a tool, no longer than its timeout nor past the cancel of the
 * answer that called it
 */
function raceTool<T>(
  execution: Promise<T>,
  tool: Tool,
  signal: AbortSignal | undefined
): Promise<T> {
  if (!tool.timeout && !signal) return execution
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onAbort = () =>
      settle(() =>
        reject(
          new ToolLateError(
            'The answer was interrupted before the tool returned, its result is not known yet'
          )
        )
      )
    const settle = (finish: () => void) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      finish()
    }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort)
    if (tool.timeout) {
      timer = setTimeout(
        () =>
          settle(() =>
            reject(
              new ToolLateError(
                `The tool took longer than ${tool.timeout} ms, its result is not known yet`
              )
            )
          ),
        tool.timeout
      )
    }
    execution.then(
      (output) => settle(() => resolve(output)),
      (error) => settle(() => reject(error))
    )
  })
}
