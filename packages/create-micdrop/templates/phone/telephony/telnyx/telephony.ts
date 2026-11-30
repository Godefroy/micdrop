// Telnyx carries the calls: its Call Control webhook tells the server about
// each new call, which the server answers with a stream to itself.
// https://micdrop.dev/docs/transports/telnyx

import {
  callApi,
  TelephonyCalls,
  TelephonyTransport,
  telnyxCall,
  telnyxStreamOptions,
  TelnyxTransport,
  validateTelnyxSignature,
} from '@micdrop/telephony'
import type { WebSocket } from 'ws'
import {
  header,
  OutboundCall,
  securePath,
  signingSecret,
  Webhook,
  WebhookRequest,
} from './webhooks'

export const provider = 'Telnyx'

const apiKey = process.env.TELNYX_API_KEY
if (!apiKey) throw new Error('TELNYX_API_KEY is missing, set it in .env')
const publicKey = signingSecret(
  'TELNYX_PUBLIC_KEY',
  'Telnyx signs its webhooks, and the server checks them with the public key of your account'
)
// The Call Control application, for warm transfers and outbound calls
const connectionId = process.env.TELNYX_CONNECTION_ID

/** Transfers go through Call Control, with the API key */
export const canUseApi = true

// The calls under way, to hand them the machine detection and the steps of a
// warm transfer
const calls = new TelephonyCalls()

/** Where Telnyx opens the stream of each call */
export const streamPath = securePath('/telnyx/stream', apiKey)

/**
 * Whether Telnyx signed a request
 * https://developers.telnyx.com/docs/messaging/messages/receiving-webhooks
 */
export function isSigned({ headers, body }: WebhookRequest) {
  return validateTelnyxSignature({
    publicKey,
    signature: header(headers, 'telnyx-signature-ed25519'),
    timestamp: header(headers, 'telnyx-timestamp'),
    body,
  })
}

/** The status a request it did not sign gets */
export const refusedStatus = 403

/** The webhooks Telnyx calls, by path */
export const webhooks: Record<string, Webhook> = {
  // Webhook of the Call Control application
  '/telnyx/webhook': async ({ url, body }) => {
    const event = JSON.parse(body || '{}')
    // Machine detection and warm transfers report here
    if (calls.telnyxWebhook(event)) return
    const { data } = event
    if (data?.event_type !== 'call.initiated') return
    if (data.payload.direction !== 'incoming') return
    // Answered without holding the webhook, which Telnyx wants quickly
    callApi(
      'Telnyx answer',
      `https://api.telnyx.com/v2/calls/${encodeURIComponent(data.payload.call_control_id)}/actions/answer`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          telnyxStreamOptions({ url: `wss://${url.host}${streamPath}` })
        ),
      }
    ).catch((error) => console.error(error))
  },
}

export function createTransport(socket: WebSocket): TelephonyTransport {
  return calls.add(new TelnyxTransport(socket, { apiKey, connectionId }))
}

/**
 * Calls a number, and tells a person from a voicemail as soon as it picks up
 * https://micdrop.dev/docs/transports/outbound-calls
 */
export const placeCall = connectionId
  ? ({ to, from, host }: OutboundCall) =>
      telnyxCall({
        apiKey,
        connectionId,
        to,
        from,
        url: `wss://${host}${streamPath}`,
        machineDetection: 'greeting_end',
      })
  : undefined
