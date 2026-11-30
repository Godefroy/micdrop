// A phone number answered by a voice agent, which can also place calls.
// The telephony provider calls a webhook when a call comes in, the server
// answers with a document that streams the call to a WebSocket of this server,
// and a telephony transport runs the call there with Micdrop.
// https://micdrop.dev/docs/transports/telephony

import { createServer } from 'node:http'
import {
  dtmfInput,
  endCallTool,
  idleTimeout,
  MicdropServer,
  Tool,
  waitForParams,
} from '@micdrop/server'
import {
  answeringMachine,
  sendDtmfTool,
  TelephonyTransport,
  transferCallTool,
} from '@micdrop/telephony'
// Loads Silero, which finds the turns of the caller on the server
import '@micdrop/silero/node'
import { WebSocketServer } from 'ws'
import { createAi } from './ai'
import { recordCall } from './recording'
import * as telephony from './telephony'
import { verifySignatures } from './webhooks'

const env = process.env
const PORT = Number(env.PORT || 3001)
const host = env.PUBLIC_HOST || `localhost:${PORT}`

const SYSTEM_PROMPT = `You answer the phone for a small company.
Your answers are spoken on a phone line, so keep them short and conversational.
When the caller says goodbye, end the call.`

/** Functions the assistant can call during the call */
function createTools(outbound: boolean): Tool[] {
  // https://micdrop.dev/docs/server/tools
  const tools: Tool[] = [
    // Hangs up once the goodbye has played
    // https://micdrop.dev/docs/server/auto-end-call
    endCallTool(),
  ]
  // Sends the caller to a person, once the announcement has played
  // https://micdrop.dev/docs/transports/call-transfer
  if (env.TRANSFER_NUMBER && telephony.canUseApi) {
    tools.push(
      transferCallTool({
        to: env.TRANSFER_NUMBER,
        mode: env.TRANSFER_MODE === 'warm' ? 'warm' : 'cold',
      })
    )
  }
  // Calling a company, the assistant may meet its phone menu
  if (outbound) tools.push(sendDtmfTool())
  return tools
}

/** Runs a call once the provider opened its stream */
async function runCall(transport: TelephonyTransport) {
  const params = await waitForParams(transport, (value) => value)
  const outbound =
    transport.call.direction === 'outbound' || params.direction === 'outbound'
  console.log('Call started', transport.call, params)

  const tools = createTools(outbound)
  const transfers = tools.some((tool) => tool.name === 'transfer_call')
  const server = new MicdropServer(transport, {
    // A phone line has no client to find the turns, the server does it
    // https://micdrop.dev/docs/server/vad
    turns: { vad: 'silero' },

    // Spoken as soon as the call connects
    // https://micdrop.dev/docs/server/first-message
    firstMessage: outbound
      ? 'Hello, this is the assistant of Acme calling. Do you have a minute?'
      : 'Hello, thanks for calling. How can I help you?',

    // The providers picked when the project was created, in ai.ts
    ...createAi({
      systemPrompt: transfers
        ? `${SYSTEM_PROMPT}\nWhen the caller asks for a person, transfer the call.`
        : SYSTEM_PROMPT,
      tools,
    }),
  })

  // Keys pressed on the keypad become what the caller said
  // https://micdrop.dev/docs/transports/phone-keypad
  dtmfInput(server)

  // "Are you still there?" after 10 s of silence, then goodbye
  idleTimeout(server, { timeout: 10000 })

  // A voicemail that picks up an outbound call gets a message, then the call
  // ends
  if (outbound) {
    answeringMachine(server, {
      message: 'Hi, this is Acme. Please call us back. Goodbye!',
    })
  }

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

/**
 * Places a call: `POST /call` with `{ "to": "+14155550100" }` and the header
 * `Authorization: Bearer <OUTBOUND_API_KEY>`
 */
async function placeCall(authorization: string | undefined, body: string) {
  if (!env.OUTBOUND_API_KEY || !env.OUTBOUND_NUMBER || !telephony.placeCall) {
    return { status: 404 }
  }
  if (authorization !== `Bearer ${env.OUTBOUND_API_KEY}`) {
    return { status: 401 }
  }
  const { to } = JSON.parse(body || '{}')
  if (typeof to !== 'string' || !/^\+[1-9]\d{5,14}$/.test(to)) {
    return { status: 400, body: { error: 'to: a number in E.164 format' } }
  }
  const call = await telephony.placeCall({
    to,
    from: env.OUTBOUND_NUMBER,
    host,
  })
  return { status: 200, body: call }
}

const http = createServer(async (request, response) => {
  try {
    const href = `https://${host}${request.url ?? '/'}`
    const url = new URL(href)
    // Kept as received, since the signature covers it
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString()

    if (url.pathname === '/call' && request.method === 'POST') {
      const result = await placeCall(request.headers.authorization, body)
      response.writeHead(result.status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(result.body ?? {}))
      return
    }

    const webhook = telephony.webhooks[url.pathname]
    if (!webhook) {
      response.writeHead(404).end()
      return
    }
    const webhookRequest = {
      url,
      href,
      method: request.method ?? 'GET',
      headers: request.headers,
      body,
    }
    if (verifySignatures && !telephony.isSigned(webhookRequest)) {
      console.warn(
        `Refused ${url.pathname}: its signature does not match. Check that PUBLIC_HOST is the host ${telephony.provider} calls.`
      )
      response.writeHead(telephony.refusedStatus).end()
      return
    }
    const answer = await webhook(webhookRequest)
    if (!answer) {
      response.writeHead(204).end()
      return
    }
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
  if (!verifySignatures) {
    console.warn('Webhook signatures are not checked (VERIFY_SIGNATURES=false)')
  }
})
