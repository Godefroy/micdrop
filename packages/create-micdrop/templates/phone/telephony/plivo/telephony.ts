// Plivo carries the calls: the answer URL of the application returns XML that
// streams the call to this server.
// https://micdrop.dev/docs/transports/plivo

import {
  PlivoTransport,
  plivoStreamXml,
  TelephonyTransport,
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

export const provider = 'Plivo'

/** Where Plivo opens the stream of each call */
export const streamPath = '/plivo/stream'

const authId = process.env.PLIVO_AUTH_ID
const authToken = process.env.PLIVO_AUTH_TOKEN

/** The webhooks Plivo calls, by path */
export const webhooks: Record<
  string,
  (request: WebhookRequest) => Promise<WebhookAnswer>
> = {
  // Answer URL of the application, HTTP POST
  '/plivo/answer': async ({ host }) => ({
    contentType: 'text/xml',
    body: plivoStreamXml({ url: `wss://${host}${streamPath}` }),
  }),

  // What a transfer plays: a dial to the number it asked for
  '/plivo/transfer': async ({ url }) => ({
    contentType: 'text/xml',
    body: `<Response><Dial><Number>${escapeXml(url.searchParams.get('to') ?? '')}</Number></Dial></Response>`,
  }),
}

export function createTransport(socket: WebSocket): TelephonyTransport {
  // The credentials let the server hang up through the API
  return new PlivoTransport(socket, { authId, authToken })
}

/**
 * Transfers the call to another number: Plivo leaves the stream for the XML of
 * /plivo/transfer
 * https://www.plivo.com/docs/voice/api/call/transfer-a-call
 */
export const transferCall =
  authId && authToken
    ? async (transport: TelephonyTransport, to: string) => {
        const callId = transport.call.callId
        if (!callId) throw new Error('The call has no identifier yet')
        const host = process.env.PUBLIC_HOST
        const response = await fetch(
          `https://api.plivo.com/v1/Account/${encodeURIComponent(authId)}/Call/${encodeURIComponent(callId)}/`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${Buffer.from(`${authId}:${authToken}`).toString('base64')}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              legs: 'aleg',
              aleg_url: `https://${host}/plivo/transfer?to=${encodeURIComponent(to)}`,
              aleg_method: 'GET',
            }),
          }
        )
        if (!response.ok) {
          throw new Error(`Plivo refused the transfer: ${response.status}`)
        }
      }
    : undefined

function escapeXml(value: string) {
  return value.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`)
}
