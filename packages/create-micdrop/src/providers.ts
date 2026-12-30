// The AI providers a new project can start with. Each one says which
// packages it needs, which environment variables it reads and how it is
// built, and the generator writes the providers picked into the `ai.ts` file
// of the project.

export type ProviderKind = 'stt' | 'agent' | 'tts' | 'realtime'

export interface EnvVar {
  name: string
  /** Comment written above the variable in `.env.example` */
  comment: string
  /** Value written in `.env.example`, empty by default */
  example?: string
  /** Whether the server refuses to start without it */
  required?: boolean
}

export interface Provider {
  id: string
  kind: ProviderKind
  label: string
  hint?: string
  /** Runs on the machine of the server, with no key */
  local?: boolean
  /** Packages to install, with their range. Micdrop packages take `*`. */
  dependencies: Record<string, string>
  /** Named imports, by module */
  imports: Record<string, string[]>
  env: EnvVar[]
  /**
   * The expression that builds the provider. Agents and realtime models can
   * use `systemPrompt` and `tools`, which the server passes to `createAi()`.
   */
  code: string
  /** Lines written at the top of `ai.ts`, after the imports */
  setup?: string
  /** Shown in the README of the project */
  docs: string
}

const OPENAI_KEY: EnvVar = {
  name: 'OPENAI_API_KEY',
  comment: 'https://platform.openai.com/api-keys',
  required: true,
}
const GEMINI_KEY: EnvVar = {
  name: 'GEMINI_API_KEY',
  comment: 'https://aistudio.google.com/apikey',
  required: true,
}
const MISTRAL_KEY: EnvVar = {
  name: 'MISTRAL_API_KEY',
  comment: 'https://console.mistral.ai/api-keys',
  required: true,
}
const DEEPGRAM_KEY: EnvVar = {
  name: 'DEEPGRAM_API_KEY',
  comment: 'https://console.deepgram.com',
  required: true,
}
const ELEVENLABS_KEY: EnvVar = {
  name: 'ELEVENLABS_API_KEY',
  comment: 'https://elevenlabs.io/app/settings/api-keys',
  required: true,
}
const XAI_KEY: EnvVar = {
  name: 'XAI_API_KEY',
  comment: 'https://console.x.ai',
  required: true,
}
const GRADIUM_KEY: EnvVar = {
  name: 'GRADIUM_API_KEY',
  comment: 'https://gradium.ai',
  required: true,
}

