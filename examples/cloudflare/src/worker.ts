// Server side of the call, on Cloudflare Workers.
// The Worker serves the page and hands each call to a Durable Object of its
// own, which holds the socket of the browser and lets Micdrop orchestrate the
// three AI steps: transcribe what the user says, answer with an LLM, speak
// the answer out loud.
// https://micdrop.dev/docs/server/cloudflare-workers

import { OpenaiAgent, OpenaiSTT, OpenaiTTS } from '@micdrop/openai'
import {
  MicdropConfig,
  MicdropServer,
  MockAgent,
  MockSTT,
} from '@micdrop/server'
import { DurableObject } from 'cloudflare:workers'

declare global {
  interface Env {
    /** From .dev.vars locally, `wrangler secret put` once deployed */
    OPENAI_API_KEY?: string
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname !== '/call') {
      return new Response('Not found', { status: 404 })
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 })
    }
    // A new Durable Object for each call
    const call = env.VOICE_CALL.get(env.VOICE_CALL.newUniqueId())
    return call.fetch(request)
  },
} satisfies ExportedHandler<Env>

/** One call, from the first word to the hang up */
export class VoiceCall extends DurableObject<Env> {
  async fetch(): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair())
    server.accept()

    // One call per socket, as with a Node server.
    // https://micdrop.dev/docs/server/installation
    const call = new MicdropServer(server, getConfig(this.env))
    call.on('End', ({ duration }) => {
      console.log(`Call ended after ${duration} s`)
    })

    return new Response(null, { status: 101, webSocket: client })
  }
}

function getConfig(env: Env): MicdropConfig {
  const apiKey = env.OPENAI_API_KEY
  // Without a key, mock models answer in text, to try the Worker for free
  if (!apiKey) {
    return {
      firstMessage: 'Hi! I am a mock assistant.',
      agent: new MockAgent(),
      stt: new MockSTT(),
    }
  }
  return {
    // Spoken right away, so the user hears a voice before the LLM has run.
    // https://micdrop.dev/docs/server/first-message
    firstMessage: 'Hi! What can I do for you?',

    // The brain, an LLM that writes the answers.
    // https://micdrop.dev/docs/agents/openai
    agent: new OpenaiAgent({
      apiKey,
      systemPrompt:
        'You are a friendly assistant. Your answers are spoken out loud, so keep them short and conversational.',
    }),

    // The ears, speech to text, over a WebSocket to OpenAI.
    stt: new OpenaiSTT({ apiKey, language: 'en' }),

    // The mouth, text to speech.
    tts: new OpenaiTTS({ apiKey, voice: 'alloy' }),
  }
}
