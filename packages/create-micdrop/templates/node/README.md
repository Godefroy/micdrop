# {{name}}

A voice agent server built with [Micdrop](https://micdrop.dev). It listens on a
WebSocket, and each connection is a call with the AI.

- [`src/server.ts`](./src/server.ts) runs each call
- [`src/ai.ts`](./src/ai.ts) builds the AI providers

## Run it

Fill `.env` with your keys, then:

```bash
{{run:dev}}
```

The server listens on `ws://localhost:3001`.

## Talk to it

Any Micdrop client connects to it. In a web page:

```bash
npm install @micdrop/web
```

```ts
import { Micdrop } from '@micdrop/web'

await Micdrop.start({ url: 'ws://localhost:3001' })
Micdrop.on('StateChange', (state) => console.log(state.conversation))
```

On iOS and Android, [`@micdrop/react-native`](https://micdrop.dev/docs/react-native)
takes the same options.

## AI providers

{{providers}}

Swap any of them in `src/ai.ts`. The [providers page](https://micdrop.dev/docs/providers)
lists them all.

## Learn more

- [Server documentation](https://micdrop.dev/docs/server)
- [Tools](https://micdrop.dev/docs/server/tools): let the assistant call your functions
- [Auth and parameters](https://micdrop.dev/docs/server/auth-and-parameters): check who connects
