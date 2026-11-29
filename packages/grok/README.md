# @micdrop/grok

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/realtime/grok-voice)

Grok Voice, speech to text and text to speech by xAI for [@micdrop/server](https://micdrop.dev/docs/server).

## Installation

```bash
npm install @micdrop/grok @micdrop/openai
```

`GrokVoice` speaks the protocol of the OpenAI Realtime API and shares its code
with `OpenaiRealtime`, hence `@micdrop/openai`.

## Grok Voice (speech to speech)

```typescript
import { GrokVoice } from '@micdrop/grok'
import { endCallTool, MicdropServer } from '@micdrop/server'

new MicdropServer(socket, {
  firstMessage: { generate: true },
  realtime: new GrokVoice({
    apiKey: process.env.XAI_API_KEY || '',
    systemPrompt: 'You are a helpful assistant',
    voice: 'eve', // Default voice
    reasoningEffort: 'none', // The first word comes sooner
    serverTools: [{ type: 'web_search' }], // Run by the API itself
    tools: [endCallTool()],
  }),
})
```

## Speech to text and text to speech

```typescript
import { GrokSTT, GrokTTS } from '@micdrop/grok'

new MicdropServer(socket, {
  stt: new GrokSTT({
    apiKey: process.env.XAI_API_KEY || '',
    language: 'en',
  }),
  agent, // Any agent
  tts: new GrokTTS({
    apiKey: process.env.XAI_API_KEY || '',
    voice: 'eve',
    language: 'en',
  }),
})
```

See the documentation of [Grok Voice](https://micdrop.dev/docs/realtime/grok-voice),
[the speech to text](https://micdrop.dev/docs/speech-to-text/grok) and
[the text to speech](https://micdrop.dev/docs/text-to-speech/grok) for every option.
