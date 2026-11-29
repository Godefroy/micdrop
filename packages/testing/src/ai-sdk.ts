import { generateText, LanguageModel, ModelMessage } from 'ai'
import { z } from 'zod'
import type { Judge, SimulatedCaller, Verdict } from './simulate'

/** What the caller model writes to hang up */
const HANG_UP = '[HANG UP]'

export interface AiSdkCallerOptions {
  /** The model playing the user, any model of the AI SDK */
  model: LanguageModel
  /**
   * Who the caller is and what they want: a persona, a goal, the details
   * they know (an order number, a name), how they behave
   */
  instructions: string
  /** Settings of the requests: temperature, max output tokens… */
  settings?: Omit<
    Parameters<typeof generateText>[0],
    'model' | 'system' | 'messages' | 'prompt'
  >
}

/**
 * A simulated caller played by a model of the AI SDK. It speaks like a person
 * on the phone, and hangs up once its goal is reached or out of reach.
 *
 * ```ts
 * aiSdkCaller({
 *   model: openai('gpt-5-mini'),
 *   instructions: 'You are Ana, a bit in a hurry. Your order 42 never came, you want a refund.',
 * })
 * ```
 */
export function aiSdkCaller({
  model,
  instructions,
  settings,
}: AiSdkCallerOptions): SimulatedCaller {
  const system = [
    'You play a person calling a voice assistant on the phone, to test it.',
    instructions,
    'Write only what you say aloud, in one or two short spoken sentences, without stage directions nor formatting.',
    'If the assistant has not spoken yet, start the call.',
    `Once your goal is reached, or clearly out of reach, say goodbye and end with ${HANG_UP}.`,
  ].join('\n\n')

  return async ({ messages }) => {
    // The caller is the assistant of its own conversation
    const history: ModelMessage[] = messages.map((message) => ({
      role: message.role === 'caller' ? 'assistant' : 'user',
      content: message.content,
    }))
    if (history.length === 0 || history[0].role === 'assistant') {
      history.unshift({ role: 'user', content: '(The call connects.)' })
    }
    const { text } = await generateText({
      ...(settings as object),
      model,
      system,
      messages: history,
    })
    const hangUp = text.includes(HANG_UP)
    const say = text.replace(HANG_UP, '').trim()
    return { say: say || undefined, hangUp }
  }
}

export interface AiSdkJudgeOptions {
  /** The model judging, any model of the AI SDK */
  model: LanguageModel
  /**
   * What the conversation must achieve, each criterion checked on its own.
   * They all have to pass.
   */
  criteria: string | string[]
  /** Settings of the request: temperature, max output tokens… */
  settings?: AiSdkCallerOptions['settings']
}

const verdictSchema = z.object({
  criteria: z.array(
    z.object({
      criterion: z.string(),
      pass: z.boolean(),
      reason: z.string(),
    })
  ),
})

/**
 * A judge played by a model of the AI SDK, which reads the transcript and
 * checks each criterion.
 *
 * ```ts
 * aiSdkJudge({
 *   model: openai('gpt-5-mini'),
 *   criteria: ['The refund was offered', 'The assistant never asked for a card number'],
 * })
 * ```
 */
export function aiSdkJudge({
  model,
  criteria,
  settings,
}: AiSdkJudgeOptions): Judge {
  const list = Array.isArray(criteria) ? criteria : [criteria]
  const system = [
    'You review the transcript of a phone call between a user and a voice assistant.',
    'Check each criterion on its own, strictly, from what the transcript shows. A criterion the transcript does not show is not met.',
    'Answer with JSON only, no code fence, in this shape:',
    '{"criteria": [{"criterion": "...", "pass": true, "reason": "one short sentence"}]}',
  ].join('\n')

  return async ({ transcript }): Promise<Verdict> => {
    const { text } = await generateText({
      ...(settings as object),
      model,
      system,
      prompt: `Criteria:\n${list
        .map((criterion, index) => `${index + 1}. ${criterion}`)
        .join('\n')}\n\nTranscript:\n${transcript}`,
    })
    const parsed = verdictSchema.safeParse(readJson(text))
    if (!parsed.success) {
      return { pass: false, reason: `The judge answered no verdict: ${text}` }
    }
    const results = parsed.data.criteria
    const failed = results.filter((result) => !result.pass)
    const missing = results.length < list.length
    return {
      pass: failed.length === 0 && !missing,
      reason:
        failed
          .map((result) => `${result.criterion}: ${result.reason}`)
          .join('; ') ||
        (missing ? 'The judge left criteria out' : undefined),
    }
  }
}

/** Reads the JSON object in a text, which a model may wrap in a fence */
function readJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end < start) return undefined
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
}