export const PROVIDERS: Provider[] = [
  // Speech to text
  {
    id: 'openai',
    kind: 'stt',
    label: 'OpenAI',
    dependencies: { '@micdrop/openai': '*' },
    imports: { '@micdrop/openai': ['OpenaiSTT'] },
    env: [OPENAI_KEY],
    code: `new OpenaiSTT({ apiKey: env('OPENAI_API_KEY'), language: 'en' })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/openai',
  },
  {
    id: 'gladia',
    kind: 'stt',
    label: 'Gladia',
    dependencies: { '@micdrop/gladia': '*' },
    imports: { '@micdrop/gladia': ['GladiaSTT'] },
    env: [
      {
        name: 'GLADIA_API_KEY',
        comment: 'https://app.gladia.io/apikeys',
        required: true,
      },
    ],
    code: `new GladiaSTT({ apiKey: env('GLADIA_API_KEY') })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/gladia',
  },
  {
    id: 'mistral',
    kind: 'stt',
    label: 'Mistral',
    hint: 'Voxtral',
    dependencies: { '@micdrop/mistral': '*' },
    imports: { '@micdrop/mistral': ['MistralSTT'] },
    env: [MISTRAL_KEY],
    code: `new MistralSTT({ apiKey: env('MISTRAL_API_KEY') })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/mistral',
  },
  {
    id: 'gemini',
    kind: 'stt',
    label: 'Gemini',
    dependencies: { '@micdrop/gemini': '*' },
    imports: { '@micdrop/gemini': ['GeminiSTT'] },
    env: [GEMINI_KEY],
    code: `new GeminiSTT({ apiKey: env('GEMINI_API_KEY'), language: 'en' })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/gemini',
  },
  {
    id: 'deepgram',
    kind: 'stt',
    label: 'Deepgram',
    hint: 'Nova-3',
    dependencies: { '@micdrop/deepgram': '*' },
    imports: { '@micdrop/deepgram': ['DeepgramSTT'] },
    env: [DEEPGRAM_KEY],
    code: `new DeepgramSTT({
    apiKey: env('DEEPGRAM_API_KEY'),
    model: 'nova-3',
    language: 'en',
  })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/deepgram',
  },
  {
    id: 'deepgram-flux',
    kind: 'stt',
    label: 'Deepgram Flux',
    hint: 'conversational model',
    dependencies: { '@micdrop/deepgram': '*' },
    imports: { '@micdrop/deepgram': ['DeepgramFluxSTT'] },
    env: [DEEPGRAM_KEY],
    code: `new DeepgramFluxSTT({
    apiKey: env('DEEPGRAM_API_KEY'),
    // English, or flux-general-multi for nine more languages
    model: 'flux-general-en',
  })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/deepgram',
  },
  {
    id: 'assemblyai',
    kind: 'stt',
    label: 'AssemblyAI',
    hint: 'Universal-Streaming',
    dependencies: { '@micdrop/assemblyai': '*' },
    imports: { '@micdrop/assemblyai': ['AssemblyAISTT'] },
    env: [
      {
        name: 'ASSEMBLYAI_API_KEY',
        comment: 'https://www.assemblyai.com/dashboard',
        required: true,
      },
    ],
    code: `new AssemblyAISTT({ apiKey: env('ASSEMBLYAI_API_KEY') })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/assemblyai',
  },
  {
    id: 'elevenlabs',
    kind: 'stt',
    label: 'ElevenLabs',
    hint: 'Scribe',
    dependencies: { '@micdrop/elevenlabs': '*' },
    imports: { '@micdrop/elevenlabs': ['ElevenLabsSTT'] },
    env: [ELEVENLABS_KEY],
    code: `new ElevenLabsSTT({
    apiKey: env('ELEVENLABS_API_KEY'),
    language: 'en',
  })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/elevenlabs',
  },
  {
    id: 'speechmatics',
    kind: 'stt',
    label: 'Speechmatics',
    dependencies: { '@micdrop/speechmatics': '*' },
    imports: { '@micdrop/speechmatics': ['SpeechmaticsSTT'] },
    env: [
      {
        name: 'SPEECHMATICS_API_KEY',
        comment: 'https://portal.speechmatics.com',
        required: true,
      },
    ],
    code: `new SpeechmaticsSTT({
    apiKey: env('SPEECHMATICS_API_KEY'),
    language: 'en',
    region: 'eu',
  })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/speechmatics',
  },
  {
    id: 'grok',
    kind: 'stt',
    label: 'Grok',
    hint: 'xAI',
    dependencies: { '@micdrop/grok': '*', '@micdrop/openai': '*' },
    imports: { '@micdrop/grok': ['GrokSTT'] },
    env: [XAI_KEY],
    code: `new GrokSTT({ apiKey: env('XAI_API_KEY'), language: 'en' })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/grok',
  },
  {
    id: 'whisper',
    kind: 'stt',
    label: 'Whisper',
    hint: 'local, no key',
    local: true,
    dependencies: { '@micdrop/whisper': '*' },
    imports: { '@micdrop/whisper': ['WhisperSTT'] },
    env: [],
    code: `new WhisperSTT({ model: 'base', language: 'en' })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/whisper',
  },
  {
    id: 'tinyasr',
    kind: 'stt',
    label: 'TinyASR',
    hint: 'local, no key, small and fast',
    local: true,
    dependencies: { '@micdrop/tinyasr': '*' },
    imports: { '@micdrop/tinyasr': ['TinyAsrSTT'] },
    env: [],
    code: `new TinyAsrSTT({ language: 'en' })`,
    docs: 'https://micdrop.dev/docs/speech-to-text/tinyasr',
  },

  // Agents
  {
    id: 'openai',
    kind: 'agent',
    label: 'OpenAI',
    dependencies: { '@micdrop/openai': '*' },
    imports: { '@micdrop/openai': ['OpenaiAgent'] },
    env: [OPENAI_KEY],
    code: `new OpenaiAgent({
    apiKey: env('OPENAI_API_KEY'),
    model: 'gpt-5.2',
    // Answers sooner without reasoning first
    settings: { reasoning: { effort: 'none' } },
    systemPrompt,
    tools,
  })`,
    docs: 'https://micdrop.dev/docs/agents/openai',
  },
  {
    id: 'mistral',
    kind: 'agent',
    label: 'Mistral',
    dependencies: { '@micdrop/mistral': '*' },
    imports: { '@micdrop/mistral': ['MistralAgent'] },
    env: [MISTRAL_KEY],
    code: `new MistralAgent({
    apiKey: env('MISTRAL_API_KEY'),
    model: 'mistral-medium-latest',
    // Answers sooner without reasoning first
    settings: { reasoningEffort: 'none' },
    systemPrompt,
    tools,
  })`,
    docs: 'https://micdrop.dev/docs/agents/mistral',
  },
  {
    id: 'gemini',
    kind: 'agent',
    label: 'Gemini',
    dependencies: { '@micdrop/gemini': '*' },
    imports: { '@micdrop/gemini': ['GeminiAgent'] },
    env: [GEMINI_KEY],
    code: `new GeminiAgent({
    apiKey: env('GEMINI_API_KEY'),
    // Answers in about a second, without reasoning first
    model: 'gemini-3.5-flash-lite',
    systemPrompt,
    tools,
  })`,
    docs: 'https://micdrop.dev/docs/agents/gemini',
  },
  {
    id: 'mastra',
    kind: 'agent',
    label: 'Mastra',
    hint: 'agent framework, on OpenAI',
    dependencies: { '@micdrop/mastra': '*', '@mastra/core': '^1.86.0' },
    imports: {
      '@mastra/core/agent': ['Agent'],
      '@micdrop/mastra': ['MastraAgent'],
    },
    env: [OPENAI_KEY],
    setup: `// Give it the tools, workflows and memory of your Mastra project
// https://mastra.ai/docs/agents/overview
const assistant = new Agent({
  id: 'assistant',
  name: 'Assistant',
  instructions: 'Answer in short spoken sentences.',
  // Reads OPENAI_API_KEY
  model: 'openai/gpt-5.2',
})`,
    code: `new MastraAgent({
    agent: assistant,
    // Answers sooner without reasoning first
    streamOptions: {
      providerOptions: { openai: { reasoningEffort: 'none' } },
    },
    systemPrompt,
    tools,
  })`,
    docs: 'https://micdrop.dev/docs/agents/mastra',
  },
  {
    id: 'openai-agents',
    kind: 'agent',
    label: 'OpenAI Agents SDK',
    hint: 'handoffs and guardrails',
    dependencies: {
      '@micdrop/openai-agents': '*',
      '@openai/agents': '^0.22.0',
    },
    imports: {
      '@micdrop/openai-agents': ['OpenaiAgentsAgent'],
      '@openai/agents': ['Agent'],
    },
    env: [OPENAI_KEY],
    setup: `// Give it the tools, handoffs and guardrails of the Agents SDK
// https://openai.github.io/openai-agents-js/
const assistant = new Agent({
  name: 'Assistant',
  instructions: 'Answer in short spoken sentences.',
  // Reads OPENAI_API_KEY
  model: 'gpt-5.2',
  // Answers sooner without reasoning first
  modelSettings: { reasoning: { effort: 'none' } },
})`,
    code: `new OpenaiAgentsAgent({ agent: assistant, systemPrompt, tools })`,
    docs: 'https://micdrop.dev/docs/agents/openai-agents',
  },
  {
    id: 'ollama',
    kind: 'agent',
    label: 'Ollama',
    hint: 'local, no key',
    local: true,
    dependencies: { '@micdrop/ai-sdk': '*', '@ai-sdk/openai': '^4.0.122' },
    imports: {
      '@ai-sdk/openai': ['createOpenAI'],
      '@micdrop/ai-sdk': ['AiSdkAgent'],
    },
    env: [
      {
        name: 'OLLAMA_URL',
        comment: 'Ollama serves the OpenAI protocol on /v1',
        example: 'http://localhost:11434/v1',
      },
      {
        name: 'OLLAMA_MODEL',
        comment:
          'Pulled beforehand with `ollama pull`. The instruct tag answers without reasoning first.',
        example: 'qwen3:4b-instruct',
      },
    ],
    setup: `const ollama = createOpenAI({
  baseURL: process.env.OLLAMA_URL || 'http://localhost:11434/v1',
  apiKey: 'ollama', // Unused, the SDK refuses to start without one
})`,
    code: `new AiSdkAgent({
    // .chat() rather than the provider itself: a local server answers on the
    // chat completions route, not on the Responses API
    model: ollama.chat(process.env.OLLAMA_MODEL || 'qwen3:4b-instruct'),
    providerOptions: { openai: { reasoningEffort: 'none' } },
    systemPrompt,
    tools,
  })`,
    docs: 'https://micdrop.dev/docs/local-models/agent',
  },

  // Text to speech
  {
    id: 'openai',
    kind: 'tts',
    label: 'OpenAI',
    dependencies: { '@micdrop/openai': '*' },
    imports: { '@micdrop/openai': ['OpenaiTTS'] },
    env: [OPENAI_KEY],
    code: `new OpenaiTTS({ apiKey: env('OPENAI_API_KEY'), voice: 'alloy' })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/openai',
  },
  {
    id: 'elevenlabs',
    kind: 'tts',
    label: 'ElevenLabs',
    dependencies: { '@micdrop/elevenlabs': '*' },
    imports: { '@micdrop/elevenlabs': ['ElevenLabsTTS'] },
    env: [
      ELEVENLABS_KEY,
      {
        name: 'ELEVENLABS_VOICE_ID',
        comment: 'Any voice of your library, Rachel by default',
        example: '21m00Tcm4TlvDq8ikWAM',
      },
    ],
    code: `new ElevenLabsTTS({
    apiKey: env('ELEVENLABS_API_KEY'),
    voiceId: process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM',
  })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/elevenlabs',
  },
  {
    id: 'cartesia',
    kind: 'tts',
    label: 'Cartesia',
    dependencies: { '@micdrop/cartesia': '*' },
    imports: { '@micdrop/cartesia': ['CartesiaTTS'] },
    env: [
      {
        name: 'CARTESIA_API_KEY',
        comment: 'https://play.cartesia.ai/keys',
        required: true,
      },
      {
        name: 'CARTESIA_VOICE_ID',
        comment: 'Any voice of the Cartesia library',
        example: 'a0e99841-438c-4a64-b679-ae501e7d6091',
      },
    ],
    code: `new CartesiaTTS({
    apiKey: env('CARTESIA_API_KEY'),
    modelId: 'sonic-3.6',
    voiceId:
      process.env.CARTESIA_VOICE_ID || 'a0e99841-438c-4a64-b679-ae501e7d6091',
  })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/cartesia',
  },
  {
    id: 'mistral',
    kind: 'tts',
    label: 'Mistral',
    hint: 'Voxtral',
    dependencies: { '@micdrop/mistral': '*' },
    imports: { '@micdrop/mistral': ['MistralTTS'] },
    env: [MISTRAL_KEY],
    code: `new MistralTTS({
    apiKey: env('MISTRAL_API_KEY'),
    voiceId: 'voice_3150',
  })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/mistral',
  },
  {
    id: 'gemini',
    kind: 'tts',
    label: 'Gemini',
    dependencies: { '@micdrop/gemini': '*' },
    imports: { '@micdrop/gemini': ['GeminiTTS'] },
    env: [GEMINI_KEY],
    code: `new GeminiTTS({ apiKey: env('GEMINI_API_KEY'), voice: 'Kore' })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/gemini',
  },
  {
    id: 'deepgram',
    kind: 'tts',
    label: 'Deepgram',
    hint: 'Aura-2',
    dependencies: { '@micdrop/deepgram': '*' },
    imports: { '@micdrop/deepgram': ['DeepgramTTS'] },
    env: [DEEPGRAM_KEY],
    code: `new DeepgramTTS({
    apiKey: env('DEEPGRAM_API_KEY'),
    voice: 'aura-2-thalia-en',
  })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/deepgram',
  },
  {
    id: 'inworld',
    kind: 'tts',
    label: 'Inworld',
    dependencies: { '@micdrop/inworld': '*' },
    imports: { '@micdrop/inworld': ['InworldTTS'] },
    env: [
      {
        name: 'INWORLD_API_KEY',
        comment:
          'The base64 key of the Inworld portal, https://platform.inworld.ai',
        required: true,
      },
    ],
    code: `new InworldTTS({
    apiKey: env('INWORLD_API_KEY'),
    voiceId: 'Dennis',
    modelId: 'inworld-tts-2',
  })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/inworld',
  },
  {
    id: 'gradium',
    kind: 'tts',
    label: 'Gradium',
    dependencies: { '@micdrop/gradium': '*' },
    imports: { '@micdrop/gradium': ['GradiumTTS'] },
    env: [
      GRADIUM_KEY,
      {
        name: 'GRADIUM_VOICE_ID',
        comment: 'Any voice of your Gradium account or catalog',
        example: 'Bla6SbVMczYnOhfK',
      },
    ],
    code: `new GradiumTTS({
    apiKey: env('GRADIUM_API_KEY'),
    voiceId: process.env.GRADIUM_VOICE_ID || 'Bla6SbVMczYnOhfK',
    region: 'eu',
  })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/gradium',
  },
  {
    id: 'grok',
    kind: 'tts',
    label: 'Grok',
    hint: 'xAI',
    dependencies: { '@micdrop/grok': '*', '@micdrop/openai': '*' },
    imports: { '@micdrop/grok': ['GrokTTS'] },
    env: [XAI_KEY],
    code: `new GrokTTS({
    apiKey: env('XAI_API_KEY'),
    voice: 'eve',
    language: 'en',
  })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/grok',
  },
  {
    id: 'kokoro',
    kind: 'tts',
    label: 'Kokoro',
    hint: 'local, no key, English',
    local: true,
    dependencies: { '@micdrop/kokoro': '*' },
    imports: { '@micdrop/kokoro': ['KokoroTTS'] },
    env: [],
    code: `new KokoroTTS({ voice: 'af_heart' })`,
    docs: 'https://micdrop.dev/docs/text-to-speech/kokoro',
  },

  // Speech to speech
  {
    id: 'openai',
    kind: 'realtime',
    label: 'OpenAI Realtime',
    dependencies: { '@micdrop/openai': '*' },
    imports: { '@micdrop/openai': ['OpenaiRealtime'] },
    env: [OPENAI_KEY],
    code: `new OpenaiRealtime({
    apiKey: env('OPENAI_API_KEY'),
    model: 'gpt-realtime-2.1',
    // Reasons as little as possible, so it answers sooner
    reasoningEffort: 'minimal',
    language: 'en',
    systemPrompt,
    tools,
  })`,
    docs: 'https://micdrop.dev/docs/realtime/openai-realtime',
  },
  {
    id: 'gemini',
    kind: 'realtime',
    label: 'Gemini Live',
    dependencies: { '@micdrop/gemini': '*' },
    imports: { '@micdrop/gemini': ['GeminiLive'] },
    env: [GEMINI_KEY],
    code: `new GeminiLive({
    apiKey: env('GEMINI_API_KEY'),
    model: 'gemini-3.8-live',
    systemPrompt,
    tools,
  })`,
    docs: 'https://micdrop.dev/docs/realtime/gemini-live',
  },
  {
    id: 'grok',
    kind: 'realtime',
    label: 'Grok Voice',
    hint: 'xAI',
    dependencies: { '@micdrop/grok': '*', '@micdrop/openai': '*' },
    imports: { '@micdrop/grok': ['GrokVoice'] },
    env: [XAI_KEY],
    code: `new GrokVoice({
    apiKey: env('XAI_API_KEY'),
    voice: 'eve',
    // Answers sooner without reasoning first
    reasoningEffort: 'none',
    language: 'en',
    systemPrompt,
    tools,
  })`,
    docs: 'https://micdrop.dev/docs/realtime/grok-voice',
  },
]

