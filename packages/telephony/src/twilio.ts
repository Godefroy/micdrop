import { mulawToPcm16, pcm16ToMulaw } from './g711'
import { escapeXml } from './xml'
import { parseJson, TelephonyTransport } from './TelephonyTransport'

/**
 * A call from Twilio, over a bidirectional Media Stream.
 *
 * Twilio opens the WebSocket when the call reaches the `<Connect><Stream>`
 * of its TwiML, which {@link twilioStreamTwiml} writes. The caller comes in
 * μ-law at 8 kHz, and the assistant goes back the same way. Closing the
 * socket ends the `<Connect>`, and the call with it when nothing follows.
 *
 * SignalWire speaks the same protocol, with its default `PCMU` codec.
 *
 * @see https://www.twilio.com/docs/voice/media-streams/websocket-messages
 */
export class TwilioTransport extends TelephonyTransport {
  // Twilio takes audio of any size, and buffers it
  protected frameDuration = 0

  protected get lineRate() {
    return 8000
  }

  protected onProviderMessage(data: Buffer) {
    const message = parseJson(data)
    switch (message?.event) {
      case 'start': {
        const start = message.start ?? {}
        this.startStream(
          {
            callId: start.callSid,
            streamId: start.streamSid ?? message.streamSid,
          },
          start.customParameters
        )
        break
      }
      case 'media':
        if (message.media?.track && message.media.track !== 'inbound') return
        this.receiveAudio(
          mulawToPcm16(Buffer.from(message.media?.payload ?? '', 'base64'))
        )
        break
      case 'mark':
        this.markPlayed(message.mark?.name)
        break
      case 'dtmf':
        this.receiveDtmf(String(message.dtmf?.digit))
        break
      case 'stop':
        this.log('Stream stopped')
        break
    }
  }

  protected writeAudio(pcm: Buffer) {
    this.sendJson({
      event: 'media',
      streamSid: this.call.streamId,
      media: { payload: pcm16ToMulaw(pcm).toString('base64') },
    })
  }

  protected writeClear() {
    this.sendJson({ event: 'clear', streamSid: this.call.streamId })
  }

  protected writeMark(name: string) {
    this.sendJson({ event: 'mark', streamSid: this.call.streamId, mark: { name } })
  }

  private sendJson(message: object) {
    if (this.isOpen) this.socket.send(JSON.stringify(message))
  }
}

export interface TwilioStreamOptions {
  /** Address of the WebSocket that runs the call, `wss://` only */
  url: string
  /**
   * Parameters of the call, which `waitForParams` hands back. Twilio takes no
   * query string in the address, so this is how a call carries its context.
   */
  parameters?: Record<string, string | number | boolean>
  /** TwiML to say before the stream, for instance a recording notice */
  before?: string
}

/**
 * Writes the TwiML that connects a call to a Micdrop server, to answer the
 * voice webhook of a Twilio number with
 * @returns The TwiML document
 */
export function twilioStreamTwiml({
  url,
  parameters = {},
  before = '',
}: TwilioStreamOptions): string {
  const params = Object.entries(parameters)
    .map(
      ([name, value]) =>
        `<Parameter name="${escapeXml(name)}" value="${escapeXml(String(value))}" />`
    )
    .join('')
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${before}<Connect><Stream url="${escapeXml(url)}">${params}</Stream></Connect></Response>`
}
