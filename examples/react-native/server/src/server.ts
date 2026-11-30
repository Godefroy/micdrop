// Server side of the call, the same one a browser would talk to.
// It lets Micdrop orchestrate the three AI steps: transcribe what the user
// says, answer with an LLM, speak the answer out loud. The app reaches it
// over a WebSocket, or over WebRTC when switched to it.
// https://micdrop.dev/docs/server

import { createServer } from 'node:http'
import { OpenaiAgent, OpenaiSTT, OpenaiTTS } from '@micdrop/openai'
import { MicdropConfig, MicdropServer } from '@micdrop/server'
import { WebRtcTransport } from '@micdrop/webrtc/server'
import { WebSocketServer } from 'ws'
// Loads Silero, which finds the turns of the WebRTC calls on the server
import '@micdrop/silero/node'

const PORT = 8087
const apiKey = process.env.OPENAI_API_KEY || ''

/** The AI steps of a call, whatever carries it */
function callConfig(): MicdropConfig {
  return {
    // Spoken right away, so the user hears a voice before the LLM has run.
    // https://micdrop.dev/docs/server/first-message
    firstMessage: 'Hi! What can I do for you?',

    // The brain, an LLM that writes the answers.
    // https://micdrop.dev/docs/agents/openai
    agent: new OpenaiAgent({
      apiKey,
      systemPrompt:
        'You are a friendly assistant on a phone. Your answers are spoken out loud, so keep them short and conversational.',
    }),

    // The ears, speech to text.
    stt: new OpenaiSTT({ apiKey, language: 'en' }),

    // The conversation shows the answer as the agent writes it, ahead of the
    // voice that reads it out.
    // https://micdrop.dev/docs/server/partial-messages
    partialMessages: true,

    // The mouth, text to speech.
    tts: new OpenaiTTS({ apiKey, voice: 'alloy' }),
  }
}

const http = createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/call') {
    response.writeHead(404).end()
    return
  }

  // A WebRTC call: the app posts its offer, the server answers it
  // https://micdrop.dev/docs/transports/webrtc
  let body = ''
  for await (const chunk of request) body += chunk
  try {
    const transport = await WebRtcTransport.accept(JSON.parse(body))
    new MicdropServer(transport, {
      ...callConfig(),
      // react-native-webrtc sends the microphone without handing its samples
      // to the app, so the server finds the turns
      // https://micdrop.dev/docs/server/vad
      turns: { vad: 'silero' },
    })
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(transport.answer))
  } catch (error) {
    console.error(error)
    response.writeHead(400).end('Invalid offer')
  }
})

// A WebSocket call, one per connection, on the same port
// https://micdrop.dev/docs/server/installation
const sockets = new WebSocketServer({ server: http })
sockets.on('connection', (socket) => {
  new MicdropServer(socket, callConfig())
})

// Listening on every interface, so a phone on the same Wi-Fi can reach it
http.listen(PORT, '0.0.0.0', () => {
  console.log(`Micdrop server listening on ws://0.0.0.0:${PORT}`)
  console.log(`WebRTC offers answered on http://0.0.0.0:${PORT}/call`)
})
