import assert from 'node:assert/strict'
import { createVerify, generateKeyPairSync } from 'node:crypto'
import { AddressInfo } from 'node:net'
import { after, afterEach, before, describe, it } from 'node:test'
import { WebSocket, WebSocketServer } from 'ws'
import { MicdropServer, MockAgent } from '@micdrop/server'
import { VolumeVAD } from '@micdrop/core'
import {
  answeringMachine,
  dtmfTones,
  PlivoTransport,
  sendDtmfTool,
  TelephonyCalls,
  TelephonyTransport,
  TelnyxTransport,
  transferCallTool,
  twilioCall,
  TwilioTransport,
  VonageTransport,
  vonageMachineDetection,
} from '../src'
import { CountingSTT, ToneTTS, waitFor } from '../../server/tests/helpers'
import {
  FakePlivo,
  FakeProvider,
  FakeTelnyx,
  FakeTwilio,
  FakeVonage,
} from './providers'

// The REST APIs of the providers, played by the test
interface Request {
  method: string
  url: string
  body: any
  headers: Record<string, string>
}
let requests: Request[] = []
let respond: (request: Request) => any = () => ({})
const realFetch = globalThis.fetch

before(() => {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const raw = init.body
    const body =
      raw instanceof URLSearchParams
        ? Object.fromEntries(raw)
        : typeof raw === 'string'
          ? JSON.parse(raw)
          : raw
    const request: Request = {
      method: init.method ?? 'GET',
      url: String(input),
      body,
      headers: init.headers ?? {},
    }
    requests.push(request)
    const answer = respond(request)
    if (answer instanceof Response) return answer
    return new Response(JSON.stringify(answer ?? {}), { status: 200 })
  }) as typeof fetch
})
after(() => {
  globalThis.fetch = realFetch
})
afterEach(() => {
  requests = []
  respond = () => ({})
})

let wss: WebSocketServer
let url: string
before(async () => {
  wss = new WebSocketServer({ port: 0 })
  await new Promise((resolve) => wss.once('listening', resolve))
  url = `ws://localhost:${(wss.address() as AddressInfo).port}`
})
after(() => wss.close())

/** Connects a fake provider to a transport, once its stream started */
async function connect<T extends TelephonyTransport>(
  provider: FakeProvider,
  create: (socket: WebSocket) => T,
  params: Record<string, string> = {}
): Promise<T> {
  let transport: T | undefined
  wss.once('connection', (socket) => {
    transport = create(socket)
  })
  await provider.connect(url, params)
  await waitFor(() => !!transport?.call.callId, 'the stream')
  return transport!
}

/** Opens a raw socket that starts its stream with the given message */
async function rawStream<T extends TelephonyTransport>(
  create: (socket: WebSocket) => T,
  ...messages: object[]
): Promise<{ transport: T; closed: () => number | undefined }> {
  let transport: T | undefined
  let code: number | undefined
  wss.once('connection', (socket) => {
    transport = create(socket)
  })
  const socket = new WebSocket(url)
  socket.on('close', (closeCode) => (code = closeCode))
  await new Promise((resolve) => socket.once('open', resolve))
  for (const message of messages) socket.send(JSON.stringify(message))
  await waitFor(() => !!transport, 'the transport')
  return { transport: transport!, closed: () => code }
}

/** Amplitude of a frequency in PCM16 */
function amplitude(pcm: Buffer, frequency: number, sampleRate: number) {
  const count = pcm.length / 2
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / sampleRate)
  let s1 = 0
  let s2 = 0
  for (let i = 0; i < count; i++) {
    const s = pcm.readInt16LE(i * 2) + coefficient * s1 - s2
    s2 = s1
    s1 = s
  }
  return (Math.sqrt(s1 * s1 + s2 * s2 - coefficient * s1 * s2) / count) * 2
}

const twilioCredentials = { accountSid: 'AC1', authToken: 'TOKEN' }

