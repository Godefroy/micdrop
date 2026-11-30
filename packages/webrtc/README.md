# 🖐️🎤 Micdrop: Real-Time Voice Conversations with AI

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/transports/webrtc)

Micdrop is a set of open source Typescript packages to build real-time voice conversations with AI agents. It handles all the complexities on the client and server side (microphone, speaker, VAD, network communication, etc) and provides ready-to-use implementations for various AI providers.

# @micdrop/webrtc

Micdrop calls over WebRTC, between the browser or a React Native app and your own Node.js server. The microphone and the assistant voice travel as Opus tracks over UDP, where a lost packet is skipped rather than resent, and the Micdrop protocol on a data channel.

The server runs on [werift](https://github.com/shinyoshiaki/werift-webrtc), a WebRTC stack in TypeScript, and libopus compiled to WebAssembly: no media server to rent, nothing native to build.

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

## React Native

```typescript
import { Micdrop } from '@micdrop/react-native'
import { webRtcTransport } from '@micdrop/webrtc/react-native'

await Micdrop.start({
  transport: webRtcTransport({ url: 'https://example.com/call' }),
})
```

On React Native, the call opens its own microphone track with react-native-webrtc, so the server detects the turns: give it `vad` in its config.

## License

MIT
