// Twilio carries the calls: its voice webhook answers with TwiML that streams
// the call to this server.
// https://micdrop.dev/docs/transports/twilio

import {
  TelephonyCalls,
  TelephonyTransport,
  twilioCall,
  twilioStreamTwiml,
  TwilioTransport,
  validateTwilioSignature,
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

export const provider = 'Twilio'

const accountSid = process.env.TWILIO_ACCOUNT_SID
const authToken = signingSecret(
  'TWILIO_AUTH_TOKEN',
  'Twilio signs its webhooks with the auth token of your account'
)
const credentials =
  accountSid && authToken ? { accountSid, authToken } : undefined

/** Transfers and outbound calls go through the REST API of Twilio */
export const canUseApi = !!credentials

// The calls under way, to hand them the results of machine detection
const calls = new TelephonyCalls()

/** Where Twilio opens the stream of each call */
export const streamPath = securePath('/twilio/stream', authToken)

/**
 * Whether Twilio signed a request
 * https://www.twilio.com/docs/usage/security#validating-requests
 */
export function isSigned({ href, headers, body }: WebhookRequest) {
  return validateTwilioSignature({
    authToken,
    signature: header(headers, 'X-Twilio-Signature'),
    url: href,
    params: new URLSearchParams(body),
  })
}

/** The status a request it did not sign gets */
export const refusedStatus = 403

/** The webhooks Twilio calls, by path */
export const webhooks: Record<string, Webhook> = {
  // Voice webhook of the number, HTTP POST
  '/twilio/voice': async ({ url, body }) => {
    const form = new URLSearchParams(body)
    return xml(
      twilioStreamTwiml({
        url: `wss://${url.host}${streamPath}`,
        // Handed back by waitForParams when the stream starts
        parameters: { caller: form.get('From') ?? '' },
      })
    )
  },

  // Result of the machine detection of an outbound call
  '/twilio/amd': async ({ body }) => {
    calls.twilioMachineDetection(new URLSearchParams(body))
  },
}

export function createTransport(socket: WebSocket): TelephonyTransport {
  return calls.add(new TwilioTransport(socket, credentials))
}

/**
 * Calls a number, and tells a person from a voicemail as soon as it picks up
 * https://micdrop.dev/docs/transports/outbound-calls
 */
export const placeCall =
  credentials &&
  (({ to, from, host }: OutboundCall) =>
    twilioCall({
      ...credentials,
      to,
      from,
      url: `wss://${host}${streamPath}`,
      parameters: { direction: 'outbound' },
      machineDetection: true,
      machineDetectionUrl: `https://${host}/twilio/amd`,
    }))