describe('a stream in a format the transport does not read', () => {
  const errors: unknown[][] = []
  const realError = console.error
  before(() => {
    console.error = (...args: unknown[]) => void errors.push(args)
  })
  after(() => {
    console.error = realError
  })

  it('ends a Twilio call that is not in μ-law at 8 kHz, and says why', async () => {
    const { closed } = await rawStream(
      (socket) => new TwilioTransport(socket),
      {
        event: 'start',
        start: {
          callSid: 'CA1',
          streamSid: 'MZ1',
          mediaFormat: { encoding: 'audio/x-l16', sampleRate: 16000 },
        },
      }
    )
    await waitFor(() => closed() !== undefined, 'the close')
    assert.equal(closed(), 1011)
    assert.match(String(errors.at(-1)), /audio\/x-l16 at 16000 Hz/)
  })

  it('ends a Telnyx call in a codec it does not read', async () => {
    const { closed } = await rawStream(
      (socket) => new TelnyxTransport(socket),
      {
        event: 'start',
        start: { call_control_id: 'v2:1', media_format: { encoding: 'OPUS' } },
        stream_id: 's',
      }
    )
    await waitFor(() => closed() !== undefined, 'the close')
    assert.equal(closed(), 1011)
    assert.match(String(errors.at(-1)), /OPUS/)
  })

  it('ends a Telnyx call at another rate than 8 kHz', async () => {
    const { closed } = await rawStream(
      (socket) => new TelnyxTransport(socket),
      {
        event: 'start',
        start: {
          call_control_id: 'v2:1',
          media_format: { encoding: 'PCMU', sample_rate: 16000 },
        },
      }
    )
    await waitFor(() => closed() !== undefined, 'the close')
    assert.match(String(errors.at(-1)), /16000 Hz/)
  })

  it('ends a Plivo call that is not in μ-law', async () => {
    const { closed } = await rawStream((socket) => new PlivoTransport(socket), {
      event: 'start',
      start: {
        callId: 'c',
        streamId: 's',
        mediaFormat: { encoding: 'audio/x-l16', sampleRate: 16000 },
      },
    })
    await waitFor(() => closed() !== undefined, 'the close')
    assert.equal(closed(), 1011)
  })

  it('ends a Vonage call that is not in linear PCM', async () => {
    const { closed } = await rawStream(
      (socket) => new VonageTransport(socket),
      {
        event: 'websocket:connected',
        'content-type': 'audio/pcmu;rate=8000',
      }
    )
    await waitFor(() => closed() !== undefined, 'the close')
    assert.equal(closed(), 1011)
  })

  it('refuses a voice at a rate that is not one', async () => {
    const transport = await connect(
      new FakeTwilio(),
      (socket) => new TwilioTransport(socket)
    )
    assert.throws(
      () => transport.sendAudio(Buffer.alloc(320), 0),
      /sample rate/
    )
    transport.close()
  })
})

