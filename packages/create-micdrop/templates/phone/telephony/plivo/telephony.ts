// Plivo carries the calls: the answer URL of the application returns XML that
// streams the call to this server.
// https://micdrop.dev/docs/transports/plivo

import {
  plivoCall,
  plivoStreamXml,
  plivoTransferXml,
  PlivoTransport,
  TelephonyCalls,
  TelephonyTransport,
  validatePlivoSignature,
} from '@micdrop/telephony'
import type { WebSocket } from 'ws'
import {
  header,
  OutboundCall,
  securePath,
  signingSecret,
  Webhook,
  WebhookRequest,
  xml,
} from './webhooks'

export const provider = 'Plivo'

const authId = process.env.PLIVO_AUTH_ID
const authToken = signingSecret(
  'PLIVO_AUTH_TOKEN',
  'Plivo signs its webhooks with the auth token of your account'
)
const credentials = authId && authToken ? { authId, authToken } : undefined

/** Hang ups, transfers and outbound calls go through the API of Plivo */
export const canUseApi = !!credentials

// The calls under way, to hand them the results of machine detection
const calls = new TelephonyCalls()

/** Where Plivo opens the stream of each call */
export const streamPath = securePath('/plivo/stream', authToken)

/**
 * Whether Plivo signed a request
 * https://www.plivo.com/docs/voice/concepts/signature-validation
 */
export function isSigned({ href, method, headers, body }: WebhookRequest) {
  return validatePlivoSignature({
    authToken,
    signature: header(headers, 'X-Plivo-Signature-V3'),
    nonce: header(headers, 'X-Plivo-Signature-V3-Nonce'),
    url: href,
    method,
    params: method === 'POST' ? new URLSearchParams(body) : undefined,
  })
}

/** The status a request it did not sign gets */
export const refusedStatus = 403

/** The webhooks Plivo calls, by path */
export const webhooks: Record<string, Webhook> = {
  // Answer URL of the application, HTTP POST
  '/plivo/answer': async ({ url, body }) => {
    const form = new URLSearchParams(body)
    return xml(
      plivoStreamXml({
        url: `wss://${url.host}${streamPath}`,
        // Handed back by waitForParams when the stream starts
        parameters: { direction: form.get('Direction') ?? 'inbound' },
      })
    )
  },

  // What a transfer plays: a dial to the number it asked for
  '/plivo/transfer': async ({ url }) =>
    xml(plivoTransferXml({ to: url.searchParams.get('to') ?? '' })),

  // Result of the machine detection of an outbound call
  '/plivo/amd': async ({ body }) => {
    calls.plivoMachineDetection(new URLSearchParams(body))
  },
}

export function createTransport(socket: WebSocket): TelephonyTransport {
  const host = process.env.PUBLIC_HOST
  return calls.add(
    new PlivoTransport(socket, {
      ...credentials,
      // Plivo only transfers a call to an XML it fetches
      transferUrl: ({ to }) =>
        `https://${host}/plivo/transfer?to=${encodeURIComponent(to)}`,
    })
  )
}

/**
 * Calls a number, and tells a person from a voicemail as soon as it picks up
 * https://micdrop.dev/docs/transports/outbound-calls
 */
export const placeCall =
  credentials &&
  (({ to, from, host }: OutboundCall) =>
    plivoCall({
      ...credentials,
      to,
      from,
      answerUrl: `https://${host}/plivo/answer`,
      machineDetection: true,
      machineDetectionUrl: `https://${host}/plivo/amd`,
    }))
