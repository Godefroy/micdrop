<div align="center">

# 🖐️🎤 @micdrop/web

**Let your users talk to your web app**

[![npm version](https://img.shields.io/npm/v/@micdrop/web?color=blue)](https://www.npmjs.com/package/@micdrop/web)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/web)](https://www.npmjs.com/package/@micdrop/web)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/client) · [Getting started](https://micdrop.dev/docs/getting-started) · [Examples](https://micdrop.dev/docs/examples) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/web) · [Website](https://micdrop.dev)

</div>

One call to `Micdrop.start()` opens the microphone, detects when the user speaks, streams the audio to your [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server), plays the answer as it arrives and stops it when the user interrupts. It works with React, Vue, Angular, Svelte or no framework at all.

- 🎤 **Voice detection in the browser**, by volume or with the [Silero](https://micdrop.dev/docs/client/vad) model. Audio leaves the page only while someone speaks.
- ✋ **Natural interruptions**, with [echo detection](https://micdrop.dev/docs/client/vad#echo-and-interruptions) so the assistant never answers its own voice.
- 🔊 **Gapless playback** of the voice, chunk by chunk as the server sends it.
- 🧠 **Turn detection** that [waits through a hesitation](https://micdrop.dev/docs/client/turn-detection).
- 🔌 **Reconnection, mute, pause and device selection** built in.
- 📦 **One typed state** for your whole interface, with [React hooks](https://github.com/Godefroy/micdrop/tree/main/packages/react).

## Installation

```bash
npm install @micdrop/web
```

That's it, with no asset to copy. On iOS and Android, install [`@micdrop/react-native`](https://github.com/Godefroy/micdrop/tree/main/packages/react-native), which shares the same API.

## Quick start

```typescript
import { Micdrop } from '@micdrop/web'

// Browsers unlock audio on a click or a tap
button.onclick = () => Micdrop.start({ url: 'ws://localhost:8081' })

Micdrop.on('StateChange', (state) => {
  console.log(state.activity) // 'listening', 'userSpeaking', 'processing'...
  console.log(state.conversation) // [{ role: 'user', content: 'Hello' }, ...]
})
```

The [server](https://github.com/Godefroy/micdrop/tree/main/packages/server#quick-start) at the other end takes around twenty lines. `npm create micdrop@latest` writes both sides for you.

### With React

```bash
npm install @micdrop/react
```

```tsx
import { useMicdropState } from '@micdrop/react'
import { Micdrop } from '@micdrop/web'

export function VoiceCall() {
  const state = useMicdropState()

  const handleClick = () =>
    state.isStarted
      ? Micdrop.stop()
      : Micdrop.start({ url: 'ws://localhost:8081' })

  return (
    <div>
      <button onClick={handleClick}>
        {state.isStarted ? 'Hang up' : 'Start the call'}
      </button>
      {state.isListening && <p>🎤 Listening</p>}
      {state.isProcessing && <p>🤔 Thinking</p>}
      {state.isAssistantSpeaking && <p>🔊 Speaking</p>}
    </div>
  )
}
```

## Recipes

### Detect the voice with Silero

The default detector follows the volume. [Silero](https://github.com/snakers4/silero-vad) is a small neural network that tells a voice from a fan or a keyboard.

```bash
npm install onnxruntime-web
```

```typescript
import { Micdrop } from '@micdrop/web'
import '@micdrop/web/silero'

await Micdrop.start({ url: 'ws://localhost:8081', vad: 'silero' })
```

The ONNX runtime enters your bundle only with that import.

### Ship the models with your app (Vite)

Add this plugin to any Vite app that uses Silero or [turn detection](https://micdrop.dev/docs/client/turn-detection):

```typescript
// vite.config.ts
import { micdrop } from '@micdrop/web/vite'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [micdrop()],
})
```

It serves the Silero model and the WebAssembly of the ONNX runtime from your own domain, in the version you installed. Without it, both come from jsDelivr and unpkg when a call starts, where an outage, a firewall or an ad blocker can keep voice detection from starting.

With another bundler, `setSileroOptions({ model, wasmPath })` points at the files you host. [Installation](https://micdrop.dev/docs/client/installation#vite-plugin) covers the sizes and the WebGPU build.

### Send a token

```typescript
await Micdrop.start({
  url: 'wss://example.com/call',
  params: { token: await getToken(), language: navigator.language },
})
```

The server reads them with [`waitForParams()`](https://micdrop.dev/docs/server/auth-and-parameters) before the call starts, and again after each reconnection.

### Show errors

```typescript
Micdrop.on('Error', (error) => {
  if (error.code === 'Mic') showMicrophoneHelp()
  if (error.code === 'Unauthorized') showLogin()
})
```

### Let the user pick a microphone

```typescript
for (const device of Micdrop.micDevices) {
  addOption(device.label, () => Micdrop.changeMicDevice(device.id))
}
```

The choice is kept in `localStorage` for the next call.

### Hear the goodbye before hanging up

```typescript
Micdrop.on('EndCall', () => Micdrop.stopAfterAnswer())
```

## API

### Options

Pass them to `Micdrop.start()`. The client keeps them for the next call.

| Option                        | Type                                   | Default                      | Description                                                                                                      |
| ----------------------------- | -------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `url`                         | `string`                               | Required without `transport` | Address of your server, `ws://` or `wss://`                                                                      |
| `params`                      | `Record<string, any>`                  | None                         | Sent to the server first, for [authentication and settings](https://micdrop.dev/docs/server/auth-and-parameters) |
| `vad`                         | `'volume' \| 'silero' \| VAD \| Array` | `'volume'`                   | [Voice activity detection](https://micdrop.dev/docs/client/vad), one detector or several combined                |
| `turnDetector`                | `TurnDetector`                         | None                         | Keeps the turn open through a hesitation, see [turn detection](https://micdrop.dev/docs/client/turn-detection)   |
| `turnMaxWait`                 | `number`                               | `4000`                       | How long a turn may stay open after the detector asked to wait, in ms                                            |
| `serverTurns`                 | `boolean`                              | `false`                      | Streams the whole microphone and lets the [server find the turns](https://micdrop.dev/docs/server/vad)           |
| `disableInterruption`         | `boolean`                              | `false`                      | Keeps the user from speaking over the assistant                                                                  |
| `transport`                   | `() => MicdropClientTransport`         | WebSocket                    | What carries the call, [WebRTC](https://micdrop.dev/docs/transports/webrtc) for instance                         |
| `reconnect.maxAttempts`       | `number`                               | `Infinity`                   | Attempts before giving up, `0` turns reconnection off                                                            |
| `reconnect.delayMs`           | `number`                               | `1000`                       | Delay between two attempts, in ms                                                                                |
| `reconnect.connectionTimeout` | `number`                               | `5000`                       | Time allowed to open the connection, in ms                                                                       |
| `logger`                      | `MicdropLoggerInput`                   | Warnings and errors          | A level such as `'debug'`, your own logger, or a function                                                        |

### Methods

| Method                                           | Description                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------- |
| `start(options)`                                 | Opens the microphone, then the connection                                    |
| `stop()`                                         | Ends the call and releases the microphone                                    |
| `stopAfterAnswer()`                              | Ends the call once the assistant is done speaking                            |
| `mute()`, `unmute()`                             | Silences the microphone, the call goes on                                    |
| `pause()`, `resume()`                            | Pauses the microphone and the speaker                                        |
| `startMic({ vad, deviceId })`                    | Opens the microphone ahead of the call, to ask for the permission or test it |
| `changeMicDevice(id)`, `changeSpeakerDevice(id)` | Moves the call to another device                                             |

### Events

| Event                     | Payload                   | Emitted when                                                                                                                    |
| ------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `StateChange`             | `state`, `previousState`  | Anything changes in the [state](#state)                                                                                         |
| `Message`                 | `MicdropConversationItem` | A message joins the conversation                                                                                                |
| `PartialAssistantMessage` | `string`                  | The answer grows, with [`partialMessages`](https://micdrop.dev/docs/server/partial-messages) on the server                      |
| `ToolCall`                | `MicdropToolCall`         | The agent ran a tool declared with `emitOutput`                                                                                 |
| `Classification`          | `MicdropClassification`   | The [classifier](https://micdrop.dev/docs/classifiers) of the server read a turn                                                |
| `Metrics`                 | `MicdropTurnMetrics`      | A turn is over, with [`forwardMetrics()`](https://micdrop.dev/docs/server/metrics#show-the-metrics-in-the-client) on the server |
| `EndCall`                 | none                      | The assistant ended the call                                                                                                    |
| `Error`                   | `MicdropClientError`      | The microphone, the connection or the server failed, see its [`code`](https://micdrop.dev/docs/client/error-handling)           |

### State

`Micdrop.state` holds the whole call, and each field is also readable on `Micdrop` itself.

| Field                                                                  | Description                                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `status`                                                               | Where the call stands: `stopped`, `starting`, `started` or `reconnecting`                   |
| `activity`                                                             | Who has the floor: `idle`, `listening`, `userSpeaking`, `processing` or `assistantSpeaking` |
| `isStarted`, `isStarting`, `isReconnecting`                            | `status`, as booleans                                                                       |
| `isListening`, `isUserSpeaking`, `isProcessing`, `isAssistantSpeaking` | `activity`, as booleans                                                                     |
| `isMuted`, `isPaused`                                                  | What the user asked for                                                                     |
| `conversation`                                                         | Every message, tool call and tool result so far                                             |
| `partialAssistantMessage`                                              | The answer being written                                                                    |
| `micDevices`, `speakerDevices`                                         | The devices the system offers, each with an `id` and a `label`                              |
| `micDeviceId`, `speakerDeviceId`                                       | The devices in use                                                                          |
| `error`                                                                | The last error                                                                              |

### Browser only

| Export                | Description                                                            |
| --------------------- | ---------------------------------------------------------------------- |
| `getSpeakerOutput()`  | The audio node the assistant voice comes out of, to draw or process it |
| `audioContext`        | The shared `AudioContext`                                              |
| `@micdrop/web/silero` | Adds the Silero detector                                               |
| `@micdrop/web/vite`   | The Vite plugin                                                        |

This package re-exports all of [`@micdrop/client`](https://github.com/Godefroy/micdrop/tree/main/packages/client), which you never install yourself.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
