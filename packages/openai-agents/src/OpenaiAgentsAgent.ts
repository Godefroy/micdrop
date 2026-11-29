import {
  type Agent as SdkAgent,
  type AgentInputItem,
  type RunStreamEvent,
  run,
  type StreamRunOptions,
  tool,
} from '@openai/agents'
import {
  Agent,
  AgentOptions,
  MicdropConversation,
  MicdropConversationItem,
} from '@micdrop/server'
import { PassThrough } from 'stream'
import { z } from 'zod'

export interface OpenaiAgentsAgentOptions<TContext = undefined> extends Omit<
  AgentOptions,
  'systemPrompt'
> {
  /**
   * The agent of the OpenAI Agents SDK answering first. After one of its
   * handoffs, the agent it handed over to answers the next turns.
   */
  agent: SdkAgent<TContext, any>

  /**
   * Put before the instructions of the agent, for this call. Optional, since
   * the agent has its own.
   */
  systemPrompt?: string

  /** Any other option of `run()`, such as `context` or `maxTurns` */
  runOptions?: Omit<StreamRunOptions<TContext>, 'stream' | 'signal'>
}

const FIRST_MESSAGE_PROMPT = 'The call starts now.'

/**
 * Answers a call with an agent of the OpenAI Agents SDK: its instructions,
 * model, tools, guardrails and handoffs, streamed to the voice as it writes.
 *
 * The tools of the call, `endCallTool()` for instance, are added to the ones
 * of whichever agent answers. The tools and handoffs the SDK runs on its own
 * are recorded in the conversation too.
 */
export class OpenaiAgentsAgent<TContext = undefined> extends Agent<
  AgentOptions & OpenaiAgentsAgentOptions<TContext>
