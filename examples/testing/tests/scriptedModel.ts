import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

/** One request to the model: a text to write, or tools to call */
export type ModelStep = string | { tool: string; input?: object }[]

const usage = {
  inputTokens: {
    total: 100,
    noCache: 100,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
}

/**
 * A model that answers each request with the next step of its script,
 * offline. It drives the real AiSdkAgent, its tools and its handoffs, in a
 * test that needs to know exactly what the model says.
 */
export function scriptedModel(steps: ModelStep[]) {
  let index = 0
  let calls = 0
  return new MockLanguageModelV4({
    modelId: 'scripted',
    doStream: async () => {
      const step = steps[index++] ?? 'I have nothing more to say.'
      const parts: any[] = [{ type: 'stream-start', warnings: [] }]
      if (typeof step === 'string') {
        parts.push({ type: 'text-start', id: 'text' })
        for (const word of step.split(/(?<= )/)) {
          parts.push({ type: 'text-delta', id: 'text', delta: word })
        }
        parts.push({ type: 'text-end', id: 'text' })
      } else {
        for (const { tool, input } of step) {
          parts.push({
            type: 'tool-call',
            toolCallId: `call_${calls++}`,
            toolName: tool,
            input: JSON.stringify(input ?? {}),
          })
        }
      }
      parts.push({
        type: 'finish',
        finishReason: {
          unified: typeof step === 'string' ? 'stop' : 'tool-calls',
          raw: undefined,
        },
        usage,
      })
      return { stream: simulateReadableStream({ chunks: parts }) }
    },
  })
}
