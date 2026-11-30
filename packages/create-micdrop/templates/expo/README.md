# {{name}}

A voice AI app for iOS and Android built with [Micdrop](https://micdrop.dev)
and Expo, with the Node server that runs the AI next to it.

- [`App.tsx`](./App.tsx) starts the call and draws its state
- [`server/index.ts`](./server/index.ts) runs each call
- [`server/ai.ts`](./server/ai.ts) builds the AI providers

## Run it

The app records and plays audio natively, so it runs from a development
build. Expo Go does not include these libraries.

Fill `server/.env` with your keys, then build and run the app once, on a
simulator or a phone plugged in:

```bash
{{run:ios}}
# or
{{run:android}}
```

Then start the server and the bundler together:

```bash
{{run:dev}}
```

Tap **Start a call**, allow the microphone, and talk. Later runs only need
`{{run:dev}}`.

## The key stays out of the app

The keys sit in `server/.env`, next to the server they belong to. Never prefix
a secret with `EXPO_PUBLIC_`: that prefix puts a value into the compiled app,
in plain text.

## Reaching the server

The app finds the server on the machine Expo served it from, so a simulator
and a phone on the same Wi-Fi work without configuration (see
[`src/serverUrl.ts`](./src/serverUrl.ts)). If your machine blocks incoming
connections, allow port 3001. A phone plugged in over USB reaches it through
`adb reverse tcp:3001 tcp:3001`.

In production, point the app at your deployed server with `wss://`.

## Bundle identifier

`app.json` uses `com.example.{{bundleName}}`. Replace it with your own before
publishing to the stores.

## AI providers

{{providers}}

Swap any of them in `server/ai.ts`. The [providers page](https://micdrop.dev/docs/providers)
lists them all.

## Learn more

- [React Native documentation](https://micdrop.dev/docs/react-native)
- [Silero voice detection](https://micdrop.dev/docs/react-native/vad) for noisy places
- [Tools](https://micdrop.dev/docs/server/tools): let the assistant call your functions
