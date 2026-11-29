import type {
  MicdropClassification,
  MicdropConversationItem,
  MicdropToolCall,
} from './conversation'
import type { MicdropTurnMetrics } from './metrics'

export enum MicdropClientCommands {
  StartSpeaking = 'StartSpeaking',
  StopSpeaking = 'StopSpeaking',
  Mute = 'Mute',
}

export enum MicdropServerCommands {
  Message = 'Message',
  PartialAssistantMessage = 'PartialAssistantMessage',
  CancelLastUserMessage = 'CancelLastUserMessage',
  SkipAnswer = 'SkipAnswer',
  EndCall = 'EndCall',
  ToolCall = 'ToolCall',
  Classification = 'Classification',
  SampleRate = 'SampleRate',
  /**
   * The server detects the turns of the user, the client streams its whole
   * microphone and stops running its own VAD
   */
  ServerTurns = 'ServerTurns',
  /** The server heard the user start speaking, over the assistant included */
  UserStartSpeaking = 'UserStartSpeaking',
  /** The server closed the turn of the user and prepares the answer */
  UserStopSpeaking = 'UserStopSpeaking',
  /** Latency and usage of a turn, when the server forwards them */
  Metrics = 'Metrics',
}

/**
 * Rate of the audio the client records, and of the assistant voice until the
 * server announces another one with a `SampleRate` command.
 */
export const DEFAULT_SAMPLE_RATE = 16000

/**
 * What the server tells the far end of a call, whatever carries it.
 *
 * The WebSocket and WebRTC transports send each one to the client as text, in
 * the format {@link encodeServerMessage} writes. A phone line has no client to
 * read them, so a telephony transport acts on the few that concern it, a
 * hang up for instance, and drops the rest.
 */
export type MicdropServerMessage =
  | { type: 'Message'; message: MicdropConversationItem }
  | { type: 'PartialAssistantMessage'; content: string }
  | { type: 'CancelLastUserMessage' }
  | { type: 'SkipAnswer' }
  | { type: 'EndCall' }
  | { type: 'ToolCall'; toolCall: MicdropToolCall }
  | { type: 'Classification'; classification: MicdropClassification }
  | { type: 'SampleRate'; sampleRate: number }
  | { type: 'ServerTurns' }
  | { type: 'UserStartSpeaking' }
  | { type: 'UserStopSpeaking' }
  | { type: 'Metrics'; metrics: MicdropTurnMetrics }

/** What the client tells the server about its turns */
export type MicdropClientMessage =
  | {
      type: 'StartSpeaking'
      /**
       * How much of the audio before this command belongs to the turn, in ms.
       * Only for the transports that stream the microphone whole, WebRTC: a
       * WebSocket client sends that audio itself, after the command.
       */
      preroll?: number
    }
  | { type: 'StopSpeaking' }
  | { type: 'Mute' }

/**
 * Writes a server message in the text format of the Micdrop protocol: the
 * command, then a space and its argument when it has one.
 * @param message - The message to write
 * @returns The text to send
 */
export function encodeServerMessage(message: MicdropServerMessage): string {
  switch (message.type) {
    case 'Message':
      return `${MicdropServerCommands.Message} ${JSON.stringify(message.message)}`
    case 'PartialAssistantMessage':
      return `${MicdropServerCommands.PartialAssistantMessage} ${JSON.stringify(message.content)}`
    case 'ToolCall':
      return `${MicdropServerCommands.ToolCall} ${JSON.stringify(message.toolCall)}`
    case 'Classification':
      return `${MicdropServerCommands.Classification} ${JSON.stringify(message.classification)}`
    case 'SampleRate':
      return `${MicdropServerCommands.SampleRate} ${message.sampleRate}`
    case 'Metrics':
      return `${MicdropServerCommands.Metrics} ${JSON.stringify(message.metrics)}`
    default:
      return MicdropServerCommands[message.type]
  }
}

/**
 * Reads a server message written by {@link encodeServerMessage}
 * @param text - The text received
 * @returns The message, or undefined when the text is not one the protocol
 *   knows, which a client written for an older server simply ignores
 * @throws When a known command carries an argument that does not parse
 */
export function decodeServerMessage(
  text: string
): MicdropServerMessage | undefined {
  const space = text.indexOf(' ')
  const command = space === -1 ? text : text.substring(0, space)
  const argument = space === -1 ? '' : text.substring(space + 1)

  switch (command) {
    case MicdropServerCommands.Message:
      return { type: 'Message', message: JSON.parse(argument) }
    case MicdropServerCommands.PartialAssistantMessage:
      return { type: 'PartialAssistantMessage', content: JSON.parse(argument) }
    case MicdropServerCommands.ToolCall:
      return { type: 'ToolCall', toolCall: JSON.parse(argument) }
    case MicdropServerCommands.Classification:
      return { type: 'Classification', classification: JSON.parse(argument) }
    case MicdropServerCommands.Metrics:
      return { type: 'Metrics', metrics: JSON.parse(argument) }
    case MicdropServerCommands.SampleRate: {
      const sampleRate = Number(argument)
      if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
        throw new Error(`Invalid sample rate: ${argument}`)
      }
      return { type: 'SampleRate', sampleRate }
    }
    case MicdropServerCommands.CancelLastUserMessage:
    case MicdropServerCommands.SkipAnswer:
    case MicdropServerCommands.EndCall:
    case MicdropServerCommands.ServerTurns:
    case MicdropServerCommands.UserStartSpeaking:
    case MicdropServerCommands.UserStopSpeaking:
      return space === -1 ? { type: command } : undefined
    default:
      return undefined
  }
}

/**
 * Writes a client message in the text format of the Micdrop protocol
 * @param message - The message to write
 * @returns The text to send
 */
export function encodeClientMessage(message: MicdropClientMessage): string {
  return MicdropClientCommands[message.type]
}

/**
 * Reads a client message
 * @param text - The text received
 * @returns The message, or undefined when the text is not a command, the call
 *   parameters for instance
 */
export function decodeClientMessage(
  text: string
): MicdropClientMessage | undefined {
  switch (text) {
    case MicdropClientCommands.StartSpeaking:
    case MicdropClientCommands.StopSpeaking:
    case MicdropClientCommands.Mute:
      return { type: text }
    default:
      return undefined
  }
}
