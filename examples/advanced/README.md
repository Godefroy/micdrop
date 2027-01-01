# Micdrop example app: full voice call with every provider

The full featured demo of [Micdrop](../../README.md), client and server in one
folder. Every provider the project ships with is wired in, and the call is
configured from the browser rather than from the code.

- [`client/`](./client) is a React application built with Vite, using
  [@micdrop/client](../../packages/client/README.md) and
  [@micdrop/react](../../packages/react/README.md)
- [`server/`](./server) is a Fastify server using
  [@micdrop/server](../../packages/server/README.md)

For a much shorter starting point, read [the basic example](../basic) first.

## Development

Copy the example environment file and fill in the API keys of the providers you
want to try:

```bash
cp .env.example .env
```

Then, from the root of the repository, build the packages once and start both
sides together:

```bash
pnpm install
pnpm build
pnpm dev:advanced
```

➡️ Client on http://localhost:8080, server on port 8081.

Other commands, run from this folder:

```bash
pnpm dev:client    # Client alone, with hot reload
pnpm dev:server    # Server alone, with hot reload
pnpm build         # Build both into dist/
pnpm start         # Run the built server
pnpm typecheck     # Typecheck both sides
```

## Devtools

The client opens a panel from its corner button that shows each turn of the call as it happens: the transcript, the tools, the
answer, a waterfall of where the latency went and what the turn consumed. The
server forwards its metrics with `forwardMetrics()`, and the panel copies or
exports the call as JSON for a bug report. See
[the devtools docs](https://micdrop.dev/docs/client/devtools).

## Choosing providers

The selects at the top of the page pick the language, the agent, the
transcription and the voice for the next call. The language starts on the one
of the browser, and a voice or a transcription model that speaks a single
language takes it over. The server exposes what it can run on
`GET /providers`, the client sends back what was picked when a call starts, and
a provider whose key is missing or whose binary is not installed appears greyed
out rather than failing mid-call. The selection is kept in the browser storage,
so it survives a reload.

Providers live in `server/src/providers`, one file per part of a call. Adding
one means adding one entry to the matching registry, and it shows up in the
client on the next page load.

The agent select offers each LLM twice, through its own Micdrop package and
through the Vercel AI SDK (`@micdrop/ai-sdk`), for OpenAI, Mistral and Gemini.
OpenRouter goes through the AI SDK only and lists every model of its catalog
able to call tools, so a single `OPENROUTER_API_KEY` is enough to try the
models of Anthropic, Meta, DeepSeek and the other labs.

The tabs above the selects switch between two ways of running a call.
Multi-providers picks the agent, the transcription and the voice apart.
Realtime picks a single model, OpenAI Realtime, Gemini Live or Eleven
Realtime, that hears the user and answers with its own voice.

The checkboxes under the selects turn the agent prompts on and off for the next
call: ending the call on its own, waiting on an unfinished sentence, and
skipping an answer when the transcript carries no speech. The client sends them
with the call and the server logs the ones left off. Each one costs the model a
tool call on every turn, and a small model handles them less reliably than a
hosted one, so unticking them one at a time shows which one a model mishandles.
Hover a label for what it does.

## Writing the prompt

The text area under the checkboxes holds the system prompt given to the agent.
It starts from the one the server exposes with its catalog, travels with the
call, and stays in the browser storage, so giving the assistant another
persona, another script or another task altogether is a matter of typing rather
than of editing `server/src/providers/agents.ts` and restarting. The language
of the conversation stays on the server side, which appends it after the prompt
since a voice or a transcription model locked to one language decides it.

Reset to default, at the bottom of the card, puts the whole server side back to
what the demo starts with: its preferred providers, its checkboxes and its
prompt.

## When a provider fails

A provider that fails leaves the call running: the assistant stays silent and
the reason is in the log of the server. The demo also writes it in the
transcript, with what to do about it, an Ollama too old for the model picked or
a key missing from `.env` for instance. `server/src/failures.ts` reads the
errors of the components from the logger of the call and sends each one to the
client as a system message.

## Transport and turns

The **Transport** group picks what carries the next call. A WebSocket is the
default. WebRTC, from [`@micdrop/webrtc`](https://micdrop.dev/docs/transports/webrtc),
posts an offer to `/webrtc` with the params of the call, then streams the
microphone on an Opus track and plays the assistant on the track the server
sends back.

The **Detection** panel, at the top of the browser column, picks the side the
detectors run on. In the browser, VolumeVAD, SileroVAD and Smart Turn find each
turn and only the speech is sent. On the server, the browser streams the
microphone whole and the call sends the detectors switched on, with their
thresholds, for the server to run them as it does on a phone line
([server VAD](https://micdrop.dev/docs/server/vad)). Both settings work with
either transport, so the four combinations can be compared on the same
providers.

A WebRTC call sends its audio straight to the machine running the server, so
the tunnel below carries only its offer: test WebRTC on a phone from the same
network.

## Running locally

The local providers need no API key and keep everything on the machine. Whisper,
TinyASR and Kokoro download their weights on first use, so the first call is
slower than the ones after it.

For the agent, install [Ollama](https://ollama.com) and pull a model:

```bash
brew services start ollama
ollama pull qwen3:4b-instruct
```

Pulling a model talks to the Ollama daemon, so the daemon has to be up first.
Running `ollama serve` works too, in a terminal of its own, since it holds the
one it runs in.

Every model pulled on the machine shows up in the agent select, so pull as many
as you want to compare. `hf.co/openbmb/MiniCPM5-2B-GGUF:Q4_K_M` answers a turn
about twice as fast as Qwen3 in English. The demo asks every Ollama model to
answer without reasoning, which Ollama maps to its `think` flag and a model
without a reasoning mode ignores.

A model Ollama cannot load yet runs on [llama.cpp](https://llama.app) instead,
which the demo lists as a second local agent while `llama-server` is up:

```bash
brew install llama.cpp
llama-server -hf LiquidAI/LFM3-1.7B-GGUF:Q4_K_M --reasoning off -c 8192
```

The demo looks for it on port 9931, the default of `llama-server` 1.1. Set
`LLAMA_CPP_URL` when it listens elsewhere, an older version using 8080. The demo ends
an answer of both local agents at `</think>`, a tag LFM3-1.7B writes after a draft in
French although reasoning is off. The
[LFM3-1.7B page](https://micdrop.dev/docs/local-models/explorations/lfm3) has
its measurements.

For a voice in another language than English, install Piper and download a voice
into `examples/advanced/server/voices`, where the demo looks for them:

```bash
pip install piper-tts
mkdir -p server/voices && cd server/voices
BASE=https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR/siwis/medium
curl -LO $BASE/fr_FR-siwis-medium.onnx
curl -LO $BASE/fr_FR-siwis-medium.onnx.json
```

Every voice of the [samples page](https://rhasspy.github.io/piper-samples/) is
downloaded the same way, with its own path in the repository.

For a local voice in nine languages that starts within 65 ms, accept the terms
of [NeuTTS Mini 1](https://huggingface.co/neuphonic/neutts-mini-1) on Hugging
Face, then put a token of that account in `HF_TOKEN` (or run `hf auth login`).
The NeuTTS entry stays greyed out without a token, and downloads its model on
the first call.

For a local English voice that clones a recording, extract the Pocket TTS
archive into `examples/advanced/server/models`, where the demo looks for it:

```bash
mkdir -p server/models && cd server/models
curl -LO https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2
tar xf sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2
rm sherpa-onnx-pocket-tts-int8-2026-01-26.tar.bz2
```

For a local voice that speaks ten languages and takes a style instruction,
start an mlx-audio server next to the demo, on a Mac with Apple Silicon:

```bash
uv run --with "mlx-audio[server]" python -m mlx_audio.server --port 8000
```

The Qwen3-TTS entry stays greyed out until that server answers. Set
`QWEN_URL` to use another address. The 2.6 GB checkpoint is downloaded on the
first sentence, so run one call before a demo.

The [local models guide](https://micdrop.dev/docs/local-models)
covers the models worth picking and what they cost in latency and memory.

## Testing on a phone

A browser only opens the microphone over HTTPS, and a phone cannot reach the
`localhost` address the client targets. `vite.tunnel.config.ts` sends the page,
the catalog and the call through one public address:

```bash
pnpm dev:server
npx vite --config vite.tunnel.config.ts
cloudflared tunnel --url http://localhost:8080
```

Anyone with the link can start calls on the API keys of your `.env`, so stop the
tunnel once you are done.

## Interruptions and echo

The **Interruptions** switch in the Devices panel decides whether the user may
speak over the assistant on the next call. Turning it off passes
`disableInterruption` to `Micdrop.start()`.

During a call, the line under it shows `Micdrop.echoStage`, which says whether
the call heard the assistant through the microphone and what it did about it.
The [echo documentation](https://micdrop.dev/docs/client/vad#echo-and-interruptions)
explains the stages.

## Dependencies

- React, Vite and Tailwind for the client
- Fastify for the server
- TypeScript on both sides
- Every `@micdrop/*` provider package

## License

MIT

## Author

[Godefroy de Compreignac](https://github.com/Godefroy)
