import type { WebSocket } from 'ws'
import { getDefaultLogger } from './Logger'
import {
  isStandardWebSocket,
  StandardWebSocket,
} from './socket/StandardWebSocket'
import { isMicdropTransport, MicdropTransport } from './transport'

export enum MicdropErrorCode {
  BadRequest = 4400,
  Unauthorized = 4401,
  NotFound = 4404,
}

export class MicdropError extends Error {
  code: number

  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}

/**
 * Ends a call that cannot go on, telling the client why when the error is a
 * `MicdropError`. Any other error is logged and closes with 1011.
 * @param target - The socket of the call, or its transport
 * @param error - What went wrong
 */
export function handleError(
  target: WebSocket | StandardWebSocket | MicdropTransport<any>,
  error: unknown
) {
  const isMicdropError = error instanceof MicdropError
  if (!isMicdropError) {
    const logger = isMicdropTransport(target)
      ? target.logger
      : getDefaultLogger().child({ component: 'server' })
    logger.error('Call failed', { error })
  }
  const code = isMicdropError ? error.code : 1011
  const reason = isMicdropError ? error.message : undefined

  if (isMicdropTransport(target) || isStandardWebSocket(target)) {
    target.close(code, reason)
    return
  }
  // A `ws` socket, which a standard one matches by its shape
  const socket = target as WebSocket
  socket.close(code, reason)
  socket.terminate()
}
