// Plays a client against the Worker started by `pnpm dev`: opens a call,
// speaks one turn of silence and waits for the answer. Without a key in
// .dev.vars the Worker answers with its mock models, so this costs nothing.
//   pnpm smoke [ws://localhost:8787/call]

import WebSocket from 'ws'

const url = process.argv[2] || 'ws://localhost:8787/call'
const socket = new WebSocket(url)
const messages: string[] = []
let done = false

const timeout = setTimeout(() => fail('No answer after 10 s'), 10000)

function fail(reason: string) {
  console.error(`✖ ${reason}`, messages)
  process.exit(1)
}

socket.on('error', (error) => fail(error.message))
socket.on('open', () => {
  console.log(`Connected to ${url}`)
  socket.send(JSON.stringify({ lang: 'en' }))
})

socket.on('message', (data, isBinary) => {
  if (isBinary || done) return
  const text = data.toString()
  messages.push(text)
  console.log(`← ${text}`)
  const said = messages.filter((m) => m.startsWith('Message ')).length
  // The greeting is in: speak one turn, 200 ms of silence at 16 kHz
  if (said === 1 && text.startsWith('Message ')) {
    socket.send('StartSpeaking')
    socket.send(Buffer.alloc(3200))
    socket.send(Buffer.alloc(3200))
    socket.send('StopSpeaking')
  }
  // The transcript of the turn and the answer to it
  if (said === 3) {
    done = true
    clearTimeout(timeout)
    console.log('✔ The Worker ran a call')
    socket.close(1000)
  }
})
