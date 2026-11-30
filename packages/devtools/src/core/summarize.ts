import type { MicdropUsage } from '@micdrop/client'
import type {
  TimelineLatencyStats,
  TimelineSummary,
  TimelineTurn,
} from './types'

/**
 * Adds up the turns of a call: latencies spread, interruptions and usage
 * @param turns - Turns built by {@link buildTurns}
 */
export function summarize(turns: readonly TimelineTurn[]): TimelineSummary {
  const usage: MicdropUsage = {
    inputAudioSeconds: 0,
    outputAudioSeconds: 0,
    ttsCharacters: 0,
  }
  const samples = {
    total: [] as number[],
    stt: [] as number[],
    llm: [] as number[],
    tts: [] as number[],
    felt: [] as number[],
  }
  let measuredTurns = 0
  let toolCalls = 0
  let errors = 0

  for (const turn of turns) {
    toolCalls += turn.toolCalls.length
    errors += turn.errors.length
    if (turn.feltLatency !== undefined) samples.felt.push(turn.feltLatency)
    const metrics = turn.metrics
    if (!metrics) continue
    measuredTurns++
    for (const key of ['total', 'stt', 'llm', 'tts'] as const) {
      const value = metrics.latency[key]
      if (value !== undefined) samples[key].push(value)
    }
    usage.inputAudioSeconds += metrics.usage.inputAudioSeconds
    usage.outputAudioSeconds += metrics.usage.outputAudioSeconds
    usage.ttsCharacters += metrics.usage.ttsCharacters
    for (const key of [
      'inputTokens',
      'outputTokens',
      'cachedInputTokens',
    ] as const) {
      const value = metrics.usage[key]
      if (value !== undefined) usage[key] = (usage[key] ?? 0) + value
    }
  }

  return {
    turns: turns.length,
    interruptions: turns.filter((turn) => turn.interrupted).length,
    measuredTurns,
    latency: {
      total: stats(samples.total),
      stt: stats(samples.stt),
      llm: stats(samples.llm),
      tts: stats(samples.tts),
      felt: stats(samples.felt),
    },
    usage,
    toolCalls,
    errors,
  }
}

function stats(values: number[]): TimelineLatencyStats | undefined {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const at = (ratio: number) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(ratio * sorted.length) - 1)]
  return {
    count: sorted.length,
    median: at(0.5),
    p95: at(0.95),
    max: sorted[sorted.length - 1],
  }
}
