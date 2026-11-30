import type { Agent, MicdropServer, Tool } from '@micdrop/server'
import { z } from 'zod'
import { DTMF_DIGITS } from './dtmf'
import { TelephonyTransport } from './TelephonyTransport'
import { leaveVoicemail } from './voicemail'

/** A number or SIP address the agent can send the call to */
export interface TransferDestination {
  /** Name the model picks it by, such as `sales` */
  name: string
  /** Phone number in E.164 format, such as `+14155550100`, or a SIP URI */
  to: string
  /** When to choose it, for the model */
  description?: string
}

export interface TransferCallToolOptions {
  /** The one destination, when there is only one */
  to?: string
  /** Destinations the model picks from, by name */
  destinations?: TransferDestination[]
  /**
   * `cold` hands the call over at once. `warm` reaches the person first and
   * briefs them with a summary the model writes, the caller staying with
   * the assistant until they pick up. `cold` by default.
   */
  mode?: 'cold' | 'warm'
  /** Number the person reached sees, one of your account */
  from?: string
  /** How long to let the phone ring, in seconds, 30 by default */
  timeout?: number
  /** Name of the tool, `transfer_call` by default */
  name?: string
  /** Tells the model when to transfer, in place of the default wording */
  description?: string
}

const PHONE_OR_SIP = /^(\+[1-9]\d{5,14}|sips?:.+)$/

/** The telephony transport of a call, or an error that says what is missing */
function telephonyTransport(server: MicdropServer): TelephonyTransport {
  const transport = server.transport
  if (!(transport instanceof TelephonyTransport)) {
    throw new Error(
      `This tool acts on a phone call, and the call runs on ${transport?.constructor.name ?? 'nothing'}`
    )
  }
  return transport
}

/**
 * Lets the model send the call to a person or another line: once the words
 * that announce it have been played, the transport transfers the call
 * through the API of its provider, and the assistant leaves.
 *
 * In `warm` mode, the model writes a summary for the person, the provider
 * speaks it to them once they pick up, and the caller joins after. When
 * nobody picks up, the assistant stays on the line and the model hears why.
 *
 * The transport needs the credentials of its provider to transfer.
 */
export function transferCallTool(options: TransferCallToolOptions): Tool {
  const destinations: TransferDestination[] = options.destinations
    ? options.destinations
    : options.to
      ? [{ name: 'default', to: options.to }]
      : []
  if (destinations.length === 0) {
    throw new Error('transferCallTool needs `to` or `destinations`')
  }
  for (const destination of destinations) {
    if (!PHONE_OR_SIP.test(destination.to)) {
      throw new Error(
        `transferCallTool: "${destination.to}" is neither a phone number in E.164 format nor a SIP URI`
      )
    }
  }
  const warm = options.mode === 'warm'
  const several = destinations.length > 1 || !!options.destinations

  const shape: Record<string, z.ZodType> = {}
  if (several) {
    shape.destination = z
      .enum(destinations.map((d) => d.name) as [string, ...string[]])
      .describe(
        'Where to send the call: ' +
          destinations
            .map((d) =>
              d.description ? `${d.name} (${d.description})` : d.name
            )
            .join(', ')
      )
  }
  if (warm) {
    shape.summary = z
      .string()
      .describe(
        'What the person taking the call needs to know, spoken to them before the caller joins: who calls and what for, in one or two sentences'
      )
  }

  return {
    name: options.name ?? 'transfer_call',
    description:
      options.description ??
      (warm
        ? 'Call this tool when the user asks for a human, or needs help you cannot give. Tell the user you are getting someone and ask them to hold before calling it.'
        : 'Call this tool when the user asks for a human, or needs help you cannot give. Tell the user you are transferring them before calling it.'),
    inputSchema: z.object(shape),
    execute: (
      input: { destination?: string; summary?: string },
      agent: Agent
    ) => {
      const destination =
        destinations.find((d) => d.name === input.destination) ??
        destinations[0]
      const transfer = {
        to: destination.to,
        from: options.from,
        timeout: options.timeout,
      }
      agent.afterAnswer(async (server) => {
        const transport = telephonyTransport(server)
        try {
          if (!warm) {
            await transport.transfer(transfer)
            return
          }
          const result = await transport.warmTransfer({
            ...transfer,
            briefing: input.summary,
          })
          if (result.transferred) return
          server.addSystemMessage(
            `The transfer to ${destination.name} did not go through (${result.reason}). The user is still on the line with you: tell them, and offer another way to help.`
          )
          server.answer()
        } catch (error) {
          server.logger.error('Transfer failed', {
            tool: 'transferCall',
            error,
          })
          if (server.isEnded) return
          server.addSystemMessage(
            `The transfer to ${destination.name} failed. The user is still on the line with you: apologize, and offer another way to help.`
          )
          server.answer()
        }
      })
      return {
        status: warm ? 'calling' : 'transferring',
        destination: destination.name,
      }
    },
  }
}

export interface SendDtmfToolOptions {
  /** Name of the tool, `send_dtmf` by default */
  name?: string
  /** Tells the model when to press keys, in place of the default wording */
  description?: string
}

/**
 * Lets the model press keys on the phone, to find its way through the menu of
 * the phone system it called. The keys go once the answer under way has been
 * played, and the model stays quiet meanwhile.
 */
export function sendDtmfTool(options: SendDtmfToolOptions = {}): Tool {
  return {
    name: options.name ?? 'send_dtmf',
    description:
      options.description ??
      'Press keys on the phone keypad, to choose in an automated phone menu or enter a number it asks for. Only call it when you hear an automated system ask for a key.',
    skipAnswer: true,
    inputSchema: z.object({
      digits: z
        .string()
        .regex(DTMF_DIGITS)
        .describe(
          'Keys to press: 0-9, * and #, with w for a half second pause'
        ),
    }),
    execute: (input, agent: Agent) => {
      const digits = String(input.digits)
      agent.afterAnswer((server) => telephonyTransport(server).sendDtmf(digits))
      return { pressed: digits }
    },
  }
}

export interface VoicemailToolOptions {
  /**
   * Message to leave, the same for every call. Without it, the model words
   * it from the conversation.
   */
  message?: string
  /** Name of the tool, `leave_voicemail` by default */
  name?: string
  /** Tells the model when it reached a voicemail, in place of the default */
  description?: string
}

/**
 * Lets the model tell a voicemail from a person: once it hears a greeting,
 * it calls the tool, and the assistant waits for the greeting to end, leaves
 * the message and hangs up.
 *
 * It works on every provider, with or without their own detection, on what
 * the speech to text heard.
 */
export function voicemailTool(options: VoicemailToolOptions = {}): Tool {
  return {
    name: options.name ?? 'leave_voicemail',
    description:
      options.description ??
      'Call this tool only if you hear an answering machine or a voicemail greeting instead of a person, such as "leave a message after the tone". Say nothing else.',
    skipAnswer: true,
    execute: (_input, agent: Agent) => {
      agent.afterAnswer((server) =>
        leaveVoicemail(server, { message: options.message })
      )
      return { status: 'leaving a message' }
    },
  }
}
