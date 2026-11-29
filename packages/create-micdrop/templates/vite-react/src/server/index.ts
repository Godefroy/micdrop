// The voice server. Each WebSocket on /call is a call: Micdrop transcribes
// what the user says, has the agent answer and speaks the answer back.
// https://micdrop.dev/docs/server/with-fastify

import fastifyWebsocket from '@fastify/websocket'
import { endCallTool, MicdropServer } from '@micdrop/server'
import Fastify from 'fastify'
import { createAi } from './ai'

const PORT = Number(process.env.PORT || 3001)

const fastify = Fastify({ logger: true })

// Before the routes: it only upgrades the routes declared after it
await fastify.register(fastifyWebsocket)

fastify.get('/call', { websocket: true }, (socket, request) => {
  new MicdropServer(socket, {
    // The logs of the call go to the logger of Fastify, with the request id
    // https://micdrop.dev/docs/server/logging
    logger: request.log,

    // Spoken right away, before the user says anything
    // https://micdrop.dev/docs/server/first-message
    firstMessage: 'Hi! What can I do for you?',

    // The answer shows up in the page as it is written
    // https://micdrop.dev/docs/server/partial-messages
    partialMessages: true,

    // The providers picked when the project was created, in ai.ts
    ...createAi({
      systemPrompt:
        'You are a friendly assistant. Your answers are spoken out loud, so keep them short and conversational.',
      // Lets the assistant hang up once the user says goodbye
      // https://micdrop.dev/docs/server/auto-end-call
      tools: [endCallTool()],
    }),
  })
})

await fastify.listen({ port: PORT, host: '0.0.0.0' })