/** The providers of one kind, in the order they are offered */
export function providersOf(kind: ProviderKind): Provider[] {
  return PROVIDERS.filter((provider) => provider.kind === kind)
}

/** Finds a provider, or throws with the ids it accepts */
export function findProvider(kind: ProviderKind, id: string): Provider {
  const provider = PROVIDERS.find((p) => p.kind === kind && p.id === id)
  if (!provider) {
    const ids = providersOf(kind)
      .map((p) => p.id)
      .join(', ')
    throw new Error(`Unknown ${KIND_LABELS[kind]} "${id}", pick one of: ${ids}`)
  }
  return provider
}

export const KIND_LABELS: Record<ProviderKind, string> = {
  stt: 'speech to text',
  agent: 'agent',
  tts: 'text to speech',
  realtime: 'realtime model',
}

/** What the call runs on: a cascade of three providers, or one realtime model */
export type AiChoice =
  | { mode: 'cascade'; stt: string; agent: string; tts: string }
  | { mode: 'realtime'; realtime: string }

/** Ready made choices, offered first */
export const PRESETS: Record<
  string,
  AiChoice & { label: string; hint: string }
> = {
  openai: {
    label: 'OpenAI',
    hint: 'speech to text, GPT and voice, one key',
    mode: 'cascade',
    stt: 'openai',
    agent: 'openai',
    tts: 'openai',
  },
  'openai-realtime': {
    label: 'OpenAI Realtime',
    hint: 'one speech to speech model, one key',
    mode: 'realtime',
    realtime: 'openai',
  },
  'gemini-live': {
    label: 'Gemini Live',
    hint: 'one speech to speech model, one key',
    mode: 'realtime',
    realtime: 'gemini',
  },
  'grok-voice': {
    label: 'Grok Voice',
    hint: 'one speech to speech model by xAI, one key',
    mode: 'realtime',
    realtime: 'grok',
  },
  mistral: {
    label: 'Mistral',
    hint: 'Voxtral and Mistral Medium, one key',
    mode: 'cascade',
    stt: 'mistral',
    agent: 'mistral',
    tts: 'mistral',
  },
  europe: {
    label: 'European providers',
    hint: 'Speechmatics, Mistral and Gradium, on their EU endpoints',
    mode: 'cascade',
    stt: 'speechmatics',
    agent: 'mistral',
    tts: 'gradium',
  },
  local: {
    label: 'Local models',
    hint: 'Whisper, Ollama and Kokoro, no key, nothing leaves the machine',
    mode: 'cascade',
    stt: 'whisper',
    agent: 'ollama',
    tts: 'kokoro',
  },
}

