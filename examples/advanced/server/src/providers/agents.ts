import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { mistral } from '@ai-sdk/mistral'
import { createOpenAI, openai } from '@ai-sdk/openai'
import { AiSdkAgent, AiSdkAgentOptions } from '@micdrop/ai-sdk'
import { GeminiAgent } from '@micdrop/gemini'
import { MistralAgent } from '@micdrop/mistral'
import { OpenaiAgent } from '@micdrop/openai'
import { openrouter } from '@openrouter/ai-sdk-provider'
import {
  Agent,
  cachedModels,
  FallbackAgent,
  MicdropModel,
  MockAgent,
} from '@micdrop/server'
import { listedModels } from './models'
import { autoTools } from './tools'
import { ModelOption, ProviderContext, ProviderRegistry } from './types'

/**
 * Any local server speaking the OpenAI protocol fits here, Ollama being the
 * usual one. LM Studio answers on the same routes, so pointing this at its
 * port is enough to run it instead.
 */
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434/v1'

/**
 * llama.cpp has an address of its own, so it runs next to Ollama: it loads
 * the architectures Ollama does not know yet. `llama-server` listens on IPv4
 * only, hence the address rather than `localhost`.
 */
const LLAMA_CPP_URL = process.env.LLAMA_CPP_URL || 'http://127.0.0.1:9931/v1'

/**
 * System prompt the demo starts from, and the one the client shows in its
 * editor. Rewriting it there changes the character of the assistant without
 * touching this file, which is the quickest way to try a persona or a task on
 * a model already running.
 */
export const DEFAULT_SYSTEM_PROMPT = `You are a voice assistant named Micdrop.
Your role is to help the user with their questions and requests.

## Instructions
- If you're first to speak, greet the user and ask how you can help.
- You're in a conversation, keep your answers short and helpful.
- Write all numbers and abbreviations in full.
- Write your messages in full sentences, plain text, juste one paragraph.
- Do not use formatting or Markdown.
- Do not use lists or bullet points.
- Do not use abbreviations.
- Do not use emojis.
`

/**
 * The prompt the LLM receives, from the one written in the client when it sent
 * one. The language stays out of the editor: a voice or a transcription model
 * locked to one language decides it here, so the line is appended after the
 * prompt rather than written into it.
 */
export function getSystemPrompt(lang: string, prompt?: string) {
  const base = prompt?.trim() || DEFAULT_SYSTEM_PROMPT.trim()
  return `${base}\n- Write every message in ${lang} language.\n`
}

/** Models a local server offers, asked at page load. */
async function listLocalModels(url: string): Promise<ModelOption[]> {
  const response = await fetch(`${url}/models`)
  const data = (await response.json()) as { data?: { id: string }[] }
  return (data.data ?? []).map(({ id }) => ({ id, label: id }))
}

