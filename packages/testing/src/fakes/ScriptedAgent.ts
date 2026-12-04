import { Agent, AgentOptions, MicdropLlmUsage, Tool } from '@micdrop/server'
import type { PassThrough } from 'node:stream'
import { sleep } from '../wait'

/** What a scripted answer does, step by step */
export type ScriptedStep =
  /** Writes a text, word by word */
  | { say: string }
  /** Calls a tool of the agent, the way a model does */
  | { tool: string; args?: Record<string, unknown> }
  /** Thinks for a while, in ms */
  | { wait: number }
  /** Reports what the request consumed, as a provider does */
  | { usage: MicdropLlmUsage }
  /** Never returns, and ignores the cancel: a model that hangs */
  | { hang: true }
  /** Fails, as a request to the model does */
  | { throw: string }

/** One answer: a text to write, or the steps it goes through */
export type ScriptedAnswer = string | ScriptedStep[]

/**
 * An agent that answers each turn with the next answer of its script, and
 * with `Answer <n>` once they run out. It runs the tools the way a model
 * does, respects the cancel, and records its answers like the agents of the
 * provider packages.
 *
 * It stands in for a model in the tests of what surrounds the agent: an
 * application around `MicdropServer`, a tool, a handoff.
 *
 * ```ts
 * new ScriptedAgent([
 *   'Hello, how can I help?',
 *   [{ tool: 'lookup_order', args: { id: '42' } }, { say: 'It ships today.' }],
 * ], { tools: [lookupOrder] })
 * ```
 */
export class ScriptedAgent extends Agent {
  /** Answers started, cancelled ones included */
  public started = 0
  /** Answers written to the end */
  public completed = 0
  /** Delay between two words, in ms */
  public wordDelay = 0
  private toolCalls = 0

  constructor(
    public answers: ScriptedAnswer[] = [],
    options: Partial<AgentOptions> = {}
  ) {
    super({ systemPrompt: 'You are a scripted agent', ...options })
  }

  protected async generateAnswer(
    stream: PassThrough,
    signal: AbortSignal
  ): Promise<void> {
    const index = this.started++
    const answer = this.answers[index] ?? `Answer ${index}`
    const steps = typeof answer === 'string' ? [{ say: answer }] : answer
    const write = this.answerWriter(stream)
    let text = ''
    for (const step of steps) {
      if (signal.aborted) return
      if ('say' in step) {
        if (text && !/\s$/.test(text)) {
          text += ' '
          write(' ')
        }
        for (const word of step.say.split(/(?<= )/)) {
          if (signal.aborted) return
          write(word)
          text += word
          await sleep(this.wordDelay)
        }
      } else if ('tool' in step) {
        const result = await this.executeTool({
          role: 'tool_call',
          toolCallId: `call_${this.toolCalls++}`,
          toolName: step.tool,
          parameters: JSON.stringify(step.args ?? {}),
        })
        if (result.skipAnswer) return
      } else if ('wait' in step) {
        await sleep(step.wait)
      } else if ('usage' in step) {
        this.reportUsage(step.usage)
      } else if ('hang' in step) {
        await new Promise<never>(() => {})
      } else if ('throw' in step) {
        throw new Error(step.throw)
      }
    }
    if (signal.aborted) return
    const { message, metadata } = this.extract(text)
    this.addAssistantMessage(message, metadata)
    this.completed++
  }
}

/** A tool that records the parameters of each call */
export type RecordedTool = Tool & {
  /** Parameters of each call, in order */
  calls: any[]
}

/**
 * Builds a tool that records its calls, and runs what the test gives it
 * @param name - Name the model calls it by
 * @param execute - What it does, returning its output
 * @param options - The rest of the tool: description, schema, options
 */
export function scriptedTool(
  name: string,
  execute?: Tool['execute'],
  options: Partial<Tool> = {}
): RecordedTool {
  const tool: RecordedTool = {
    name,
    description: `The ${name} tool`,
    calls: [],
    ...options,
    execute: (input, agent, context) => {
      tool.calls.push(input)
      return execute?.(input, agent, context)
    },
  }
  return tool
}