> {
  /** The SDK agent answering the next turn, which a handoff changes */
  public currentAgent: SdkAgent<TContext, any>

  // What the SDK read and wrote, with what only it knows (reasoning, handoffs)
  private history: AgentInputItem[] = []
  // The last item of the conversation the history holds, found again by
  // reference after a handoff rebuilt the conversation
  private lastSynced?: MicdropConversationItem

  constructor(options: OpenaiAgentsAgentOptions<TContext>) {
    super({ ...options, systemPrompt: options.systemPrompt ?? '' })
    this.currentAgent = options.agent
    // No system message for an empty prompt, the agent has its own
    if (!options.systemPrompt) this.conversation = []
  }

  protected async generateAnswer(
    stream: PassThrough,
    signal: AbortSignal
  ): Promise<void> {
    const write = this.answerWriter(stream)
    let text = ''

    try {
      // A copy with the tools of the call, so the agent itself stays untouched
      const sdkAgent = this.currentAgent
      const runAgent = sdkAgent.clone({
        tools: [...sdkAgent.tools, ...this.buildTools()],
        toolUseBehavior: this.toolUseBehavior(sdkAgent),
      })
      const result = await run(runAgent, this.buildInput(), {
        ...this.options.runOptions,
        stream: true,
        signal,
      } as StreamRunOptions<TContext>)

      for await (const event of result as AsyncIterable<RunStreamEvent>) {
        if (signal.aborted) return
        if (
          event.type === 'raw_model_stream_event' &&
          event.data.type === 'output_text_delta'
        ) {
          text += event.data.delta
          write(event.data.delta)
        } else if (event.type === 'run_item_stream_event') {
          this.recordItem(event.item.rawItem as any)
        }
      }
      await result.completed
      if (signal.aborted) return
      if (result.error) throw result.error

      const { message, metadata } = this.extract(text)
      this.addAssistantMessage(message, metadata)

      // The next turn starts from what the SDK knows, with the agent it
      // handed over to
      this.history = withoutSystem(result.history)
      this.lastSynced = this.conversation.at(-1)
      const lastAgent = result.lastAgent
      if (lastAgent && lastAgent !== runAgent) {
        this.currentAgent = lastAgent as SdkAgent<TContext, any>
      }
    } catch (error) {
      // An aborted run throws too, but that is the cancellation the base
      // asked for, not a failure to report
      if (signal.aborted) return
      console.error('[OpenaiAgentsAgent] Error answering:', error)
      this.emit('Failed')
    }
  }

  /**
   * The history of the SDK, then what was said since it last ran, behind
   * the system prompt of the call
   */
  private buildInput(): AgentInputItem[] {
    let synced = 0
    if (this.lastSynced) {
      synced = this.conversation.lastIndexOf(this.lastSynced) + 1
      // The conversation no longer holds it: start again from the conversation
      if (synced === 0) this.history = []
    }
    const input = [
      ...this.history,
      ...toInputItems(this.conversation.slice(synced)),
    ]
    if (input.length === 0) {
      input.push({ role: 'user', content: FIRST_MESSAGE_PROMPT })
    }
    const system = this.conversation
      .flatMap((item) => (item.role === 'system' ? item.content : []))
      .join('\n\n')
    return system ? [{ role: 'system', content: system }, ...input] : input
  }

  private buildTools() {
    return this.tools.map((micdropTool) =>
      tool({
        name: micdropTool.name,
        description: micdropTool.description,
        // Not strict, so optional fields are fine, as with the other agents
        parameters: jsonSchema(micdropTool.inputSchema),
        strict: false,
        execute: async (input: any, _context, details) => {
          const result = await this.executeTool({
            role: 'tool_call',
            toolCallId:
              details?.toolCall?.callId ?? `call_${this.conversation.length}`,
            toolName: micdropTool.name,
            parameters: JSON.stringify(input ?? {}),
          })
          return result.output
        },
      })
    )
  }

  /**
   * Ends the run once a tool of the call skips the answer, a handoff for
   * instance, unless the agent says otherwise
   */
  private toolUseBehavior(sdkAgent: SdkAgent<TContext, any>) {
    const stopAtToolNames = this.tools
      .filter((micdropTool) => micdropTool.skipAnswer)
      .map((micdropTool) => micdropTool.name)
    if (stopAtToolNames.length === 0) return sdkAgent.toolUseBehavior
    if (sdkAgent.toolUseBehavior !== 'run_llm_again') {
      return sdkAgent.toolUseBehavior
    }
    return { stopAtToolNames }
  }

  /** Records the calls the SDK runs itself, the tools of the call aside */
  private recordItem(item: any) {
    if (!item || this.getTool(item.name)) return
    if (item.type === 'function_call') {
      this.addToolMessage({
        role: 'tool_call',
        toolCallId: item.callId,
        toolName: item.name,
        parameters: item.arguments ?? '{}',
      })
    } else if (item.type === 'function_call_result') {
      this.addToolMessage({
        role: 'tool_result',
        toolCallId: item.callId,
        toolName: item.name,
        output: JSON.stringify(outputText(item.output)),
      })
    }
  }
}

/**
 * The JSON schema of the input, without the `$schema` key, which would have
 * the SDK read it as a zod schema
 */
function jsonSchema(schema: z.ZodObject | undefined): any {
  const { $schema, ...json } = z.toJSONSchema(schema ?? z.object({}), {
    io: 'input',
  })
  return json
}

function withoutSystem(items: AgentInputItem[]): AgentInputItem[] {
  return items.filter((item) => (item as any).role !== 'system')
}

function outputText(output: unknown): unknown {
  if (output && typeof output === 'object' && 'text' in output) {
    return (output as { text: unknown }).text
  }
  return output
}

function toInputItems(items: MicdropConversation): AgentInputItem[] {
  return items.flatMap((item: MicdropConversationItem): AgentInputItem[] => {
    switch (item.role) {
      case 'system':
        return []
      case 'user':
        return [{ role: 'user', content: item.content }]
      case 'assistant':
        return [
          {
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: item.content }],
          },
        ]
      case 'tool_call':
        return [
          {
            type: 'function_call',
            callId: item.toolCallId,
            name: item.toolName,
            arguments: item.parameters,
          },
        ]
      case 'tool_result':
        return [
          {
            type: 'function_call_result',
            callId: item.toolCallId,
            name: item.toolName,
            status: 'completed',
            output: item.output,
          },
        ]
    }
  })
}
