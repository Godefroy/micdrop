import { Micdrop, MicdropTurnMetrics } from '@micdrop/client'
import { useEffect } from 'react'

/**
 * Hook to handle Metrics events
 * @param onMetrics - Callback function called with the latency and usage of each turn, from a server that calls `forwardMetrics()`
 */
export function useMicdropMetrics(
  onMetrics: (metrics: MicdropTurnMetrics) => void
) {
  useEffect(() => {
    Micdrop.on('Metrics', onMetrics)
    return () => {
      Micdrop.off('Metrics', onMetrics)
    }
  }, [onMetrics])
}
