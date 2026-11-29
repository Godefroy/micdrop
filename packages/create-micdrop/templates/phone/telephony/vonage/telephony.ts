// Vonage carries the calls: the answer webhook of the application returns an
// NCCO that connects the call to a WebSocket of this server.
// https://micdrop.dev/docs/transports/vonage

import {
  TelephonyTransport,
  VonageTransport,
  vonageConnectNcco,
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

export const provider = 'Vonage'

/** Where Vonage opens the stream of each call */
export const streamPath = '/vonage/stream'

/** The webhooks Vonage calls, by path */
export const webhooks: Record<
  string,
  (request: WebhookRequest) => Promise<WebhookAnswer>
> = {
  // Answer URL of the application, HTTP GET
  '/vonage/answer': async ({ url, host }) => ({
    contentType: 'application/json',
    body: JSON.stringify(
      vonageConnectNcco({
        url: `wss://${host}${streamPath}`,
        // uuid, from and to, handed to the transport as transport.call
        call: Object.fromEntries(url.searchParams),
      })
    ),
  }),

  // Event URL of the application, the status of each call
  '/vonage/event': async () => ({
    contentType: 'application/json',
    body: '{}',
  }),
}

export function createTransport(socket: WebSocket): TelephonyTransport {
  return new VonageTransport(socket)
}

/**
 * Transfers are left to you on Vonage: the Voice API transfers a call to a new
 * NCCO, with a JWT signed by the key of the application.
 * https://developer.vonage.com/en/api/voice#updateCall
 */
export const transferCall:
  ((transport: TelephonyTransport, to: string) => Promise<void>) | undefined =
  undefined
