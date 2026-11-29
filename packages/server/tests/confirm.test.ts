import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { z } from 'zod'
import { Agent, confirmTool, MicdropConversationToolCall } from '../src/index'

class ToolAgent extends Agent {
  constructor() {
    super({ systemPrompt: '' })
  }

  protected async generateAnswer() {}

  run(toolCall: MicdropConversationToolCall) {
    return this.executeTool(toolCall)
  }
}

describe('confirmTool', () => {
  const runs: unknown[] = []
  const tool = confirmTool({
    name: 'cancel_order',
    description: 'Cancels an order',
    inputSchema: z.object({ id: z.string() }),
    execute: (input) => {
      runs.push(input)
      return { cancelled: input.id }
    },
  })
  let callId = 0
  const call = (agent: ToolAgent, parameters: object) =>
    agent.run({
      role: 'tool_call',
      toolCallId: `call_${callId++}`,
      toolName: 'cancel_order',
      parameters: JSON.stringify(parameters),
    })

  it('runs only once the user spoke after the request', async () => {
    runs.length = 0
    const agent = new ToolAgent()
    agent.tools = [tool]
    agent.addUserMessage('Cancel order 12')

    const first = await call(agent, { id: '12' })
    assert.equal(first.output.confirmationRequired, true)
    // Called again without the user answering
    const again = await call(agent, { id: '12' })
    assert.equal(again.output.confirmationRequired, true)
    assert.deepEqual(runs, [])

    agent.addUserMessage('Yes')
    const confirmed = await call(agent, { id: '12' })
    assert.deepEqual(confirmed.output, { cancelled: '12' })
    assert.deepEqual(runs, [{ id: '12' }])

    // A new run asks again
    agent.addUserMessage('And cancel it again')
    const next = await call(agent, { id: '12' })
    assert.equal(next.output.confirmationRequired, true)
  })

  it('asks again when the arguments changed', async () => {
    runs.length = 0
    const agent = new ToolAgent()
    agent.tools = [tool]
    await call(agent, { id: '12' })
    agent.addUserMessage('No, order 13')
    const other = await call(agent, { id: '13' })
    assert.equal(other.output.confirmationRequired, true)
    assert.deepEqual(runs, [])
  })

  it('tells the model the tool needs a confirmation', () => {
    assert.match(tool.description, /confirmation of the user/)
  })
})
