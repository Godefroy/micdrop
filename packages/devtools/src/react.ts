import { useEffect, useState } from 'react'
import { attachTimeline, TimelineClient } from './core/attachTimeline'
import { CallTimeline } from './core/CallTimeline'
import type { DevtoolsPosition } from './ui/element'
import { mountDevtools } from './ui/mountDevtools'

export interface MicdropDevtoolsProps {
  /** The client to record, `Micdrop` most of the time */
  client?: TimelineClient | null
  /** Where to record, to read the same timeline elsewhere */
  timeline?: CallTimeline
  /** Opens the panel, rather than the button it collapses into */
  open?: boolean
  position?: DevtoolsPosition
}

/**
 * The devtools panel, added to the body while the component is mounted.
 * It renders nothing in place: the panel floats over the page.
 */
export function MicdropDevtools({
  client,
  timeline,
  open,
  position,
}: MicdropDevtoolsProps) {
  useEffect(() => {
    const devtools = mountDevtools(client, { timeline, open, position })
    return devtools.unmount
    // The panel keeps its own open state once mounted
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, timeline, position])
  return null
}

/**
 * Records the calls of a client and returns the timeline, redrawn on every
 * event, to build a panel of your own. Works in React Native too, since the
 * timeline holds plain data.
 * @param client - The client, `Micdrop` most of the time
 */
export function useMicdropTimeline(client: TimelineClient) {
  const [timeline] = useState(() => new CallTimeline())
  const [, setVersion] = useState(0)

  useEffect(() => {
    const { detach } = attachTimeline(client, { timeline })
    const unsubscribe = timeline.subscribe(() => setVersion(timeline.version))
    return () => {
      unsubscribe()
      detach()
    }
  }, [client, timeline])

  return {
    timeline,
    turns: timeline.turns,
    summary: timeline.summary,
    events: timeline.events,
  }
}
