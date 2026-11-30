// A phone number answered by a voice agent, which can also place calls.
// Each provider calls a webhook when a call comes in, the server answers with
// a document that streams the call to a WebSocket of this server, and a
// telephony transport runs the call there with Micdrop.
// https://micdrop.dev/docs/transports/telephony
//
// Optional, each enabled by its variables in .env:
// - a transfer to a person, cold or warm (TRANSFER_NUMBER)
// - outbound calls that leave a voicemail on a machine (POST /<provider>/call,
//   with OUTBOUND_API_KEY)
// On by default: the webhooks a provider did not sign are refused.
// Always on: RNNoise removes the noise around the caller.
// Always on: the keypad goes into the conversation, and the assistant checks
// in when the caller stays silent.

import { readFileSync } from 'node:fs'
import { createServer, IncomingMessage, ServerResponse } from 'node:http'
import { OpenaiAgent, OpenaiSTT, OpenaiTTS } from '@micdrop/openai'
import { loadRnnoise, RnnoiseFilter } from '@micdrop/rnnoise'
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
  plivoCall,
  plivoStreamXml,
  plivoTransferXml,
  PlivoTransport,
  sendDtmfTool,
  TelephonyCalls,
  TelephonyTransport,
  telnyxCall,
  telnyxStreamOptions,
  TelnyxTransport,
  transferCallTool,
  twilioCall,
  twilioStreamTwiml,
  TwilioTransport,
  validatePlivoSignature,
  validateTelnyxSignature,
  validateTwilioSignature,
  validateVonageSignature,
  vonageCall,
  vonageConnectNcco,
  VonageTransport,
} from '@micdrop/telephony'
import { WebSocket, WebSocketServer } from 'ws'
// Loads Silero, which finds the turns of the caller on the server
import '@micdrop/silero/node'

const PORT = 8102
const env = process.env
const host = env.PUBLIC_HOST || `localhost:${PORT}`
const apiKey = env.OPENAI_API_KEY || ''

// Credentials of the providers, for transfers, keys and outbound calls
const twilio = {
  accountSid: env.TWILIO_ACCOUNT_SID || '',
  authToken: env.TWILIO_AUTH_TOKEN || '',
}
const vonage = {
  applicationId: env.VONAGE_APPLICATION_ID || '',
  privateKey: env.VONAGE_PRIVATE_KEY_PATH
    ? readFileSync(env.VONAGE_PRIVATE_KEY_PATH, 'utf8')
    : '',
}
const telnyx = {
  apiKey: env.TELNYX_API_KEY || '',
  connectionId: env.TELNYX_CONNECTION_ID || '',
}
const plivo = {
  authId: env.PLIVO_AUTH_ID || '',
  authToken: env.PLIVO_AUTH_TOKEN || '',
}

// The calls under way, for what the providers report to a webhook
const calls = new TelephonyCalls()

// Refuses the webhooks a provider did not sign, unless VERIFY_SIGNATURES=false
// https://micdrop.dev/docs/transports/telephony#securing-the-webhooks
const verifySignatures = env.VERIFY_SIGNATURES !== 'false'
const PROVIDERS = ['twilio', 'vonage', 'telnyx', 'plivo']

/** Whether the provider signed a request, with the secret of its account */
function isSigned(
  provider: string,
  request: IncomingMessage,
  href: string,
  body: string
): boolean {
  const header = (name: string) => {
    const value = request.headers[name]
    return Array.isArray(value) ? value[0] : value
  }
  const secrets: Record<string, string | undefined> = {
    twilio: env.TWILIO_AUTH_TOKEN,
    vonage: env.VONAGE_SIGNATURE_SECRET,
    telnyx: env.TELNYX_PUBLIC_KEY,
    plivo: env.PLIVO_AUTH_TOKEN,
  }
  const secret = secrets[provider]
  if (!secret) {
    console.warn(
      `Refused a webhook of ${provider}: set the secret it signs with in .env, or VERIFY_SIGNATURES=false`
    )
    return false
  }
  switch (provider) {
    case 'twilio':
      return validateTwilioSignature({
        authToken: secret,
        signature: header('x-twilio-signature'),
        url: href,
        params: new URLSearchParams(body),
      })
    case 'vonage':
      return validateVonageSignature({
        signatureSecret: secret,
        authorization: header('authorization'),
        body,
      })
    case 'telnyx':
      return validateTelnyxSignature({
        publicKey: secret,
        signature: header('telnyx-signature-ed25519'),
        timestamp: header('telnyx-timestamp'),
        body,
      })
    case 'plivo':
      return validatePlivoSignature({
        authToken: secret,
        signature: header('x-plivo-signature-v3'),
        nonce: header('x-plivo-signature-v3-nonce'),
        url: href,
        method: request.method ?? 'GET',
        params:
          request.method === 'POST' ? new URLSearchParams(body) : undefined,
      })
  }
  return false
}

