import { Agent, MicdropConversationToolCall } from '@micdrop/server'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { z } from 'zod'
import { McpClient, mcpTools } from '../src/index'

/** An MCP server in the same process, with a few shop tools */
async function connectShop() {
  const server = new McpServer({ name: 'shop', version: '1.0.0' })
  const cancelled: string[] = []
  server.registerTool(
    'get_order',
    {
      description: 'Reads an order',
      inputSchema: { id: z.string(), verbose: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => ({
      content: [{ type: 'text', text: `Order ${id}: shipped` }],
    })
  )
  server.registerTool(
    'cancel_order',
    {
      description: 'Cancels an order',
      inputSchema: { id: z.string() },
    },
    async ({ id }) => {
      cancelled.push(id)
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { cancelled: id },
      }
    }
  )
  server.registerTool(
    'admin.refund',
    { description: 'Refunds', inputSchema: { id: z.string() } },
    async () => ({
      content: [{ type: 'text', text: 'Not allowed' }],
      isError: true,
    })
  )
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(clientTransport)
  // The client of the SDK fits what the tools need
  const mcpClient: McpClient = client
  return { client: mcpClient, cancelled }
}

class ToolAgent extends Agent {
  constructor() {
    super({ systemPrompt: '' })
  }

  protected async generateAnswer() {}

  run(toolName: string, parameters: object) {
    const toolCall: MicdropConversationToolCall = {
      role: 'tool_call',
      toolCallId: `call_${this.conversation.length}`,
      toolName,
      parameters: JSON.stringify(parameters),
    }
    return this.executeTool(toolCall)
  }
}

describe('mcpTools', () => {
  it('lists the tools with their schemas and safe names', async () => {
    const { client } = await connectShop()
    const tools = await mcpTools(client)
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ['get_order', 'cancel_order', 'admin_refund']
    )
    const schema = tools[0].inputSchema!
    assert.equal(schema.safeParse({ id: '12' }).success, true)
    assert.equal(schema.safeParse({}).success, false)
    assert.equal(tools[0].description, 'Reads an order')
  })

  it('filters and prefixes the tools', async () => {
    const { client } = await connectShop()
    const included = await mcpTools(client, {
      include: ['get_order', 'cancel_order'],
      exclude: (tool) => tool.name === 'cancel_order',
      prefix: 'shop_',
    })
    assert.deepEqual(
      included.map((tool) => tool.name),
      ['shop_get_order']
    )
  })

  it('calls the server and returns its text, data or error', async () => {
    const { client, cancelled } = await connectShop()
    const agent = new ToolAgent()
    agent.tools = await mcpTools(client)

    const read = await agent.run('get_order', { id: '12' })
    assert.equal(read.output, 'Order 12: shipped')
    const cancel = await agent.run('cancel_order', { id: '12' })
    assert.deepEqual(cancel.output, { cancelled: '12' })
    assert.deepEqual(cancelled, ['12'])
    const refund = await agent.run('admin_refund', { id: '12' })
    assert.deepEqual(refund.output, { error: 'Not allowed' })
    // Calls the original name
    assert.equal(agent.conversation.at(-1)?.role, 'tool_result')
  })

  it('waits for the user to confirm destructive tools', async () => {
    const { client, cancelled } = await connectShop()
    const agent = new ToolAgent()
    agent.tools = await mcpTools(client, { confirm: true })

    // Read only, runs right away
    const read = await agent.run('get_order', { id: '12' })
    assert.equal(read.output, 'Order 12: shipped')

    const asked = await agent.run('cancel_order', { id: '12' })
    assert.equal(asked.output.confirmationRequired, true)
    assert.deepEqual(cancelled, [])
    agent.addUserMessage('Yes, go ahead')
    const done = await agent.run('cancel_order', { id: '12' })
    assert.deepEqual(done.output, { cancelled: '12' })
  })

  it('runs a call only once the application approves it', async () => {
    const { client, cancelled } = await connectShop()
    const agent = new ToolAgent()
    agent.tools = await mcpTools(client, {
      approve: ({ tool, input }) =>
        tool.name !== 'cancel_order' || input.id !== '13',
    })
    const refused = await agent.run('cancel_order', { id: '13' })
    assert.ok(refused.output.error)
    await agent.run('cancel_order', { id: '12' })
    assert.deepEqual(cancelled, ['12'])
  })
})
