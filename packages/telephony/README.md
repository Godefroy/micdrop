# 🖐️🎤 Micdrop: Real-Time Voice Conversations with AI

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/transports/telephony)

Micdrop is a set of open source Typescript packages to build real-time voice conversations with AI agents. It handles all the complexities on the client and server side (microphone, speaker, VAD, network communication, etc) and provides ready-to-use implementations for various AI providers.

# @micdrop/telephony

Phone calls with a Micdrop voice agent, on your own Node.js server. The transports of this package run a call on the media stream WebSocket of a telephony provider, with the same agent, speech to text and text to speech as in the browser.

| Provider | Transport | Audio | Document that connects the call |
| --- | --- | --- | --- |
| Twilio, SignalWire | `TwilioTransport` | μ-law, 8 kHz | `twilioStreamTwiml()` |
| Vonage | `VonageTransport` | Linear PCM, 16 kHz | `vonageConnectNcco()` |
| Telnyx | `TelnyxTransport` | μ-law or A-law, 8 kHz | `telnyxStreamOptions()` |
| Plivo | `PlivoTransport` | μ-law, 8 kHz | `plivoStreamXml()` |

```bash
npm install @micdrop/server @micdrop/telephony @micdrop/vad onnxruntime-node
```

## Quick start

```typescript
import { MicdropServer, waitForParams } from '@micdrop/server'
import { TwilioTransport, twilioStreamTwiml } from '@micdrop/telephony'
import '@micdrop/vad/node'

// The voice webhook of the number
app.post('/twilio/voice', async (request, reply) => {
  reply.type('text/xml')
  return twilioStreamTwiml({ url: 'wss://example.com/twilio/stream' })
})

// The stream Twilio opens
app.get('/twilio/stream', { websocket: true }, async (socket) => {
  const transport = new TwilioTransport(socket)
  const params = await waitForParams(transport, (value) => value)

  new MicdropServer(transport, {
    turns: { vad: 'silero' }, // A phone line needs the server to find the turns
    firstMessage: 'Hello, thanks for calling. How can I help?',
    agent,
    stt,
    tts,
  })
})
```

## What every transport does

- Brings the caller to 16 kHz for the speech to text, and the assistant voice to the rate of the line, with a low pass filter
- Drops the audio the provider still holds when the caller speaks over the assistant
- Hangs up once the goodbye has played when the agent ends the call, confirmed by the marks of the provider
- Hands the parameters of the call to `waitForParams`, and the call identifiers to `transport.call`
- Emits the keys of the keypad as `Dtmf` events

## License

MIT
