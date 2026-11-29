import {
  attachTimeline,
  AttachedTimeline,
  TimelineClient,
} from '../core/attachTimeline'
import { CallTimeline } from '../core/CallTimeline'
import {
  activityOf,
  DevtoolsTab,
  renderConversation,
  renderEvents,
  renderHeader,
  renderLauncher,
  renderTimeline,
} from './render'
import { styles } from './styles'

/** Name the element is registered under by default */
export const DEVTOOLS_TAG = 'micdrop-devtools'

/** Where the panel sits on the page */
export type DevtoolsPosition = 'bottom-right' | 'bottom-left'

/** The `<micdrop-devtools>` element */
export interface MicdropDevtoolsElement extends HTMLElement {
  /** The timeline shown, a new one by default */
  timeline: CallTimeline
  /**
   * A client to record, `Micdrop` most of the time. Setting it records into
   * the timeline of the element until it is set to null or removed.
   */
  client: TimelineClient | null
  /** Whether the panel is open rather than collapsed in a button */
  open: boolean
  position: DevtoolsPosition
}

/** What the panel remembers across reloads */
interface Preferences {
  open?: boolean
  tab?: DevtoolsTab
  expanded?: boolean
}

const STORAGE_KEY = 'micdrop-devtools'

/** How often a live turn is redrawn, for the bars that grow with it */
const LIVE_REFRESH = 250 // ms

function readPreferences(): Preferences {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}

function writePreferences(preferences: Preferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    // Storage blocked: the panel forgets, nothing more
  }
}

/**
 * Registers `<micdrop-devtools>`. The class is built here rather than at the
 * import, so importing the package stays harmless where there is no DOM:
 * during server rendering, or in React Native.
 * @param tag - Name of the element, `micdrop-devtools` by default
 */
export function defineDevtoolsElement(tag = DEVTOOLS_TAG) {
  if (typeof customElements === 'undefined' || customElements.get(tag)) return
  customElements.define(tag, createElementClass())
}

