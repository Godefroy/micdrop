import { GoogleGenAI } from '@google/genai'
import { Agent, AgentOptions, MicdropModel } from '@micdrop/server'
import { listGeminiModels } from './models'
import { PassThrough } from 'stream'
import z, { toJSONSchema } from 'zod'

/**
 * Gemini agent, through the Interactions API
 *
 * @see https://ai.google.dev/gemini-api/docs/text-generation
 *
 * Nothing is stored on Google's side: the whole conversation is sent on every
 * turn, as the other agents do.
 */

export type GeminiAgentOptions = AgentOptions &
  GeminiOptions & {
    model?: string
    // How long the model thinks before answering ("low", "medium", "high").
    // The lower, the sooner the first word.
    thinkingLevel?: string
    // Other generation settings, such as temperature
    settings?: Record<string, unknown>
    retryDelay?: number
    maxRetry?: number
    maxSteps?: number
  }

export type GeminiOptions = { apiKey: string } | { genai: GoogleGenAI }

const DEFAULT_MODEL = 'gemini-3.8-flash'
// The beta version serves every model, the preview ones included, where the
// default one answers that they are not found
const API_VERSION = 'v1beta'
const DEFAULT_MAX_STEPS = 5
const DEFAULT_MAX_RETRIES = 3
const DEFAULT_RETRY_DELAY = 1000

// Asks for an answer when nothing was said yet, to open the call
const FIRST_MESSAGE_PROMPT = 'The call starts now.'

/** A step of the answer, put together from the events streaming it */
interface StreamedStep {
  type: string
  id?: string
  name?: string
  text: string
  arguments: string
  signature: string
}

export class GeminiAgent extends Agent<GeminiAgentOptions> {
  /**
   * Lists the models that can answer a call. `reasoning` marks the ones that think, see `thinkingLevel`.
   *
   * The list is fetched once and shared by every call of the process for a
   * day. `refresh` fetches it again.
   */
  static listModels(options: {
    apiKey: string
    refresh?: boolean
  }): Promise<MicdropModel[]> {
    return listGeminiModels('agent', options)
  }

  private genai: GoogleGenAI
  // Gemini asks for the signature of the thought behind a tool call when the
  // call is sent back, and the conversation has no room for it
  private signatures = new Map<string, string>()

  constructor(options: GeminiAgentOptions) {
    super(options)
    this.genai =
      'genai' in options
        ? options.genai
        : new GoogleGenAI({ apiKey: options.apiKey })
  }

  protected generateAnswer(
    stream: PassThrough,
    signal: AbortSignal
  ): Promise<void> {
    return this.generateStep(stream, signal, 0)
  }

  /**
   * Generates one step of the answer, retried on error.
   *
   * A retry starts the step over, so it only happens while nothing of the
   * step reached the stream: what was said cannot be taken back, and saying
   * it twice is worse than stopping there.
   */
  private async generateStep(
    stream: PassThrough,
    signal: AbortSignal,
    stepCount: number
  ): Promise<void> {
    if (stepCount >= (this.options.maxSteps || DEFAULT_MAX_STEPS)) {
      this.logger.error('Max steps reached')
      return
    }

    const maxRetry = this.options.maxRetry ?? DEFAULT_MAX_RETRIES
    for (let tryCount = 0; ; tryCount++) {
      // Text of the answer written to the stream by this attempt
      const progress = { answer: '' }
      try {
        const step = await this.streamStep(stream, signal, progress)
        if (signal.aborted) return
        this.recordAnswer(progress.answer)

        // Query again when the model called a tool without answering, so the
        // turn still produces something to say
        if (step.calledTool && !step.skipAnswer && !progress.answer) {
          await this.generateStep(stream, signal, stepCount + 1)
        }
        return
      } catch (error) {
        if (signal.aborted) return
        this.logger.warn('Answer step failed', { error, attempt: tryCount })

        if (progress.answer) {
          this.logger.warn(
            'Error after part of the answer was said, keeping it'
          )
          this.recordAnswer(progress.answer)
          return
        }
        if (tryCount >= maxRetry) {
          this.logger.error('Max retries reached, giving up')
          this.emit('Failed')
          return
        }
        await sleep(this.options.retryDelay ?? DEFAULT_RETRY_DELAY, signal)
        if (signal.aborted) return
      }
    }
  }