describe('the pace of the assistant voice', () => {
  it('sends a frame left incomplete with the next chunk, without silence in between', async () => {
    const provider = new FakeVonage()
    const transport = await connect(
      provider,
      (socket) => new VonageTransport(socket)
    )
    // A voice that comes in bursts faster than it plays, in odd sizes
    const chunks: Buffer[] = []
    for (let i = 0; i < 3; i++) {
      const chunk = Buffer.alloc(16000 * 0.51 * 2)
      for (let s = 0; s < chunk.length / 2; s++) {
        chunk.writeInt16LE(1000 + ((s + i) % 100), s * 2)
      }
      chunks.push(chunk)
      transport.sendAudio(chunk, 16000)
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    await transport.waitForPlayback()
    const sent = Buffer.concat(chunks)
    const played = provider.allPlayed
    // Everything came through in order, the only silence at the very end
    assert.equal(played.length, Math.ceil(sent.length / 640) * 640)
    assert.ok(played.subarray(0, sent.length).equals(sent))
    transport.close()
  })

  it('pads the last frame once the provider is about to run out of audio', async () => {
    const provider = new FakeVonage()
    const transport = await connect(
      provider,
      (socket) => new VonageTransport(socket)
    )
    transport.sendAudio(Buffer.alloc(16000 * 0.05 * 2, 1), 16000)
    await waitFor(() => provider.played.length === 3, 'the padded frame', 1000)
    transport.close()
  })
})

describe('keys sent on the line', () => {
  it('carries them as tones in the audio of a Twilio call', async () => {
    const provider = new FakeTwilio()
    const transport = await connect(
      provider,
      (socket) => new TwilioTransport(socket)
    )
    await transport.sendDtmf('1')
    const played = provider.allPlayed
    assert.ok(amplitude(played, 697, 8000) > 4000, 'row tone')
    assert.ok(amplitude(played, 1209, 8000) > 4000, 'column tone')
    assert.ok(amplitude(played, 1477, 8000) < 500, 'no other column')
    transport.close()
  })

  it('synthesizes each key with its two tones, and pauses', () => {
    const tones = dtmfTones('5w', 8000)
    assert.equal(tones.length, (0.2 + 0.5) * 8000 * 2)
    const key = tones.subarray(0, 0.12 * 8000 * 2)
    assert.ok(amplitude(key, 770, 8000) > 6000)
    assert.ok(amplitude(key, 1336, 8000) > 6000)
    assert.throws(() => dtmfTones('12x', 8000), /Invalid DTMF/)
  })

  it('sends them with Call Control on Telnyx', async () => {
    const transport = await connect(
      new FakeTelnyx(),
      (socket) => new TelnyxTransport(socket, { apiKey: 'KEY' })
    )
    await transport.sendDtmf('12#')
    assert.deepEqual(requests[0].body, { digits: '12#' })
    assert.match(requests[0].url, /calls\/v2%3Acall-1\/actions\/send_dtmf$/)
    transport.close()
  })

  it('sends them over the stream on Plivo, waiting for the pauses', async () => {
    const provider = new FakePlivo()
    const transport = await connect(
      provider,
      (socket) => new PlivoTransport(socket)
    )
    const start = Date.now()
    await transport.sendDtmf('1w2')
    assert.ok(Date.now() - start >= 500)
    const sent = provider.received.filter((m: any) => m.event === 'sendDTMF')
    assert.deepEqual(
      sent.map((m: any) => m.dtmf),
      ['1', '2']
    )
    transport.close()
  })

  it('sends them with the Voice API on Vonage, signed with the key of the application', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    })
    const transport = await connect(
      new FakeVonage(),
      (socket) =>
        new VonageTransport(socket, { applicationId: 'app-1', privateKey })
    )
    await transport.sendDtmf('42')
    const request = requests[0]
    assert.equal(request.method, 'PUT')
    assert.equal(request.url, 'https://api.nexmo.com/v1/calls/uuid-1/dtmf')
    assert.deepEqual(request.body, { digits: '42' })
    const token = request.headers.Authorization.replace('Bearer ', '')
    const [header, payload, signature] = token.split('.')
    assert.ok(
      createVerify('RSA-SHA256')
        .update(`${header}.${payload}`)
        .verify(publicKey, Buffer.from(signature, 'base64url'))
    )
    assert.equal(
      JSON.parse(Buffer.from(payload, 'base64url').toString()).application_id,
      'app-1'
    )
    transport.close()
  })

  it('says what is missing to act on a call', async () => {
    const transport = await connect(
      new FakeTwilio(),
      (socket) => new TwilioTransport(socket)
    )
    await assert.rejects(
      transport.transfer({ to: '+14155550100' }),
      /needs accountSid and authToken to transfer the call/
    )
    transport.close()
  })
})

