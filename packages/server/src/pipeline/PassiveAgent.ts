import { Agent } from '../agent'

/**
 * Holds the conversation of a call that has no agent, and answers nothing.
 *
 * The server then talks to an agent whatever the config, and a call without
 * one keeps its conversation as bare as it was given: no system message.
 */
export class PassiveAgent extends Agent {
  constructor() {
    super({ systemPrompt: '' })
    this.conversation = []
  }

  protected async generateAnswer(): Promise<void> {}
}
