import { EventEmitter } from 'eventemitter3'
import { PassThrough, Readable, Writable } from 'stream'
import type { z } from 'zod'
import { Logger } from '../Logger'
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
import { endCallTool, ignoreNoiseTool, semanticTurnTool, Tool } from './tools'
import { AnswerTransform, ExtractOptions, extractJson } from './transforms'

export interface AgentOptions {
  systemPrompt: string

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

  // Function called before any answer is generated
  // Return true to skip generation, or a text to answer it instead
  onBeforeAnswer?: (
    this: Agent,
    stream: Writable
  ) => void | boolean | string | Promise<void | boolean | string>
}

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
  public logger?: Logger
  public conversation: MicdropConversation
  public tools: Tool[]
  /** What reworks the answers, in order */
  public transforms: AnswerTransform[]

  // Aborted when the answer is cancelled, or replaced by the next one
  private answerController?: AbortController
  // Asked during an answer, applied once it is over
  private pendingHandoff?: MicdropHandoff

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
    this.log('Cancel')
    this.answerController.abort()
    this.answerController = undefined
  }

  answer(): Readable {
    this.log('Start answering')
    this.answerCount++
    // One answer at a time: the previous one is no longer wanted
    this.answerController?.abort()
    const controller = new AbortController()
    this.answerController = controller
    const { signal } = controller
    const stream = new PassThrough()

    Promise.resolve()
      // Call hook onBeforeAnswer
      .then(() =>
        this.options.onBeforeAnswer?.bind(this as unknown as Agent)(stream)
      )
      // Generate answer (if not skipped or given)
      .then((result) => {
        if (signal.aborted) return
        if (typeof result === 'string') {
          stream.write(result)
          this.addAssistantMessage(result)
          return
        }
        if (result) return
        return this.generateAnswer(stream, signal)
      })
      .catch((error) => {
        if (!signal.aborted) this.log('Error answering:', error)
      })
      // End stream
      .finally(() => {
        // Handed over before the end of the stream, so the pipeline knows the
        // empty answer is not a skipped one
        this.emitPendingHandoff(signal)
        if (stream.writable) {
          stream.end()
        }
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
      this.log('Handoff after the answer')
      this.pendingHandoff = handoff
      return
    }
    this.log('Handoff')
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
      this.log(`Skipping empty ${role} message`)
      return
    }

    this.log(`Adding ${role} message to conversation: ${text}`)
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
    this.log('Adding tool message:', message)
    this.conversation.push(message)
    this.emitAgentEvent('Message', message)
  }

  /**
   * Ends the call. A client hears of it and stops when it sees fit, a phone
   * line hangs up once the goodbye has been played.
   */
  endCall() {
    this.log('Ending call')
    this.emitAgentEvent('EndCall')
  }

  /**
   * Drops the last user message, from the conversation and from the client,
   * when it carried nothing worth an answer
   */
  cancelLastUserMessage() {
    this.log('Cancelling last user message')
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

  /** Hands the turn back to the user without answering */
  skipAnswer() {
    this.log('Skipping answer')
    this.emitAgentEvent('SkipAnswer')
  }

  /** The tools of the deprecated `auto*` options */
  protected getDefaultTools() {
    const { autoEndCall, autoSemanticTurn, autoIgnoreUserNoise } = this.options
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

  protected async executeTool(toolCall: MicdropConversationToolCall) {
    try {
      const tool = this.getTool(toolCall.toolName)
      if (!tool) {
        throw new Error(`Tool not found "${toolCall.toolName}"`)
      }

      this.log('Executing tool:', toolCall.toolName, toolCall.parameters)

      // Save tool call in conversation
      this.addToolMessage(toolCall)

      const parameters = JSON.parse(toolCall.parameters)
      const output = tool.execute ? await tool.execute(parameters, this) : {}

      // Save tool result in conversation
      this.addToolMessage({
        role: 'tool_result',
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        output: JSON.stringify(output ?? null),
      })

      // Emit output
      if (tool.emitOutput) {
        this.emitAgentEvent('ToolCall', {
          name: toolCall.toolName,
          parameters,
          output,
        })
      }

      return {
        output,
        skipAnswer: tool.skipAnswer,
      }
    } catch (error: any) {
      console.error('[OpenaiAgent] Error executing tool:', error)
      return {
        output: {
          error: error.message,
        },
      }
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
      const result = transform.message(message)
      message = result.message
      if (result.metadata) metadata = { ...metadata, ...result.metadata }
    }
    return { message, metadata }
  }

  private emitPendingHandoff(signal: AbortSignal) {
    const handoff = this.pendingHandoff
    if (!handoff) return
    this.pendingHandoff = undefined
    this.log('Handoff')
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

  protected log(...message: any[]) {
    this.logger?.log(...message)
  }

  destroy() {
    this.log('Destroyed')
    this.removeAllListeners()
    this.cancel()
  }
}
