import { mulawToPcm16, pcm16ToMulaw } from './g711'
import { callApi, formBody, requireOption, sleep } from './http'
import {
  MachineDetection,
  parseJson,
  TelephonyTransport,
  TransferOptions,
  WarmTransferOptions,
  WarmTransferResult,
} from './TelephonyTransport'
import { escapeXml } from './xml'

/** Credentials of a Twilio account, to act on calls through its API */
export interface TwilioCredentials {
  /** SID of the account, `AC...` */
  accountSid: string
  /** Auth token of the account, or the secret of `apiKey` */
  authToken: string
  /** SID of an API key, `SK...`, to authenticate with it instead */
  apiKey?: string
}

export interface TwilioTransportOptions extends Partial<TwilioCredentials> {
  /**
   * Plays to the caller while the person reached in a warm transfer hears
   * the briefing: the address of an audio file or TwiML, as the `waitUrl` of
   * a conference. Twilio plays its own hold music by default, `''` keeps the
   * line silent.
   */
  holdMusicUrl?: string
  /**
   * Said to the caller when the person reached in a warm transfer hangs up
   * before joining, as TwiML. An apology and a hang up by default.
   */
  transferFallbackTwiml?: string
}

const API = 'https://api.twilio.com/2010-04-01'
const POLL_INTERVAL = 1000 // ms
const DEFAULT_RING_TIMEOUT = 30 // s
const DEFAULT_FALLBACK_TWIML =
  '<Response><Say>Sorry, nobody could take your call. Please call back later.</Say><Hangup/></Response>'

/**
 * A call from Twilio, over a bidirectional Media Stream.
 *
 * Twilio opens the WebSocket when the call reaches the `<Connect><Stream>`
 * of its TwiML, which {@link twilioStreamTwiml} writes. The caller comes in
 * μ-law at 8 kHz, and the assistant goes back the same way. Closing the
 * socket ends the `<Connect>`, and the call with it when nothing follows.
 *
 * Transfers go through the API of Twilio, and need the credentials of the
 * account. Keys go in the audio, as the stream carries no other way to send
 * them.
 *
 * SignalWire speaks the same protocol, with its default `PCMU` codec.
 *
 * @see https://www.twilio.com/docs/voice/media-streams/websocket-messages
 */
export class TwilioTransport extends TelephonyTransport {
  // Twilio takes audio of any size, and buffers it
  protected frameDuration = 0

  /**
   * @param socket - The socket Twilio opened
   * @param options - Credentials of the account, for the transfers
   */
  constructor(
    socket: ConstructorParameters<typeof TelephonyTransport>[0],
    private options: TwilioTransportOptions = {}
  ) {
    super(socket)
  }

  protected get lineRate() {
    return 8000
  }

  protected onProviderMessage(data: Buffer) {
    const message = parseJson(data)
    switch (message?.event) {
      case 'start': {
        const start = message.start ?? {}
        const format = start.mediaFormat
        if (
          format &&
          (format.encoding !== 'audio/x-mulaw' || format.sampleRate !== 8000)
        ) {
          this.fail(
            `Twilio streams ${format.encoding} at ${format.sampleRate} Hz, TwilioTransport reads audio/x-mulaw at 8000 Hz`
          )
          return
        }
        this.startStream(
          {
            callId: start.callSid,
            streamId: start.streamSid ?? message.streamSid,
          },
          start.customParameters
        )
        break
      }
      case 'media':
        if (message.media?.track && message.media.track !== 'inbound') return
        this.receiveAudio(
          mulawToPcm16(Buffer.from(message.media?.payload ?? '', 'base64'))
        )
        break
      case 'mark':
        this.markPlayed(message.mark?.name)
        break
      case 'dtmf':
        this.receiveDtmf(message.dtmf?.digit)
        break
      case 'stop':
        this.logger.debug('Stream stopped')
        break
    }
  }