/** The tools of the agent, a transfer included when a number is set */
function tools(outbound: boolean): Tool[] {
  const list: Tool[] = [endCallTool()]
  if (env.TRANSFER_NUMBER) {
    list.push(
      transferCallTool({
        to: env.TRANSFER_NUMBER,
        mode: env.TRANSFER_MODE === 'warm' ? 'warm' : 'cold',
      })
    )
  }
  // Calling a company, the assistant may meet its phone menu
  if (outbound) list.push(sendDtmfTool())
  return list
}

// Compiles the noise suppression once, before the first call
await loadRnnoise()

/** Runs a call once the provider opened its stream */
async function runCall(transport: TelephonyTransport) {
  calls.add(transport)
  const params = await waitForParams(transport, (value) => value)
  const outbound = transport.call.direction === 'outbound' || !!params.purpose
  console.log('Call started', transport.call, params)

  const server = new MicdropServer(transport, {
    // A phone line has no client to find the turns, the server does it
    // https://micdrop.dev/docs/server/vad
    turns: { vad: 'silero' },
    // Removes the noise around the caller before the VAD and the STT hear it
    // https://micdrop.dev/docs/server/audio-filters
    audioFilters: [new RnnoiseFilter()],
    firstMessage: outbound
      ? `Hello, this is Acme calling about ${params.purpose ?? 'your account'}.`
      : 'Hello, thanks for calling. How can I help you?',
    agent: new OpenaiAgent({
      apiKey,
      systemPrompt:
        'You answer the phone for a small company. Your answers are spoken on a phone line, so keep them short and conversational.',
      tools: tools(outbound),
    }),
    stt: new OpenaiSTT({ apiKey, language: 'en' }),
    tts: new OpenaiTTS({ apiKey, voice: 'alloy' }),
  })

  // Keys pressed on the phone become what the caller said
  dtmfInput(server)
  // "Are you still there?" after 10 s of silence, then goodbye
  idleTimeout(server, { timeout: 10000 })
  // A voicemail on an outbound call gets a message, then the call ends
  if (outbound) {
    answeringMachine(server, {
      message:
        'Hi, this is Acme. Please call us back at your convenience. Goodbye!',
    })
  }

  server.on('End', ({ duration }) =>
    console.log(`Call ended after ${duration} s`)
  )
}

// The WebSocket each provider streams its calls to
const streams: Record<string, (socket: WebSocket) => TelephonyTransport> = {
  '/twilio/stream': (socket) => new TwilioTransport(socket, twilio),
  '/vonage/stream': (socket) => new VonageTransport(socket, vonage),
  '/telnyx/stream': (socket) => new TelnyxTransport(socket, telnyx),
  '/plivo/stream': (socket) =>
    new PlivoTransport(socket, {
      ...plivo,
      transferUrl: ({ to }) =>
        `https://${host}/plivo/transfer?to=${encodeURIComponent(to)}`,
    }),
}

