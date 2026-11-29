# Micdrop example app: a voice agent on a phone number

A Node server that answers phone calls with a voice agent, through Twilio,
Vonage, Telnyx or Plivo. The provider streams each call to a WebSocket of the
server, where a telephony transport runs it with Micdrop and OpenAI for the
three AI steps. The server removes the noise around the caller with RNNoise,
and finds the turns of the caller itself, with Silero.

- [`src/server.ts`](./src/server.ts) answers the webhooks and runs the calls

## Run it

From the root of the repository, build the packages once:

```bash
pnpm install
pnpm build
```

Expose the server to the internet with a tunnel, for instance:

```bash
ngrok http 8102
```

Then fill `.env` with your OpenAI key and the host the tunnel gave you:

```bash
cp .env.example .env
```

And start the server:

```bash
pnpm dev
```

## Point your number to it

| Provider | Setting | Address |
| --- | --- | --- |
| Twilio | Voice webhook of the number, HTTP POST | `https://<host>/twilio/voice` |
| Vonage | Answer URL of the application, HTTP GET | `https://<host>/vonage/answer` |
| Telnyx | Webhook of the Call Control application, with `TELNYX_API_KEY` in `.env` | `https://<host>/telnyx/webhook` |
| Plivo | Answer URL of the application, HTTP POST | `https://<host>/plivo/answer` |

Call the number and talk. Say goodbye, and the agent hangs up.

Before going to production, check the signature each provider puts on its
webhooks and streams, as the [documentation](https://micdrop.dev/docs/transports/telephony)
explains for each of them.

## License

MIT
