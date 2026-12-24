<div align="center">

# 🖐️🎤 @micdrop/client

**The heart of a Micdrop call, on every platform**

[![npm version](https://img.shields.io/npm/v/@micdrop/client?color=blue)](https://www.npmjs.com/package/@micdrop/client)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/client)](https://www.npmjs.com/package/@micdrop/client)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/client) · [Getting started](https://micdrop.dev/docs/getting-started) · [Examples](https://micdrop.dev/docs/examples) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/client) · [Website](https://micdrop.dev)

</div>

`@micdrop/client` runs the user's side of a voice conversation. It keeps the connection to [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server), follows who is speaking, queues the voice of the assistant, stops it when the user interrupts, and exposes it all as one state your interface can read. The same code runs in the browser and in React Native.

## Which package to install

This one comes along with a platform package, which records and plays the audio:

| Your app                  | Install                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| A web page                | [`@micdrop/web`](https://github.com/Godefroy/micdrop/tree/main/packages/web)                             |
| An iOS or Android app     | [`@micdrop/react-native`](https://github.com/Godefroy/micdrop/tree/main/packages/react-native)           |
| React components, on both | [`@micdrop/react`](https://github.com/Godefroy/micdrop/tree/main/packages/react), next to one of the two |

Both re-export everything below, so `import { Micdrop } from '@micdrop/web'` gives you the very objects this package defines.

```typescript
import { Micdrop } from '@micdrop/web'

await Micdrop.start({ url: 'wss://example.com/call' })

Micdrop.on('StateChange', (state) => {
  console.log(state.status, state.activity, state.conversation)
})
```

## What it does

- **Connects to [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server)** over a WebSocket, or any `MicdropClientTransport` such as [WebRTC](https://github.com/Godefroy/micdrop/tree/main/packages/webrtc), and reconnects when the network drops.
- **Records only speech**, through the voice detection and turn taking of [`@micdrop/core`](https://github.com/Godefroy/micdrop/tree/main/packages/core), first syllable included.
- **Plays the voice without gaps** as the chunks arrive, at the rate of the provider.
- **Handles interruptions**, and turns them off by itself when the microphone keeps [hearing the assistant](https://micdrop.dev/docs/client/vad#echo-and-interruptions).
- **Exposes one typed state** with an event for each change.

## API

`Micdrop` is the instance shared by the whole app. `new MicdropClient(options)` creates another one with the same methods.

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

## Writing a platform package

A platform brings a microphone and a speaker, and gets everything above.

```typescript
import { Mic, MicDriver, Speaker, SpeakerDriver } from '@micdrop/client'

class MyMic extends MicDriver {
  // start() captures, then emits Frames with mono float samples
}

class MySpeaker extends SpeakerDriver {
  // play() queues PCM16 at the sample rate it is given
}

Mic.setDriver(new MyMic())
Speaker.setDriver(new MySpeaker())
```

**Playback.** When the platform offers something like Web Audio, `Pcm16AudioStream` schedules the chunks for you. Give it an `AudioSink`, the small slice of an audio engine Micdrop needs, and call its `destroy()` when the driver stops. When the output needs a moment once the microphone opens, as a Bluetooth headset switching to its call profile does, `warmUp(duration)` plays silence that long and holds the first answer until it is over.

**Echo.** A speaker with a second way of playing offers it through `useEchoFallback()` and `resetEchoFallback()`. A call moves there when the microphone hears the assistant despite echo cancellation, and turns interruptions off when there is no such route.

**Silero.** Provide the inference, the state machine comes from here:

```typescript
import { setSileroModelLoader } from '@micdrop/client'

setSileroModelLoader(async () => myModel) // process(frame) => probability
```

**Another connection.** Extend `MicdropClientTransport` and pass it as `transport`, see [custom transports](https://micdrop.dev/docs/transports/custom).

## Tests

The whole package runs in Node, from the audio helpers up to a full call against a real `MicdropServer`.

```bash
pnpm --filter @micdrop/client test
```

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
