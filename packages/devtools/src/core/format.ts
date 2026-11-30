import type { LatencyStep } from './types'

/** A duration in the unit that reads best at its length */
export function formatDuration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '–'
  if (Math.abs(ms) < 1000) return `${Math.round(ms)} ms`
  if (Math.abs(ms) < 60000) return `${(ms / 1000).toFixed(2)} s`
  const minutes = Math.floor(ms / 60000)
  const seconds = Math.round((ms % 60000) / 1000)
  return `${minutes} min ${seconds.toString().padStart(2, '0')} s`
}

/** A count with thousands grouped, `1 234` */
export function formatCount(value: number | undefined): string {
  if (value === undefined) return '–'
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

/** What each step of the waterfall is called */
export const LATENCY_STEP_LABELS: Record<LatencyStep, string> = {
  stt: 'Speech to text',
  wait: 'Before the agent',
  llm: 'First token',
  tts: 'First voice',
  model: 'Realtime model',
  felt: 'Heard by the client',
}

/**
 * How a total latency feels: under 800 ms a conversation flows, past 1.5 s
 * the user wonders whether they were heard
 */
export function latencyGrade(
  ms: number | undefined
): 'good' | 'fair' | 'slow' | undefined {
  if (ms === undefined) return undefined
  if (ms < 800) return 'good'
  if (ms < 1500) return 'fair'
  return 'slow'
}
