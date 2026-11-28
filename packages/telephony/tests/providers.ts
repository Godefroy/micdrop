import { WebSocket } from 'ws'
import {
  alawToPcm16,
  mulawToPcm16,
  pcm16ToAlaw,
  pcm16ToMulaw,
} from '../src/g711'

/**
 * Plays a telephony provider at the other end of the socket: starts the
 * stream, sends the caller in the wire format of the provider, plays back
 * what the server sends and confirms the marks once "played".
 */
export abstract class FakeProvider {
  public socket!: WebSocket
  /** Audio received from the server, decoded to PCM16 at the line rate */
  public played: Buffer[] = []
  /** Raw messages received, for format checks */
  public received: (object | Buffer)[] = []
  public clears = 0
  public marks: string[] = []
  public closed?: number

  abstract readonly lineRate: number

  async connect(url: string, params: Record<string, string>) {
    this.socket = new WebSocket(url)
    this.socket.on('message', (data, isBinary) => {
      if (isBinary) {
        this.received.push(data as Buffer)
        this.onBinary(data as Buffer)
        return
      }
      const message = JSON.parse(data.toString())
      this.received.push(message)
      this.onJson(message)
    })
    this.socket.on('close', (code) => (this.closed = code))
    await new Promise((resolve) => this.socket.once('open', resolve))
    this.start(params)
  }

  /** Sends caller audio, PCM16 at the line rate, in 20 ms frames */
  async speak(pcm: Buffer) {
    const frame = (this.lineRate / 50) * 2
    for (let offset = 0; offset < pcm.length; offset += frame) {
      this.sendAudio(pcm.subarray(offset, offset + frame))
      if ((offset / frame) % 5 === 0) {
        await new Promise((resolve) => setImmediate(resolve))
      }
    }
  }

  /** Whatever played so far, as one buffer */
  get allPlayed(): Buffer {
    return Buffer.concat(this.played)
  }

  /** Confirms the playback of a mark, as the provider does once it played */
  protected ackLater(send: () => void) {
    setTimeout(() => {
      if (this.socket.readyState === WebSocket.OPEN) send()
    }, 20)
  }

  protected abstract start(params: Record<string, string>): void
  protected abstract sendAudio(pcm: Buffer): void
  abstract pressKey(digit: string): void
  protected abstract onJson(message: any): void
  protected onBinary(_data: Buffer) {}
}

export class FakeTwilio extends FakeProvider {
  readonly lineRate = 8000

  protected start(params: Record<string, string>) {
    this.socket.send(JSON.stringify({ event: 'connected', protocol: 'Call', version: '1.0.0' }))
    this.socket.send(
      JSON.stringify({
        event: 'start',
        sequenceNumber: '1',
        start: {
          accountSid: 'AC1',
          streamSid: 'MZ1',
          callSid: 'CA1',
          tracks: ['inbound'],
          mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
          customParameters: params,
        },
        streamSid: 'MZ1',
      })
    )
  }

  protected sendAudio(pcm: Buffer) {
    this.socket.send(
      JSON.stringify({
        event: 'media',
        streamSid: 'MZ1',
        media: { track: 'inbound', chunk: '1', timestamp: '0', payload: pcm16ToMulaw(pcm).toString('base64') },
      })
    )
  }

  pressKey(digit: string) {
    this.socket.send(
      JSON.stringify({ event: 'dtmf', streamSid: 'MZ1', sequenceNumber: '9', dtmf: { track: 'inbound', digit } })
    )
  }

  protected onJson(message: any) {
    if (message.streamSid !== 'MZ1') throw new Error('Missing streamSid')
    if (message.event === 'media') {
      this.played.push(mulawToPcm16(Buffer.from(message.media.payload, 'base64')))
    } else if (message.event === 'clear') {
      this.clears++
    } else if (message.event === 'mark') {
      this.marks.push(message.mark.name)
      this.ackLater(() =>
        this.socket.send(JSON.stringify({ event: 'mark', streamSid: 'MZ1', sequenceNumber: '5', mark: message.mark }))
      )
    }
  }
}

export class FakeVonage extends FakeProvider {
  readonly lineRate = 16000

  protected start(params: Record<string, string>) {
    this.socket.send(
      JSON.stringify({
        event: 'websocket:connected',
        'content-type': 'audio/l16;rate=16000',
        micdropCallId: 'uuid-1',
        micdropFrom: '447700900000',
        ...params,
      })
    )
  }

  protected sendAudio(pcm: Buffer) {
    this.socket.send(pcm)
  }

  pressKey(digit: string) {
    this.socket.send(JSON.stringify({ event: 'websocket:dtmf', digit, duration: 260 }))
  }

  protected onBinary(data: Buffer) {
    if (data.length !== 640) throw new Error(`A frame of ${data.length} bytes`)
    this.played.push(data)
  }

