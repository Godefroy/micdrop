import type {
  Agent,
  MicdropConversationItem,
  MicdropTurnMetrics,
} from '@micdrop/server'

/** A tool the agent called, with what it returned */
export interface ToolCallRecord {
  /** Id of the call, as the agent gave it */
  id: string
  /** Name of the tool */
  name: string
  /** Parameters the model gave, parsed */
  parameters: any
  /** What the tool returned, parsed, or an `{ error }` when it failed */
  output: any
  /** Whether the call got no result yet */
  pending: boolean
}

/** An agent that handed the call over to another one */
export interface HandoffRecord {
  from: Agent<any, any>
  to: Agent<any, any>
  /**
   * The tool that asked for it, `transfer_to_<name>` with `handoffTool()`,
   * when a tool did
   */
  tool?: string
}

/**
 * What can be asserted on: a turn, a whole simulated call, or the result of
 * a simulated conversation
 */
export interface ConversationRecord {
  /** Items of the conversation it covers, in order, system prompts aside */
  readonly messages: MicdropConversationItem[]
  /** Tools called, in order */
  readonly toolCalls: ToolCallRecord[]
  /** Handoffs, in order */
  readonly handoffs: HandoffRecord[]
  /** Answers written, in order */
  readonly assistantMessages: string[]
  /** Whether the agent ended the call */
  readonly endedCall: boolean
  /** What was said and done, one line per item, for error messages */
  readonly transcript: string
}

/**
 * One turn of a simulated call: the user speaks, then everything the agent
 * says and does until the call settles, or until the user speaks again.
 */
export class TurnRecord implements ConversationRecord {
  /** Items added to the conversation during the turn, in order */
  readonly messages: MicdropConversationItem[] = []
  readonly handoffs: HandoffRecord[] = []
  /** When the turn started, in ms since the epoch */
  readonly startedAt = Date.now()
  /** When the call settled, once it did */
  settledAt?: number
  endedCall = false
  /**
   * The agent dropped the user message, as `ignoreNoiseTool()` does with a
   * noise that carries no meaning
   */
  cancelled = false
  /** The user spoke again before the answer was over */
  interrupted = false
  /**
   * Latency and usage of the turn, once the server reported them: when the
   * answer has been heard, when the next turn starts, or when the call ends.
   * `call.waitForMetrics(turn)` waits for them.
   */
  metrics?: MicdropTurnMetrics

  constructor(
    /** Rank of the turn: 0 for the opening of the call, then 1, 2… */
    readonly index: number,
    /** What the user said, as text, when the test gave it */
    readonly user?: string
  ) {}

  /** What the user said, as the server heard it */
  get userMessages(): string[] {
    return this.messages.flatMap((message) =>
      message.role === 'user' ? [message.content] : []
    )
  }

  get assistantMessages(): string[] {
    return this.messages.flatMap((message) =>
      message.role === 'assistant' ? [message.content] : []
    )
  }

  /** The answers of the turn joined, or undefined when nothing was said */
  get answer(): string | undefined {
    const messages = this.assistantMessages
    return messages.length > 0 ? messages.join(' ') : undefined
  }

  /** Nothing was said back to the user during the turn */
  get skipped(): boolean {
    return this.assistantMessages.length === 0
  }

  get toolCalls(): ToolCallRecord[] {
    return toolCalls(this.messages)
  }

  get transcript(): string {
    return formatTranscript(this.messages)
  }
}

/** Pairs each tool call with its result */
export function toolCalls(
  messages: MicdropConversationItem[]
): ToolCallRecord[] {
  const records: ToolCallRecord[] = []
  for (const message of messages) {
    if (message.role !== 'tool_call') continue
    const result = messages.find(
      (item) =>
        item.role === 'tool_result' && item.toolCallId === message.toolCallId
    )
    records.push({
      id: message.toolCallId,
      name: message.toolName,
      parameters: parseJson(message.parameters),
      output:
        result?.role === 'tool_result' ? parseJson(result.output) : undefined,
      pending: !result,
    })
  }
  return records
}

/**
 * Writes a conversation one line per item, the way the errors of the
 * assertions show it
 */
export function formatTranscript(messages: MicdropConversationItem[]): string {
  return messages
    .flatMap((message) => {
      switch (message.role) {
        case 'system':
          return []
        case 'user':
          return [`User: ${message.content}`]
        case 'assistant':
          return [`Assistant: ${message.content}`]
        case 'tool_call':
          return [`Tool call: ${message.toolName}(${message.parameters})`]
        case 'tool_result':
          return [`Tool result: ${message.toolName} → ${message.output}`]
      }
    })
    .join('\n')
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
