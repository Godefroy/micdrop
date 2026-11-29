# @micdrop/inworld

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/text-to-speech/inworld)

Inworld streaming text to speech for [@micdrop/server](https://micdrop.dev/docs/server).

## Installation

```bash
npm install @micdrop/inworld
```

## Usage

```typescript
import { InworldTTS } from '@micdrop/inworld'
import { MicdropServer } from '@micdrop/server'

const tts = new InworldTTS({
  apiKey: process.env.INWORLD_API_KEY || '', // Base64 key of the portal
  voiceId: 'Dennis', // Default voice
  modelId: 'inworld-tts-2', // Default, or 'inworld-tts-2-flash'
  sampleRate: 24000, // Default rate
})

new MicdropServer(socket, {
  tts,
  // ... other options
})
```

Each answer gets a context of its own on a single WebSocket, and an
interruption cancels it, so the text left unspoken is not billed.

See the [documentation](https://micdrop.dev/docs/text-to-speech/inworld) for every option.