  protected onJson(message: any) {
    if (message.action === 'clear') {
      this.clears++
      this.ackLater(() => this.socket.send(JSON.stringify({ event: 'websocket:cleared' })))
    } else if (message.action === 'notify') {
      this.marks.push(message.payload.micdropMark)
      this.ackLater(() =>
        this.socket.send(JSON.stringify({ event: 'websocket:notify', payload: message.payload }))
      )
    }
  }
}

export class FakeTelnyx extends FakeProvider {
  readonly lineRate = 8000

  constructor(private codec: 'PCMU' | 'PCMA' = 'PCMU') {
    super()
  }

  protected start(params: Record<string, string>) {
    this.socket.send(JSON.stringify({ event: 'connected', version: '1.0.0' }))
    this.socket.send(
      JSON.stringify({
        event: 'start',
        sequence_number: '1',
        start: {
          user_id: 'U1',
          call_control_id: 'v2:call-1',
          call_session_id: 'S1',
          from: '+13122010094',
          to: '+13122123456',
          client_state: Buffer.from(JSON.stringify(params)).toString('base64'),
          media_format: { encoding: this.codec, sample_rate: 8000, channels: 1 },
        },
        stream_id: 'stream-1',
      })
    )
  }

  protected sendAudio(pcm: Buffer) {
    // Encoded as the stream says, G.711 μ-law or A-law
    const bytes = this.codec === 'PCMU' ? pcm16ToMulaw(pcm) : pcm16ToAlaw(pcm)
    this.socket.send(
      JSON.stringify({
        event: 'media',
        sequence_number: '4',
        media: { track: 'inbound', chunk: '2', timestamp: '5', payload: bytes.toString('base64') },
        stream_id: 'stream-1',
      })
    )
  }

  pressKey(digit: string) {
    this.socket.send(
      JSON.stringify({ event: 'dtmf', stream_id: 'stream-1', sequence_number: '5', dtmf: { digit } })
    )
  }

  protected onJson(message: any) {
    if (message.event === 'media') {
      const bytes = Buffer.from(message.media.payload, 'base64')
      this.played.push(this.codec === 'PCMU' ? mulawToPcm16(bytes) : alawToPcm16(bytes))
    } else if (message.event === 'clear') {
      this.clears++
    } else if (message.event === 'mark') {
      this.marks.push(message.mark.name)
      this.ackLater(() =>
        this.socket.send(
          JSON.stringify({ event: 'mark', stream_id: 'stream-1', sequence_number: '6', mark: message.mark })
        )
      )
    }
  }
}

export class FakePlivo extends FakeProvider {
  readonly lineRate = 8000

  protected start(params: Record<string, string>) {
    this.socket.send(
      JSON.stringify({
        event: 'start',
        sequenceNumber: 1,
        start: {
          callId: 'call-1',
          streamId: 'stream-1',
          accountId: 'MA1',
          tracks: ['inbound'],
          mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000 },
        },
        extra_headers: Object.entries(params)
          .map(([key, value]) => `${key}=${value}`)
          .join(';'),
      })
    )
  }

  protected sendAudio(pcm: Buffer) {
    this.socket.send(
      JSON.stringify({
        event: 'media',
        sequenceNumber: 42,
        streamId: 'stream-1',
        media: { track: 'inbound', timestamp: '0', chunk: 41, payload: pcm16ToMulaw(pcm).toString('base64') },
      })
    )
  }

  pressKey(digit: string) {
    this.socket.send(
      JSON.stringify({
        event: 'dtmf',
        sequenceNumber: 50,
        streamId: 'stream-1',
        dtmf: { track: 'inbound', digit, timestamp: '0' },
      })
    )
  }

  protected onJson(message: any) {
    if (message.event === 'playAudio') {
      if (message.media.contentType !== 'audio/x-mulaw' || message.media.sampleRate !== 8000) {
        throw new Error('playAudio does not match the stream')
      }
      this.played.push(mulawToPcm16(Buffer.from(message.media.payload, 'base64')))
    } else if (message.event === 'clearAudio') {
      if (message.streamId !== 'stream-1') throw new Error('Missing streamId')
      this.clears++
      this.ackLater(() =>
        this.socket.send(JSON.stringify({ event: 'clearedAudio', sequenceNumber: 80, streamId: 'stream-1' }))
      )
    } else if (message.event === 'checkpoint') {
      if (message.streamId !== 'stream-1') throw new Error('Missing streamId')
      this.marks.push(message.name)
      this.ackLater(() =>
        this.socket.send(
          JSON.stringify({ event: 'playedStream', sequenceNumber: 75, streamId: 'stream-1', name: message.name })
        )
      )
    }
  }
}
