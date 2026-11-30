import type { MicdropServer } from '../MicdropServer'
import type { MicdropTurnMetrics } from '../types'

/**
 * Sends the metrics of every turn to the client, which emits them as
 * `Metrics`, to show the latency of a call while it runs.
 *
 * Off unless called, since the client of a public app has no use for what
 * the call consumes. A client older than this function ignores the message.
 * @param server - The call whose metrics to send
 * @returns A function that stops sending them
 */
export function forwardMetrics(server: MicdropServer): () => void {
  const send = (metrics: MicdropTurnMetrics) =>
    server.send({ type: 'Metrics', metrics })
  server.on('Metrics', send)
  return () => {
    server.off('Metrics', send)
  }
}
