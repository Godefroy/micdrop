<div align="center">

# 🖐️🎤 @micdrop/elevenlabs

**ElevenLabs voices, transcription and Eleven Realtime for your voice agent**

[![npm version](https://img.shields.io/npm/v/@micdrop/elevenlabs?color=blue)](https://www.npmjs.com/package/@micdrop/elevenlabs)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/elevenlabs)](https://www.npmjs.com/package/@micdrop/elevenlabs)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Text to speech](https://micdrop.dev/docs/text-to-speech/elevenlabs) · [Speech to text](https://micdrop.dev/docs/speech-to-text/elevenlabs) · [Eleven Realtime](https://micdrop.dev/docs/realtime/eleven-realtime) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/elevenlabs) · [Website](https://micdrop.dev)

</div>

| Class                                     | Role                                          | Default model             |
| ----------------------------------------- | --------------------------------------------- | ------------------------- |
| [`ElevenLabsTTS`](#text-to-speech)        | Speaks the answers                            | `eleven_turbo_v2_5`       |
| [`ElevenLabsSTT`](#speech-to-text)        | Transcribes the user                          | `scribe_v3_live`          |
| [`ElevenLabsRealtime`](#speech-to-speech) | Hears the user and answers with its own voice | `eleven_realtime_v1_mini` |

## Installation

```bash
npm install @micdrop/server @micdrop/elevenlabs
```

## Text to speech

```typescript
import { ElevenLabsTTS } from '@micdrop/elevenlabs'
import { MicdropServer } from '@micdrop/server'

const tts = new ElevenLabsTTS({
  apiKey: process.env.ELEVENLABS_API_KEY || '',
  voiceId: '21m00Tcm4TlvDq8ikWAM', // ElevenLabs voice ID
  modelId: 'eleven_v4_turbo', // Optional: model to use
  language: 'en', // Optional: language code
  sampleRate: 24000, // Optional: 48000 by default
  voiceSettings: {
    stability: 0.5,
  },
})

// Use with MicdropServer
new MicdropServer(socket, {
  tts,
  // ... other options
})
```

| Option              | Type                                    | Default               | Description                                                                                                                           |
| ------------------- | --------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`            | `string`                                | Required              | Your ElevenLabs API key                                                                                                               |
| `voiceId`           | `string`                                | Required              | ElevenLabs voice ID                                                                                                                   |
| `modelId`           | `ElevenLabsModelId`                     | `'eleven_turbo_v2_5'` | Model to use for speech synthesis, one of the [supported models](https://micdrop.dev/docs/text-to-speech/elevenlabs#choosing-a-model) |
| `language`          | `string`                                | Optional              | Language code (e.g., 'en', 'fr')                                                                                                      |
| `sampleRate`        | `ElevenLabsSampleRate`                  | `48000`               | Rate of the audio in Hz: 8000, 16000, 22050, 24000, 32000, 44100 (Pro plan) or 48000                                                  |
| `outputFormat`      | `TextToSpeechStreamRequestOutputFormat` | Optional              | Deprecated, use `sampleRate`. Only the `pcm_*` formats play in the client                                                             |
| `voiceSettings`     | `VoiceSettings`                         | Optional              | Voice customization settings. Eleven v3 and v4 only read `stability`                                                                  |
| `connectionTimeout` | `number`                                | `5000`                | Timeout in milliseconds for WebSocket connection                                                                                      |
| `retryDelay`        | `number`                                | `1000`                | Delay in milliseconds between reconnection attempts                                                                                   |
| `maxRetry`          | `number`                                | `3`                   | Failed connection attempts in a row allowed before emitting `Failed`                                                                  |

### Models

| Model                      | WebSocket        | Languages | Audio tags | Best for                                                                 |
| -------------------------- | ---------------- | --------- | ---------- | ------------------------------------------------------------------------ |
| `eleven_v4_turbo`          | Text to Dialogue | 90+       | Performed  | Expressive voice agents, with a median inference latency of about 100 ms |
| `eleven_v4`                | Text to Dialogue | 90+       | Performed  | Narration and characters, where the quality of the voice comes first     |
| `eleven_v3_conversational` | Text to Dialogue | 70+       | Performed  | Expressive real-time speech, the generation before v4 Turbo              |
| `eleven_v3`                | Text to Dialogue | 70+       | Performed  | Expressive speech, the generation before v4                              |
| `eleven_flash_v2_5`        | Text to Speech   | 32        | Read out   | The lowest latency, about 75 ms                                          |
| `eleven_multilingual_v2`   | Text to Speech   | 29        | Read out   | Long narration, where the voice stays the most stable                    |
| `eleven_turbo_v2_5`        | Text to Speech   | 32        | Read out   | Existing servers, since ElevenLabs deprecated it in favor of Flash v2.5  |

`eleven_turbo_v2_5` is the default. An LLM can write audio tags such as `[whispers]` or `[laughs]` into its answers. Eleven v3 and v4 perform them, while the other models read them out loud.

`voiceSettings` takes the `VoiceSettings` type of the ElevenLabs SDK, with its keys in camel case. Eleven v3 and v4 only read its `stability`.

ElevenLabs counts each open connection to the Text to Dialogue WebSocket as one of the [dialogue sessions your plan allows at once](https://elevenlabs.io/docs/overview/models#text-to-dialogue-concurrency), so each call holds one session from start to end.

<details>
<summary><b>Use <code>ElevenLabsTTS</code> on its own, and its events</b></summary>

<br />

```typescript
import { ElevenLabsTTS } from '@micdrop/elevenlabs'
import { Readable } from 'stream'

const tts = new ElevenLabsTTS({
  apiKey: process.env.ELEVENLABS_API_KEY || '',
  voiceId: '21m00Tcm4TlvDq8ikWAM',
})

// Audio is raw PCM, 16 bits, mono, at tts.sampleRate
tts.on('Audio', (chunk) => console.log('Audio:', chunk.length, 'bytes'))
tts.on('Failed', (texts) => console.error('Failed:', texts))

tts.speak(Readable.from(['Hello! ', 'What can I do for you?']))
```

| Event    | Payload    | Description                                                                                                                |
| -------- | ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (the `sampleRate` option, 48 kHz by default), ready to be played. |
| `Failed` | `string[]` | The text left unspoken when `ElevenLabsTTS` gives up after its retries.                                                    |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

</details>

## Speech to text

`ElevenLabsSTT` streams the voice of the user to the realtime Scribe models and
gives one transcript per turn.

```typescript
import { ElevenLabsSTT } from '@micdrop/elevenlabs'
import { MicdropServer } from '@micdrop/server'

new MicdropServer(socket, {
  stt: new ElevenLabsSTT({
    apiKey: process.env.ELEVENLABS_API_KEY || '',
    model: 'scribe_v3_live', // Default, or scribe_v2_realtime
    language: 'en', // Optional, detected otherwise
    keyterms: ['Micdrop'], // Optional, billed on top by ElevenLabs
    onPartial: (text) => console.log(text), // Optional, the turn under way
  }),
  // ... other options
})
```

| Option                 | Type                           | Default            | Description                                                                                    |
| ---------------------- | ------------------------------ | ------------------ | ---------------------------------------------------------------------------------------------- |
| `apiKey`               | `string`                       | Required           | Your ElevenLabs API key                                                                        |
| `model`                | `string`                       | `'scribe_v3_live'` | `scribe_v3_live` or `scribe_v2_realtime`                                                       |
| `language`             | `string`                       | Detected           | Language spoken, as an ISO 639-1 or ISO 639-3 code such as `en` or `fra`                       |
| `secondaryLanguages`   | `string[]`                     | Optional           | Other languages to expect, which limits the detection to them                                  |
| `keyterms`             | `string[]`                     | Optional           | Words and names to recognize better, up to 100 terms and 1000 characters in all, billed on top |
| `noVerbatim`           | `boolean`                      | Optional           | Leaves out the filler words and the disfluencies                                               |
| `params`               | `Record<string, ...>`          | Optional           | Any other query parameter of the endpoint, sent as is                                          |
| `onPartial`            | `(transcript: string) => void` | Optional           | Receives the transcript of the turn under way as it grows                                      |
| `apiUrl`               | `string`                       | ElevenLabs         | Address of the API, `wss://api.elevenlabs.io` by default                                       |
| `transcriptionTimeout` | `number`                       | `4000`             | Milliseconds a turn waits for its last words once it ended                                     |
| `connectionTimeout`    | `number`                       | `5000`             | Milliseconds a connection attempt may take                                                     |
| `retryDelay`           | `number`                       | `1000`             | Milliseconds between two connection attempts                                                   |
| `maxRetry`             | `number`                       | `3`                | Failed attempts in a row before `Failed`                                                       |

<details>
<summary><b>Events of <code>ElevenLabsSTT</code></b></summary>

<br />

| Event        | Payload    | Description                                                             |
| ------------ | ---------- | ----------------------------------------------------------------------- |
| `Transcript` | `string`   | Transcription of one turn, empty when nothing was recognized.           |
| `Failed`     | `Buffer[]` | The audio left pending when `ElevenLabsSTT` gives up after its retries. |

It expects raw PCM, 16 bits, 16 kHz, mono, the audio Micdrop hands over. The
[speech to text page](https://micdrop.dev/docs/speech-to-text/elevenlabs) tells
what happens when a connection drops.

</details>

## Speech to speech

```bash
npm install @micdrop/elevenlabs @micdrop/openai
```

Eleven Realtime speaks the protocol of the OpenAI Realtime API, so
`ElevenLabsRealtime` shares its code with `OpenaiRealtime`, hence
`@micdrop/openai`. It comes from its own entry, so the text to speech runs
without it.

```typescript
import { ElevenLabsRealtime } from '@micdrop/elevenlabs/realtime'
import { endCallTool, MicdropServer } from '@micdrop/server'

new MicdropServer(socket, {
  firstMessage: { generate: true },
  realtime: new ElevenLabsRealtime({
    apiKey: process.env.ELEVENLABS_API_KEY || '',
    systemPrompt: 'You are a helpful assistant',
    model: 'eleven_realtime_v1_mini', // Default, or eleven_realtime_v1_max
    voice: 'default', // Default voice, or the name or id of another one
    language: 'en', // Optional, helps the transcription of the user
    tools: [endCallTool()],
  }),
})
```

The audio of the client is resampled to the 24 kHz the API requires, and the
voice comes back at 24 kHz. The
[Eleven Realtime page](https://micdrop.dev/docs/realtime/eleven-realtime) describes
the behaviors of the API it handles.

| Option              | Type     | Default                     | Description                                                                                                                                              |
| ------------------- | -------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiKey`            | `string` | Required                    | Your ElevenLabs API key                                                                                                                                  |
| `systemPrompt`      | `string` | Required                    | Instructions of the model                                                                                                                                |
| `model`             | `string` | `'eleven_realtime_v1_mini'` | `eleven_realtime_v1_mini` or `eleven_realtime_v1_max`                                                                                                    |
| `voice`             | `string` | `'default'`                 | Name or id of an ElevenLabs voice                                                                                                                        |
| `language`          | `string` | `undefined`                 | Language of the user, such as `fr`, for the transcription                                                                                                |
| `temperature`       | `number` | `undefined`                 | Sampling temperature, left to the API when unset                                                                                                         |
| `maxDuration`       | `number` | `7200`                      | Length of a session in seconds, up to 7200, before it is renewed                                                                                         |
| `tools`             | `Tool[]` | `[]`                        | [Tools](https://micdrop.dev/docs/server/tools) the model can call, such as the built-in [`endCallTool()`](https://micdrop.dev/docs/server/auto-end-call) |
| `connectionTimeout` | `number` | `5000`                      | Time to open the connection, in milliseconds                                                                                                             |
| `retryDelay`        | `number` | `1000`                      | Delay before reconnecting, in milliseconds                                                                                                               |
| `maxRetry`          | `number` | `3`                         | Reconnection attempts before giving up                                                                                                                   |

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server. `@micdrop/elevenlabs` plugs into [`@micdrop/server`](https://github.com/Godefroy/micdrop/tree/main/packages/server) and combines with any [other provider](https://micdrop.dev/docs/providers).

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
