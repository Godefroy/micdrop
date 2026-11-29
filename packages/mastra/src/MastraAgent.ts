import type {
  AgentExecutionOptionsBase,
  Agent as MastraCoreAgent,
} from '@mastra/core/agent'
import { createTool } from '@mastra/core/tools'
import {
  Agent,
  AgentOptions,
  MicdropConversation,
  MicdropConversationItem,
} from '@micdrop/server'
import { PassThrough } from 'stream'
import { z } from 'zod'

type StreamOptions = AgentExecutionOptionsBase<unknown>

export interface MastraAgentOptions extends Omit<AgentOptions, 'systemPrompt'> {
  /** The Mastra agent answering, with its instructions, model and tools */
  agent: MastraCoreAgent<any, any, any, any>

  /**
   * Added to the instructions of the Mastra agent, for this call. Optional,
   * since the Mastra agent has its own.
   */
  systemPrompt?: string

  /**
   * The thread the Mastra agent keeps the call in, when it has a memory.
   * Mastra then holds the history, and only what was said since its last
   * answer is sent to it.
   */
  memory?: { thread: string; resource: string }

  /** Any other option of `agent.stream()`, such as `maxSteps` or `modelSettings` */
  streamOptions?: Omit<
    StreamOptions,
    'abortSignal' | 'memory' | 'toolsets' | 'system'
  >
}

const DEFAULT_MAX_STEPS = 5

const FIRST_MESSAGE_PROMPT = 'The call starts now.'

/** Name of the toolset that carries the tools of the call */
const MICDROP_TOOLSET = 'micdrop'

type ModelMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string }
  | {
      role: 'assistant'
      content: Array<{
        type: 'tool-call'
        toolCallId: string
        toolName: string
        input: unknown
      }>
    }
  | {
      role: 'tool'
      content: Array<{
        type: 'tool-result'
        toolCallId: string
        toolName: string
        output: { type: 'json'; value: any }
      }>
    }

/**
 * Answers a call with a Mastra agent: its instructions, model, tools,
 * workflows and memory, streamed to the voice as it writes.
 *
 * The tools of the call, `endCallTool()` or `handoffTool()` for instance, are
 * added to the ones of the Mastra agent. The tools the Mastra agent runs on
 * its own are recorded in the conversation too.
 */
export class MastraAgent extends Agent<AgentOptions & MastraAgentOptions> {
  // The last item of the conversation the memory of the Mastra agent holds,
  // found again by reference after a handoff rebuilt the conversation
  private lastRemembered?: MicdropConversationItem

  constructor(options: MastraAgentOptions) {
    super({ ...options, systemPrompt: options.systemPrompt ?? '' })
    // No system message for an empty prompt, the Mastra agent has its own
    if (!options.systemPrompt) this.conversation = []
  }

