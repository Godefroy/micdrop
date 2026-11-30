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

Then fill `.env` with your OpenAI key, the host the tunnel gave you, and the
secret your provider signs its webhooks with:

```bash
cp .env.example .env
```

And start the server:

```bash
pnpm dev
```

## Point your number to it

| Provider | Setting                                                                  | Address                         |
| -------- | ------------------------------------------------------------------------ | ------------------------------- |
| Twilio   | Voice webhook of the number, HTTP POST                                   | `https://<host>/twilio/voice`   |
| Vonage   | Answer URL of the application, HTTP GET                                  | `https://<host>/vonage/answer`  |
| Telnyx   | Webhook of the Call Control application, with `TELNYX_API_KEY` in `.env` | `https://<host>/telnyx/webhook` |
| Plivo    | Answer URL of the application, HTTP POST                                 | `https://<host>/plivo/answer`   |

Call the number and talk. Say goodbye, and the agent hangs up. Keys pressed
on the phone reach the agent as what you typed, and the assistant checks in
after 10 seconds of silence.

## Optional features

Each one starts working once its variables are set in `.env`.

| Feature              | Variables                                                              | What to try                                                                                    |
| -------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Transfer to a person | `TRANSFER_NUMBER`, `TRANSFER_MODE`, the credentials of the provider    | Ask for a human. In `warm` mode, the person hears a summary before you join                    |
| Outbound calls       | `OUTBOUND_NUMBER`, `OUTBOUND_API_KEY`, the credentials of the provider | `curl -X POST -H "Authorization: Bearer <key>" "https://<host>/twilio/call?to=%2B14155550100"` |
| Voicemail            | Same as outbound calls                                                 | Let an outbound call go to voicemail: the assistant leaves a message and hangs up              |

Machine detection reports to a webhook of the server, which the provider has
to reach:

| Provider | Address                                                                                                          |
| -------- | ---------------------------------------------------------------------------------------------------------------- |
| Twilio   | `https://<host>/twilio/amd`, set by the server when it places the call                                           |
| Vonage   | `https://<host>/vonage/event`, the event URL of the call                                                         |
| Telnyx   | `https://<host>/telnyx/webhook`, the webhook of the application, which also carries the steps of a warm transfer |
| Plivo    | `https://<host>/plivo/amd`, set by the server when it places the call                                            |

## Signatures

The server refuses the webhooks a provider did not sign, with the secret of
your account: `TWILIO_AUTH_TOKEN`, `TELNYX_PUBLIC_KEY`, `VONAGE_SIGNATURE_SECRET`
or `PLIVO_AUTH_TOKEN`. `VERIFY_SIGNATURES=false` turns the check off while you
try things out. The streams open on fixed paths here: the
[phone template](https://micdrop.dev/docs/templates#phone-agent) also makes
them secret, as [securing the webhooks](https://micdrop.dev/docs/transports/telephony#securing-the-webhooks)
explains.

## License

MIT
