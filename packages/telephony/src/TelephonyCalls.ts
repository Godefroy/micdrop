import { plivoMachineDetection } from './plivo'
import { MachineDetection, TelephonyTransport } from './TelephonyTransport'
import {
  telnyxEventTarget,
  telnyxMachineDetection,
  TelnyxTransport,
} from './telnyx'
import { twilioMachineDetection } from './twilio'
import { vonageMachineDetection } from './vonage'

/** How long a result that came before its stream waits for it */
const EARLY_RESULT_TTL = 2 * 60 * 1000 // ms

/**
 * The calls a server runs, by the identifier the provider gave them, to hand
 * them what the provider reports to a webhook rather than to the stream: the
 * answering machine detection, and the steps of a warm transfer on Telnyx.
 *
 * One instance per server. Each transport joins it once created, and leaves
 * it when its call ends.
 *
 * ```ts
 * const calls = new TelephonyCalls()
 * // The stream
 * calls.add(new TwilioTransport(socket, credentials))
 * // The webhook
 * app.post('/twilio/amd', (request) => {
 *   calls.twilioMachineDetection(request.body)
 * })
 * ```
 */
export class TelephonyCalls {
  private transports = new Map<string, TelephonyTransport>()
  private early = new Map<
    string,
    { detection: MachineDetection; timer: ReturnType<typeof setTimeout> }
  >()

  /**
   * Adds a call, known by its identifier once its stream started
   * @returns The transport, to chain on
   */
  add<Transport extends TelephonyTransport>(transport: Transport): Transport {
    const register = () => {
      const callId = transport.call.callId
      if (!callId) return
      this.transports.set(callId, transport)
      transport.once('Close', () => {
        if (this.transports.get(callId) === transport) {
          this.transports.delete(callId)
        }
      })
      const early = this.early.get(callId)
      if (early) {
        clearTimeout(early.timer)
        this.early.delete(callId)
        transport.receiveMachineDetection(early.detection)
      }
    }
    if (transport.call.callId) register()
    else transport.once('Params', register)
    return transport
  }

  /** The call with this identifier at the provider, while its stream runs */
  get(callId: string): TelephonyTransport | undefined {
    return this.transports.get(callId)
  }

  /** Number of calls under way */
  get size(): number {
    return this.transports.size
  }

  /**
   * Hands a result of machine detection to its call, or keeps it a while
   * for a stream that has not started yet
   * @returns Whether the call was found
   */
  machineDetected(callId: string, detection: MachineDetection): boolean {
    const transport = this.transports.get(callId)
    if (transport) {
      transport.receiveMachineDetection(detection)
      return true
    }
    const previous = this.early.get(callId)
    if (previous) clearTimeout(previous.timer)
    const timer = setTimeout(() => this.early.delete(callId), EARLY_RESULT_TTL)
    timer.unref?.()
    this.early.set(callId, { detection, timer })
    return false
  }

  /**
   * Reads the request Twilio posts to the `AsyncAmdStatusCallback` of a call
   * @param params - The fields of its form body
   * @returns Whether it carried a result
   */
  twilioMachineDetection(params: Record<string, any> | URLSearchParams) {
    const result = twilioMachineDetection(params)
    if (result) this.machineDetected(result.callId, result.detection)
    return !!result
  }

  /**
   * Reads a webhook event of a Telnyx Call Control application: the machine
   * detection of a call, and the steps of its warm transfer
   * @param body - The JSON body of the webhook
   * @returns Whether a call of this server had a use for it
   */
  telnyxWebhook(body: unknown): boolean {
    const target = telnyxEventTarget(body)
    if (!target) return false
    if (target.transfer) {
      const transport = this.transports.get(target.callId)
      if (!(transport instanceof TelnyxTransport)) return false
      transport.receiveTelnyxEvent(target.event)
      return true
    }
    const result = telnyxMachineDetection(body)
    if (!result) return false
    this.machineDetected(result.callId, result.detection)
    return true
  }

  /**
   * Reads an event Vonage posts to the event URL of a call
   * @param body - Its JSON body
   * @returns Whether it carried a result of machine detection
   */
  vonageEvent(body: unknown): boolean {
    const result = vonageMachineDetection(body)
    if (result) this.machineDetected(result.callId, result.detection)
    return !!result
  }

  /**
   * Reads the request Plivo posts to the `machine_detection_url` of a call
   * @param params - The fields of its form body
   * @returns Whether it carried a result
   */
  plivoMachineDetection(params: Record<string, any> | URLSearchParams) {
    const result = plivoMachineDetection(params)
    if (result) this.machineDetected(result.callId, result.detection)
    return !!result
  }
}
