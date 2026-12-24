<div align="center">

# 🖐️🎤 create-micdrop

**Start a voice AI app in one command**

[![npm version](https://img.shields.io/npm/v/create-micdrop?color=blue)](https://www.npmjs.com/package/create-micdrop)
[![npm downloads](https://img.shields.io/npm/dm/create-micdrop)](https://www.npmjs.com/package/create-micdrop)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/templates) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/create-micdrop) · [Website](https://micdrop.dev)

</div>

```bash
npm create micdrop@latest
```

It asks for a folder, a template and the AI that runs the call, then writes the client, the Node server, a `.env` to fill and a README, and offers to install the dependencies. `pnpm create micdrop`, `yarn create micdrop` and `bun create micdrop` work the same way.

## Templates

| Template     | What you get                                                                   |
| ------------ | ------------------------------------------------------------------------------ |
| `nextjs`     | A Next.js page that holds the call, and a WebSocket server next to it          |
| `vite-react` | A React page built with Vite, and a Fastify server                             |
| `expo`       | An iOS and Android app with React Native, and its server                       |
| `phone`      | A phone agent on Twilio, Telnyx, Vonage or Plivo, with transfers and recording |
| `node`       | A WebSocket server alone, for any Micdrop client                               |

## AI providers

Pick a preset (`openai`, `openai-realtime`, `gemini-live`, `grok-voice`,
`mistral`, `europe`, `local`) or each part of the call: speech to text, agent
and text to speech, or one speech to speech model. The `europe` preset runs
Speechmatics, Mistral and Gradium on their EU endpoints, and the `local` preset
runs Whisper, Ollama and Kokoro on your machine, with no key.

## Without questions

```bash
npm create micdrop@latest my-agent -- --template phone --telephony twilio --ai openai
pnpm create micdrop my-app --template nextjs --stt gladia --agent mistral --tts elevenlabs
```

`--help` lists every flag, and the
[documentation](https://micdrop.dev/docs/templates) describes them.

## Developing the templates

The templates live in `templates/`, one folder each, with `{{name}}` and the
other tokens of `src/generate.ts` replaced when a project is written. The
generator adds `ai.ts`, `.env.example` and `.env` from the providers picked, and
sets every `@micdrop/*` dependency to the version of this repository.

```bash
pnpm test                          # the generator
pnpm test:templates                # every template, typechecked on the packages of this repository
pnpm test:templates --install vite-react   # one template, installed from npm and built
```

`test:templates` needs the packages of the repository built (`pnpm build` at
its root). Neither command calls an AI provider.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