async function isLocalServerRunning(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/models`)
    return response.ok
  } catch {
    return false
  }
}

/** Agent on a local server, through the AI SDK */
function createLocalAgent(
  url: string,
  model: string,
  { lang, auto, prompt }: ProviderContext,
  settings?: AiSdkAgentOptions['settings']
) {
  return new AiSdkAgent({
    settings,
    // .chat() rather than the provider itself: the default of the OpenAI
    // provider is the Responses API, which a local server does not serve
    model: createOpenAI({
      baseURL: url,
      apiKey: 'local', // Unused, the SDK refuses to start without one
    }).chat(model),
    systemPrompt: getSystemPrompt(lang, prompt),
    // Several local models reason before answering unless told otherwise,
    // which delays the first token by a few seconds. Ollama maps this to its
    // own `think` flag, llama.cpp passes it to the chat template, and a model
    // without a reasoning mode ignores it.
    providerOptions: { openai: { reasoningEffort: 'none' } },
    // A small model answers these less reliably than a large one, and they
    // run on every turn. Turning them off from the client is the quickest
    // way to tell which one a model mishandles.
    tools: autoTools(auto),
  })
}

/**
 * The OpenAI chat models, the ones answering soonest first.
 *
 * A voice call is judged on how quickly it answers, so the recommended models
 * answer without reasoning once told to.
 */
const OPENAI_MODELS = listedModels(
  () => OpenaiAgent.listModels({ apiKey: process.env.OPENAI_API_KEY || '' }),
  ['gpt-5.2', 'gpt-5.4-mini', 'gpt-4.1-mini']
)

/**
 * The least reasoning an OpenAI model accepts, which brings its first word
 * forward: none from GPT-5.1 on, minimal for the first GPT-5 models, low for
 * the o series. The GPT-4 models do not reason and refuse the setting.
 */
function openaiReasoningEffort(model = 'gpt-5.2') {
  if (/^gpt-5(-mini|-nano)?$/.test(model)) return 'minimal' as const
  if (/^gpt-(5\.|[6-9])/.test(model)) return 'none' as const
  if (/^o\d/.test(model)) return 'low' as const
  return undefined
}

/** The Mistral chat models, the ones answering soonest first. */
const MISTRAL_MODELS = listedModels(
  () => MistralAgent.listModels({ apiKey: process.env.MISTRAL_API_KEY || '' }),
  // Answers in a few hundred milliseconds, where Mistral Large 4 reasons
  // before every answer
  ['mistral-medium-latest', 'mistral-small-latest', 'mistral-large-latest']
)

/**
 * The least reasoning a Mistral model accepts: Mistral Medium and Small can
 * skip it, Mistral Large 4 and GLM always reason. The others do not reason.
 */
function mistralReasoningEffort(model = 'mistral-medium-latest') {
  if (/^mistral-(medium|small)/.test(model)) return 'none' as const
  if (/^(mistral-large-latest|mistral-large-4|zai-glm|glm)/.test(model)) {
    return 'low' as const
  }
  return undefined
}

/** The Gemini models, the one answering soonest first. */
const GEMINI_MODELS = listedModels(
  () => GeminiAgent.listModels({ apiKey: process.env.GEMINI_API_KEY || '' }),
  ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.1-flash-lite']
)

/**
 * The least thinking a Gemini model accepts: low for 3.8 Flash, the Pro
 * models and Gemini 4, minimal for 3.6 Flash and 3 Flash. The Flash-Lite
 * models already think at their minimum, and 2.5 reads a budget instead.
 */
function geminiThinkingLevel(model = 'gemini-3.5-flash-lite') {
  if (/^gemini-(3\.8-flash$|4-|.*-pro)/.test(model)) return 'low'
  if (/^gemini-(3\.6-flash|3-flash)/.test(model)) return 'minimal'
  return undefined
}

/**
 * The OpenRouter models able to call tools, which the automatic prompts of
 * Micdrop need. The catalog is public, so it opens before any key is used.
 * The batch variants answer within hours and stay out of a voice call.
 */
async function loadOpenrouterModels(): Promise<MicdropModel[]> {
  const response = await fetch('https://openrouter.ai/api/v1/models')
  if (!response.ok) throw new Error(`OpenRouter answered ${response.status}`)
  const { data } = (await response.json()) as {
    data: {
      id: string
      name: string
      supported_parameters?: string[]
      expiration_date?: string | null
    }[]
  }
  return data
    .filter(
      (model) =>
        model.supported_parameters?.includes('tools') &&
        !model.id.endsWith(':batch')
    )
    .map((model) => ({
      id: model.id,
      description: model.name,
      reasoning: model.supported_parameters?.includes('reasoning'),
      deprecated: !!model.expiration_date,
      shutdownDate: model.expiration_date ?? undefined,
    }))
}

/**
 * The models of every lab behind one key, small and quick ones first since
 * the call waits on their first word.
 */
const OPENROUTER_MODELS = listedModels(
  () =>
    cachedModels(
      ['openrouter'],
      process.env.OPENROUTER_API_KEY || '',
      loadOpenrouterModels
    ),
  [
    'google/gemini-3.5-flash-lite',
    'openai/gpt-5.4-mini',
    'anthropic/claude-haiku-5.5',
    'mistralai/mistral-medium-3-5',
    'meta-llama/llama-4-maverick',
  ]
)

const agents: ProviderRegistry<Agent> = {
  mock: {
    label: 'Mock',
    description: 'Canned answers, no LLM called',
    create: () => new MockAgent(),
  },

  openai: {
    label: 'OpenAI',
    requiredEnv: ['OPENAI_API_KEY'],
    models: OPENAI_MODELS,
    defaultModel: 'gpt-5.2',
    create: ({ lang, model, auto, prompt }) =>
      new OpenaiAgent({
        apiKey: process.env.OPENAI_API_KEY || '',
        model,
        settings: openaiReasoningEffort(model)
          ? { reasoning: { effort: openaiReasoningEffort(model) } }
          : undefined,
        systemPrompt: getSystemPrompt(lang, prompt),
        tools: autoTools(auto),
      }),
  },

  mistral: {
    label: 'Mistral',
    requiredEnv: ['MISTRAL_API_KEY'],
    models: MISTRAL_MODELS,
    defaultModel: 'mistral-medium-latest',
    create: ({ lang, model, auto, prompt }) =>
      new MistralAgent({
        apiKey: process.env.MISTRAL_API_KEY || '',
        model,
        settings: { reasoningEffort: mistralReasoningEffort(model) },
        systemPrompt: getSystemPrompt(lang, prompt),
        tools: autoTools(auto),
      }),
  },

  gemini: {
    label: 'Gemini',
    requiredEnv: ['GEMINI_API_KEY'],
    models: GEMINI_MODELS,
    // Answers in about a second, where gemini-3.8-flash takes four
    defaultModel: 'gemini-3.5-flash-lite',
    create: ({ lang, model, auto, prompt }) =>
      new GeminiAgent({
        apiKey: process.env.GEMINI_API_KEY || '',
        model,
        thinkingLevel: geminiThinkingLevel(model),
        systemPrompt: getSystemPrompt(lang, prompt),
        tools: autoTools(auto),
      }),
  },

  // The Vercel AI SDK, with each provider whose key the environment holds.
  // `aiSdk` keeps its id so a selection saved in the browser still opens.
  aiSdk: {
    label: 'AI SDK · OpenAI',
    description: 'OpenAI through the Vercel AI SDK',
    requiredEnv: ['OPENAI_API_KEY'],
    models: OPENAI_MODELS,
    defaultModel: 'gpt-5.2',
    create: ({ lang, model, auto, prompt }) =>
      new AiSdkAgent({
        model: openai(model || 'gpt-5.2'),
        providerOptions: {
          openai: { reasoningEffort: openaiReasoningEffort(model) },
        },
        systemPrompt: getSystemPrompt(lang, prompt),
        tools: autoTools(auto),
      }),
  },

  aiSdkOpenrouter: {
    label: 'AI SDK · OpenRouter',
    description: 'Models of every lab through OpenRouter and the Vercel AI SDK',
    requiredEnv: ['OPENROUTER_API_KEY'],
    models: OPENROUTER_MODELS,
    defaultModel: 'google/gemini-3.5-flash-lite',
    create: ({ lang, model, auto, prompt }) =>
      new AiSdkAgent({
        // Reads OPENROUTER_API_KEY from the environment
        model: openrouter(model || 'google/gemini-3.5-flash-lite'),
        // OpenRouter translates the effort for each lab, down to the least a
        // model accepts. A model without reasoning ignores it.
        providerOptions: {
          openrouter: { reasoning: { effort: 'none', exclude: true } },
        },
        systemPrompt: getSystemPrompt(lang, prompt),
        tools: autoTools(auto),
      }),
  },

  aiSdkMistral: {
    label: 'AI SDK · Mistral',
    description: 'Mistral through the Vercel AI SDK',
    requiredEnv: ['MISTRAL_API_KEY'],
    models: MISTRAL_MODELS,
    defaultModel: 'mistral-medium-latest',
    create: ({ lang, model, auto, prompt }) =>
      new AiSdkAgent({
        // Reads MISTRAL_API_KEY from the environment
        model: mistral(model || 'mistral-medium-latest'),
        providerOptions: {
          mistral: { reasoningEffort: mistralReasoningEffort(model) },
        },
        systemPrompt: getSystemPrompt(lang, prompt),
        tools: autoTools(auto),
      }),
  },

  aiSdkGemini: {
    label: 'AI SDK · Gemini',
    description: 'Gemini through the Vercel AI SDK',
    requiredEnv: ['GEMINI_API_KEY'],
    models: GEMINI_MODELS,
    defaultModel: 'gemini-3.5-flash-lite',
    create: ({ lang, model, auto, prompt }) =>
      new AiSdkAgent({
        model: createGoogleGenerativeAI({
          apiKey: process.env.GEMINI_API_KEY,
        })(model || 'gemini-3.5-flash-lite'),
        providerOptions: {
          google: {
            thinkingConfig: { thinkingLevel: geminiThinkingLevel(model) },
          },
        },
        systemPrompt: getSystemPrompt(lang, prompt),
        tools: autoTools(auto),
      }),
  },

  // Local, through the AI SDK: the Ollama daemon exposes the models pulled on
  // the machine, so the list below is whatever `ollama pull` has fetched.
  ollama: {
    label: 'Ollama',
    local: true,
    isAvailable: () => isLocalServerRunning(OLLAMA_URL),
    models: () => listLocalModels(OLLAMA_URL),
    create: (context) =>
      createLocalAgent(
        OLLAMA_URL,
        context.model || 'qwen3:4b-instruct',
        context
      ),
  },

  // The model `llama-server` was started with, or the ones its router knows.
  // A server holding a single model answers whatever name it is asked for.
  llamacpp: {
    label: 'llama.cpp',
    local: true,
    isAvailable: () => isLocalServerRunning(LLAMA_CPP_URL),
    models: () => listLocalModels(LLAMA_CPP_URL),
    create: (context) =>
      createLocalAgent(LLAMA_CPP_URL, context.model || 'default', context, {
        // With reasoning off, some models still write a draft closed by
        // `</think>` before their answer, LFM3 in French for one. Ending the
        // answer there keeps the tag and the second answer out of the voice.
        stopSequences: ['</think>'],
      }),
  },

  fallback: {
    label: 'Fallback',
    description: 'Mistral, then OpenAI',
    requiredEnv: ['MISTRAL_API_KEY', 'OPENAI_API_KEY'],
    create: (context) =>
      new FallbackAgent({
        factories: [
          // Each one keeps its own default model, the selected one belongs to
          // the provider the client picked
          () =>
            agents.mistral.create({
              ...context,
              model: agents.mistral.defaultModel,
            }),
          () =>
            agents.openai.create({
              ...context,
              model: agents.openai.defaultModel,
            }),
        ],
      }),
  },
}

export default agents
