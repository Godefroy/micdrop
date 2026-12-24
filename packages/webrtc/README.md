<div align="center">

# 🖐️🎤 @micdrop/webrtc

**Voice calls over WebRTC, answered by your own Node server**

[![npm version](https://img.shields.io/npm/v/@micdrop/webrtc?color=blue)](https://www.npmjs.com/package/@micdrop/webrtc)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/webrtc)](https://www.npmjs.com/package/@micdrop/webrtc)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/transports/webrtc) · [Example](https://github.com/Godefroy/micdrop/tree/main/examples/webrtc) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/webrtc) · [Website](https://micdrop.dev)

</div>

The microphone and the assistant voice travel as Opus tracks over UDP, where a lost packet is skipped rather than resent, and the Micdrop protocol on a data channel.

- **No media server to rent.** The server runs on [werift](https://github.com/shinyoshiaki/werift-webrtc), a WebRTC stack in TypeScript, and libopus compiled to WebAssembly, with nothing native to build.
- **Steady voice on a weak network**, a mobile connection or a crowded wifi.
- **One line to change in the client.** State, mute, devices and reconnection work as over a WebSocket.

On a good network, the default WebSocket is simpler and as good. The [documentation](https://micdrop.dev/docs/transports/webrtc#when-webrtc-beats-a-websocket) helps you choose.

## Installation

```bash
# In the app
npm install @micdrop/webrtc

# On the server, with the WebRTC stack and the Opus codec it runs on
npm install @micdrop/webrtc werift opusscript
```

## Server

```typescript
import { MicdropServer } from '@micdrop/server'
import { WebRtcTransport } from '@micdrop/webrtc/server'

app.post('/call', async (request) => {
  const transport = await WebRtcTransport.accept(request.body)
  new MicdropServer(transport, { agent, stt, tts })
  return transport.answer
})
```

## Browser

```typescript
import { Micdrop } from '@micdrop/web'
import { webRtcTransport } from '@micdrop/webrtc'

await Micdrop.start({
  transport: webRtcTransport({ url: 'https://example.com/call' }),
})
```

`webRtcTransport` also takes `headers` for the offer request and `iceServers` for the browser.

## React Native

```bash
npm install react-native-webrtc
```

```typescript
import { Micdrop } from '@micdrop/react-native'
import { webRtcTransport } from '@micdrop/webrtc/react-native'

await Micdrop.start({
  transport: webRtcTransport({ url: 'https://example.com/call' }),
  serverTurns: true,
})
```

The call opens its own microphone track with react-native-webrtc, so the server detects the turns. Give it `turns: { vad: 'silero' }` in its config.

## Reach the server from the internet

A server with a public address needs nothing more. Behind a NAT, in a container or on most cloud hosts, tell it how it can be reached:

```typescript
const transport = await WebRtcTransport.accept(offer, {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  peerConfig: { icePortRange: [40000, 40100] }, // UDP ports to open
})
```

Users behind a firewall that blocks UDP need a TURN server, see [network](https://micdrop.dev/docs/transports/webrtc#network).

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
