# 🖐️🎤 create-micdrop

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/templates)

Start a voice AI app with [Micdrop](https://micdrop.dev) in one command: the
client, the Node server that runs the AI, a `.env` to fill and a README.

```bash
npm create micdrop@latest
```

It asks for a folder, a template and the AI that runs the call, then offers to
install the dependencies. `pnpm create micdrop`, `yarn create micdrop` and
`bun create micdrop` work the same way.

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

## License

MIT
