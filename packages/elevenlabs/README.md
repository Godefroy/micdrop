# @micdrop/elevenlabs

[Micdrop website](https://micdrop.dev) | [Text to speech docs](https://micdrop.dev/docs/text-to-speech/elevenlabs) | [Speech to text docs](https://micdrop.dev/docs/speech-to-text/elevenlabs)

`@micdrop/elevenlabs` streams ElevenLabs text to speech for [@micdrop/server](https://micdrop.dev/docs/server). It works with Eleven v4 Turbo, Eleven v4, Eleven v3, Flash v2.5, Turbo v2.5 and Multilingual v2, and picks the WebSocket each model needs. It also [transcribes the user](#elevenlabs-stt-speech-to-text) with the realtime Scribe models, and runs [Eleven Realtime](#eleven-realtime-speech-to-speech), a model that hears the user and answers with its own voice.

## Installation

```bash
npm install @micdrop/elevenlabs
```

## ElevenLabs TTS (Text-to-Speech)

### Usage with MicdropServer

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

### Usage without MicdropServer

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

### Events

| Event    | Payload    | Description                                                                                                                |
| -------- | ---------- | -------------------------------------------------------------------------------------------------------------------------- |
| `Audio`  | `Buffer`   | A chunk of audio, PCM 16 bits, mono, at `tts.sampleRate` (the `sampleRate` option, 48 kHz by default), ready to be played. |
| `Failed` | `string[]` | The text left unspoken when `ElevenLabsTTS` gives up after its retries.                                                    |

See the [TTS interface](https://micdrop.dev/docs/text-to-speech/custom) for the full contract.

### Models

| Model                                                                   | WebSocket        | Audio tags |
| ----------------------------------------------------------------------- | ---------------- | ---------- |
| `eleven_v4_turbo`, `eleven_v4`, `eleven_v3_conversational`, `eleven_v3` | Text to Dialogue | Performed  |
| `eleven_flash_v2_5`, `eleven_multilingual_v2`, `eleven_turbo_v2_5`      | Text to Speech   | Read out   |

`eleven_turbo_v2_5` is the default. An LLM can write audio tags such as `[whispers]` or `[laughs]` into its answers. Eleven v3 and v4 perform them, while the other models read them out loud.

`voiceSettings` takes the `VoiceSettings` type of the ElevenLabs SDK, with its keys in camel case. Eleven v3 and v4 only read its `stability`.

ElevenLabs counts each open connection to the Text to Dialogue WebSocket as one of the [dialogue sessions your plan allows at once](https://elevenlabs.io/docs/overview/models#text-to-dialogue-concurrency), so each call holds one session from start to end.

## ElevenLabs STT (Speech-to-Text)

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

| Event        | Payload    | Description                                                             |
| ------------ | ---------- | ----------------------------------------------------------------------- |
| `Transcript` | `string`   | Transcription of one turn, empty when nothing was recognized.           |
| `Failed`     | `Buffer[]` | The audio left pending when `ElevenLabsSTT` gives up after its retries. |

It expects raw PCM, 16 bits, 16 kHz, mono, the audio Micdrop hands over. The
[speech to text page](https://micdrop.dev/docs/speech-to-text/elevenlabs) gives
every option and what happens when a connection drops.

## Eleven Realtime (speech to speech)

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
[Eleven Realtime page](https://micdrop.dev/docs/realtime/eleven-realtime) gives
its options and the behaviors of the API it handles.

## Documentation

Read full [documentation of the ElevenLabs integration for Micdrop](https://micdrop.dev/docs/text-to-speech/elevenlabs) on the [website](https://micdrop.dev).

## License

MIT

## Author

Originally developed for [Raconte.ai](https://www.raconte.ai), created and open sourced by [Godefroy de Compreignac](https://github.com/Godefroy)