describe('cold transfers', () => {
  it('dials the number with TwiML on Twilio, and leaves the call', async () => {
    const provider = new FakeTwilio()
    const transport = await connect(
      provider,
      (socket) => new TwilioTransport(socket, twilioCredentials)
    )
    let transferred = ''
    transport.on('Transferred', (to) => (transferred = to))
    await transport.transfer({ to: '+14155550100' })
    assert.equal(requests.length, 1)
    assert.equal(
      requests[0].url,
      'https://api.twilio.com/2010-04-01/Accounts/AC1/Calls/CA1.json'
    )
    assert.equal(
      requests[0].body.Twiml,
      '<Response><Dial><Number>+14155550100</Number></Dial></Response>'
    )
    assert.equal(transferred, '+14155550100')
    await waitFor(() => provider.closed !== undefined, 'the end of the stream')
  })

  it('transfers with Call Control on Telnyx, without hanging up', async () => {
    const transport = await connect(
      new FakeTelnyx(),
      (socket) => new TelnyxTransport(socket, { apiKey: 'KEY' })
    )
    await transport.transfer({ to: 'sip:desk@example.com' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(
      requests.map((r) => r.url.split('/actions/')[1]),
      ['transfer', 'streaming_stop']
    )
    assert.deepEqual(requests[0].body, { to: 'sip:desk@example.com' })
    assert.equal(transport.transferredTo, 'sip:desk@example.com')
  })

  it('moves the call to a connect NCCO on Vonage, from the number called', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    })
    const provider = new FakeVonage()
    const transport = await connect(
      provider,
      (socket) =>
        new VonageTransport(socket, { applicationId: 'app', privateKey }),
      { micdropTo: '447700900001' }
    )
    await transport.transfer({ to: '+14155550100' })
    assert.deepEqual(requests[0].body, {
      action: 'transfer',
      destination: {
        type: 'ncco',
        ncco: [
          {
            action: 'connect',
            from: '447700900001',
            endpoint: [{ type: 'phone', number: '14155550100' }],
          },
        ],
      },
    })
  })

  it('transfers to the XML of transferUrl on Plivo', async () => {
    const transport = await connect(
      new FakePlivo(),
      (socket) =>
        new PlivoTransport(socket, {
          authId: 'MA1',
          authToken: 'T',
          transferUrl: ({ to }) => `https://example.com/transfer?to=${to}`,
        })
    )
    await transport.transfer({ to: '+14155550100' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(requests.length, 1, 'no hang up after the transfer')
    assert.deepEqual(requests[0].body, {
      legs: 'aleg',
      aleg_url: 'https://example.com/transfer?to=+14155550100',
      aleg_method: 'POST',
    })
  })
})

describe('warm transfers', () => {
  it('briefs the person on Twilio, then moves the caller to their conference', async () => {
    let polls = 0
    respond = ({ method, url }) => {
      if (method === 'GET' && url.endsWith('/Calls/CA1.json')) {
        return {
          sid: 'CA1',
          direction: 'inbound',
          to: '+15550001111',
          status: 'in-progress',
        }
      }
      if (method === 'POST' && url.endsWith('/Calls.json')) {
        return { sid: 'CA2', status: 'queued' }
      }
      if (method === 'GET' && url.endsWith('/Calls/CA2.json')) {
        return { sid: 'CA2', status: ++polls < 2 ? 'ringing' : 'in-progress' }
      }
      if (url.includes('/Conferences.json')) return { conferences: [{}] }
      return {}
    }
    const transport = await connect(
      new FakeTwilio(),
      (socket) => new TwilioTransport(socket, twilioCredentials)
    )
    const result = await transport.warmTransfer({
      to: '+14155550100',
      briefing: 'Jane wants to change her plan.',
    })
    assert.deepEqual(result, { transferred: true })
    const created = requests.find((r) => r.url.endsWith('/Calls.json'))!
    assert.equal(created.body.From, '+15550001111')
    assert.equal(created.body.To, '+14155550100')
    assert.match(
      created.body.Twiml,
      /<Say>Jane wants to change her plan.<\/Say>/
    )
    assert.match(created.body.Twiml, /startConferenceOnEnter="true"/)
    const moved = requests.find(
      (r) => r.method === 'POST' && r.url.endsWith('/Calls/CA1.json')
    )!
    assert.match(
      moved.body.Twiml,
      /startConferenceOnEnter="false"[^>]*>micdrop-CA1</
    )
    assert.equal(transport.transferredTo, '+14155550100')
  })

  it('keeps the caller on Twilio when the person is busy', async () => {
    respond = ({ method, url }) => {
      if (method === 'POST' && url.endsWith('/Calls.json')) {
        return { sid: 'CA2', status: 'queued' }
      }
      if (url.endsWith('/Calls/CA2.json')) return { sid: 'CA2', status: 'busy' }
      return {}
    }
    const transport = await connect(
      new FakeTwilio(),
      (socket) => new TwilioTransport(socket, twilioCredentials)
    )
    const result = await transport.warmTransfer({
      to: '+14155550100',
      from: '+15550001111',
    })
    assert.deepEqual(result, { transferred: false, reason: 'busy' })
    assert.ok(transport.isOpen)
    transport.close()
  })

  it('follows the webhooks of Telnyx: speaks the briefing, then bridges', async () => {
    respond = ({ url }) =>
      url.endsWith('/v2/calls') ? { data: { call_control_id: 'person-1' } } : {}
    const calls = new TelephonyCalls()
    const transport = calls.add(
      await connect(
        new FakeTelnyx(),
        (socket) =>
          new TelnyxTransport(socket, { apiKey: 'KEY', connectionId: 'conn' })
      )
    )
    const pending = transport.warmTransfer({
      to: '+14155550100',
      briefing: 'Jane wants a refund.',
    })
    await waitFor(() => requests.length === 1, 'the dial')
    const dial = requests[0].body
    assert.equal(dial.connection_id, 'conn')
    assert.equal(dial.from, '+13122123456', 'the number called')
    const state = dial.client_state

    const event = (event_type: string) => ({
      data: {
        event_type,
        payload: { call_control_id: 'person-1', client_state: state },
      },
    })
    assert.ok(calls.telnyxWebhook(event('call.answered')))
    await waitFor(() => requests.length === 2, 'the briefing')
    assert.match(requests[1].url, /person-1\/actions\/speak$/)
    assert.equal(requests[1].body.payload, 'Jane wants a refund.')

    calls.telnyxWebhook(event('call.speak.ended'))
    assert.deepEqual(await pending, { transferred: true })
    assert.deepEqual(
      requests.slice(2).map((r) => r.url.split('/actions/')[1]),
      ['streaming_stop', 'bridge']
    )
    assert.deepEqual(requests[3].body, { call_control_id: 'person-1' })
  })

  it('tells why a Telnyx transfer failed, from the hang up', async () => {
    respond = ({ url }) =>
      url.endsWith('/v2/calls') ? { data: { call_control_id: 'person-2' } } : {}
    const calls = new TelephonyCalls()
    const transport = calls.add(
      await connect(
        new FakeTelnyx(),
        (socket) =>
          new TelnyxTransport(socket, { apiKey: 'KEY', connectionId: 'conn' })
      )
    )
    const pending = transport.warmTransfer({ to: '+14155550100' })
    await waitFor(() => requests.length === 1, 'the dial')
    calls.telnyxWebhook({
      data: {
        event_type: 'call.hangup',
        payload: {
          call_control_id: 'person-2',
          client_state: requests[0].body.client_state,
          hangup_cause: 'timeout',
        },
      },
    })
    assert.deepEqual(await pending, { transferred: false, reason: 'no-answer' })
    transport.close()
  })

  it('refuses a warm transfer on Plivo, which does not make them', async () => {
    const transport = await connect(
      new FakePlivo(),
      (socket) => new PlivoTransport(socket)
    )
    await assert.rejects(
      transport.warmTransfer({ to: '+14155550100' }),
      /cannot make warm transfers/
    )
    transport.close()
  })
})

describe('answering machine detection', () => {
  it('routes a result to its call, even one that came before the stream', async () => {
    const calls = new TelephonyCalls()
    calls.twilioMachineDetection({
      CallSid: 'CA1',
      AnsweredBy: 'machine_end_beep',
    })
    const transport = calls.add(
      await connect(new FakeTwilio(), (socket) => new TwilioTransport(socket))
    )
    assert.equal(calls.get('CA1'), transport)
    assert.equal(transport.machineDetection?.answeredBy, 'machine')
    assert.equal(transport.machineDetection?.greetingEnded, true)
    transport.close()
    await waitFor(() => calls.size === 0, 'the call to leave')
  })

  it('keeps the machine when Telnyx reports the end of the greeting', async () => {
    const calls = new TelephonyCalls()
    const transport = calls.add(
      await connect(new FakeTelnyx(), (socket) => new TelnyxTransport(socket))
    )
    const event = (event_type: string, result: string) => ({
      data: { event_type, payload: { call_control_id: 'v2:call-1', result } },
    })
    calls.telnyxWebhook(event('call.machine.detection.ended', 'machine'))
    assert.deepEqual(
      [
        transport.machineDetection?.answeredBy,
        transport.machineDetection?.greetingEnded,
      ],
      ['machine', false]
    )
    calls.telnyxWebhook(event('call.machine.greeting.ended', 'beep_detected'))
    assert.deepEqual(
      [
        transport.machineDetection?.answeredBy,
        transport.machineDetection?.greetingEnded,
      ],
      ['machine', true]
    )
    transport.close()
  })

  it('reads the beep of Vonage and the answer of Plivo', () => {
    assert.deepEqual(
      vonageMachineDetection({
        call_uuid: 'u',
        status: 'machine',
        sub_state: 'beep_start',
      })?.detection.greetingEnded,
      true
    )
    const calls = new TelephonyCalls()
    assert.equal(
      calls.plivoMachineDetection({ CallUUID: 'p', Machine: 'false' }),
      true
    )
    assert.equal(calls.vonageEvent({ uuid: 'u', status: 'answered' }), false)
  })

  it('leaves the message on a voicemail once its greeting ended, then hangs up', async () => {
    const provider = new FakeTwilio()
    const transport = await connect(
      provider,
      (socket) => new TwilioTransport(socket)
    )
    const server = new MicdropServer(transport, {
      agent: new MockAgent(),
      stt: new CountingSTT() as any,
      tts: new ToneTTS(8000) as any,
      turns: { vad: new VolumeVAD() },
    })
    answeringMachine(server, {
      message: 'Hi, this is Acme, please call us back.',
    })
    transport.receiveMachineDetection({
      answeredBy: 'machine',
      greetingEnded: true,
    })
    await waitFor(() => provider.closed !== undefined, 'the hang up', 8000)
    assert.deepEqual(
      server.conversation.slice(1).map((m: any) => m.content),
      ['Hi, this is Acme, please call us back.']
    )
    // Seven words at 100 ms each
    assert.ok(provider.allPlayed.length >= 0.7 * 8000 * 2)
  })
})

describe('outbound calls', () => {
  it('places a Twilio call that streams once picked up, with async detection', async () => {
    respond = () => ({ sid: 'CA9' })
    const { callId } = await twilioCall({
      ...twilioCredentials,
      to: '+14155550100',
      from: '+15550001111',
      url: 'wss://example.com/stream',
      parameters: { lead: '7' },
      machineDetection: true,
      machineDetectionUrl: 'https://example.com/amd',
    })
    assert.equal(callId, 'CA9')
    const { body } = requests[0]
    assert.equal(body.MachineDetection, 'DetectMessageEnd')
    assert.equal(body.AsyncAmd, 'true')
    assert.equal(body.AsyncAmdStatusCallback, 'https://example.com/amd')
    assert.match(
      body.Twiml,
      /<Stream url="wss:\/\/example.com\/stream"><Parameter name="lead" value="7" \/>/
    )
    await assert.rejects(
      twilioCall({
        ...twilioCredentials,
        to: '+1',
        from: '+1',
        url: 'wss://x',
        machineDetection: true,
      }),
      /machineDetectionUrl/
    )
  })
})

describe('the tools of the agent', () => {
  /** Runs a tool, then the action it queued with a fake call */
  async function run(tool: any, input: object, transport: unknown) {
    let action: any
    const agent = { afterAnswer: (queued: any) => (action = queued) } as any
    const output = await tool.execute(input, agent)
    const server = {
      transport,
      isEnded: false,
      system: [] as string[],
      answered: 0,
      addSystemMessage(text: string) {
        this.system.push(text)
      },
      answer() {
        this.answered++
      },
    }
    await action(server)
    return { output, server }
  }

  it('refuses a destination that is not a number', () => {
    assert.throws(() => transferCallTool({ to: '555-0100' }), /E\.164/)
    assert.throws(() => transferCallTool({}), /needs `to` or `destinations`/)
  })

  it('lets the model pick a destination, and transfers after the answer', async () => {
    const tool = transferCallTool({
      destinations: [
        { name: 'sales', to: '+14155550100', description: 'to buy' },
        { name: 'support', to: '+14155550199' },
      ],
    })
    const schema = tool.inputSchema!
    assert.ok(schema.safeParse({ destination: 'support' }).success)
    assert.ok(!schema.safeParse({ destination: 'billing' }).success)

    const transfers: any[] = []
    const transport = Object.create(TelephonyTransport.prototype)
    transport.transfer = async (options: any) => void transfers.push(options)
    const { output } = await run(tool, { destination: 'support' }, transport)
    assert.deepEqual(output, { status: 'transferring', destination: 'support' })
    assert.equal(transfers[0].to, '+14155550199')
  })

  it('tells the model when nobody took a warm transfer', async () => {
    const tool = transferCallTool({ to: '+14155550100', mode: 'warm' })
    assert.ok(tool.inputSchema!.safeParse({ summary: 'A refund' }).success)
    const transport = Object.create(TelephonyTransport.prototype)
    transport.warmTransfer = async (options: any) => {
      assert.equal(options.briefing, 'A refund')
      return { transferred: false, reason: 'no-answer' }
    }
    const { server } = await run(tool, { summary: 'A refund' }, transport)
    assert.match(server.system[0], /did not go through \(no-answer\)/)
    assert.equal(server.answered, 1)
  })

  it('presses keys without a word', async () => {
    const tool = sendDtmfTool()
    assert.equal(tool.skipAnswer, true)
    assert.ok(!tool.inputSchema!.safeParse({ digits: '1x' }).success)
    const pressed: string[] = []
    const transport = Object.create(TelephonyTransport.prototype)
    transport.sendDtmf = async (digits: string) => void pressed.push(digits)
    await run(tool, { digits: '2#' }, transport)
    assert.deepEqual(pressed, ['2#'])
  })

  it('refuses to act on a call that is not a phone call', async () => {
    const tool = sendDtmfTool()
    await assert.rejects(run(tool, { digits: '1' }, {}), /acts on a phone call/)
  })
})