  protected writeAudio(pcm: Buffer) {
    this.sendJson({
      event: 'media',
      streamSid: this.call.streamId,
      media: { payload: pcm16ToMulaw(pcm).toString('base64') },
    })
  }

  protected writeClear() {
    this.sendJson({ event: 'clear', streamSid: this.call.streamId })
  }

  protected writeMark(name: string) {
    this.sendJson({
      event: 'mark',
      streamSid: this.call.streamId,
      mark: { name },
    })
  }

  /**
   * Sends the call to another number with a `<Dial>`, which ends the stream.
   * The caller ID stays that of the caller, unless `from` says otherwise.
   */
  async transfer({ to, from, timeout }: TransferOptions) {
    const api = this.api('transfer the call')
    const callId = this.requireCallId()
    const attributes = [
      from ? ` callerId="${escapeXml(from)}"` : '',
      timeout ? ` timeout="${Math.round(timeout)}"` : '',
    ].join('')
    await api.updateCall(
      callId,
      `<Response><Dial${attributes}>${dialTarget(to)}</Dial></Response>`
    )
    this.handOff(to)
  }

  /**
   * Calls the person with the briefing and a conference, then moves the
   * caller into that conference once they picked up. The caller hears the
   * hold music while the briefing plays, and the person joins right after.
   *
   * `from` defaults to the number of your account on the call.
   */
  async warmTransfer({
    to,
    from,
    timeout = DEFAULT_RING_TIMEOUT,
    briefing,
  }: WarmTransferOptions): Promise<WarmTransferResult> {
    const api = this.api('make a warm transfer')
    const callId = this.requireCallId()
    const room = `micdrop-${callId}`
    const callerId = from ?? ownNumber(await api.getCall(callId))
    if (!callerId) {
      throw new Error('TwilioTransport: set `from` to make a warm transfer')
    }

    const say = briefing ? `<Say>${escapeXml(briefing)}</Say>` : ''
    const person = await api.createCall({
      To: to,
      From: callerId,
      Timeout: Math.round(timeout),
      Twiml: `<Response>${say}<Dial><Conference startConferenceOnEnter="true" endConferenceOnExit="true" beep="false">${room}</Conference></Dial></Response>`,
    })

    // Wait for the person to pick up, or for the call to fail
    const deadline = Date.now() + (timeout + 15) * 1000
    let status: string = person.status
    while (Date.now() < deadline && !this.isTransferOver(status)) {
      await sleep(POLL_INTERVAL)
      status = (await api.getCall(person.sid)).status
    }
    if (status !== 'in-progress') {
      if (!this.isTransferOver(status)) {
        await api.endCall(person.sid).catch(() => {})
      }
      return { transferred: false, reason: transferFailure(status) }
    }

    const { holdMusicUrl } = this.options
    const waitUrl =
      holdMusicUrl === undefined ? '' : ` waitUrl="${escapeXml(holdMusicUrl)}"`
    await api.updateCall(
      callId,
      `<Response><Dial><Conference startConferenceOnEnter="false" endConferenceOnExit="true" beep="false"${waitUrl}>${room}</Conference></Dial></Response>`
    )
    this.handOff(to)
    this.rescueIfAbandoned(api, callId, person.sid, room)
    return { transferred: true }
  }

  /**
   * Sends the caller the fallback when the person hangs up during the
   * briefing, before the conference started, so the caller does not wait for
   * nobody
   */
  private async rescueIfAbandoned(
    api: TwilioApi,
    callId: string,
    personId: string,
    room: string
  ) {
    const deadline = Date.now() + 5 * 60 * 1000
    try {
      while (Date.now() < deadline) {
        await sleep(POLL_INTERVAL * 2)
        if (await api.isConferenceStarted(room)) return
        const { status } = await api.getCall(personId)
        if (status === 'in-progress') continue
        if (await api.isConferenceStarted(room)) return
        this.logger.info(
          'The person left before joining, the caller hears the fallback'
        )
        await api.updateCall(
          callId,
          this.options.transferFallbackTwiml ?? DEFAULT_FALLBACK_TWIML
        )
        return
      }
    } catch (error) {
      this.logger.error('Watching the transfer failed', { error })
    }
  }

