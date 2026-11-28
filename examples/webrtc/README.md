# Micdrop example app: a voice call over WebRTC

The [basic example](../basic), carried over WebRTC instead of a WebSocket. The
page posts its offer to the Node server, which answers it with
`WebRtcTransport.accept`. The microphone and the assistant voice then travel as
Opus tracks over UDP, and the Micdrop protocol on a data channel.

- [`src/server.ts`](./src/server.ts) answers the offer and runs the call
- [`src/client.ts`](./src/client.ts) starts the call with `webRtcTransport`

## Run it

From the root of the repository, build the packages once:

```bash
pnpm install
pnpm build
```

Then add your OpenAI key:

```bash
cp .env.example .env
```

And start both the server and the page:

```bash
pnpm dev
```

➡️ http://localhost:8100

On your own machine, the browser and the server find each other directly. A
server deployed behind a NAT needs a STUN server and open UDP ports, see the
[network section of the documentation](https://micdrop.dev/docs/transports/webrtc#network).

## License

MIT
