import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  plivoStreamXml,
  telnyxStreamOptions,
  twilioStreamTwiml,
  vonageConnectNcco,
} from '../src'

describe('the documents that connect a call', () => {
  it('writes the TwiML of Twilio, parameters escaped', () => {
    assert.equal(
      twilioStreamTwiml({
        url: 'wss://example.com/call',
        parameters: { customer: 'A&B', vip: true },
      }),
      '<?xml version="1.0" encoding="UTF-8"?><Response><Connect><Stream url="wss://example.com/call"><Parameter name="customer" value="A&amp;B" /><Parameter name="vip" value="true" /></Stream></Connect></Response>'
    )
  })

  it('writes the NCCO of Vonage, with the call in its headers', () => {
    assert.deepEqual(
      vonageConnectNcco({
        url: 'wss://example.com/call',
        parameters: { customer: '42' },
        call: { uuid: 'u1', from: '447700900000', to: '447700900001' },
      }),
      [
        {
          action: 'connect',
          endpoint: [
            {
              type: 'websocket',
              uri: 'wss://example.com/call',
              'content-type': 'audio/l16;rate=16000',
              headers: {
                customer: '42',
                micdropCallId: 'u1',
                micdropFrom: '447700900000',
                micdropTo: '447700900001',
              },
            },
          ],
        },
      ]
    )
  })

  it('writes the stream options of Telnyx, parameters in the client state', () => {
    const options = telnyxStreamOptions({
      url: 'wss://example.com/call',
      parameters: { customer: 42 },
    })
    assert.equal(options.stream_bidirectional_mode, 'rtp')
    assert.equal(options.stream_codec, 'PCMU')
    assert.deepEqual(
      JSON.parse(Buffer.from(options.client_state!, 'base64').toString()),
      { customer: 42 }
    )
  })

  it('writes the XML of Plivo, parameters as extra headers', () => {
    assert.equal(
      plivoStreamXml({ url: 'wss://example.com/call', parameters: { customer: 42 } }),
      '<?xml version="1.0" encoding="UTF-8"?><Response><Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000" extraHeaders="customer=42">wss://example.com/call</Stream></Response>'
    )
  })
})