  protected async generateAnswer(
    stream: PassThrough,
    signal: AbortSignal
  ): Promise<void> {
    const write = this.answerWriter(stream)
    const sent = this.conversation.at(-1)
    // A tool of the call ended the answer, a handoff for instance
    let skipAnswer = false
    let text = ''

    try {
      const system = this.buildSystem()
      const onIterationComplete =
        this.options.streamOptions?.onIterationComplete
      const output = await this.options.agent.stream(this.buildMessages(), {
        maxSteps: DEFAULT_MAX_STEPS,
        ...this.options.streamOptions,
        // No next step once a tool skipped the answer
        onIterationComplete: (context: any) =>
          skipAnswer ? { continue: false } : onIterationComplete?.(context),
        ...(system ? { system } : {}),
        ...(this.options.memory ? { memory: this.options.memory } : {}),
        toolsets: this.buildToolsets(() => (skipAnswer = true)),
        abortSignal: signal,
      } as StreamOptions)

      for await (const chunk of output.fullStream as AsyncIterable<any>) {
        if (signal.aborted) return
        if (skipAnswer) break
        switch (chunk.type) {
          case 'text-delta':
            text += chunk.payload.text
            write(chunk.payload.text)
            break
          case 'tool-call':
            // The tools of the call record themselves
            if (this.isMicdropTool(chunk.payload.toolName)) break
            this.addToolMessage({
              role: 'tool_call',
              toolCallId: chunk.payload.toolCallId,
              toolName: chunk.payload.toolName,
              parameters: JSON.stringify(chunk.payload.args ?? {}),
            })
            break
          case 'tool-result':
            if (this.isMicdropTool(chunk.payload.toolName)) break
            this.addToolMessage({
              role: 'tool_result',
              toolCallId: chunk.payload.toolCallId,
              toolName: chunk.payload.toolName,
              output: JSON.stringify(chunk.payload.result ?? null),
            })
            break
          case 'error':
            throw chunk.payload.error
        }
      }
      if (signal.aborted) return

      // What the user heard, before a tool skipped the rest
      const { message, metadata } = this.extract(text)
      this.addAssistantMessage(message, metadata)
      if (this.options.memory) this.lastRemembered = this.conversation.at(-1)
    } catch (error) {
      // An aborted request throws too, but that is the cancellation the base
      // asked for, not a failure to report
      if (signal.aborted) return
      console.error('[MastraAgent] Error answering:', error)
      // What reached the memory before the failure is not sent again
      if (this.options.memory) this.lastRemembered = sent
      this.emit('Failed')
    }
  }

  /** The system prompt of the call, after the instructions of the agent */
  private buildSystem(): string | undefined {
    const system = this.conversation
      .flatMap((item) => (item.role === 'system' ? item.content : []))
      .join('\n\n')
    return system || undefined
  }

  /**
   * The conversation, or with a memory what it does not hold yet: the
   * memory keeps the rest, the answers and tool calls of the agent included
   */
  private buildMessages(): ModelMessage[] {
    const remembered = this.options.memory ? this.rememberedCount() : 0
    const messages = toModelMessages(this.conversation.slice(remembered))
    // Asked for the opening line, with nothing said yet
    if (messages.length === 0 && remembered === 0) {
      messages.push({ role: 'user', content: FIRST_MESSAGE_PROMPT })
    }
    return messages
  }

  /** How many items at the start of the conversation the memory holds */
  private rememberedCount(): number {
    if (!this.lastRemembered) return 0
    return this.conversation.lastIndexOf(this.lastRemembered) + 1
  }

  /** The tools of the call, which tell when one skips the rest of the answer */
  private buildToolsets(onSkipAnswer: () => void) {
    const tools: Record<string, ReturnType<typeof createTool>> = {}
    for (const tool of this.tools) {
      tools[tool.name] = createTool({
        id: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema ?? z.object({}),
        execute: async (input: any, context: any) => {
          const result = await this.executeTool({
            role: 'tool_call',
            toolCallId:
              context?.agent?.toolCallId ?? `call_${this.conversation.length}`,
            toolName: tool.name,
            parameters: JSON.stringify(input ?? {}),
          })
          if (result.skipAnswer) onSkipAnswer()
          return result.output
        },
      }) as ReturnType<typeof createTool>
    }
    return { [MICDROP_TOOLSET]: tools }
  }

  private isMicdropTool(name: string) {
    return this.tools.some((tool) => tool.name === name)
  }
}

function toModelMessages(items: MicdropConversation): ModelMessage[] {
  return items.flatMap((item: MicdropConversationItem): ModelMessage[] => {
    switch (item.role) {
      case 'system':
        return []
      case 'user':
        return [{ role: 'user', content: item.content }]
      case 'assistant':
        return [{ role: 'assistant', content: item.content }]
      case 'tool_call':
        return [
          {
            role: 'assistant',
            content: [
              {
                type: 'tool-call',
                toolCallId: item.toolCallId,
                toolName: item.toolName,
                input: JSON.parse(item.parameters),
              },
            ],
          },
        ]
      case 'tool_result':
        return [
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: item.toolCallId,
                toolName: item.toolName,
                output: { type: 'json', value: JSON.parse(item.output) },
              },
            ],
          },
        ]
    }
  })
}
