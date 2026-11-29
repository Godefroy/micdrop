import type { MicdropConversation } from '../types'
import type { Agent } from './Agent'
import type { Tool } from './tools'

export interface HandoffOptions {
  /**
   * Chooses what the next agent reads of the conversation, its system prompt
   * aside. It gets everything by default.
   */
  history?: (conversation: MicdropConversation) => MicdropConversation

  /**
   * Whether the next agent answers as soon as it takes over, true by default.
   * Off, it waits for the user to speak.
   */
  answer?: boolean
}

/** An agent handing the call over to another one */
export interface MicdropHandoff extends HandoffOptions {
  to: Agent<any, any>
}

export interface HandoffToolOptions extends HandoffOptions {
  /** Name of the agent, which names the tool `transfer_to_<name>` */
  name: string

  /**
   * The agent taking over, or a function creating it, called at each
   * handoff. A function also lets two agents hand over to each other.
   */
  to: Agent<any, any> | (() => Agent<any, any>)

  /** Tells the model when to hand over, "Transfer the call to <name>" by default */
  description?: string
}

/**
 * Lets the model hand the call over to another agent, with its own prompt,
 * tools and model, which carries on with the conversation and answers.
 *
 * ```ts
 * tools: [handoffTool({ name: 'billing', to: billingAgent })]
 * ```
 */
export function handoffTool({
  name,
  to,
  description,
  ...options
}: HandoffToolOptions): Tool {
  return {
    name: `transfer_to_${name}`,
    description: description ?? `Transfer the call to ${name}`,
    // The next agent answers, this one says nothing more
    skipAnswer: true,
    execute: (_input, agent) => {
      agent.handoff(typeof to === 'function' ? to() : to, options)
      return { transferredTo: name }
    },
  }
}

/**
 * The conversation the next agent starts from: its own system prompt, then
 * what was said, without the system prompt of the agent handing over
 */
export function handoffConversation(
  from: MicdropConversation,
  to: MicdropConversation,
  history?: HandoffOptions['history']
): MicdropConversation {
  const items = from.slice(leadingSystemMessages(from))
  return [
    ...to.slice(0, leadingSystemMessages(to)),
    ...(history ? history(items) : items),
  ]
}

function leadingSystemMessages(conversation: MicdropConversation) {
  const index = conversation.findIndex((item) => item.role !== 'system')
  return index === -1 ? conversation.length : index
}
