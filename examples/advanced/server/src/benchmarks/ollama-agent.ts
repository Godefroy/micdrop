// Checks that a small local model answers, and how it handles the tool calls
// Micdrop adds on every turn (auto end call, semantic turn, noise filtering).
//
// OLLAMA_MODEL picks the model and OLLAMA_LANG the language, so the same four
// turns compare two models, or one model in two languages:
//   OLLAMA_MODEL=hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M OLLAMA_LANG=en-US
// LOCAL_PROVIDER=llamacpp runs them on llama-server instead, at LLAMA_CPP_URL,
// with the model that server was started with.
import * as dotenv from 'dotenv'
dotenv.config()

import { createProviders } from '../providers'

const LANG = process.env.OLLAMA_LANG || 'fr-FR'
const PROVIDER = process.env.LOCAL_PROVIDER || 'ollama'

const TURNS_BY_LANG: Record<string, string[]> = {
  'fr-FR': [
    'Bonjour, comment ça va ?',
    'Quelle heure est-il', // Unfinished sentence: semanticTurnTool should wait
    'euh', // Meaningless: ignoreNoiseTool should skip
    'Merci, au revoir !', // endCallTool should fire
  ],
  'en-US': [
    'Hello, how are you?',
    'What time is it', // Unfinished sentence: semanticTurnTool should wait
    'uh', // Meaningless: ignoreNoiseTool should skip
    'Thanks, goodbye!', // endCallTool should fire
  ],
}

const TURNS = TURNS_BY_LANG[LANG] || TURNS_BY_LANG['fr-FR']

async function main() {
  const { agent } = await createProviders(
    {
      agent: {
        provider: PROVIDER,
        model:
          process.env.OLLAMA_MODEL ||
          (PROVIDER === 'ollama' ? 'qwen3:4b-instruct' : undefined),
      },
      stt: { provider: 'mock' },
      tts: { provider: 'mock' },
    },
    LANG
  )
  agent.addTool({
    name: 'get_time',
    description: 'Get the current time',
    execute: () => new Date().toLocaleTimeString(LANG),
  })

  agent.on('SkipAnswer', () => console.log('   -> SkipAnswer'))
  agent.on('EndCall', () => console.log('   -> EndCall'))
  agent.on('CancelLastUserMessage', () =>
    console.log('   -> CancelLastUserMessage')
  )
  agent.on('ToolCall', (call) => console.log('   -> ToolCall', call.name))

  for (const message of TURNS) {
    console.log(`\nUser: "${message}"`)
    agent.addUserMessage(message)
    const started = Date.now()
    let firstChunk = 0
    let answer = ''
    const stream = agent.answer()
    stream.on('data', (chunk: Buffer) => {
      if (!firstChunk) firstChunk = Date.now()
      answer += chunk.toString('utf-8')
    })
    await new Promise((resolve) => stream.on('end', resolve))
    console.log(
      `   first token ${firstChunk ? firstChunk - started : '-'}ms, ` +
        `total ${Date.now() - started}ms`
    )
    console.log(`   Assistant: "${answer.trim()}"`)
  }
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
