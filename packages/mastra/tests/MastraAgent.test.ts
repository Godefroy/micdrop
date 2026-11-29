import { Agent as MastraCoreAgent } from '@mastra/core/agent'
import { createTool } from '@mastra/core/tools'
import { endCallTool } from '@micdrop/server'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { z } from 'zod'
import { MastraAgent } from '../src/index'

type Part = Record<string, unknown>

/**
 * A language model that plays one scripted step per request, and records
 * the prompts it was given
 */
function scriptedModel(steps: Part[][]) {
  const prompts: any[] = []
  const model = {
    specificationVersion: 'v2' as const,
    provider: 'test',
    modelId: 'scripted',
    supportedUrls: {},
    async doGenerate(): Promise<any> {
      throw new Error('Not used')
    },
    async doStream(options: any): Promise<any> {
      prompts.push(options)
      const parts = steps.shift() ?? text('')
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] })
            for (const part of parts) controller.enqueue(part)
            controller.close()
          },
        }),
      }
    },
  }
  return { model, prompts }
}

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }

function text(content: string): Part[] {
  return [
    { type: 'text-start', id: 't' },
    ...content.split(' ').map((word, index) => ({
      type: 'text-delta',
      id: 't',
      delta: index === 0 ? word : ` ${word}`,
    })),
    { type: 'text-end', id: 't' },
    { type: 'finish', finishReason: 'stop', usage },
  ]
}

function toolCall(toolName: string, input: object): Part[] {
  return [
    {
      type: 'tool-call',
      toolCallId: `call_${toolName}`,
      toolName,
      input: JSON.stringify(input),
    },
    { type: 'finish', finishReason: 'tool-calls', usage },
  ]
}

function read(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve) => {
    let content = ''
    stream.on('data', (chunk) => (content += chunk.toString()))
    stream.on('end', () => resolve(content))
  })
}

describe('MastraAgent', () => {
  it('streams the answer and records it', async () => {
    const { model, prompts } = scriptedModel([text('Hello there')])
    const mastra = new MastraCoreAgent({
      id: 'support',
      name: 'Support',
      instructions: 'You help',
      model,
    })
    const agent = new MastraAgent({ agent: mastra })
    agent.addUserMessage('Hi')

    assert.equal(await read(agent.answer()), 'Hello there')
    assert.deepEqual(agent.conversation, [
      { role: 'user', content: 'Hi', metadata: undefined },
      { role: 'assistant', content: 'Hello there', metadata: undefined },
    ])
    const system = JSON.stringify(prompts[0].prompt)
    assert.match(system, /You help/)
  })

  it('records the tools the Mastra agent runs', async () => {
    const { model } = scriptedModel([
      toolCall('get_order', { id: '12' }),
      text('It shipped'),
    ])
    const mastra = new MastraCoreAgent({
      id: 'support',
      name: 'Support',
      instructions: 'You help',
      model,
      tools: {
        get_order: createTool({
          id: 'get_order',
          description: 'Reads an order',
          inputSchema: z.object({ id: z.string() }),
          execute: async ({ id }) => ({ id, status: 'shipped' }),
        }),
      },
    })
    const agent = new MastraAgent({ agent: mastra })
    agent.addUserMessage('Where is order 12?')

    assert.equal(await read(agent.answer()), 'It shipped')
    assert.deepEqual(
      agent.conversation.map((item) => item.role),
      ['user', 'tool_call', 'tool_result', 'assistant']
    )
    assert.deepEqual(JSON.parse((agent.conversation[2] as any).output), {
      id: '12',
      status: 'shipped',
    })
  })

  it('gives the model the tools of the call, and runs them', async () => {
    const { model, prompts } = scriptedModel([
      toolCall('end_call', {}),
      text('Goodbye'),
    ])
    const mastra = new MastraCoreAgent({
      id: 'support',
      name: 'Support',
      instructions: 'You help',
      model,
    })
    const agent = new MastraAgent({
      agent: mastra,
      systemPrompt: 'The caller is Ada',
      tools: [endCallTool()],
    })
    let ended = false
    agent.on('EndCall', () => (ended = true))
    agent.addUserMessage('Bye')

    assert.equal(await read(agent.answer()), 'Goodbye')
    assert.equal(ended, true)
    assert.deepEqual(
      agent.conversation.map((item) => item.role),
      ['system', 'user', 'tool_call', 'tool_result', 'assistant']
    )
    const prompt = JSON.stringify(prompts[0].prompt)
    assert.match(prompt, /The caller is Ada/)
    assert.ok(prompts[0].tools.some((tool: any) => tool.name === 'end_call'))
  })

  it('sends only what the memory does not hold yet', async () => {
    const { model, prompts } = scriptedModel([text('One'), text('Two')])
    const mastra = new MastraCoreAgent({
      id: 'support',
      name: 'Support',
      instructions: 'You help',
      model,
    })
    const agent = new MastraAgent({
      agent: mastra,
      memory: { thread: 'call-1', resource: 'user-1' },
    })
    // Without a memory configured on the agent, Mastra keeps nothing: the
    // test only checks what is sent
    agent.addUserMessage('First')
    await read(agent.answer()).catch(() => {})
    agent.addUserMessage('Second')
    await read(agent.answer()).catch(() => {})
    const users = (prompt: any[]) =>
      prompt
        .filter((message) => message.role === 'user')
        .map((message) =>
          message.content.map((part: any) => part.text).join('')
        )
    assert.deepEqual(users(prompts[0].prompt), ['First'])
    assert.deepEqual(users(prompts[1].prompt), ['Second'])
  })

  it('stops writing when the answer is cancelled', async () => {
    const { model } = scriptedModel([text('A long answer that goes on')])
    const mastra = new MastraCoreAgent({
      id: 'support',
      name: 'Support',
      instructions: 'You help',
      model,
    })
    const agent = new MastraAgent({ agent: mastra })
    agent.addUserMessage('Hi')
    const stream = agent.answer()
    agent.cancel()
    await read(stream)
    assert.equal(agent.conversation.length, 1)
  })
})

describe('MastraAgent with a handoff', () => {
  it('stops after a tool that skips the answer', async () => {
    const { model, prompts } = scriptedModel([
      [
        { type: 'text-start', id: 't' },
        { type: 'text-delta', id: 't', delta: 'Transferring you.' },
        { type: 'text-end', id: 't' },
        ...toolCall('skip', {}),
      ],
      text('Never heard'),
    ])
    const mastra = new MastraCoreAgent({
      id: 'support',
      name: 'Support',
      instructions: 'You help',
      model,
    })
    const agent = new MastraAgent({
      agent: mastra,
      tools: [{ name: 'skip', description: 'Skips', skipAnswer: true }],
    })
    agent.addUserMessage('Billing please')
    assert.equal(await read(agent.answer()), 'Transferring you.')
    assert.equal(prompts.length, 1)
    assert.equal(
      (agent.conversation.at(-1) as any).content,
      'Transferring you.'
    )
  })
})
