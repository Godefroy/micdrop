# {{name}}

A voice AI app built with [Micdrop](https://micdrop.dev): a React page built
with Vite, and a Fastify server that runs the AI over a WebSocket.

- [`src/client/App.tsx`](./src/client/App.tsx) starts the call and draws its state
- [`src/server/index.ts`](./src/server/index.ts) runs each call
- [`src/server/ai.ts`](./src/server/ai.ts) builds the AI providers

## Run it

Fill `.env` with your keys, then:

```bash
{{run:dev}}
```

Open http://localhost:5173, start a call and talk. Say goodbye, and the
assistant hangs up.

## In production

`{{run:build}}` writes the page to `dist`, for any static host. `{{run:start}}`
runs the Fastify server, which answers the calls on `/call`. Serve both behind
one domain, or point `SERVER_URL` in `src/client/App.tsx` at the server.

## AI providers

{{providers}}

Swap any of them in `src/server/ai.ts`. The [providers page](https://micdrop.dev/docs/providers)
lists them all.

## Learn more

- [React hooks](https://micdrop.dev/docs/client/react-hooks)
- [Turn detection](https://micdrop.dev/docs/client/turn-detection): let the user pause mid sentence
- [Tools](https://micdrop.dev/docs/server/tools): let the assistant call your functions
- [Auth and parameters](https://micdrop.dev/docs/server/auth-and-parameters): check who connects
