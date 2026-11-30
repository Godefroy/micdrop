import type { TimelineClient } from '../core/attachTimeline'
import { CallTimeline } from '../core/CallTimeline'
import {
  defineDevtoolsElement,
  DEVTOOLS_TAG,
  DevtoolsPosition,
  MicdropDevtoolsElement,
} from './element'

export interface MountDevtoolsOptions {
  /** Where to record, a new timeline when left out */
  timeline?: CallTimeline
  /** Opens the panel, rather than the button it collapses into */
  open?: boolean
  position?: DevtoolsPosition
  /** Element to add the panel to, the body by default */
  container?: HTMLElement
}

export interface MountedDevtools {
  element: MicdropDevtoolsElement
  timeline: CallTimeline
  /** Removes the panel and stops recording */
  unmount: () => void
}

/**
 * Adds the devtools panel to the page, recording the calls of a client.
 * @param client - The client, `Micdrop` most of the time. Leave it out, or
 *   pass null, to look at an exported call only.
 * @param options - Timeline, position and container of the panel
 */
export function mountDevtools(
  client?: TimelineClient | null,
  options: MountDevtoolsOptions = {}
): MountedDevtools {
  if (typeof document === 'undefined') {
    throw new Error('mountDevtools needs a DOM, use attachTimeline elsewhere')
  }
  defineDevtoolsElement()
  const element = document.createElement(DEVTOOLS_TAG) as MicdropDevtoolsElement
  element.timeline = options.timeline ?? new CallTimeline()
  if (options.position) element.position = options.position
  if (options.open !== undefined) element.open = options.open
  element.client = client ?? null
  ;(options.container ?? document.body).appendChild(element)
  return {
    element,
    timeline: element.timeline,
    unmount: () => {
      element.client = null
      element.remove()
    },
  }
}
