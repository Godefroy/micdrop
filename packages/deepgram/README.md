# @micdrop/deepgram

[Micdrop website](https://micdrop.dev) | [Speech to text docs](https://micdrop.dev/docs/speech-to-text/deepgram) | [Text to speech docs](https://micdrop.dev/docs/text-to-speech/deepgram)

Deepgram implementation for [@micdrop/server](https://micdrop.dev/docs/server):

- `DeepgramSTT`, streaming speech to text with Nova-3 and the other models of the `/v1/listen` endpoint
- `DeepgramFluxSTT`, streaming speech to text with Flux, the conversational model of the `/v2/listen` endpoint
- `DeepgramTTS`, streaming text to speech with the Aura-2 voices

## Installation

```bash
npm install @micdrop/server @micdrop/deepgram
```

## Usage

```typescript
import { DeepgramSTT, DeepgramTTS } from '@micdrop/deepgram'
import { MicdropServer } from '@micdrop/server'

new MicdropServer(socket, {
  stt: new DeepgramSTT({
    apiKey: process.env.DEEPGRAM_API_KEY || '',
    model: 'nova-3',
    language: 'en',
    keyterms: ['Micdrop'],
  }),
  agent,
  tts: new DeepgramTTS({
    apiKey: process.env.DEEPGRAM_API_KEY || '',
    voice: 'aura-2-thalia-en',
  }),
})
```

Flux takes the place of `DeepgramSTT`:

```typescript
import { DeepgramFluxSTT } from '@micdrop/deepgram'

const stt = new DeepgramFluxSTT({
  apiKey: process.env.DEEPGRAM_API_KEY || '',
  model: 'flux-general-en',
})
```

Every option is described in the [speech to text](https://micdrop.dev/docs/speech-to-text/deepgram) and [text to speech](https://micdrop.dev/docs/text-to-speech/deepgram) documentation.

## License

MIT