/** The providers behind a choice */
export function resolveProviders(choice: AiChoice): Provider[] {
  if (choice.mode === 'realtime') {
    return [findProvider('realtime', choice.realtime)]
  }
  return [
    findProvider('stt', choice.stt),
    findProvider('agent', choice.agent),
    findProvider('tts', choice.tts),
  ]
}

/** Writes the `ai.ts` file of a project */
export function renderAiFile(choice: AiChoice): string {
  const providers = resolveProviders(choice)

  // Imports, merged by module and sorted like Prettier with the import sort
  // plugin would
  const imports = new Map<string, Set<string>>()
  for (const provider of providers) {
    for (const [module, names] of Object.entries(provider.imports)) {
      const set = imports.get(module) ?? new Set()
      names.forEach((name) => set.add(name))
      imports.set(module, set)
    }
  }
  imports.set('@micdrop/server', new Set(['Tool']))
  const importLines = [...imports.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([module, names]) => {
      const list = [...names].sort().join(', ')
      return module === '@micdrop/server'
        ? `import type { ${list} } from '${module}'`
        : `import { ${list} } from '${module}'`
    })

  const usesEnv = providers.some((p) => p.code.includes('env('))
  const setups = [...new Set(providers.map((p) => p.setup).filter(Boolean))]

  // The code of each provider is written for the top level of an object
  const code = providers.map((p) => p.code.replace(/\n/g, '\n  '))
  const body =
    choice.mode === 'realtime'
      ? `  return {
    // Hears the user and answers with its own voice
    // ${providers[0].docs}
    realtime: ${code[0]},
  }`
      : `  return {
    // The ears, speech to text
    // ${providers[0].docs}
    stt: ${code[0]},

    // The brain, an LLM that writes the answers
    // ${providers[1].docs}
    agent: ${code[1]},

    // The mouth, text to speech
    // ${providers[2].docs}
    tts: ${code[2]},
  }`

  const envHelper = usesEnv
    ? `
/** Reads a variable of .env, and stops the server when it is missing */
function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(\`\${name} is missing, set it in .env\`)
  return value
}
`
    : ''

  // The keys are read once, when the server starts, so a missing one stops
  // it right away rather than during the first call
  const requiredKeys = [
    ...new Set(
      providers.flatMap((p) =>
        p.env.filter((e) => e.required).map((e) => e.name)
      )
    ),
  ]
  const check = requiredKeys.length
    ? `\n// Checked when the server starts rather than during the first call\n${requiredKeys.map((key) => `env('${key}')`).join('\n')}\n`
    : ''

  return `// The AI providers of a call, picked when the project was created.
// Swap any of them for another one: https://micdrop.dev/docs/providers

${importLines.join('\n')}
${setups.length ? `\n${setups.join('\n\n')}\n` : ''}
export interface AiOptions {
  /** What the assistant is and how it speaks */
  systemPrompt: string
  /** Functions the assistant can call during the call */
  tools?: Tool[]
}

/** Builds the AI of one call, to spread into the MicdropServer options */
export function createAi({ systemPrompt, tools }: AiOptions) {
${body}
}
${envHelper}${check}`
}

/** Writes the variables of `.env.example` the providers read */
export function renderEnvVars(choice: AiChoice): string {
  const seen = new Set<string>()
  const blocks: string[] = []
  for (const provider of resolveProviders(choice)) {
    for (const variable of provider.env) {
      if (seen.has(variable.name)) continue
      seen.add(variable.name)
      blocks.push(
        `# ${variable.comment}\n${variable.name}=${variable.example ?? ''}`
      )
    }
  }
  return blocks.join('\n\n')
}

/** The packages the providers need */
export function providerDependencies(choice: AiChoice): Record<string, string> {
  return Object.assign(
    {},
    ...resolveProviders(choice).map((provider) => provider.dependencies)
  )
}