  private isTransferOver(status: string) {
    return status !== 'queued' && status !== 'ringing' && status !== 'initiated'
  }

  private requireCallId(): string {
    return requireOption(
      this.call.callId,
      'TwilioTransport: the stream has not started, the call is unknown'
    )
  }

  private api(action: string): TwilioApi {
    const { accountSid, authToken, apiKey } = this.options
    return new TwilioApi({
      accountSid: requireOption(
        accountSid,
        `TwilioTransport needs accountSid and authToken to ${action}`
      ),
      authToken: requireOption(
        authToken,
        `TwilioTransport needs accountSid and authToken to ${action}`
      ),
      apiKey,
    })
  }

  private sendJson(message: object) {
    if (this.isOpen) this.socket.send(JSON.stringify(message))
  }
}

/** The calls of a Twilio account, through its REST API */
class TwilioApi {
  private readonly base: string
  private readonly authorization: string

  constructor({ accountSid, authToken, apiKey }: TwilioCredentials) {
    this.base = `${API}/Accounts/${encodeURIComponent(accountSid)}`
    this.authorization = `Basic ${Buffer.from(
      `${apiKey ?? accountSid}:${authToken}`
    ).toString('base64')}`
  }

  createCall(fields: Record<string, unknown>): Promise<any> {
    return this.post('Twilio call creation', '/Calls.json', fields)
  }

  getCall(sid: string): Promise<any> {
    return callApi(
      'Twilio call fetch',
      `${this.base}/Calls/${encodeURIComponent(sid)}.json`,
      { headers: { Authorization: this.authorization } }
    )
  }

  updateCall(sid: string, twiml: string): Promise<any> {
    return this.post(
      'Twilio call update',
      `/Calls/${encodeURIComponent(sid)}.json`,
      { Twiml: twiml }
    )
  }

  endCall(sid: string): Promise<any> {
    return this.post(
      'Twilio hang up',
      `/Calls/${encodeURIComponent(sid)}.json`,
      { Status: 'completed' }
    )
  }

  async isConferenceStarted(name: string): Promise<boolean> {
    const query = new URLSearchParams({
      FriendlyName: name,
      Status: 'in-progress',
    })
    const result = await callApi(
      'Twilio conference fetch',
      `${this.base}/Conferences.json?${query}`,
      { headers: { Authorization: this.authorization } }
    )
    return (result?.conferences ?? []).length > 0
  }

