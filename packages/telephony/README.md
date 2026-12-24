<div align="center">

# 🖐️🎤 @micdrop/telephony

**Phone calls with your voice agent, through Twilio, Vonage, Telnyx and Plivo**

[![npm version](https://img.shields.io/npm/v/@micdrop/telephony?color=blue)](https://www.npmjs.com/package/@micdrop/telephony)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/telephony)](https://www.npmjs.com/package/@micdrop/telephony)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/transports/telephony) · [Twilio](https://micdrop.dev/docs/transports/twilio) · [Vonage](https://micdrop.dev/docs/transports/vonage) · [Telnyx](https://micdrop.dev/docs/transports/telnyx) · [Plivo](https://micdrop.dev/docs/transports/plivo) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/telephony) · [Website](https://micdrop.dev)

</div>

The agent you wrote for the browser, answering a phone number from your own Node server. Each transport runs a call on the media stream of a provider, with the same speech to text, agent and text to speech.

| Provider           | Transport         | Audio                 | Documentation                                        |
| ------------------ | ----------------- | --------------------- | ---------------------------------------------------- |
| Twilio, SignalWire | `TwilioTransport` | μ-law, 8 kHz          | [Twilio](https://micdrop.dev/docs/transports/twilio) |
| Vonage             | `VonageTransport` | Linear PCM, 16 kHz    | [Vonage](https://micdrop.dev/docs/transports/vonage) |
| Telnyx             | `TelnyxTransport` | μ-law or A-law, 8 kHz | [Telnyx](https://micdrop.dev/docs/transports/telnyx) |
| Plivo              | `PlivoTransport`  | μ-law, 8 kHz          | [Plivo](https://micdrop.dev/docs/transports/plivo)   |

## Installation

```bash
npm install @micdrop/server @micdrop/telephony @micdrop/silero onnxruntime-node
```

`npm create micdrop@latest my-agent -- --template phone` writes a complete project, with signed webhooks, transfers and recording.

## Quick start

```typescript
import { MicdropServer, waitForParams } from '@micdrop/server'
import { TwilioTransport, twilioStreamTwiml } from '@micdrop/telephony'
import '@micdrop/silero/node'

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
- Ends the call with a clear error when the stream comes in another format than it reads

## Production features

Each one is optional, added when you need it.

| Feature                                                                                                                 | API                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [Transfer the call](https://micdrop.dev/docs/transports/call-transfer), cold or warm (the person hears a summary first) | `transferCallTool()`                                                                                              |
| [Press keys](https://micdrop.dev/docs/transports/phone-keypad) in a phone menu                                          | `sendDtmfTool()`, `transport.sendDtmf()`                                                                          |
| [Read the keys](https://micdrop.dev/docs/transports/phone-keypad) of the caller                                         | `dtmfInput()` of `@micdrop/server`                                                                                |
| [Place outbound calls](https://micdrop.dev/docs/transports/outbound-calls)                                              | `twilioCall()`, `vonageCall()`, `telnyxCall()`, `plivoCall()`                                                     |
| [Detect a voicemail](https://micdrop.dev/docs/transports/outbound-calls), leave a message and hang up                   | `answeringMachine()`, `voicemailTool()`                                                                           |
| [Refuse the webhooks](https://micdrop.dev/docs/transports/telephony#securing-the-webhooks) your provider did not sign   | `validateTwilioSignature()`, `validateVonageSignature()`, `validateTelnyxSignature()`, `validatePlivoSignature()` |
| Route the webhooks of the providers to their calls                                                                      | `TelephonyCalls`                                                                                                  |
| [Check in](https://micdrop.dev/docs/server/idle-timeout) when the caller stays silent                                   | `idleTimeout()` of `@micdrop/server`                                                                              |
| [Remove the noise](https://micdrop.dev/docs/server/audio-filters) around the caller                                     | `RnnoiseFilter` of [`@micdrop/rnnoise`](https://github.com/Godefroy/micdrop/tree/main/packages/rnnoise)           |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
