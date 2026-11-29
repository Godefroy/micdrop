// The voice server the app talks to. Each WebSocket connection is a call:
// Micdrop transcribes what the user says, has the agent answer and speaks the
// answer back. The keys stay here, out of the app.
// https://micdrop.dev/docs/server

import { endCallTool, MicdropServer } from '@micdrop/server'
import { WebSocketServer } from 'ws'
import { createAi } from './ai'

const PORT = Number(process.env.PORT || 3001)

// Listens on every interface, so a phone on the same Wi-Fi reaches it
const server = new WebSocketServer({ port: PORT, host: '0.0.0.0' })

server.on('connection', (socket) => {
  new MicdropServer(socket, {
    // Spoken right away, before the user says anything
    // https://micdrop.dev/docs/server/first-message
    firstMessage: 'Hi! What can I do for you?',

    // The answer shows up in the app as it is written
    // https://micdrop.dev/docs/server/partial-messages
    partialMessages: true,

    // The providers picked when the project was created, in ai.ts
    ...createAi({
      systemPrompt:
        'You are a friendly assistant on a phone. Your answers are spoken out loud, so keep them short and conversational.',
      // Lets the assistant hang up once the user says goodbye
      // https://micdrop.dev/docs/server/auto-end-call
      tools: [endCallTool()],
    }),
  })
})

console.log(`Micdrop server listening on ws://0.0.0.0:${PORT}`)
