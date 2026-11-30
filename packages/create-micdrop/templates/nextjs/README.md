# {{name}}

A voice AI app built with [Micdrop](https://micdrop.dev) and Next.js. The page
holds the call, and a Node server next to Next.js runs the AI over a
WebSocket.

- [`app/VoiceCall.tsx`](./app/VoiceCall.tsx) starts the call and draws its state
- [`server/index.ts`](./server/index.ts) runs each call
- [`server/ai.ts`](./server/ai.ts) builds the AI providers

## Run it

Fill `.env` with your keys, then:

```bash
{{run:dev}}
```

Open http://localhost:3000, start a call and talk. Say goodbye, and the
assistant hangs up.

## Why a server next to Next.js

A call keeps a WebSocket open for its whole length, which the route handlers
of Next.js do not hold. The voice server is a plain Node process: deploy it
wherever Node runs a long lived process, and point `NEXT_PUBLIC_MICDROP_URL`
at it with `wss://`.

## AI providers

{{providers}}

Swap any of them in `server/ai.ts`. The [providers page](https://micdrop.dev/docs/providers)
lists them all.

## Learn more

- [React hooks](https://micdrop.dev/docs/client/react-hooks)
- [Tools](https://micdrop.dev/docs/server/tools): let the assistant call your functions
- [Auth and parameters](https://micdrop.dev/docs/server/auth-and-parameters): check who connects
