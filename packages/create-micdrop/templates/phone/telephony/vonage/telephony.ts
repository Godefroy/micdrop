// Vonage carries the calls: the answer webhook of the application returns an
// NCCO that connects the call to a WebSocket of this server.
// https://micdrop.dev/docs/transports/vonage

import { readFileSync } from 'node:fs'
import {
  TelephonyCalls,
  TelephonyTransport,
  validateVonageSignature,
  vonageCall,
  vonageConnectNcco,
  VonageTransport,
} from '@micdrop/telephony'
import type { WebSocket } from 'ws'
import {
  header,
  json,
  OutboundCall,
  securePath,
  signingSecret,
  Webhook,
  WebhookRequest,
} from './webhooks'

export const provider = 'Vonage'

const signatureSecret = signingSecret(
  'VONAGE_SIGNATURE_SECRET',
  'Vonage signs its webhooks with the signature secret of your account'
)
// The application and its private key, to transfer and place calls
const applicationId = process.env.VONAGE_APPLICATION_ID
const privateKeyPath = process.env.VONAGE_PRIVATE_KEY_PATH
const credentials =
  applicationId && privateKeyPath
    ? { applicationId, privateKey: readFileSync(privateKeyPath, 'utf8') }
    : undefined

/** Transfers and outbound calls go through the Voice API */
export const canUseApi = !!credentials

// The calls under way, to hand them the results of machine detection
const calls = new TelephonyCalls()

/** Where Vonage opens the stream of each call */
export const streamPath = securePath('/vonage/stream', signatureSecret)

/**
 * Whether Vonage signed a request
 * https://developer.vonage.com/en/getting-started/concepts/webhooks#decoding-signed-webhooks
 */
export function isSigned({ headers, body }: WebhookRequest) {
  return validateVonageSignature({
    signatureSecret,
    authorization: header(headers, 'Authorization'),
    body,
  })
}

/**
 * The status a request it did not sign gets. Vonage may send an unsigned
 * callback after an internal error, and tries again on a 5xx, signed this time
 * https://developer.vonage.com/en/voice/voice-api/webhook-reference#signed-webhooks
 */
export const refusedStatus = 503

/** The webhooks Vonage calls, by path */
export const webhooks: Record<string, Webhook> = {
  // Answer URL of the application, HTTP GET
  '/vonage/answer': async ({ url }) =>
    json(
      vonageConnectNcco({
        url: `wss://${url.host}${streamPath}`,
        // uuid, from and to, handed to the transport as transport.call
        call: Object.fromEntries(url.searchParams),
        eventUrl: `https://${url.host}/vonage/event`,
      })
    ),

  // Event URL of the application: the status of each call, and the result
  // of machine detection
  '/vonage/event': async ({ body }) => {
    calls.vonageEvent(JSON.parse(body || '{}'))
  },
}

export function createTransport(socket: WebSocket): TelephonyTransport {
  return calls.add(new VonageTransport(socket, credentials))
}

/**
 * Calls a number, and tells a person from a voicemail as soon as it picks up
 * https://micdrop.dev/docs/transports/outbound-calls
 */
export const placeCall =
  credentials &&
  (({ to, from, host }: OutboundCall) =>
    vonageCall({
      ...credentials,
      to,
      from,
      url: `wss://${host}${streamPath}`,
      machineDetection: true,
      eventUrl: `https://${host}/vonage/event`,
    }))
