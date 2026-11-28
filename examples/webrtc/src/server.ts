// Server side of the call, over WebRTC.
// The page posts its offer here, the server answers it, and the call then
// runs on Opus tracks and a data channel, with the same Micdrop server as over
// a WebSocket.
// https://micdrop.dev/docs/transports/webrtc

import { createServer } from 'node:http'
import { OpenaiAgent, OpenaiSTT, OpenaiTTS } from '@micdrop/openai'
import { MicdropServer } from '@micdrop/server'
import { WebRtcTransport } from '@micdrop/webrtc/server'

const PORT = 8101
const apiKey = process.env.OPENAI_API_KEY || ''

const server = createServer(async (request, response) => {
  // The page is served by Vite on another port
  response.setHeader('Access-Control-Allow-Origin', '*')
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  if (request.method === 'OPTIONS') return response.end()
  if (request.method !== 'POST' || request.url !== '/call') {
    response.writeHead(404).end()
    return
  }

  let body = ''
  for await (const chunk of request) body += chunk

  try {
    // Answers the offer, the params of the call travel with it
    const transport = await WebRtcTransport.accept(JSON.parse(body))

    new MicdropServer(transport, {
      firstMessage: 'Hi! What can I do for you?',
      agent: new OpenaiAgent({
        apiKey,
        systemPrompt:
          'You are a friendly assistant. Your answers are spoken out loud, so keep them short and conversational.',
      }),
      stt: new OpenaiSTT({ apiKey, language: 'en' }),
      tts: new OpenaiTTS({ apiKey, voice: 'alloy' }),
    })

    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(transport.answer))
  } catch (error) {
    console.error(error)
    response.writeHead(400).end('Invalid offer')
  }
})

server.listen(PORT, () => {
  console.log(`Micdrop WebRTC server listening on http://localhost:${PORT}`)
})
