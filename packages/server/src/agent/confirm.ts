import type { z } from 'zod'
import type { MicdropConversation } from '../types'
import type { Tool } from './tools'

export interface ConfirmToolOptions {
  /**
   * What the model reads when the tool waits for the user to agree. The
   * default asks it to tell the user what it is about to do.
   */
  message?: string
}

const DEFAULT_CONFIRM_MESSAGE =
  'Not done yet. Tell the user what you are about to do and ask them to confirm. Once they agree, call this tool again with the same arguments.'

/**
 * Has the user agree before the tool runs.
 *
 * The first call runs nothing: the model reads that it has to ask the user.
 * The same call, with the same arguments, runs once the user has spoken
 * since, and the model judged the answer a yes. Nothing is kept outside the
 * conversation, so the tool can be shared between calls and agents.
 *
 * ```ts
 * tools: [confirmTool(cancelOrderTool)]
 * ```
 */
export function confirmTool<Schema extends z.ZodObject>(
  tool: Tool<Schema>,
  options: ConfirmToolOptions = {}
): Tool<Schema> {
  const message = options.message ?? DEFAULT_CONFIRM_MESSAGE
  return {
    ...tool,
    description: `${tool.description}\nRequires the confirmation of the user.`,
    // The model speaks to ask, and to report once the tool ran
    skipAnswer: undefined,
    async execute(input, agent, context) {
      if (!isConfirmed(agent.conversation, tool.name, input)) {
        return { confirmationRequired: true, message }
      }
      return tool.execute ? tool.execute(input, agent, context) : {}
    },
  }
}

/**
 * Whether the same call already asked for a confirmation, and the user spoke
 * after it. The call being run is the last tool call of the conversation.
 */
function isConfirmed(
  conversation: MicdropConversation,
  toolName: string,
  input: unknown
): boolean {
  const current = conversation.findLastIndex(
    (item) => item.role === 'tool_call' && item.toolName === toolName
  )
  const parameters = canonical(input)
  let userSpoke = false
  for (let index = current - 1; index >= 0; index--) {
    const item = conversation[index]
    if (item.role === 'user') userSpoke = true
    if (item.role !== 'tool_result' || item.toolName !== toolName) continue
    // The last run of the tool went through: a new one asks again
    if (!asksConfirmation(item.output)) return false
    const call = conversation.find(
      (other) =>
        other.role === 'tool_call' && other.toolCallId === item.toolCallId
    )
    if (!call || call.role !== 'tool_call') continue
    if (canonical(safeParse(call.parameters)) !== parameters) return false
    return userSpoke
  }
  return false
}

function asksConfirmation(output: string): boolean {
  return safeParse(output)?.confirmationRequired === true
}

function safeParse(json: string): any {
  try {
    return JSON.parse(json)
  } catch {
    return undefined
  }
}

/** JSON with sorted keys, so the same arguments compare equal */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => a.localeCompare(b))
        )
      : item
  )
}
