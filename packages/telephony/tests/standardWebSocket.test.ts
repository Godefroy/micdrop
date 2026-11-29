import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { TwilioTransport } from '../src'

/** A WebSocket that follows the web standard, as on Cloudflare Workers */
class FakeStandardSocket extends EventTarget {
  readyState = 1
  binaryType = 'blob'
  sent: string[] = []

  send(data: string | ArrayBuffer | ArrayBufferView) {
    this.sent.push(String(data))
  }

  close() {
    this.readyState = 3
  }

  deliver(message: object) {
    const event = new Event('message') as Event & { data: unknown }
    event.data = JSON.stringify(message)
    this.dispatchEvent(event)
  }

  hangUp(code: number) {
    this.readyState = 3
    const event = new Event('close') as Event & { code: number; reason: string }
    event.code = code
    event.reason = ''
    this.dispatchEvent(event)
  }
}

describe('TelephonyTransport, over a standard socket', () => {
  it('runs a Twilio stream', () => {
    const socket = new FakeStandardSocket()
    const transport = new TwilioTransport(socket)
    const audio: number[] = []
    const closes: (number | undefined)[] = []
    transport.on('Audio', (chunk) => audio.push(chunk.byteLength))
    transport.on('Close', (code) => closes.push(code))

    socket.deliver({
      event: 'start',
      start: {
        callSid: 'CA1',
        streamSid: 'MZ1',
        customParameters: { lang: 'fr' },
      },
    })
    assert.deepEqual(transport.params, { lang: 'fr' })

    // 20 ms of µ-law at 8 kHz, which reaches the server at 16 kHz
    socket.deliver({
      event: 'media',
      media: { payload: Buffer.alloc(160, 0xff).toString('base64') },
    })
    assert.ok(audio.length > 0)

    transport.sendAudio(Buffer.alloc(640), 16000)
    const media = JSON.parse(socket.sent[0])
    assert.equal(media.event, 'media')
    assert.equal(media.streamSid, 'MZ1')

    socket.hangUp(1000)
    assert.deepEqual(closes, [1000])
    assert.equal(transport.isOpen, false)
  })
})
