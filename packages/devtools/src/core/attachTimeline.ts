import type {
  MicdropClassification,
  MicdropClient,
  MicdropClientError,
  MicdropConversationItem,
  MicdropState,
  MicdropToolCall,
  MicdropTurnMetrics,
} from '@micdrop/client'
import { CallTimeline } from './CallTimeline'

/** What the timeline needs of a client: its events and its state */
export type TimelineClient = Pick<MicdropClient, 'on' | 'off' | 'state'>

export interface AttachTimelineOptions {
  /** Where to record, a new timeline when left out */
  timeline?: CallTimeline
  /**
   * Forgets the previous call when a new one starts, so an export holds one
   * call. On by default.
   */
  clearOnStart?: boolean
}

export interface AttachedTimeline {
  timeline: CallTimeline
  /** Stops recording */
  detach: () => void
}

/**
 * Records what a client sees of its calls into a timeline: the state changes
 * that time the speech of the user and the voice of the assistant, the
 * messages, the tool calls and the metrics forwarded by the server.
 * @param client - The client, `Micdrop` most of the time
 * @param options - Where to record and whether to keep earlier calls
 */
export function attachTimeline(
  client: TimelineClient,
  options: AttachTimelineOptions = {}
): AttachedTimeline {
  const timeline = options.timeline ?? new CallTimeline()
  const clearOnStart = options.clearOnStart ?? true

  const handleStateChange = (state: MicdropState, previous: MicdropState) => {
    if (state.status !== previous.status) {
      if (state.status === 'starting' && previous.status === 'stopped') {
        if (clearOnStart) timeline.clear()
        timeline.record({ type: 'callStart' })
      } else if (state.status === 'started') {
        timeline.record({ type: 'callConnected' })
      } else if (state.status === 'reconnecting') {
        timeline.record({ type: 'reconnecting' })
      } else if (state.status === 'stopped') {
        timeline.record({ type: 'callStop' })
      }
    }
    if (state.isUserSpeaking !== previous.isUserSpeaking) {
      timeline.record(
        state.isUserSpeaking
          ? { type: 'userStart', overAssistant: previous.isAssistantSpeaking }
          : { type: 'userStop' }
      )
    }
    if (state.isAssistantSpeaking !== previous.isAssistantSpeaking) {
      timeline.record({
        type: state.isAssistantSpeaking ? 'assistantStart' : 'assistantStop',
      })
    }
    if (state.isProcessing && !previous.isProcessing) {
      timeline.record({ type: 'processing' })
    }
    if (state.isMuted !== previous.isMuted) {
      timeline.record({ type: state.isMuted ? 'mute' : 'unmute' })
    }
    if (state.isPaused !== previous.isPaused) {
      timeline.record({ type: state.isPaused ? 'pause' : 'resume' })
    }
    // The client drops the last user message when the server cancels it
    if (
      state.isStarted &&
      state.conversation.length < previous.conversation.length
    ) {
      timeline.record({ type: 'userMessageCancelled' })
    }
  }

  const handleMessage = (message: MicdropConversationItem) =>
    timeline.record({ type: 'message', message })
  const handlePartial = (content: string) =>
    timeline.record({ type: 'partial', content })
  const handleToolCall = (toolCall: MicdropToolCall) =>
    timeline.record({ type: 'toolCall', toolCall })
  const handleClassification = (classification: MicdropClassification) =>
    timeline.record({ type: 'classification', classification })
  const handleMetrics = (metrics: MicdropTurnMetrics) =>
    timeline.record({ type: 'metrics', metrics })
  const handleError = (error: MicdropClientError) =>
    timeline.record({
      type: 'error',
      code: String(error.code),
      message: error.message,
    })
  const handleEndCall = () => timeline.record({ type: 'endCall' })

  client.on('StateChange', handleStateChange)
  client.on('Message', handleMessage)
  client.on('PartialAssistantMessage', handlePartial)
  client.on('ToolCall', handleToolCall)
  client.on('Classification', handleClassification)
  client.on('Metrics', handleMetrics)
  client.on('Error', handleError)
  client.on('EndCall', handleEndCall)

  return {
    timeline,
    detach: () => {
      client.off('StateChange', handleStateChange)
      client.off('Message', handleMessage)
      client.off('PartialAssistantMessage', handlePartial)
      client.off('ToolCall', handleToolCall)
      client.off('Classification', handleClassification)
      client.off('Metrics', handleMetrics)
      client.off('Error', handleError)
      client.off('EndCall', handleEndCall)
    },
  }
}