// The webhooks of the providers
async function handleWebhook(
  request: IncomingMessage,
  response: ServerResponse
) {
  const href = `https://${host}${request.url ?? '/'}`
  const url = new URL(href)
  // Kept as received, since the signatures cover it
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk)
  const body = Buffer.concat(chunks).toString()
  const provider = url.pathname.split('/')[1]
  const outboundRoute = url.pathname.endsWith('/call')
  if (outboundRoute) {
    // Placing calls costs money: only with the key of OUTBOUND_API_KEY
    if (
      !env.OUTBOUND_API_KEY ||
      request.headers.authorization !== `Bearer ${env.OUTBOUND_API_KEY}`
    ) {
      return response.writeHead(401).end()
    }
  } else if (
    verifySignatures &&
    PROVIDERS.includes(provider) &&
    !isSigned(provider, request, href, body)
  ) {
    return response.writeHead(403).end()
  }
  const json = () => JSON.parse(body || '{}')
  const sendXml = (xml: string) => {
    response.writeHead(200, { 'Content-Type': 'text/xml' })
    response.end(xml)
  }
  const sendJson = (value: unknown) => {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(value))
  }

  switch (url.pathname) {
    // https://micdrop.dev/docs/transports/twilio
    case '/twilio/voice': {
      const form = new URLSearchParams(body)
      return sendXml(
        twilioStreamTwiml({
          url: `wss://${host}/twilio/stream`,
          parameters: { caller: form.get('From') ?? '' },
        })
      )
    }
    case '/twilio/amd':
      calls.twilioMachineDetection(new URLSearchParams(body))
      return response.writeHead(204).end()

    // https://micdrop.dev/docs/transports/vonage
    case '/vonage/answer': {
      const call = Object.fromEntries(url.searchParams)
      return sendJson(
        vonageConnectNcco({
          url: `wss://${host}/vonage/stream`,
          call,
          eventUrl: `https://${host}/vonage/event`,
        })
      )
    }
    case '/vonage/event':
      calls.vonageEvent(json())
      return response.writeHead(204).end()

    // https://micdrop.dev/docs/transports/telnyx
    case '/telnyx/webhook': {
      response.writeHead(200).end()
      const event = json()
      // Machine detection and warm transfers report here
      if (calls.telnyxWebhook(event)) return
      const { data } = event
      if (data?.event_type !== 'call.initiated') return
      if (data.payload.direction !== 'incoming') return
      await fetch(
        `https://api.telnyx.com/v2/calls/${data.payload.call_control_id}/actions/answer`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${telnyx.apiKey}`,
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
    case '/plivo/answer':
      return sendXml(plivoStreamXml({ url: `wss://${host}/plivo/stream` }))
    case '/plivo/transfer':
      return sendXml(plivoTransferXml({ to: url.searchParams.get('to')! }))
    case '/plivo/amd':
      calls.plivoMachineDetection(new URLSearchParams(body))
      return response.writeHead(204).end()

    // Outbound calls: POST /twilio/call?to=+14155550100&purpose=your+order
    case '/twilio/call':
    case '/vonage/call':
    case '/telnyx/call':
    case '/plivo/call': {
      if (request.method !== 'POST') return response.writeHead(405).end()
      const to = url.searchParams.get('to') ?? ''
      const purpose = url.searchParams.get('purpose') ?? 'your account'
      const from = env.OUTBOUND_NUMBER ?? ''
      const stream = `wss://${host}/${provider}/stream`
      const parameters = { purpose }
      const placed =
        provider === 'twilio'
          ? await twilioCall({
              ...twilio,
              to,
              from,
              url: stream,
              parameters,
              machineDetection: true,
              machineDetectionUrl: `https://${host}/twilio/amd`,
            })
          : provider === 'vonage'
            ? await vonageCall({
                ...vonage,
                to,
                from,
                url: stream,
                parameters,
                machineDetection: true,
                eventUrl: `https://${host}/vonage/event`,
              })
            : provider === 'telnyx'
              ? await telnyxCall({
                  ...telnyx,
                  to,
                  from,
                  url: stream,
                  parameters,
                  machineDetection: 'greeting_end',
                })
              : await plivoCall({
                  ...plivo,
                  to,
                  from,
                  answerUrl: `https://${host}/plivo/answer`,
                  machineDetection: true,
                  machineDetectionUrl: `https://${host}/plivo/amd`,
                })
      return sendJson(placed)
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
  const createTransport =
    streams[new URL(request.url ?? '/', 'ws://x').pathname]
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
