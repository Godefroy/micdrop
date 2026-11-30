# Micdrop example app: a voice agent on Cloudflare Workers

The [basic example](../basic) on [Cloudflare Workers](https://developers.cloudflare.com/workers/):
the Worker serves the page and hands each call to a
[Durable Object](https://developers.cloudflare.com/durable-objects/) of its own,
which runs `MicdropServer` with OpenAI for the three AI steps (agent, speech to
text, text to speech). No server to run, and each call scales on its own.

- [`src/worker.ts`](./src/worker.ts) routes `/call` to a new Durable Object, which runs the call
- [`src/client.ts`](./src/client.ts) starts the call and displays its state
- [`wrangler.jsonc`](./wrangler.jsonc) declares the Durable Object, the assets and `nodejs_compat`

## Run it locally

From the root of the repository, build the packages once:

```bash
pnpm install
pnpm build
```

Then start the Worker, which runs on your machine with `wrangler dev` and needs
no Cloudflare account:

```bash
pnpm dev:cloudflare
```

➡️ http://localhost:8787

Click **Start call**, allow the microphone, and talk. Without a key, mock models
answer in text, which costs nothing. To hear OpenAI, add your key:

```bash
cp .dev.vars.example .dev.vars
```

`pnpm smoke` (from this folder, while the Worker runs) plays a client and checks
that a call goes through.

## Deploy it

```bash
npx wrangler login
npx wrangler secret put OPENAI_API_KEY
pnpm deploy
```

Durable Objects also exist on the free plan, where a Worker gets 10 ms of CPU
per request. Plan the Workers paid plan for real calls, whose limit is 30 s per
incoming message.

## Where to go next

- [Cloudflare Workers documentation](https://micdrop.dev/docs/server/cloudflare-workers), with the providers that run there and the limits
- [Server documentation](https://micdrop.dev/docs/server)
- [Other AI providers](https://micdrop.dev/docs/providers)

## License

MIT
