import type { z } from 'zod'
import type { Agent } from './Agent'

export interface Tool<Schema extends z.ZodObject = z.ZodObject> {
  name: string
  description: string
  inputSchema?: Schema
  // The executing agent is passed as context so tools stay portable (no binding
  // to a specific agent instance), which lets them be shared between agents.
  execute?: (
    input: z.infer<Schema>,
    agent: Agent,
    context: ToolContext
  ) => any | Promise<any>
  skipAnswer?: boolean
  emitOutput?: boolean
  /**
   * How long the tool may run, in milliseconds. No limit by default. Past it
   * the model gets an error as the result of the call, and can tell the user
   * instead of going quiet.
   */
  timeout?: number
  /**
   * Running the tool twice with the same `toolCallId` has the effect of
   * running it once, by handing the id to the service it calls as an
   * idempotency key or a workflow id.
   *
   * When a conversation is resumed with a call of the tool that never
   * returned, because the process stopped, the tool runs again with the same
   * id, and its result goes in the conversation. Any other tool gets an
   * error saying its outcome is unknown.
   */
  idempotent?: boolean
}

/** What a tool knows of the call it is running in */
export interface ToolContext {
  /**
   * Id of this call of the tool, given by the model. It stays the same when a
   * resumed conversation runs an `idempotent` tool again.
   */
  toolCallId: string
  /** Aborted when the call ends, so the tool can stop what it no longer needs */
  signal: AbortSignal
}

export const AUTO_END_CALL_TOOL_NAME = 'end_call'
export const AUTO_END_CALL_PROMPT =
  'Call this tool only if user asks to end the call'

export const AUTO_SEMANTIC_TURN_TOOL_NAME = 'semantic_turn'
export const AUTO_SEMANTIC_TURN_PROMPT =
  'Call this tool only if last user message is obviously an incomplete sentence that you need to wait for the end before answering'

export const AUTO_IGNORE_USER_NOISE_TOOL_NAME = 'ignore_user_noise'
export const AUTO_IGNORE_USER_NOISE_PROMPT =
  'Call this tool only if last user message is just an interjection or a sound that expresses emotion, hesitation, or reaction (ex: "Uh", "Ahem", "Hmm", "Ah") but doesn\'t carry any clear meaning like agreeing, refusing, or commanding'

export interface BuiltInToolOptions {
  /**
   * Tells the model when to call the tool, in place of the default wording.
   * The wording is what decides how readily the model calls it.
   */
  description?: string
}

/** Lets the model hang up when the user wants to end the call */
export function endCallTool(options: BuiltInToolOptions = {}): Tool {
  return {
    name: AUTO_END_CALL_TOOL_NAME,
    description: options.description ?? AUTO_END_CALL_PROMPT,
    execute: (_input, agent) => agent.endCall(),
  }
}

/**
 * Lets the model wait for the rest of a sentence it reads as unfinished,
 * instead of answering it
 */
export function semanticTurnTool(options: BuiltInToolOptions = {}): Tool {
  return {
    name: AUTO_SEMANTIC_TURN_TOOL_NAME,
    description: options.description ?? AUTO_SEMANTIC_TURN_PROMPT,
    skipAnswer: true,
    execute: (_input, agent) => agent.skipAnswer(),
  }
}

/**
 * Lets the model drop a user message that carries no meaning, an "Uh" or a
 * "Hmm", and stay quiet
 */
export function ignoreNoiseTool(options: BuiltInToolOptions = {}): Tool {
  return {
    name: AUTO_IGNORE_USER_NOISE_TOOL_NAME,
    description: options.description ?? AUTO_IGNORE_USER_NOISE_PROMPT,
    skipAnswer: true,
    execute: (_input, agent) => agent.cancelLastUserMessage(),
  }
}
