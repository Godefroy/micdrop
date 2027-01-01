<div align="center">

# 🖐️🎤 Micdrop

**Let your users talk to your app.**

Open source TypeScript SDK for real-time voice conversations with AI,<br />
in the browser and in React Native, running on your own Node server.

[![npm @micdrop/web](https://img.shields.io/npm/v/@micdrop/web?label=%40micdrop%2Fweb&color=blue)](https://www.npmjs.com/package/@micdrop/web)
[![npm @micdrop/server](https://img.shields.io/npm/v/@micdrop/server?label=%40micdrop%2Fserver&color=blue)](https://www.npmjs.com/package/@micdrop/server)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/client?label=downloads)](https://www.npmjs.com/package/@micdrop/client)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[Website](https://micdrop.dev) · [Documentation](https://micdrop.dev/docs) · [Getting started](https://micdrop.dev/docs/getting-started) · [Examples](https://micdrop.dev/docs/examples)

</div>

Micdrop streams your users' speech to your Node server and plays back the answer from the AI models you choose. It handles the microphone, voice activity detection, turn taking, interruptions, echo, audio streaming and reconnections, so you write the agent and nothing else. Write the agent once, then reach it from a web app, an iOS or Android app, or a phone call through Twilio, Vonage, Telnyx or Plivo.

## 🎬 See it in action

<table>
  <tr>
    <td width="33%" valign="top">
      <a href="https://www.youtube.com/watch?v=_50KMNZfFDw"><img src="https://i.ytimg.com/vi/_50KMNZfFDw/mqdefault.jpg" alt="A voice assistant on OpenAI Realtime" /></a><br />
      <b>A voice assistant on OpenAI Realtime</b><br />
      <sub>One speech to speech model, with Micdrop handling the turns, the interruptions and the transcript.</sub>
    </td>
    <td width="33%" valign="top">
      <a href="https://www.youtube.com/watch?v=CYvU0B6mMZ8"><img src="https://i.ytimg.com/vi/CYvU0B6mMZ8/mqdefault.jpg" alt="A voice assistant on French models" /></a><br />
      <b>A voice assistant on French models</b><br />
      <sub>A call in French, on French providers from the transcription to the voice.</sub>
    </td>
    <td width="33%" valign="top">
      <a href="https://www.youtube.com/watch?v=iVbsAlBMOSo"><img src="https://i.ytimg.com/vi/iVbsAlBMOSo/mqdefault.jpg" alt="A voice assistant on your own machine" /></a><br />
      <b>A voice assistant on your own machine</b><br />
      <sub>Transcription, agent and voice run locally, with no API key.</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <a href="https://www.youtube.com/watch?v=7GVhmaC7Qgo"><img src="https://i.ytimg.com/vi/7GVhmaC7Qgo/mqdefault.jpg" alt="A robot that obeys your voice" /></a><br />
      <b>A robot that obeys your voice</b><br />
      <sub>Two robots hear the same sentence, one reads it with Jev, the other with Claude.</sub>
    </td>
    <td width="33%" valign="top">
      <a href="https://www.youtube.com/watch?v=85QmRuGO9qg"><img src="https://i.ytimg.com/vi/85QmRuGO9qg/mqdefault.jpg" alt="A game that plays a famous person" /></a><br />
      <b>A game that plays a famous person</b><br />
      <sub>Ask yes or no questions out loud to find who the game is playing.</sub>
    </td>
    <td width="33%" valign="top">
      <a href="https://www.youtube.com/watch?v=QBb7TRJNQJ4"><img src="https://i.ytimg.com/vi/QBb7TRJNQJ4/mqdefault.jpg" alt="A word to find by asking questions" /></a><br />
      <b>A word to find by asking questions</b><br />
      <sub>The game answers each question with yes, probably, I don't know, probably not or no.</sub>
    </td>
  </tr>
</table>

Every demo is open source in [`examples/`](./examples), ready to run with your own API keys.

## 🚀 Quick start

Start from a template, with the framework and the AI providers you pick:

```bash
npm create micdrop@latest
```

Or add Micdrop to your app: install the browser client and start a call from a click:

```bash
npm install @micdrop/web
```

```typescript
import { Micdrop } from '@micdrop/web'

button.onclick = () => Micdrop.start({ url: 'ws://localhost:8081' })

Micdrop.on('StateChange', (state) => {
  console.log(state.conversation, state.isAssistantSpeaking)
})
```

Install the server with the providers you want, here Gladia, OpenAI and ElevenLabs:

```bash
npm install @micdrop/server @micdrop/gladia @micdrop/openai @micdrop/elevenlabs ws
```

```typescript
import { MicdropServer } from '@micdrop/server'
import { GladiaSTT } from '@micdrop/gladia'
import { OpenaiAgent } from '@micdrop/openai'
import { ElevenLabsTTS } from '@micdrop/elevenlabs'
import { WebSocketServer } from 'ws'

const wss = new WebSocketServer({ port: 8081 })

wss.on('connection', (socket) => {
  new MicdropServer(socket, {
    firstMessage: 'How can I help you today?',
    stt: new GladiaSTT({ apiKey: process.env.GLADIA_API_KEY }),
    agent: new OpenaiAgent({
      apiKey: process.env.OPENAI_API_KEY,
      systemPrompt: 'You are a helpful assistant',
    }),
    tts: new ElevenLabsTTS({
      apiKey: process.env.ELEVENLABS_API_KEY,
      voiceId: process.env.ELEVENLABS_VOICE_ID,
    }),
  })
})
```

Your app now holds a voice conversation. The [getting started guide](https://micdrop.dev/docs/getting-started) covers React, React Native and troubleshooting.

To hear it before writing any code, run the basic example with a single OpenAI key:

```bash
git clone https://github.com/Godefroy/micdrop.git && cd micdrop
pnpm install
cp examples/basic/.env.example examples/basic/.env   # add your OPENAI_API_KEY
pnpm dev:basic
```

## ⚙️ How it works

```mermaid
flowchart LR
  subgraph Client["Browser or React Native app"]
    Mic["🎙️ Microphone + VAD"]
    Speaker["🔊 Speaker"]
  end
  subgraph Server["Your Node server"]
    STT["Speech to text"] --> Agent["Agent (LLM + your tools)"] --> TTS["Text to speech"]
  end
  Mic -- "audio over WebSocket or WebRTC" --> STT
  TTS -- "audio stream" --> Speaker
```

The client detects speech locally and streams audio only while the user talks. The server transcribes it, lets your agent answer, and starts speaking the first words while the model is still writing the rest. When the user talks over the assistant, playback stops and the server cancels the LLM and the voice.

You can also replace the three stages with a single speech to speech model, [Gemini Live or the OpenAI Realtime API](https://micdrop.dev/docs/realtime), and keep the same client code.

## 🤔 Why Micdrop?

- **It lives in your codebase.** Micdrop is a library inside the Node server you already deploy, so your agent sits next to your database, your auth and your business logic. Your provider keys stay on the server.
- **TypeScript end to end.** The same language from the browser and the phone to the server, with typed events and state.
- **You pick each model.** Choose the best transcription for your language, the LLM for your use case and the voice for your brand. Swapping a provider means changing one line.
- **You pay providers directly.** Micdrop is free under the MIT license, with no per minute fee on top of your AI bills.
- **It runs anywhere, even offline.** Keep the audio inside the EU with European providers, or run the whole call on your own machine with local models.

|                     | Micdrop                                 | Hosted platforms<br /><sub>Vapi, Retell AI</sub> | Agent frameworks<br /><sub>Pipecat, LiveKit Agents</sub>           |
| ------------------- | --------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------ |
| Where the call runs | In your own Node server                 | On the vendor's servers                          | In an agent service next to your app, often behind a WebRTC server |
| Languages           | TypeScript everywhere                   | Any, through a REST API and webhooks             | Python first, LiveKit Agents also has a Node SDK                   |
| Cost                | Free, you pay each provider             | A fee per minute on top of the providers         | Free, plus the servers that carry the audio                        |
| Phone calls         | Through Twilio, Vonage, Telnyx or Plivo | Included, with the number                        | Through SIP or Twilio                                              |

Detailed comparisons with [Vapi](https://micdrop.dev/blog/alternative-to-vapi), [Retell AI](https://micdrop.dev/blog/alternative-to-retell-ai), [Pipecat](https://micdrop.dev/blog/alternative-to-pipecat) and [LiveKit Agents](https://micdrop.dev/blog/alternative-to-livekit-agents).

## 🔌 Providers

| Package                                              | Speech to text  |                            Agent (LLM)                             |  Text to speech   |  Speech to speech  |
| ---------------------------------------------------- | :-------------: | :----------------------------------------------------------------: | :---------------: | :----------------: |
| [`@micdrop/openai`](./packages/openai)               |       ✅        |                                 ✅                                 |        ✅         |  ✅ Realtime API   |
| [`@micdrop/gemini`](./packages/gemini)               |       ✅        |                                 ✅                                 |        ✅         |   ✅ Gemini Live   |
| [`@micdrop/mistral`](./packages/mistral)             |   ✅ Voxtral    |                                 ✅                                 | ✅ Voxtral Speech |                    |
| [`@micdrop/ai-sdk`](./packages/ai-sdk)               |                 |             ✅ any [AI SDK](https://ai-sdk.dev) model              |                   |                    |
| [`@micdrop/mastra`](./packages/mastra)               |                 |              ✅ any [Mastra](https://mastra.ai) agent              |                   |                    |
| [`@micdrop/openai-agents`](./packages/openai-agents) |                 | ✅ [OpenAI Agents SDK](https://openai.github.io/openai-agents-js/) |                   |                    |
| [`@micdrop/gladia`](./packages/gladia)               |       ✅        |                                                                    |                   |                    |
| [`@micdrop/gradium`](./packages/gradium)             |       ✅        |                                                                    |        ✅         |                    |
| [`@micdrop/grok`](./packages/grok)                   |       ✅        |                                                                    |        ✅         |   ✅ Grok Voice    |
| [`@micdrop/speechmatics`](./packages/speechmatics)   |       ✅        |                                                                    |                   |                    |
| [`@micdrop/deepgram`](./packages/deepgram)           | ✅ Nova-3, Flux |                                                                    |     ✅ Aura-2     |                    |
| [`@micdrop/assemblyai`](./packages/assemblyai)       |       ✅        |                                                                    |                   |                    |
| [`@micdrop/elevenlabs`](./packages/elevenlabs)       |    ✅ Scribe    |                                                                    |        ✅         | ✅ Eleven Realtime |
| [`@micdrop/cartesia`](./packages/cartesia)           |                 |                                                                    |        ✅         |                    |
| [`@micdrop/inworld`](./packages/inworld)             |                 |                                                                    |        ✅         |                    |

**Local models**, with no API key and no data leaving your machine:

| Package                                        | Runs                                                       | Languages              |
| ---------------------------------------------- | ---------------------------------------------------------- | ---------------------- |
| [`@micdrop/whisper`](./packages/whisper)       | Speech to text in your Node process                        | Multilingual           |
| [`@micdrop/tinyasr`](./packages/tinyasr)       | TinyASR speech to text through WebAssembly                 | 75 languages           |
| [`@micdrop/kokoro`](./packages/kokoro)         | Text to speech in your Node process                        | English                |
| [`@micdrop/neutts`](./packages/neutts)         | NeuTTS Mini 1 in your Node process, with voice cloning     | Nine languages         |
| [`@micdrop/phonon`](./packages/phonon)         | Gradium Phonon text to speech through WebAssembly          | 15 languages           |
| [`@micdrop/piper`](./packages/piper)           | Piper text to speech                                       | Around forty languages |
| [`@micdrop/pocket-tts`](./packages/pocket-tts) | Kyutai Pocket TTS in your Node process, with voice cloning | English                |
| [`@micdrop/qwen-tts`](./packages/qwen-tts)     | Qwen3 TTS on an mlx-audio server                           | Ten languages          |

For a local agent, point [`@micdrop/ai-sdk`](./packages/ai-sdk) at Ollama or any server speaking the OpenAI protocol.

Any other provider plugs into the same interfaces: write a [custom agent](https://micdrop.dev/docs/agents/custom), [speech to text](https://micdrop.dev/docs/speech-to-text/custom) or [text to speech](https://micdrop.dev/docs/text-to-speech/custom), and add a [fallback](https://micdrop.dev/docs/agents/fallback) that takes over when a provider fails.

## ✨ Features

**In the browser and on the phone**

- [Voice activity detection](https://micdrop.dev/docs/client/vad) by volume or with Silero, and [turn detection](https://micdrop.dev/docs/client/turn-detection) that waits through a hesitation
- Interruptions with echo detection, so the assistant never answers its own voice
- [Call state](https://micdrop.dev/docs/client/call-state) and a [live transcript](https://micdrop.dev/docs/client/display-conversation-messages) to build your UI
- [Microphone and speaker selection](https://micdrop.dev/docs/client/devices-management), [mute](https://micdrop.dev/docs/client/mute-unmute-call), [pause and resume](https://micdrop.dev/docs/client/pause-resume-call)
- [React hooks](https://micdrop.dev/docs/client/react-hooks) and a [React Native](https://micdrop.dev/docs/react-native) client with native audio
- Automatic reconnection and [latency settings](https://micdrop.dev/docs/client/latency)

**On the server**

- [Tool calls](https://micdrop.dev/docs/server/tools) that run your own code during the call
- [Intent classification](https://micdrop.dev/docs/classifiers) and [data extraction](https://micdrop.dev/docs/server/extract) on each turn
- [Semantic turn detection](https://micdrop.dev/docs/server/semantic-turn-detection) with Smart Turn
- [Authentication and call parameters](https://micdrop.dev/docs/server/auth-and-parameters), [first message](https://micdrop.dev/docs/server/first-message), [automatic hang up](https://micdrop.dev/docs/server/auto-end-call)
- [Audio recording](https://micdrop.dev/docs/server/recording-audio), [noise filtering](https://micdrop.dev/docs/server/noise-filtering), [resumed conversations](https://micdrop.dev/docs/server/resume-conversation)
- [Dictation](https://micdrop.dev/docs/server/dictation) mode, with ears only
- [Handoff](https://micdrop.dev/docs/agents/handoff) between agents, [tools from MCP servers](https://micdrop.dev/docs/agents/mcp), and tools that ask the user to confirm first
- [Metrics](https://micdrop.dev/docs/server/metrics) of each turn, exported with [OpenTelemetry](https://micdrop.dev/docs/server/opentelemetry), and [timeouts and fallbacks](https://micdrop.dev/docs/server/reliability) when a provider fails
- Runs on Node or on [Cloudflare Workers](https://micdrop.dev/docs/server/cloudflare-workers)
- Works with plain `ws`, [Fastify](https://micdrop.dev/docs/server/with-fastify) or [NestJS](https://micdrop.dev/docs/server/with-nestjs)

**Over any connection**

- A WebSocket by default, or [WebRTC](https://micdrop.dev/docs/transports/webrtc) in the browser and on React Native, answered by the Node server itself
- [Phone calls](https://micdrop.dev/docs/transports/telephony) through [Twilio](https://micdrop.dev/docs/transports/twilio), [Vonage](https://micdrop.dev/docs/transports/vonage), [Telnyx](https://micdrop.dev/docs/transports/telnyx) or [Plivo](https://micdrop.dev/docs/transports/plivo), with [transfers](https://micdrop.dev/docs/transports/call-transfer), the [keypad](https://micdrop.dev/docs/transports/phone-keypad), [outbound calls and voicemail](https://micdrop.dev/docs/transports/outbound-calls), and signed webhooks
- [Turn detection on the server](https://micdrop.dev/docs/server/vad), with Silero and Smart Turn, for calls that stream continuously
- [Noise suppression on the server](https://micdrop.dev/docs/server/audio-filters) with RNNoise in WebAssembly, or any audio filter of your own
- [Custom transports](https://micdrop.dev/docs/transports/custom) for any other way to carry the audio

## 📦 Packages

| Package                                            | Description                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [`@micdrop/web`](./packages/web)                   | Browser client: microphone, playback and connection to the server                     |
| [`@micdrop/react-native`](./packages/react-native) | The same client on iOS and Android                                                    |
| [`@micdrop/react`](./packages/react)               | React hooks, for the browser and React Native                                         |
| [`@micdrop/server`](./packages/server)             | Server orchestrating speech to text, agent and text to speech                         |
| [`@micdrop/client`](./packages/client)             | Call state and transports shared by both clients, installed for you                   |
| [`@micdrop/core`](./packages/core)                 | Protocol, turn taking, voice activity detection and logger, shared by both sides      |
| [`@micdrop/silero`](./packages/silero)             | The Silero voice activity detector on ONNX, in the browser, on a phone or in Node     |
| [`@micdrop/webrtc`](./packages/webrtc)             | Calls over WebRTC, in the browser, on React Native and on the Node server             |
| [`@micdrop/telephony`](./packages/telephony)       | Phone calls through Twilio, Vonage, Telnyx and Plivo                                  |
| [`@micdrop/smart-turn`](./packages/smart-turn)     | Semantic end of turn detection, usable on its own in any voice app                    |
| [`@micdrop/rnnoise`](./packages/rnnoise)           | Noise suppression with RNNoise in WebAssembly, for phone calls and any server audio   |
| [`@micdrop/typesafe`](./packages/typesafe)         | Jev, TypeSafe's System One model, classifying each turn in a few hundred milliseconds |
| [`@micdrop/mcp`](./packages/mcp)                   | The tools of any MCP server, as tools of the agent                                    |
| [`@micdrop/otel`](./packages/otel)                 | The metrics of each turn as OpenTelemetry spans and metrics                           |
| [`@micdrop/devtools`](./packages/devtools)         | A panel in your page with a live timeline of each turn                                |
| [`@micdrop/testing`](./packages/testing)           | Simulated calls and callers for your voice agent, in any test runner                  |
| [`create-micdrop`](./packages/create-micdrop)      | `npm create micdrop`: a working project in one command                                |

## 🧪 Examples

Clone the repository, run `pnpm install`, copy the example's `.env.example` to `.env`, then run its command from the root.

| Example                                              | Command                     | What it shows                                                      |
| ---------------------------------------------------- | --------------------------- | ------------------------------------------------------------------ |
| [Basic](./examples/basic)                            | `pnpm dev:basic`            | One button, one server, OpenAI only. Around 150 lines.             |
| [Dictation](./examples/dictation)                    | `pnpm dev:dictation`        | Speech to text into a text area, with no agent and no voice        |
| [Advanced](./examples/advanced)                      | `pnpm dev:advanced`         | React and Fastify, with every provider selectable from the browser |
| [React Native](./examples/react-native)              | `pnpm dev:react-native`     | A voice call in an Expo app on iOS and Android                     |
| [WebRTC](./examples/webrtc)                          | `pnpm dev:webrtc`           | The basic call, carried over WebRTC                                |
| [Cloudflare](./examples/cloudflare)                  | `pnpm dev:cloudflare`       | The basic call on Cloudflare Workers, one Durable Object per call  |
| [Phone](./examples/phone)                            | `pnpm dev:phone`            | A phone number answered on Twilio, Vonage, Telnyx or Plivo         |
| [World](./examples/demo-world)                       | `pnpm dev:world`            | A 3D planet that talks and reshapes itself during the conversation |
| [Storyteller](./examples/demo-storyteller)           | `pnpm dev:storyteller`      | A campfire story, with audio tags performed by ElevenLabs          |
| [Support](./examples/demo-support)                   | `pnpm dev:support`          | A support line routing each turn from Jev's classification         |
| [Slides](./examples/demo-slides)                     | `pnpm dev:slides`           | A slide deck built by voice                                        |
| [Robot](./examples/demo-robot)                       | `pnpm dev:robot`            | Voice commands for a robot, Jev racing Claude                      |
| [Twenty questions](./examples/demo-twenty-questions) | `pnpm dev:twenty-questions` | A guessing game answered by Jev                                    |

## 🤖 Build with a coding agent

Install the [Context7 MCP](https://github.com/upstash/context7) so Cursor, Claude Code or any other agent reads the current Micdrop documentation, then prompt it to "build a Micdrop voice call (use context7)".

## 🏭 Used in production

[Raconte](https://www.raconte.ai) runs its AI voice interviews on Micdrop, in the browser, with Gladia, Mistral, Gradium, OpenAI and ElevenLabs on the server. Micdrop was first built for Raconte, then open sourced.

Using Micdrop in your product? Open a pull request to add it here.

## 🤝 Contributing

Issues and pull requests are welcome. [DEVELOPMENT.md](DEVELOPMENT.md) explains how to build, test and publish the packages.

## 📄 License

MIT, see [LICENSE](LICENSE). Created by [Godefroy de Compreignac](https://github.com/Godefroy).

## 🙏 Acknowledgements

Thanks to [ricky0123/vad](https://github.com/ricky0123/vad) for voice activity detection in the browser, to the Pipecat team for the open [Smart Turn](https://huggingface.co/pipecat-ai/smart-turn-v3) model, and to Jean-Marc Valin and Xiph.Org for [RNNoise](https://github.com/xiph/rnnoise).