  private post(what: string, path: string, fields: Record<string, unknown>) {
    return callApi(what, `${this.base}${path}`, {
      method: 'POST',
      headers: {
        Authorization: this.authorization,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formBody(fields),
    })
  }
}

/** The number of the account on a call: the one called, or the one calling */
function ownNumber(call: any): string | undefined {
  return call?.direction === 'inbound' ? call?.to : call?.from
}

function dialTarget(to: string): string {
  return /^sips?:/i.test(to)
    ? `<Sip>${escapeXml(to)}</Sip>`
    : `<Number>${escapeXml(to)}</Number>`
}

function transferFailure(status: string) {
  switch (status) {
    case 'busy':
      return 'busy'
    case 'no-answer':
    case 'queued':
    case 'ringing':
    case 'initiated':
      return 'no-answer'
    case 'completed':
      return 'hung-up'
    default:
      return 'failed'
  }
}

export interface TwilioStreamOptions {
  /** Address of the WebSocket that runs the call, `wss://` only */
  url: string
  /**
   * Parameters of the call, which `waitForParams` hands back. Twilio takes no
   * query string in the address, so this is how a call carries its context.
   */
  parameters?: Record<string, string | number | boolean>
  /** TwiML to say before the stream, for instance a recording notice */
  before?: string
}

/**
 * Writes the TwiML that connects a call to a Micdrop server, to answer the
 * voice webhook of a Twilio number with
 * @returns The TwiML document
 */
export function twilioStreamTwiml({
  url,
  parameters = {},
  before = '',
}: TwilioStreamOptions): string {
  const params = Object.entries(parameters)
    .map(
      ([name, value]) =>
        `<Parameter name="${escapeXml(name)}" value="${escapeXml(String(value))}" />`
    )
    .join('')
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${before}<Connect><Stream url="${escapeXml(url)}">${params}</Stream></Connect></Response>`
}

export interface TwilioCallOptions
  extends TwilioCredentials, TwilioStreamOptions {
  /** Number to call, in E.164 format, or a SIP URI */
  to: string
  /** Number of your account that calls */
  from: string
  /** How long to let the phone ring, in seconds, 30 by default */
  timeout?: number
  /**
   * Detects whether a person or a machine picked up, without holding the
   * call: the stream starts at once, and Twilio posts the result to
   * `machineDetectionUrl` when it has it, at the end of the greeting of a
   * machine. Hand the request to `TelephonyCalls.twilioMachineDetection()`.
   */
  machineDetection?: boolean
  /** Where Twilio posts the result of the machine detection */
  machineDetectionUrl?: string
  /** Where Twilio posts the status of the call as it goes */
  statusCallback?: string
}

/**
 * Calls a number, and streams the call to a Micdrop server once picked up
 * @returns The SID of the call, which the transport gets as `call.callId`
 * @see https://www.twilio.com/docs/voice/api/call-resource#create-a-call-resource
 */
export async function twilioCall(
  options: TwilioCallOptions
): Promise<{ callId: string }> {
  const { to, from, timeout, machineDetection, machineDetectionUrl } = options
  if (machineDetection && !machineDetectionUrl) {
    throw new Error(
      'twilioCall: machineDetection needs machineDetectionUrl, where Twilio posts the result'
    )
  }
  const api = new TwilioApi(options)
  const call = await api.createCall({
    To: to,
    From: from,
    Timeout: timeout === undefined ? undefined : Math.round(timeout),
    Twiml: twilioStreamTwiml(options),
    StatusCallback: options.statusCallback,
    ...(machineDetection
      ? {
          MachineDetection: 'DetectMessageEnd',
          AsyncAmd: 'true',
          AsyncAmdStatusCallback: machineDetectionUrl,
        }
      : {}),
  })
  return { callId: call.sid }
}

/**
 * Reads the result of the machine detection of Twilio, as it posts it to the
 * `AsyncAmdStatusCallback` or to the voice webhook
 * @param params - The fields of the request, parsed from its form body
 */
export function twilioMachineDetection(
  params: Record<string, any> | URLSearchParams
): { callId: string; detection: MachineDetection } | undefined {
  const get = (key: string) =>
    params instanceof URLSearchParams ? params.get(key) : params[key]
  const callId = get('CallSid')
  const answeredBy = get('AnsweredBy')
  if (!callId || !answeredBy) return undefined
  const raw = Object.fromEntries(
    params instanceof URLSearchParams ? params : Object.entries(params)
  )
  if (answeredBy === 'human') {
    return {
      callId,
      detection: { answeredBy: 'human', greetingEnded: false, raw },
    }
  }
  if (answeredBy === 'fax') {
    return {
      callId,
      detection: { answeredBy: 'fax', greetingEnded: false, raw },
    }
  }
  if (String(answeredBy).startsWith('machine')) {
    return {
      callId,
      detection: {
        answeredBy: 'machine',
        greetingEnded: answeredBy !== 'machine_start',
        raw,
      },
    }
  }
  return {
    callId,
    detection: { answeredBy: 'unknown', greetingEnded: false, raw },
  }
}
