import { Agent as SdkAgent, setTracingDisabled, tool } from '@openai/agents'
import {
  assistantMessage,
  functionCall,
  ScriptedModel,
} from '@openai/agents-core/testing'
import { endCallTool } from '@micdrop/server'
import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { z } from 'zod'
import { OpenaiAgentsAgent } from '../src/index'

function read(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve) => {
    let content = ''
    stream.on('data', (chunk) => (content += chunk.toString()))
    stream.on('end', () => resolve(content))
  })
}

const roles = (agent: OpenaiAgentsAgent<any>) =>
  agent.conversation.map((item) => item.role)

describe('OpenaiAgentsAgent', () => {
  before(() => setTracingDisabled(true))

  it('streams the answer and records it', async () => {
    const model = new ScriptedModel([[assistantMessage('Hello there')]])
    const agent = new OpenaiAgentsAgent({
      agent: new SdkAgent({ name: 'Support', instructions: 'You help', model }),
    })
    agent.addUserMessage('Hi')
    assert.equal(await read(agent.answer()), 'Hello there')
    assert.deepEqual(roles(agent), ['user', 'assistant'])
    assert.equal(model.calls[0].request.systemInstructions, 'You help')
  })

  it('records the tools the SDK runs and keeps its history', async () => {
    const model = new ScriptedModel([
      [functionCall('get_order', { id: '12' }, { callId: 'c1' })],
      [assistantMessage('It shipped')],
      [assistantMessage('You are welcome')],
    ])
    const getOrder = tool({
      name: 'get_order',
      description: 'Reads an order',
      parameters: z.object({ id: z.string() }),
      execute: async ({ id }) => `Order ${id} shipped`,
    })
    const agent = new OpenaiAgentsAgent({
      agent: new SdkAgent({
        name: 'Support',
        instructions: 'You help',
        model,
        tools: [getOrder],
      }),
    })
    agent.addUserMessage('Where is order 12?')
    assert.equal(await read(agent.answer()), 'It shipped')
    assert.deepEqual(roles(agent), [
      'user',
      'tool_call',
      'tool_result',
      'assistant',
    ])

    agent.addUserMessage('Thanks')
    await read(agent.answer())
    // The second run reads the whole exchange, once
    const input = model.calls[2].request.input as any[]
    const users = input.filter((item) => item.role === 'user')
    assert.equal(users.length, 2)
    assert.equal(
      input.filter((item) => item.type === 'function_call').length,
      1
    )
  })

  it('runs the tools of the call', async () => {
    const model = new ScriptedModel([
      [functionCall('end_call', {}, { callId: 'c1' })],
      [assistantMessage('Goodbye')],
    ])
    const agent = new OpenaiAgentsAgent({
      agent: new SdkAgent({ name: 'Support', instructions: 'You help', model }),
      systemPrompt: 'The caller is Ada',
      tools: [endCallTool()],
    })
    let ended = false
    agent.on('EndCall', () => (ended = true))
    agent.addUserMessage('Bye')
    assert.equal(await read(agent.answer()), 'Goodbye')
    assert.equal(ended, true)
    assert.deepEqual(roles(agent), [
      'system',
      'user',
      'tool_call',
      'tool_result',
      'assistant',
    ])
    const input = model.calls[0].request.input as any[]
    assert.deepEqual(input[0], { role: 'system', content: 'The caller is Ada' })
  })

  it('answers the next turns with the agent it handed over to', async () => {
    const billingModel = new ScriptedModel([
      [assistantMessage('Billing here')],
      [assistantMessage('Paid')],
    ])
    const billing = new SdkAgent({
      name: 'Billing',
      instructions: 'You handle invoices',
      model: billingModel,
    })
    const triageModel = new ScriptedModel([
      [functionCall('transfer_to_Billing', {}, { callId: 'h1' })],
    ])
    const triage = new SdkAgent({
      name: 'Triage',
      instructions: 'You route',
      model: triageModel,
      handoffs: [billing],
    })
    const agent = new OpenaiAgentsAgent({ agent: triage })
    agent.addUserMessage('My invoice')
    assert.equal(await read(agent.answer()), 'Billing here')
    assert.equal(agent.currentAgent, billing)
    assert.ok(roles(agent).includes('tool_call'))

    agent.addUserMessage('Is it paid?')
    assert.equal(await read(agent.answer()), 'Paid')
    assert.equal(triageModel.calls.length, 1)
  })

  it('ends the run after a tool of the call that skips the answer', async () => {
    const model = new ScriptedModel([
      [
        assistantMessage('Transferring you.'),
        functionCall('skip', {}, { callId: 'c1' }),
      ],
    ])
    const agent = new OpenaiAgentsAgent({
      agent: new SdkAgent({ name: 'Support', instructions: 'You help', model }),
      tools: [{ name: 'skip', description: 'Skips', skipAnswer: true }],
    })
    agent.addUserMessage('Billing please')
    assert.equal(await read(agent.answer()), 'Transferring you.')
    assert.equal(model.calls.length, 1)
    assert.equal(
      (agent.conversation.at(-1) as any).content,
      'Transferring you.'
    )
  })

  it('picks up a conversation rebuilt by a handoff', async () => {
    const model = new ScriptedModel([
      [assistantMessage('One')],
      [assistantMessage('Two')],
    ])
    const agent = new OpenaiAgentsAgent({
      agent: new SdkAgent({ name: 'Support', instructions: 'You help', model }),
    })
    agent.addUserMessage('First')
    await read(agent.answer())
    // Handed over and back: the same items, in a new array, and more
    agent.conversation = [
      ...agent.conversation,
      { role: 'assistant', content: 'Said by another agent' },
    ]
    agent.addUserMessage('Second')
    await read(agent.answer())
    const input = model.calls[1].request.input as any[]
    const texts = input.map((item) =>
      typeof item.content === 'string'
        ? item.content
        : item.content?.map((part: any) => part.text).join('')
    )
    assert.deepEqual(texts, ['First', 'One', 'Said by another agent', 'Second'])
  })
})
