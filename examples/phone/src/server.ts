// A phone number answered by a voice agent.
// Each provider calls a webhook when a call comes in, the server answers with
// a document that streams the call to a WebSocket of this server, and a
// telephony transport runs the call there with Micdrop.
// https://micdrop.dev/docs/transports/telephony

import { createServer, IncomingMessage, ServerResponse } from 'node:http'
import { OpenaiAgent, OpenaiSTT, OpenaiTTS } from '@micdrop/openai'
import { loadRnnoise, RnnoiseFilter } from '@micdrop/rnnoise'
import { endCallTool, MicdropServer, waitForParams } from '@micdrop/server'
import {
  PlivoTransport,
  plivoStreamXml,
  TelephonyTransport,
  TelnyxTransport,
  telnyxStreamOptions,
  TwilioTransport,
  twilioStreamTwiml,
  VonageTransport,
  vonageConnectNcco,
} from '@micdrop/telephony'
import { WebSocket, WebSocketServer } from 'ws'
// Loads Silero, which finds the turns of the caller on the server
import '@micdrop/vad/node'

const PORT = 8102
const host = process.env.PUBLIC_HOST || `localhost:${PORT}`
const apiKey = process.env.OPENAI_API_KEY || ''

// Compiles the noise suppression once, before the first call
await loadRnnoise()

/** Runs a call once the provider opened its stream */
async function runCall(transport: TelephonyTransport) {
  const params = await waitForParams(transport, (value) => value)
  console.log('Call started', transport.call, params)

  const server = new MicdropServer(transport, {
    // A phone line has no client to find the turns, the server does it
    // https://micdrop.dev/docs/server/vad
    turns: { vad: 'silero' },
    // Removes the noise around the caller before the VAD and the STT hear it
    // https://micdrop.dev/docs/server/audio-filters
    audioFilters: [new RnnoiseFilter()],
    firstMessage: 'Hello, thanks for calling. How can I help you?',
    agent: new OpenaiAgent({
      apiKey,
      systemPrompt:
        'You answer the phone for a small company. Your answers are spoken on a phone line, so keep them short and conversational.',
      // Lets the agent hang up once the caller says goodbye
      tools: [endCallTool()],
    }),
    stt: new OpenaiSTT({ apiKey, language: 'en' }),
    tts: new OpenaiTTS({ apiKey, voice: 'alloy' }),
  })

  // Keys pressed on the phone
  transport.on('Dtmf', (digit) => console.log(`Key ${digit} pressed`))
  server.on('End', ({ duration }) => console.log(`Call ended after ${duration} s`))
}

// The WebSocket each provider streams its calls to
const streams: Record<string, (socket: WebSocket) => TelephonyTransport> = {
  '/twilio/stream': (socket) => new TwilioTransport(socket),
  '/vonage/stream': (socket) => new VonageTransport(socket),
  '/telnyx/stream': (socket) =>
    new TelnyxTransport(socket, { apiKey: process.env.TELNYX_API_KEY }),
  '/plivo/stream': (socket) =>
    new PlivoTransport(socket, {
      authId: process.env.PLIVO_AUTH_ID,
      authToken: process.env.PLIVO_AUTH_TOKEN,
    }),
}

// The webhooks that answer a call
async function handleWebhook(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? '/', `https://${host}`)
  let body = ''
  for await (const chunk of request) body += chunk

  switch (url.pathname) {
    // https://micdrop.dev/docs/transports/twilio
    case '/twilio/voice': {
      const form = new URLSearchParams(body)
      response.writeHead(200, { 'Content-Type': 'text/xml' })
      response.end(
        twilioStreamTwiml({
          url: `wss://${host}/twilio/stream`,
          parameters: { caller: form.get('From') ?? '' },
        })
      )
      return
    }

    // https://micdrop.dev/docs/transports/vonage
    case '/vonage/answer': {
      const call = Object.fromEntries(url.searchParams)
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(
        JSON.stringify(
          vonageConnectNcco({ url: `wss://${host}/vonage/stream`, call })
        )
      )
      return
    }

    // https://micdrop.dev/docs/transports/telnyx
    case '/telnyx/webhook': {
      response.writeHead(200).end()
      const { data } = JSON.parse(body || '{}')
      if (data?.event_type !== 'call.initiated') return
      await fetch(
        `https://api.telnyx.com/v2/calls/${data.payload.call_control_id}/actions/answer`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.TELNYX_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(
            telnyxStreamOptions({ url: `wss://${host}/telnyx/stream` })
          ),
        }
      )
      return
    }

    // https://micdrop.dev/docs/transports/plivo
    case '/plivo/answer': {
      response.writeHead(200, { 'Content-Type': 'text/xml' })
      response.end(plivoStreamXml({ url: `wss://${host}/plivo/stream` }))
      return
    }

    default:
      response.writeHead(404).end()
  }
}

const http = createServer((request, response) => {
  handleWebhook(request, response).catch((error) => {
    console.error(error)
    if (!response.headersSent) response.writeHead(500).end()
  })
})

const wss = new WebSocketServer({ noServer: true })
http.on('upgrade', (request, socket, head) => {
  const createTransport = streams[new URL(request.url ?? '/', 'ws://x').pathname]
  if (!createTransport) return socket.destroy()
  wss.handleUpgrade(request, socket, head, (ws) => {
    runCall(createTransport(ws)).catch((error) => {
      console.error(error)
      ws.close(1011)
    })
  })
})

http.listen(PORT, () => {
  console.log(`Micdrop phone server listening on http://localhost:${PORT}`)
  console.log(`Webhooks expect it at https://${host}`)
})
