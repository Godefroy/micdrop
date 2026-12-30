import {
  forwardMetrics,
  handleError,
  MicdropServer,
  MicdropTransport,
} from '@micdrop/server'
import { SileroVAD, VolumeVAD } from '@micdrop/core'
import { MicdropWebRtcOffer } from '@micdrop/webrtc'
import { WebRtcTransport } from '@micdrop/webrtc/server'
import { FastifyInstance } from 'fastify'
import { WebSocket } from 'ws'
import { failureLogger } from './failures'
import { checkParams } from './params'
import {
  createProviders,
  getCatalog,
  listVoices,
  text2Speech,
} from './providers'
import { record } from './record'
import { createSmartTurn } from './smartTurn'
import { addTools } from './tools'

export default async (app: FastifyInstance) => {
  // Providers the client can pick from, read by the three selects of the demo
  app.get('/providers', async () => getCatalog())

  // Voices of a text to speech, asked once the client picked its model
  app.get<{
    Params: { provider: string }
    Querystring: { model?: string; lang?: string }
  }>('/providers/tts/:provider/voices', async (request, reply) => {
    const definition = text2Speech[request.params.provider]
    if (!definition) return reply.code(404).send({ error: 'Unknown provider' })
    try {
      const { model, lang } = request.query
      return await listVoices(definition, model, lang)
    } catch (error) {
      return reply.code(502).send({ error: String(error) })
    }
  })

  // A call over a WebSocket, the default
  app.get('/call', { websocket: true }, (socket) => runCall(socket))

  // A call over WebRTC: the browser posts its offer with the params of the
  // call, the server answers it, and the call runs on the transport it opened
  // https://micdrop.dev/docs/transports/webrtc
  app.post<{ Body: MicdropWebRtcOffer }>('/webrtc', async (request, reply) => {
    let transport: WebRtcTransport
    try {
      transport = await WebRtcTransport.accept(request.body)
    } catch (error) {
      request.log.error(error)
      return reply.code(400).send({ error: 'Invalid offer' })
    }
    // The call starts once the answer is on its way, what it says meanwhile
    // waits for the data channel to open
    void runCall(transport)
    return transport.answer
  })
}

/** Runs a call, whatever carries it */
async function runCall(transport: WebSocket | MicdropTransport) {
  try {
    const { lang, selection, tools, detection } = await checkParams(transport)

    // Build the providers picked in the client (see the providers folder)
    const { agent, stt, tts, realtime, ...call } = await createProviders(
      selection,
      lang
    )
    const off = Object.entries(call.auto)
      .filter(([, on]) => !on)
      .map(([name]) => name)
    const parts = realtime
      ? `${realtime.constructor.name}, a realtime model`
      : `${agent.constructor.name}, ${stt?.constructor.name} and ` +
        tts?.constructor.name
    console.log(
      `Call in ${call.lang} with ${parts}` +
        (off.length ? `, without ${off.join(' and ')}` : '')
    )
    if (selection.prompt) {
      console.log('With the system prompt written in the client')
    }

    // The detectors the client left to the server, tuned as in its panels
    const vads = detection?.vads.map((vad) =>
      vad.name === 'volume'
        ? new VolumeVAD(vad.options)
        : new SileroVAD(vad.options)
    )
    const turnDetector = detection?.smartTurn
      ? await createSmartTurn(detection.smartTurn)
      : undefined
    if (vads) {
      const names = [...vads, ...(turnDetector ? [turnDetector] : [])]
      console.log(
        `Turns found on the server, with ${names.map((item) => item.constructor.name).join(', ')}`
      )
    }

    // Each step of the call, every component included. A component that
    // fails is also shown in the transcript of the client, with what to do
    // about it: the call goes on, and nothing else would tell the user why
    // the assistant stays silent.
    const logger = failureLogger((failure) =>
      server.send({
        type: 'Message',
        message: {
          role: 'system',
          content: `${failure.part} failed: ${failure.error}`,
          metadata: { failure },
        },
      })
    )

    // Start call
    const server: MicdropServer = new MicdropServer(transport, {
      logger,
      // firstMessage: 'Hello!',
      firstMessage: { generate: true },
      // A realtime model hears and speaks itself, in place of the three parts
      ...(realtime ? { realtime } : { agent, stt, tts }),
      // The server finds the turns in the audio the client streams whole,
      // when the client asked for it, and Smart Turn ends them
      // https://micdrop.dev/docs/server/vad
      turns: {
        vad: vads?.length === 1 ? vads[0] : vads,
        detector: turnDetector,
        maxWait: detection?.maxWait,
      },
      // The transcript shows the answer as the agent writes it, ahead of the
      // voice that reads it out
      partialMessages: true,
    })

    // Listen to End event
    server.on('End', (call) => {
      console.log('Call ended', call)
    })

    // Send the latency and usage of each turn to the client, where the
    // devtools panel shows them
    // https://micdrop.dev/docs/client/devtools
    forwardMetrics(server)

    // Setup recorder
    record(server)

    // Add the tools ticked in the client
    const toolNames = addTools(server, agent, tools)
    console.log(
      toolNames.length
        ? `Tools: ${toolNames.join(', ')}`
        : 'Call without any tool'
    )
  } catch (error) {
    handleError(transport, error)
  }
}
