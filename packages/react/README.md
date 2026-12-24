<div align="center">

# 🖐️🎤 @micdrop/react

**React hooks for voice conversations with AI, on the web and in React Native**

[![npm version](https://img.shields.io/npm/v/@micdrop/react?color=blue)](https://www.npmjs.com/package/@micdrop/react)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/react)](https://www.npmjs.com/package/@micdrop/react)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/client/react-hooks) · [Getting started](https://micdrop.dev/docs/getting-started) · [Examples](https://micdrop.dev/docs/examples) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/react) · [Website](https://micdrop.dev)

</div>

`@micdrop/react` keeps your components in sync with the call: its status, the conversation, the microphone volume and the errors. The hooks subscribe to the shared `Micdrop` client, so any component can use them, with no provider to wrap your app in.

## Installation

In a browser, next to [`@micdrop/web`](https://github.com/Godefroy/micdrop/tree/main/packages/web):

```bash
npm install @micdrop/react @micdrop/web
```

On a phone, next to [`@micdrop/react-native`](https://github.com/Godefroy/micdrop/tree/main/packages/react-native):

```bash
npm install @micdrop/react @micdrop/react-native react-native-audio-api
```

## Quick start

```tsx
import { useMicdropError, useMicdropState } from '@micdrop/react'
import { Micdrop } from '@micdrop/web'

export function VoiceCall() {
  const state = useMicdropState()

  useMicdropError((error) => console.error(error.code, error.message))

  const handleClick = () =>
    state.isStarted
      ? Micdrop.stop()
      : Micdrop.start({ url: 'ws://localhost:8081' })

  return (
    <div>
      <button onClick={handleClick} disabled={state.isStarting}>
        {state.isStarted ? 'Hang up' : 'Start the call'}
      </button>

      <p>{state.activity}</p>

      {state.conversation.map((item, index) =>
        item.role === 'user' || item.role === 'assistant' ? (
          <p key={index}>
            <b>{item.role}</b> {item.content}
          </p>
        ) : null
      )}
    </div>
  )
}
```

The other end of the call is a [Node server](https://github.com/Godefroy/micdrop/tree/main/packages/server#quick-start).

## Hooks

| Hook                                                        | Gives you                                                                     |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [`useMicdropState()`](#usemicdropstate)                     | The whole state of the call, and a render when it changes                     |
| [`useMicdropError(callback)`](#events-of-the-call)          | Errors of the microphone, the connection and the server                       |
| [`useMicdropEndCall(callback)`](#events-of-the-call)        | The moment the assistant ends the call                                        |
| [`useMicdropToolCall(callback)`](#events-of-the-call)       | The tools the agent runs, with their output                                   |
| [`useMicdropClassification(callback)`](#events-of-the-call) | What the [classifier](https://micdrop.dev/docs/classifiers) made of each turn |
| [`useMicdropMetrics(callback)`](#events-of-the-call)        | The latency and usage of each turn                                            |
| [`useMicVolume()`](#level-meters)                           | `{ micVolume, maxMicVolume }`                                                 |
| [`useSpeakerVolume()`](#level-meters)                       | `{ speakerVolume, maxSpeakerVolume }`                                         |

### `useMicdropState`

`status` says where the call stands and `activity` who has the floor. Each value also has its boolean, `isListening` for instance.

```tsx
const { status, activity, conversation, isMuted, error } = useMicdropState()
```

| Field      | Values                                                                 |
| ---------- | ---------------------------------------------------------------------- |
| `status`   | `stopped`, `starting`, `started`, `reconnecting`                       |
| `activity` | `idle`, `listening`, `userSpeaking`, `processing`, `assistantSpeaking` |

The state also holds the devices, the partial answer and the last error, see the [full list](https://github.com/Godefroy/micdrop/tree/main/packages/web#state).

### Events of the call

A hook subscribes again when its callback changes. Pass a stable one with `useCallback` in a component that renders often.

```tsx
// Leave the page once the goodbye was heard
useMicdropEndCall(async () => {
  await Micdrop.stopAfterAnswer()
  navigate('/thanks')
})

// Show what the agent did, for the tools declared with `emitOutput`
useMicdropToolCall((toolCall) => {
  if (toolCall.name === 'book_meeting') setBooking(toolCall.output)
})
```

`useMicdropClassification` needs `sendToClient` in the `classification` of the server, and `useMicdropMetrics` needs a server that calls [`forwardMetrics()`](https://micdrop.dev/docs/server/metrics#show-the-metrics-in-the-client).

### Level meters

Volumes are in decibels, from `-Infinity` to 0.

```tsx
function MicLevel() {
  const { micVolume } = useMicVolume()
  return <meter min={0} max={100} value={Math.max(0, micVolume + 100)} />
}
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
