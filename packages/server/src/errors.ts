import type { WebSocket } from 'ws'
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
  target: WebSocket | MicdropTransport,
  error: unknown
) {
  const isMicdropError = error instanceof MicdropError
  if (!isMicdropError) console.error(error)
  const code = isMicdropError ? error.code : 1011
  const reason = isMicdropError ? error.message : undefined

  if (isMicdropTransport(target)) {
    target.close(code, reason)
    return
  }
  target.close(code, reason)
  target.terminate()
}