  /** Streams one request, writing the text of the answer as it comes */
  private async streamStep(
    stream: PassThrough,
    signal: AbortSignal,
    progress: { answer: string }
  ) {
    // Prepare extracting
    const write = this.answerWriter(stream)

    // Typed loosely: the conversation is built as plain JSON steps
    const response = (await this.genai.interactions.create(
      {
        model: this.options.model || DEFAULT_MODEL,
        api_version: API_VERSION,
        store: false,
        stream: true,
        system_instruction: this.buildSystemInstruction(),
        input: this.buildInput(),
        tools: this.buildTools(),
        ...(this.options.thinkingLevel || this.options.settings
          ? {
              generation_config: {
                ...this.options.settings,
                ...(this.options.thinkingLevel
                  ? { thinking_level: this.options.thinkingLevel }
                  : {}),
              },
            }
          : {}),
      } as any,
      { signal }
    )) as unknown as AsyncIterable<any>

    const steps: StreamedStep[] = []
    let skipAnswer = false
    let calledTool = false
    // The last thought, whose signature goes with the tool call after it
    let signature = ''

    // A piece of the answer, written to the stream unless it is extracted
    const writeText = (text: string | undefined) => {
      if (!text) return
      this.logger.trace('Answer chunk', { text })
      progress.answer += text
      write(text)
    }

    for await (const event of response) {
      if (signal.aborted) break

      switch (event.event_type) {
        case 'step.start':
          steps[event.index] = {
            type: event.step.type,
            id: (event.step as any).id,
            name: (event.step as any).name,
            text: '',
            arguments: '',
            signature: '',
          }
          // A step can open with content already in it. The answer then
          // starts there, and dropping it would lose its first words.
          if (event.step.type === 'model_output') {
            for (const content of (event.step as any).content ?? []) {
              if (content?.type === 'text') writeText(content.text)
            }
          }
          break

        case 'step.delta': {
          const step = steps[event.index]
          if (!step) break
          const delta = event.delta as any

          if (delta.type === 'thought_signature') {
            step.signature += delta.signature ?? ''
          } else if (delta.type === 'arguments_delta') {
            step.arguments += delta.arguments ?? ''
          } else if (delta.type === 'text' && step.type === 'model_output') {
            writeText(delta.text)
          }
          break
        }

        case 'step.stop': {
          const step = steps[event.index]
          if (step?.type === 'thought') signature = step.signature
          if (step?.type !== 'function_call' || !step.id || !step.name) break

          calledTool = true
          if (signature) this.signatures.set(step.id, signature)
          const result = await this.executeTool({
            role: 'tool_call',
            toolCallId: step.id,
            toolName: step.name,
            parameters: step.arguments || '{}',
          })
          if (result.skipAnswer) skipAnswer = true
          break
        }

        case 'interaction.completed': {
          const usage = event.interaction?.usage
          if (usage) {
            // Optional, so the package still runs on a server older than 2.15.0
            this.reportUsage?.({
              model: this.options.model || DEFAULT_MODEL,
              inputTokens: usage.total_input_tokens,
              // Thoughts are billed as output
              outputTokens:
                usage.total_output_tokens === undefined
                  ? undefined
                  : usage.total_output_tokens +
                    (usage.total_thought_tokens ?? 0),
              cachedInputTokens: usage.total_cached_tokens,
            })
          }
          break
        }

        case 'error':
          throw new Error(event.error?.message || 'Generation failed')

        default:
          break
      }
    }

    return { calledTool, skipAnswer }
  }

  private recordAnswer(answer: string) {
    if (!answer) return
    const { message, metadata } = this.extract(answer)
    this.addAssistantMessage(message, metadata)
  }

  private buildSystemInstruction(): string {
    return this.conversation
      .flatMap((message) =>
        message.role === 'system' ? [message.content] : []
      )
      .join('\n\n')
  }

  private buildInput(): any[] {
    const input = this.conversation.flatMap((message): any[] => {
      switch (message.role) {
        case 'user':
          return [
            {
              type: 'user_input',
              content: [{ type: 'text', text: message.content }],
            },
          ]
        case 'assistant':
          return [
            {
              type: 'model_output',
              content: [{ type: 'text', text: message.content }],
            },
          ]
        case 'tool_call': {
          const signature = this.signatures.get(message.toolCallId)
          return [
            ...(signature ? [{ type: 'thought', signature }] : []),
            {
              type: 'function_call',
              id: message.toolCallId,
              name: message.toolName,
              arguments: parseArguments(message.parameters),
            },
          ]
        }
        case 'tool_result':
          return [
            {
              type: 'function_result',
              call_id: message.toolCallId,
              name: message.toolName,
              result: [{ type: 'text', text: message.output }],
            },
          ]
        default:
          return []
      }
    })

    // The model needs something to answer to
    if (input.length === 0) {
      input.push({
        type: 'user_input',
        content: [{ type: 'text', text: FIRST_MESSAGE_PROMPT }],
      })
    }
    return input
  }

  private buildTools(): any[] | undefined {
    if (this.tools.length === 0) return undefined
    return this.tools.map((tool) => {
      // The schema keyword is refused, the rest of the JSON schema goes through
      const { $schema, ...parameters } = toJSONSchema(
        tool.inputSchema || z.object()
      ) as Record<string, unknown>
      return {
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters,
      }
    })
  }
}

/** Waits, or less if the signal is aborted meanwhile */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })
}

function parseArguments(parameters: string): unknown {
  try {
    return JSON.parse(parameters)
  } catch {
    return {}
  }
}
