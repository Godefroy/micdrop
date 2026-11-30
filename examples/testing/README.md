# Testing a voice agent

Tests of a support agent built with [@micdrop/ai-sdk](https://micdrop.dev/docs/agents/ai-sdk), written with [@micdrop/testing](https://micdrop.dev/docs/server/testing).

- `src/agent.ts` builds the agent: two tools, a handoff to a billing agent, and the end of the call.
- `tests/agent.test.ts` runs the real agent with a scripted model, offline: `pnpm test`.
- `tests/agent.live.test.ts` runs it with its real model, a simulated caller and a judge. It calls the OpenAI API: copy `.env.example` to `.env`, fill the key, then `pnpm test:live`.
