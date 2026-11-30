/**
 * The WebSocket of a runtime that follows the web standard: Cloudflare
 * Workers, Deno, Bun, or the global WebSocket of Node. Only what Micdrop uses
 * of it.
 */
export interface StandardWebSocket {
  readonly readyState: number
  binaryType?: string
  send(data: string | ArrayBuffer | ArrayBufferView): void
  close(code?: number, reason?: string): void
  addEventListener(type: string, listener: (event: any) => void): void
  removeEventListener(type: string, listener: (event: any) => void): void
}

/** Whether a socket is a standard one rather than a `ws` socket, which has `on` */
export function isStandardWebSocket(
  socket: unknown
): socket is StandardWebSocket {
  return (
    typeof (socket as any)?.addEventListener === 'function' &&
    typeof (socket as any)?.on !== 'function'
  )
}
