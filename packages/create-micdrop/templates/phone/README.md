# {{name}}

A phone number answered by a voice agent, built with
[Micdrop](https://micdrop.dev) on your own Node server. The telephony provider
streams each call to the server, which runs the AI and speaks back on the line.

- [`src/server.ts`](./src/server.ts) answers the webhooks and runs each call:
  first message, tools, end of call report
- [`src/telephony.ts`](./src/telephony.ts) speaks to your telephony provider
- [`src/ai.ts`](./src/ai.ts) builds the AI providers
- [`src/recording.ts`](./src/recording.ts) saves each call, when `RECORDINGS_DIR` is set

## Run it

The provider needs to reach the server from the internet. In development, open
a tunnel, for instance:

```bash
ngrok http 3001
```

Fill `.env` with your keys and the host the tunnel gave you in `PUBLIC_HOST`,
then:

```bash
{{run:dev}}
```

## Point your number to it

{{telephonySetup}}

Call the number and talk. Say goodbye, and the agent hangs up.

## What the agent does

| Feature                                              | Where                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------- |
| Greets the caller as soon as the call connects       | `firstMessage` in `src/server.ts`                                   |
| Hangs up once the caller says goodbye                | `endCallTool()`                                                     |
| Transfers to a person, when `TRANSFER_NUMBER` is set | the `transfer_call` tool and `transferCall()` in `src/telephony.ts` |
| Hears the keys pressed on the keypad                 | the `Dtmf` event of the transport                                   |
| Saves the audio and the transcript                   | `src/recording.ts`                                                  |
| Reports the conversation once the call is over       | the `End` event of the server                                       |

Add your own tools next to them, such as a lookup in your database or a
booking in your calendar: the [tools documentation](https://micdrop.dev/docs/server/tools)
shows how.

## Coming from a hosted voice platform

The assistant, its tools, its first message and the end of call report all
live in `src/server.ts`, as code you version and test. The guide
[Migrate from Vapi](https://micdrop.dev/docs/migrate-from-vapi) maps
each concept of Vapi to its place in this project.

## Before production

- Check the signature your provider puts on its webhooks and streams, as the
  [telephony documentation](https://micdrop.dev/docs/transports/telephony)
  explains for each of them.
- Run the server where it keeps a WebSocket open for the whole call, close to
  your provider's media region for the lowest latency.
- Tell your callers when they are recorded.

## AI providers

{{providers}}

Swap any of them in `src/ai.ts`. The [providers page](https://micdrop.dev/docs/providers)
lists them all.
