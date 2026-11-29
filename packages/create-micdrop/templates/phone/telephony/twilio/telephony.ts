// Twilio carries the calls: its voice webhook answers with TwiML that streams
// the call to this server.
// https://micdrop.dev/docs/transports/twilio

import {
  TelephonyTransport,
  TwilioTransport,
  twilioStreamTwiml,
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

export const provider = 'Twilio'

/** Where Twilio opens the stream of each call */
export const streamPath = '/twilio/stream'

/** The webhooks Twilio calls, by path */
export const webhooks: Record<
  string,
  (request: WebhookRequest) => Promise<WebhookAnswer>
> = {
  // Voice webhook of the number, HTTP POST
  '/twilio/voice': async ({ body, host }) => {
    const form = new URLSearchParams(body)
    return {
      contentType: 'text/xml',
      body: twilioStreamTwiml({
        url: `wss://${host}${streamPath}`,
        // Handed back by waitForParams when the stream starts
        parameters: { caller: form.get('From') ?? '' },
      }),
    }
  },
}

export function createTransport(socket: WebSocket): TelephonyTransport {
  return new TwilioTransport(socket)
}

const accountSid = process.env.TWILIO_ACCOUNT_SID
const authToken = process.env.TWILIO_AUTH_TOKEN

/**
 * Transfers the call to another number: the call leaves the stream for a
 * `<Dial>`, through the REST API of Twilio
 * https://www.twilio.com/docs/voice/api/call-resource#update-a-call-resource
 */
export const transferCall =
  accountSid && authToken
    ? async (transport: TelephonyTransport, to: string) => {
        const callSid = transport.call.callId
        if (!callSid) throw new Error('The call has no identifier yet')
        const response = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls/${callSid}.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
              Twiml: `<Response><Dial>${escapeXml(to)}</Dial></Response>`,
            }),
          }
        )
        if (!response.ok) {
          throw new Error(`Twilio refused the transfer: ${response.status}`)
        }
      }
    : undefined

function escapeXml(value: string) {
  return value.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`)
}
