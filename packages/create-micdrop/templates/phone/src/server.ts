// A phone number answered by a voice agent.
// The telephony provider calls a webhook when a call comes in, the server
// answers with a document that streams the call to a WebSocket of this server,
// and a telephony transport runs the call there with Micdrop.
// https://micdrop.dev/docs/transports/telephony

import { createServer } from 'node:http'
import {
  endCallTool,
  MicdropServer,
  Tool,
  waitForParams,
} from '@micdrop/server'
import { TelephonyTransport } from '@micdrop/telephony'
// Loads Silero, which finds the turns of the caller on the server
import '@micdrop/vad/node'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { createAi } from './ai'
import { recordCall } from './recording'
import * as telephony from './telephony'

const PORT = Number(process.env.PORT || 3001)
const host = process.env.PUBLIC_HOST || `localhost:${PORT}`
const transferNumber = process.env.TRANSFER_NUMBER

const SYSTEM_PROMPT = `You answer the phone for a small company.
Your answers are spoken on a phone line, so keep them short and conversational.
When the caller says goodbye, end the call.`

/** Runs a call once the provider opened its stream */
async function runCall(transport: TelephonyTransport) {
  const params = await waitForParams(transport, (value) => value)
  console.log('Call started', transport.call, params)

  // Functions the assistant can call during the call
  // https://micdrop.dev/docs/server/tools
  const tools: Tool[] = [
    // Hangs up once the goodbye has played
    // https://micdrop.dev/docs/server/auto-end-call
    endCallTool(),
  ]
  if (transferNumber && telephony.transferCall) {
    const transferCall = telephony.transferCall
    tools.push({
      name: 'transfer_call',
      description:
        'Transfers the caller to a person. Call it only when the caller asks for a human, after telling them you are transferring them.',
      inputSchema: z.object({}),
      execute: async () => {
        // Lets the sentence announcing the transfer play first
        await transport.waitForPlayback()
        await transferCall(transport, transferNumber)
        return 'Transferred'
      },
    })
  }

  const server = new MicdropServer(transport, {
    // A phone line has no client to find the turns, the server does it
    // https://micdrop.dev/docs/server/vad
    turns: { vad: 'silero' },

    // Spoken as soon as the call connects
    // https://micdrop.dev/docs/server/first-message
    firstMessage: 'Hello, thanks for calling. How can I help you?',

    // The providers picked when the project was created, in ai.ts
    ...createAi({
      systemPrompt: transferNumber
        ? `${SYSTEM_PROMPT}\nWhen the caller asks for a person, transfer the call.`
        : SYSTEM_PROMPT,
      tools,
    }),
  })

  // Keys pressed on the phone
  transport.on('Dtmf', (digit) => console.log(`Key ${digit} pressed`))

  // Saves the call, audio and transcript, when RECORDINGS_DIR is set
  recordCall(server, transport)

  // The report of the call, once it is over: store it, send it to your CRM
  server.on('End', ({ conversation, duration }) => {
    console.log(`Call ended after ${duration} s`)
    for (const item of conversation) {
      if (item.role === 'user' || item.role === 'assistant') {
        console.log(`  ${item.role}: ${item.content}`)
      }
    }
  })
}

const http = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', `https://${host}`)
    const handler = telephony.webhooks[url.pathname]
    if (!handler) {
      response.writeHead(404).end()
      return
    }
    let body = ''
    for await (const chunk of request) body += chunk
    const answer = await handler({ url, body, host })
    response.writeHead(200, { 'Content-Type': answer.contentType })
    response.end(answer.body)
  } catch (error) {
    console.error(error)
    if (!response.headersSent) response.writeHead(500).end()
  }
})

// The WebSocket the provider streams each call to
const wss = new WebSocketServer({ noServer: true })
http.on('upgrade', (request, socket, head) => {
  const { pathname } = new URL(request.url ?? '/', 'ws://localhost')
  if (pathname !== telephony.streamPath) return socket.destroy()
  wss.handleUpgrade(request, socket, head, (ws) => {
    runCall(telephony.createTransport(ws)).catch((error) => {
      console.error(error)
      ws.close(1011)
    })
  })
})

http.listen(PORT, () => {
  console.log(`Phone agent listening on http://localhost:${PORT}`)
  console.log(`${telephony.provider} reaches it at https://${host}`)
  for (const path of Object.keys(telephony.webhooks)) {
    console.log(`  webhook https://${host}${path}`)
  }
})
