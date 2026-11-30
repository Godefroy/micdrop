// The templates a project can start from, in the `templates` folder of the
// package. Each one is a small project that runs as it is once its `ai.ts`,
// written from the providers picked, and its `.env` are added.

export interface Template {
  id: string
  label: string
  hint: string
  /** Where the generated `ai.ts` goes */
  aiFile: string
  /** The folder holding `.env.example` and `.env` */
  envDir: string
  /** Field of package.json the providers are added to */
  dependencyField: 'dependencies' | 'devDependencies'
  /** Asks for a telephony provider, a folder of `telephony/` */
  telephony?: boolean
  /** The tsconfig that covers the server, typechecked by the tests */
  serverTsconfig: string
  /** What to open once the project runs */
  nextStep: string
}

export const TEMPLATES: Template[] = [
  {
    id: 'nextjs',
    label: 'Next.js',
    hint: 'Next.js app and a Node WebSocket server',
    aiFile: 'server/ai.ts',
    envDir: '.',
    dependencyField: 'dependencies',
    serverTsconfig: 'tsconfig.server.json',
    nextStep: 'Open http://localhost:3000 and start a call',
  },
  {
    id: 'vite-react',
    label: 'Vite + React',
    hint: 'React app built with Vite, Fastify server',
    aiFile: 'src/server/ai.ts',
    envDir: '.',
    dependencyField: 'dependencies',
    serverTsconfig: 'tsconfig.server.json',
    nextStep: 'Open http://localhost:5173 and start a call',
  },
  {
    id: 'expo',
    label: 'Expo',
    hint: 'iOS and Android app with React Native, Node server',
    aiFile: 'server/ai.ts',
    envDir: 'server',
    dependencyField: 'devDependencies',
    serverTsconfig: 'server/tsconfig.json',
    nextStep: 'Run the app on a simulator or a phone, as the README explains',
  },
  {
    id: 'phone',
    label: 'Phone agent',
    hint: 'Answers a phone number: Twilio, Telnyx, Vonage or Plivo',
    aiFile: 'src/ai.ts',
    envDir: '.',
    dependencyField: 'dependencies',
    telephony: true,
    serverTsconfig: 'tsconfig.json',
    nextStep: 'Expose the server with a tunnel and point your number to it',
  },
  {
    id: 'node',
    label: 'Node server',
    hint: 'A WebSocket server alone, for any client',
    aiFile: 'src/ai.ts',
    envDir: '.',
    dependencyField: 'dependencies',
    serverTsconfig: 'tsconfig.json',
    nextStep: 'Connect a Micdrop client to ws://localhost:3001',
  },
]

export interface TelephonyProvider {
  id: string
  label: string
  hint: string
}

export const TELEPHONY_PROVIDERS: TelephonyProvider[] = [
  { id: 'twilio', label: 'Twilio', hint: 'also SignalWire' },
  { id: 'telnyx', label: 'Telnyx', hint: 'Call Control' },
  { id: 'vonage', label: 'Vonage', hint: 'Voice API' },
  { id: 'plivo', label: 'Plivo', hint: 'Voice API' },
]

export function findTemplate(id: string): Template {
  const template = TEMPLATES.find((t) => t.id === id)
  if (!template) {
    const ids = TEMPLATES.map((t) => t.id).join(', ')
    throw new Error(`Unknown template "${id}", pick one of: ${ids}`)
  }
  return template
}

export function findTelephony(id: string): TelephonyProvider {
  const provider = TELEPHONY_PROVIDERS.find((t) => t.id === id)
  if (!provider) {
    const ids = TELEPHONY_PROVIDERS.map((t) => t.id).join(', ')
    throw new Error(`Unknown telephony provider "${id}", pick one of: ${ids}`)
  }
  return provider
}
