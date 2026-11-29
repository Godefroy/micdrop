// Telnyx carries the calls: its Call Control webhook tells the server about
// each new call, which the server answers with a stream to itself.
// https://micdrop.dev/docs/transports/telnyx

import {
  TelephonyTransport,
  TelnyxTransport,
  telnyxStreamOptions,
} from '@micdrop/telephony'
import type { WebSocket } from 'ws'

export interface WebhookRequest {
  url: URL
  body: string
  host: string
}

export interface WebhookAnswer {
  contentType: string
  body: string
}

export const provider = 'Telnyx'

/** Where Telnyx opens the stream of each call */
export const streamPath = '/telnyx/stream'

const apiKey = process.env.TELNYX_API_KEY
if (!apiKey) throw new Error('TELNYX_API_KEY is missing, set it in .env')

/** Calls an action of Telnyx Call Control on a call */
async function callAction(callId: string, action: string, body: object) {
  const response = await fetch(
    `https://api.telnyx.com/v2/calls/${encodeURIComponent(callId)}/actions/${action}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }
  )
  if (!response.ok) {
    throw new Error(`Telnyx refused ${action}: ${response.status}`)
  }
}

/** The webhooks Telnyx calls, by path */
export const webhooks: Record<
  string,
  (request: WebhookRequest) => Promise<WebhookAnswer>
> = {
  // Webhook of the Call Control application
  '/telnyx/webhook': async ({ body, host }) => {
    const { data } = JSON.parse(body || '{}')
    if (data?.event_type === 'call.initiated') {
      // Answered without holding the webhook, which Telnyx wants quickly
      callAction(
        data.payload.call_control_id,
        'answer',
        telnyxStreamOptions({ url: `wss://${host}${streamPath}` })
      ).catch((error) => console.error(error))
    }
    return { contentType: 'application/json', body: '{}' }
  },
}

export function createTransport(socket: WebSocket): TelephonyTransport {
  return new TelnyxTransport(socket, { apiKey })
}

/**
 * Transfers the call to another number, through Call Control
 * https://developers.telnyx.com/api/call-control/transfer-call
 */
export const transferCall = async (
  transport: TelephonyTransport,
  to: string
) => {
  const callId = transport.call.callId
  if (!callId) throw new Error('The call has no identifier yet')
  await callAction(callId, 'transfer', { to })
}
