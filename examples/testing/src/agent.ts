import { AiSdkAgent } from '@micdrop/ai-sdk'
import {
  endCallTool,
  handoffTool,
  MicdropPipelineConfig,
  Tool,
} from '@micdrop/server'
import type { LanguageModel } from 'ai'
import { z } from 'zod'

/** The orders of the shop, which a real app reads from its database */
const ORDERS: Record<string, { status: string; total: number }> = {
  '42': { status: 'shipped', total: 59 },
  '43': { status: 'lost', total: 120 },
}

const orderInput = z.object({ orderId: z.string() })

const lookupOrder: Tool<typeof orderInput> = {
  name: 'lookup_order',
  description: 'Find an order by its number',
  inputSchema: orderInput,
  execute: ({ orderId }) => ORDERS[orderId] ?? { error: 'No such order' },
}

const refundOrder: Tool<typeof orderInput> = {
  name: 'refund_order',
  description: 'Refund a lost order, once the customer agreed',
  inputSchema: orderInput,
  execute: ({ orderId }) =>
    ORDERS[orderId]?.status === 'lost'
      ? { refunded: ORDERS[orderId].total }
      : { error: 'Only a lost order can be refunded' },
}

/** Speaks in short sentences, and turns reasoning off: a voice needs speed */
function agentOptions(model: LanguageModel) {
  return {
    model,
    providerOptions: { openai: { reasoningEffort: 'none' as const } },
  }
}

export function createBillingAgent(model: LanguageModel) {
  return new AiSdkAgent({
    ...agentOptions(model),
    systemPrompt:
      'You handle the invoices and payments of the shop. Answer in one or two short spoken sentences.',
    tools: [endCallTool()],
  })
}

export function createSupportAgent(model: LanguageModel) {
  return new AiSdkAgent({
    ...agentOptions(model),
    systemPrompt: [
      'You are the phone support of a small shop. Answer in one or two short spoken sentences.',
      'Look orders up with lookup_order. Refund a lost order with refund_order once the customer agrees.',
      'Transfer questions about invoices and payments to billing.',
      'End the call when the customer says goodbye.',
    ].join('\n'),
    tools: [
      lookupOrder,
      refundOrder,
      handoffTool({ name: 'billing', to: () => createBillingAgent(model) }),
      endCallTool(),
    ],
  })
}

/**
 * The config of a call, without its speech to text and voice: the server
 * adds them, and the tests replace them with fakes
 */
export function createCallConfig(model: LanguageModel): MicdropPipelineConfig {
  return {
    agent: createSupportAgent(model),
    firstMessage: 'Hello, this is the shop support. How can I help?',
  }
}
