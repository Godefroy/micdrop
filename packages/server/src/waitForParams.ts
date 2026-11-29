import type { WebSocket } from 'ws'
import { MicdropError, MicdropErrorCode } from './errors'
import {
  isStandardWebSocket,
  StandardWebSocket,
} from './socket/StandardWebSocket'
import { isMicdropTransport, MicdropTransport } from './transport'

/** How long a call may go without its parameters before it is refused */
const PARAMS_TIMEOUT = 3000 // ms

/**
 * Waits for the parameters of the call, and validates them.
 *
 * A client over a WebSocket sends them in its first message. A phone provider
 * passes them when the stream starts, from the custom parameters of the call,
 * and its transport hands them over.
 * @param source - The socket of the call, a `ws` socket or a standard one,
 *   or its transport
 * @param validate - Checks the parameters and returns them typed, or throws
 * @throws A `MicdropError` with `BadRequest` when they are missing or invalid
 */
export async function waitForParams<CallParams>(
  source: WebSocket | StandardWebSocket | MicdropTransport<any>,
  validate: (params: any) => CallParams
): Promise<CallParams> {
  if (isMicdropTransport(source)) {
    return waitForTransportParams(source, validate)
  }
  if (isStandardWebSocket(source)) {
    return waitForStandardParams(source, validate)
  }
  // A `ws` socket, which a standard one matches by its shape
  const socket = source as WebSocket
  return new Promise<CallParams>((resolve, reject) => {
    // Handle timeout
    const timeout = setTimeout(() => {
      reject(new MicdropError(MicdropErrorCode.BadRequest, 'Missing params'))
    }, PARAMS_TIMEOUT)

    const onParams = (payload: string) => {
      // Clear timeout and listener
      clearTimeout(timeout)
      socket.off('message', onParams)

      try {
        // Parse JSON payload
        const params = validate(JSON.parse(payload))
        resolve(params)
      } catch (error) {
        reject(new MicdropError(MicdropErrorCode.BadRequest, 'Invalid params'))
      }
    }

    // Listen for params
    socket.on('message', onParams)
  })
}

function waitForTransportParams<CallParams>(
  transport: MicdropTransport<any>,
  validate: (params: any) => CallParams
): Promise<CallParams> {
  return new Promise<CallParams>((resolve, reject) => {
    const settle = (params: any) => {
      try {
        resolve(validate(params))
      } catch {
        reject(new MicdropError(MicdropErrorCode.BadRequest, 'Invalid params'))
      }
    }

    // Already there, when the stream started before anyone asked
    if (transport.params !== undefined) {
      settle(transport.params)
      return
    }

    const timeout = setTimeout(() => {
      transport.off('Params', onParams)
      reject(new MicdropError(MicdropErrorCode.BadRequest, 'Missing params'))
    }, PARAMS_TIMEOUT)

    const onParams = (params: any) => {
      clearTimeout(timeout)
      settle(params)
    }
    transport.once('Params', onParams)
  })
}

function waitForStandardParams<CallParams>(
  socket: StandardWebSocket,
  validate: (params: any) => CallParams
): Promise<CallParams> {
  return new Promise<CallParams>((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.removeEventListener('message', onMessage)
      reject(new MicdropError(MicdropErrorCode.BadRequest, 'Missing params'))
    }, PARAMS_TIMEOUT)

    const onMessage = (event: { data: unknown }) => {
      clearTimeout(timeout)
      socket.removeEventListener('message', onMessage)
      try {
        resolve(validate(JSON.parse(String(event.data))))
      } catch {
        reject(new MicdropError(MicdropErrorCode.BadRequest, 'Invalid params'))
      }
    }
    socket.addEventListener('message', onMessage)
  })
}
