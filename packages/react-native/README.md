<div align="center">

# 🖐️🎤 @micdrop/react-native

**Let your users talk to your iOS and Android app**

[![npm version](https://img.shields.io/npm/v/@micdrop/react-native?color=blue)](https://www.npmjs.com/package/@micdrop/react-native)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/react-native)](https://www.npmjs.com/package/@micdrop/react-native)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/react-native) · [Getting started](https://micdrop.dev/docs/getting-started) · [Example app](https://github.com/Godefroy/micdrop/tree/main/examples/react-native) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/react-native) · [Website](https://micdrop.dev)

</div>

The voice client for iOS and Android. It talks to the same [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) as the browser, with the same API, so a web app and a mobile app share one backend and most of their code.

- 🎤 **Native microphone and playback**, with the audio session set up for a phone call and its echo cancellation.
- 🗣️ **Voice detection on the device**, by volume or with the [Silero](#silero) model.
- 🔊 **Loudspeaker or earpiece**, and the input devices the system offers.
- ⚛️ **The same [React hooks](https://github.com/Godefroy/micdrop/tree/main/packages/react)** as on the web.
- 🔌 **Reconnection, mute, pause and interruptions** handled for you.

## Installation

```bash
npm install @micdrop/react-native @micdrop/react react-native-audio-api
```

[`react-native-audio-api`](https://github.com/software-mansion/react-native-audio-api) captures and plays the audio with native code, so the app runs from a development build rather than from Expo Go.

### Expo

Add the config plugin to `app.json`. It writes the microphone permission and the audio service into the native projects:

```json
{
  "expo": {
    "plugins": [
      [
        "react-native-audio-api",
        {
          "iosMicrophonePermission": "We need the microphone so you can talk with the assistant.",
          "androidPermissions": [
            "android.permission.RECORD_AUDIO",
            "android.permission.MODIFY_AUDIO_SETTINGS",
            "android.permission.FOREGROUND_SERVICE",
            "android.permission.FOREGROUND_SERVICE_MICROPHONE",
            "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK"
          ],
          "androidFSTypes": ["microphone", "mediaPlayback"]
        }
      ]
    ]
  }
}
```

Then build the app once with `npx expo run:ios` or `npx expo run:android`.

### Bare React Native

Add `NSMicrophoneUsageDescription` to `Info.plist`, `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` to `AndroidManifest.xml`, and run `pod install`. [Installation](https://micdrop.dev/docs/react-native/installation#bare-react-native) has the exact lines.

## Quick start

```tsx
import { useMicdropState } from '@micdrop/react'
import { Micdrop } from '@micdrop/react-native'
import { Button, Text, View } from 'react-native'

export default function Call() {
  const state = useMicdropState()

  const handlePress = () =>
    state.isStarted
      ? Micdrop.stop()
      : Micdrop.start({ url: 'wss://example.com/call' })

  return (
    <View>
      <Text>{state.activity}</Text>
      <Button
        title={state.isStarted ? 'Hang up' : 'Start the call'}
        onPress={handlePress}
      />
    </View>
  )
}
```

`Micdrop.start()` asks for the microphone permission, opens the audio session, connects to the server and starts listening.

A phone has its own `localhost`: reach a development server by the address of your machine on the network, as [explained here](https://micdrop.dev/docs/react-native/installation#reaching-the-server). The [example app](https://github.com/Godefroy/micdrop/tree/main/examples/react-native) is a complete screen with the conversation, the level meters and the call controls.

## Call state

`useMicdropState()` returns the whole state, and renders again when any of it changes:

| Field                          | Meaning                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| `status`                       | Where the call stands: `stopped`, `starting`, `started` or `reconnecting`                   |
| `activity`                     | Who has the floor: `idle`, `listening`, `userSpeaking`, `processing` or `assistantSpeaking` |
| `isMuted`, `isPaused`          | What the user asked for                                                                     |
| `conversation`                 | Everything said so far                                                                      |
| `speakerDeviceId`              | `speaker` or `earpiece`                                                                     |
| `micDevices`, `speakerDevices` | What the system offers                                                                      |
| `error`                        | The last error, if any                                                                      |

The options of `start()`, the methods and the events are those of [`@micdrop/client`](https://github.com/Godefroy/micdrop/tree/main/packages/client#api).

## Loudspeaker or earpiece

```typescript
import { EARPIECE_DEVICE, Micdrop, SPEAKER_DEVICE } from '@micdrop/react-native'

await Micdrop.changeSpeakerDevice(EARPIECE_DEVICE)
await Micdrop.changeSpeakerDevice(SPEAKER_DEVICE)
```

Plugging in headphones or connecting Bluetooth moves the call over, whatever was chosen here.

## Voice activity detection

The default detector follows the level of the room, and needs no extra package.

### Silero

Silero is a small model that hears the difference between a voice and a noise. It runs on `onnxruntime-react-native`:

```typescript
import { Micdrop } from '@micdrop/react-native'
import '@micdrop/react-native/silero'

await Micdrop.start({ url: 'wss://example.com/call', vad: 'silero' })
```

The model is about two megabytes, fetched once on the first call. To ship it with the app instead:

```typescript
import { setSileroOptions } from '@micdrop/react-native/silero'

setSileroOptions({ model: '/path/on/the/device/silero_vad_v5.onnx' })
```

<details>
<summary><b>Patch <code>onnxruntime-react-native</code> 1.24.3 for Expo SDK 57</b></summary>

<br />

That version needs two edits before it runs:

- Delete its `unimodule.json`. Expo autolinking reads that file, decides the package is an Expo module and leaves it out of the React Native side, so `OnnxruntimePackage` is never registered and the app throws `Cannot read property 'install' of null` on the first import.
- In `android/build.gradle`, replace `VersionNumber.parse(REACT_NATIVE_VERSION) < VersionNumber.parse("0.71")` with `REACT_NATIVE_MINOR_VERSION < 71`. `VersionNumber` is gone from Gradle 9.

The finished patch lives at [`patches/onnxruntime-react-native@1.24.3.patch`](https://github.com/Godefroy/micdrop/blob/main/patches/onnxruntime-react-native%401.24.3.patch). With pnpm, drop it in your own `patches/`, name it under `pnpm.patchedDependencies` and install. [Installation](https://micdrop.dev/docs/react-native/installation#the-onnx-runtime) has that and the npm and Yarn route.

Adding the package to `plugins` in `app.json` leaves the problem in place: its config plugin adds the Gradle project and the pod, neither of which registers the native module. Bare React Native only needs the Gradle edit.

</details>

## Differences with the browser

The call runs the very same code, [`@micdrop/client`](https://github.com/Godefroy/micdrop/tree/main/packages/client). What changes is the hardware underneath:

- Outputs are routes, `speaker` or `earpiece`, rather than devices.
- When a call still hears the assistant in its first seconds, it [turns interruptions off](https://micdrop.dev/docs/client/vad#echo-and-interruptions).
- Settings are kept from one launch to the next once the app installs a storage with `setMicdropStorage()`.

## Using another audio library

Recording and playback sit behind two small interfaces, so `react-native-audio-api` can be swapped out:

```typescript
import { Mic, Speaker } from '@micdrop/react-native'

Mic.setDriver(myMicDriver)
Speaker.setDriver(mySpeakerDriver)
```

A `MicDriver` emits `Frames` with mono float samples, a `SpeakerDriver` plays PCM16 at the sample rate it is given. See [custom audio](https://micdrop.dev/docs/react-native/custom-audio).

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