function createElementClass() {
  return class extends HTMLElement implements MicdropDevtoolsElement {
    private _timeline = new CallTimeline()
    private _client: TimelineClient | null = null
    private attached?: AttachedTimeline
    private unsubscribe?: () => void
    private preferences: Preferences = readPreferences()
    private frame?: number
    private liveTimer?: ReturnType<typeof setInterval>
    private openDetails = new Set<string>()
    private shell?: {
      launcher: HTMLButtonElement
      panel: HTMLElement
      header: HTMLElement
      body: HTMLElement
      file: HTMLInputElement
    }

    constructor() {
      super()
      this.attachShadow({ mode: 'open' })
    }

    get timeline() {
      return this._timeline
    }

    set timeline(timeline: CallTimeline) {
      if (timeline === this._timeline) return
      this._timeline = timeline
      // A client keeps recording, now into this timeline
      if (this._client) this.attach(this._client)
      if (this.isConnected) this.subscribe()
    }

    get client() {
      return this._client
    }

    set client(client: TimelineClient | null) {
      this._client = client
      this.attach(client)
    }

    get open() {
      return this.preferences.open ?? false
    }

    set open(open: boolean) {
      this.setPreference({ open })
    }

    get position(): DevtoolsPosition {
      return this.getAttribute('position') === 'bottom-left'
        ? 'bottom-left'
        : 'bottom-right'
    }

    set position(position: DevtoolsPosition) {
      this.setAttribute('position', position)
    }

    connectedCallback() {
      this.build()
      this.subscribe()
      // The client survives a move of the element, not its removal
      if (this._client && !this.attached) this.attach(this._client)
    }

    disconnectedCallback() {
      this.unsubscribe?.()
      this.unsubscribe = undefined
      this.attached?.detach()
      this.attached = undefined
      this.stopLiveRefresh()
      if (this.frame !== undefined) cancelAnimationFrame(this.frame)
      this.frame = undefined
    }

    private attach(client: TimelineClient | null) {
      this.attached?.detach()
      this.attached = client
        ? attachTimeline(client, { timeline: this._timeline })
        : undefined
    }

    private subscribe() {
      this.unsubscribe?.()
      this.unsubscribe = this._timeline.subscribe(() => this.schedule())
      this.render()
    }

    private setPreference(changes: Preferences) {
      this.preferences = { ...this.preferences, ...changes }
      writePreferences(this.preferences)
      this.render()
    }

    private build() {
      const root = this.shadowRoot!
      if (this.shell) return
      root.innerHTML = `<style>${styles}</style>
        <button class="launcher" data-action="toggle" aria-label="Open the Micdrop devtools"></button>
        <section class="panel" aria-label="Micdrop devtools">
          <header></header>
          <div class="body" role="tabpanel"></div>
        </section>
        <input type="file" accept="application/json,.json" hidden>`
      this.shell = {
        launcher: root.querySelector('.launcher')!,
        panel: root.querySelector('.panel')!,
        header: root.querySelector('.panel header')!,
        body: root.querySelector('.body')!,
        file: root.querySelector('input')!,
      }
      root.addEventListener('click', this.handleClick)
      root.addEventListener('keydown', this.handleKeyDown as EventListener)
      // Opened details stay open across redraws
      root.addEventListener('toggle', this.handleToggle, true)
      this.shell.file.addEventListener('change', this.handleFile)
    }

    /** Redraws at the next frame, once however many events came */
    private schedule() {
      if (this.frame !== undefined) return
      const raf =
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame
          : (callback: FrameRequestCallback) =>
              setTimeout(() => callback(Date.now()), 16) as unknown as number
      this.frame = raf(() => {
        this.frame = undefined
        this.render()
      })
    }

    private render() {
      const shell = this.shell
      if (!shell) return
      const timeline = this._timeline
      const { events } = timeline
      const turns = timeline.turns
      const activity = timeline.replay ? 'replay' : activityOf(events)
      const open = this.open
      const expanded = this.preferences.expanded ?? false
      this.toggleAttribute('expanded', expanded)

      shell.launcher.hidden = open
      shell.panel.hidden = !open
      if (!open) {
        shell.launcher.innerHTML = renderLauncher(activity, turns)
        this.stopLiveRefresh()
        return
      }

      const tab = this.preferences.tab ?? 'timeline'
      const messages = events.filter((event) => event.type === 'message').length
      shell.header.innerHTML = renderHeader(
        activity,
        timeline.summary,
        tab,
        { events: events.length, messages },
        expanded
      )

      // Follow the end of the list, unless the reader scrolled up
      const body = shell.body
      const atBottom =
        body.scrollHeight - body.scrollTop - body.clientHeight < 40
      const scrollTop = body.scrollTop
      body.innerHTML =
        tab === 'events'
          ? renderEvents(events)
          : tab === 'conversation'
            ? renderConversation(events)
            : renderTimeline(turns, Date.now())
      for (const details of body.querySelectorAll<HTMLDetailsElement>(
        'details[data-key]'
      )) {
        if (this.openDetails.has(details.dataset.key!)) details.open = true
      }
      body.scrollTop = atBottom ? body.scrollHeight : scrollTop

      const live = tab === 'timeline' && turns.some((t) => t.status === 'live')
      if (live) this.startLiveRefresh()
      else this.stopLiveRefresh()
    }

    private startLiveRefresh() {
      if (this.liveTimer) return
      this.liveTimer = setInterval(() => this.schedule(), LIVE_REFRESH)
    }

    private stopLiveRefresh() {
      if (!this.liveTimer) return
      clearInterval(this.liveTimer)
      this.liveTimer = undefined
    }

    private handleClick = (event: Event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>(
        '[data-action]'
      )
      if (target) this.act(target.dataset.action!, target)
    }

    private handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && this.open) {
        this.setPreference({ open: false })
        this.shell?.launcher.focus()
      }
    }

    private handleToggle = (event: Event) => {
      const details = event.target as HTMLDetailsElement
      const key = details.dataset?.key
      if (!key) return
      if (details.open) this.openDetails.add(key)
      else this.openDetails.delete(key)
    }

    private handleFile = async () => {
      const file = this.shell?.file.files?.[0]
      if (!file) return
      try {
        this._timeline.load(await file.text())
      } catch (error) {
        console.error('[micdrop-devtools]', error)
      }
      this.shell!.file.value = ''
    }

    private act(action: string, target: HTMLElement) {
      switch (action) {
        case 'toggle':
          this.setPreference({ open: !this.open })
          break
        case 'expand':
          this.setPreference({ expanded: !this.preferences.expanded })
          break
        case 'tab':
          this.setPreference({ tab: target.dataset.tab as DevtoolsTab })
          break
        case 'clear':
          this._timeline.clear()
          break
        case 'copy':
          void this.copy(target)
          break
        case 'download':
          this.download()
          break
        case 'load':
          this.shell?.file.click()
          break
      }
    }

    private exportText() {
      const environment: Record<string, unknown> = {}
      if (typeof navigator !== 'undefined') {
        environment.userAgent = navigator.userAgent
      }
      if (typeof location !== 'undefined') {
        // The query string can hold a token, the path is enough
        environment.page = location.origin + location.pathname
      }
      return JSON.stringify(this._timeline.toJSON(environment), null, 2)
    }

    private async copy(button: HTMLElement) {
      const label = button.textContent
      try {
        await navigator.clipboard.writeText(this.exportText())
        button.textContent = 'Copied'
      } catch {
        button.textContent = 'Blocked'
      }
      setTimeout(() => {
        button.textContent = label
      }, 1200)
    }

    private download() {
      const blob = new Blob([this.exportText()], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      link.href = url
      link.download = `micdrop-call-${stamp}.json`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }
}
