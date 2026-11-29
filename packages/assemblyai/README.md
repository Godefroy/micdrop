# @micdrop/assemblyai

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/speech-to-text/assemblyai)

AssemblyAI implementation for [@micdrop/server](https://micdrop.dev/docs/server): `AssemblyAISTT` transcribes a call with Universal-Streaming, on the v3 streaming API.

## Installation

```bash
npm install @micdrop/server @micdrop/assemblyai
```

## Usage

```typescript
import { AssemblyAISTT } from '@micdrop/assemblyai'
import { MicdropServer } from '@micdrop/server'

new MicdropServer(socket, {
  stt: new AssemblyAISTT({
    apiKey: process.env.ASSEMBLYAI_API_KEY || '',
    keyterms: ['Micdrop'],
  }),
  agent,
  tts,
})
```

A temporary token opens sessions without the API key:

```typescript
const stt = new AssemblyAISTT({
  token: () =>
    AssemblyAISTT.createToken({ apiKey: process.env.ASSEMBLYAI_API_KEY || '' }),
})
```

Every option is described in the [documentation](https://micdrop.dev/docs/speech-to-text/assemblyai).

## License

MIT
