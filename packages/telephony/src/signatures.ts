import {
  createHash,
  createHmac,
  createPublicKey,
  timingSafeEqual,
  verify,
} from 'node:crypto'

/**
 * Checks of the signatures each provider puts on the requests it sends, so a
 * server only acts on webhooks that came from its provider. Each one takes
 * the request as the server received it: the address the provider called,
 * the raw body and the headers.
 */

/** The fields of a form body, or of a query string */
export type SignedParams = Record<string, string | string[]> | URLSearchParams

export interface TwilioSignatureOptions {
  /** Auth token of the account */
  authToken: string
  /** The `X-Twilio-Signature` header */
  signature: string | null | undefined
  /**
   * The address Twilio called, query string included, as configured at
   * Twilio: `https://`, or `wss://` for the stream of a call
   */
  url: string
  /** The fields of the form body of a POST, none for a GET or a stream */
  params?: SignedParams
}

/**
 * Checks the `X-Twilio-Signature` of a request of Twilio: its voice webhooks,
 * status callbacks and the opening of a Media Stream.
 *
 * Tries the address with and without its default port, as the Twilio SDK
 * does, and with a trailing slash for a stream, as Twilio advises.
 *
 * @returns Whether Twilio signed the request
 * @see https://www.twilio.com/docs/usage/security#validating-requests
 */
export function validateTwilioSignature({
  authToken,
  signature,
  url,
  params,
}: TwilioSignatureOptions): boolean {
  if (!authToken || !signature) return false
  const fields = entries(params)
  const data = [...new Set(fields.map(([key]) => key))]
    .sort()
    .map((key) =>
      [...new Set(fields.filter(([k]) => k === key).map(([, value]) => value))]
        .sort()
        .map((value) => key + value)
        .join('')
    )
    .join('')
  const urls = urlVariants(url)
  if (/^wss?:/i.test(url) && !new URL(url).pathname.endsWith('/')) {
    urls.push(...urlVariants(url.replace(/(\?|$)/, '/$1')))
  }
  return urls.some((candidate) =>
    safeEqual(
      createHmac('sha1', authToken)
        .update(candidate + data)
        .digest('base64'),
      signature
    )
  )
}

export interface TelnyxSignatureOptions {
  /** Public key of the account, in base64, as the portal shows it */
  publicKey: string
  /** The `telnyx-signature-ed25519` header */
  signature: string | null | undefined
  /** The `telnyx-timestamp` header */
  timestamp: string | null | undefined
  /** The raw body of the request, as received */
  body: string
  /** How old or early the timestamp may be, in seconds, 300 by default */
  tolerance?: number
}

// DER header of an Ed25519 public key, before its 32 bytes
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

/**
 * Checks the Ed25519 signature of a webhook of Telnyx, and that it is recent
 *
 * @returns Whether Telnyx signed the request in the last five minutes
 * @see https://developers.telnyx.com/docs/messaging/messages/receiving-webhooks
 */
export function validateTelnyxSignature({
  publicKey,
  signature,
  timestamp,
  body,
  tolerance = 300,
}: TelnyxSignatureOptions): boolean {
  if (!publicKey || !signature || !timestamp) return false
  if (!/^\d+$/.test(timestamp)) return false
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > tolerance) return false
  const raw = Buffer.from(publicKey, 'base64')
  if (raw.length !== 32) {
    throw new Error(
      'validateTelnyxSignature: the public key must be the 32 bytes in base64 the Telnyx portal shows'
    )
  }
  const sig = Buffer.from(signature, 'base64')
  if (sig.length !== 64) return false
  try {
    const key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
      format: 'der',
      type: 'spki',
    })
    return verify(null, Buffer.from(`${timestamp}|${body}`), key, sig)
  } catch {
    return false
  }
}

export interface VonageSignatureOptions {
  /** Signature secret of the account, in the settings of the dashboard */
  signatureSecret: string
  /** The `Authorization` header, `Bearer <JWT>` */
  authorization: string | null | undefined
  /**
   * The raw body of the request, to check against the hash the token carries.
   * Left out or empty, only the token is checked.
   */
  body?: string
  /** How old the token may be, in seconds, 300 by default */
  tolerance?: number
}

/**
 * Checks the signed JWT Vonage puts on the webhooks of a Voice application:
 * HS256 with the signature secret of the account, and the SHA-256 of the
 * body in its `payload_hash` claim.
 *
 * Signed webhooks are on by default for the applications created since
 * Vonage introduced them, and turn on in the Voice settings of the others.
 *
 * @returns Whether Vonage signed the request
 * @see https://developer.vonage.com/en/getting-started/concepts/webhooks#decoding-signed-webhooks
 */
export function validateVonageSignature({
  signatureSecret,
  authorization,
  body,
  tolerance = 300,
}: VonageSignatureOptions): boolean {
  if (!signatureSecret || !authorization) return false
  const token = authorization.replace(/^Bearer\s+/i, '')
  const parts = token.split('.')
  if (parts.length !== 3) return false
  const [header, payload, signature] = parts
  const decode = (part: string) => {
    try {
      return JSON.parse(Buffer.from(part, 'base64url').toString())
    } catch {
      return undefined
    }
  }
  if (decode(header)?.alg !== 'HS256') return false
  const expected = createHmac('sha256', signatureSecret)
    .update(`${header}.${payload}`)
    .digest('base64url')
  if (!safeEqual(expected, signature)) return false
  const claims = decode(payload)
  if (!claims) return false
  const now = Date.now() / 1000
  if (typeof claims.exp === 'number' && claims.exp < now) return false
  if (typeof claims.iat === 'number' && now - claims.iat > tolerance) {
    return false
  }
  if (body && claims.payload_hash) {
    const hash = createHash('sha256').update(body).digest('hex')
    if (!safeEqual(hash, String(claims.payload_hash).toLowerCase())) {
      return false
    }
  }
  return true
}

export interface PlivoSignatureOptions {
  /** Auth token of the account, or of the subaccount owning the number */
  authToken: string
  /** The `X-Plivo-Signature-V3` header, one signature per active token */
  signature: string | null | undefined
  /** The `X-Plivo-Signature-V3-Nonce` header */
  nonce: string | null | undefined
  /** The address Plivo called, query string included */
  url: string
  /** Method of the request */
  method: string
  /** The fields of the form body of a POST */
  params?: SignedParams
}

/**
 * Checks the V3 signature of a request of Plivo: its answer, hangup and
 * machine detection callbacks
 *
 * @returns Whether Plivo signed the request
 * @see https://www.plivo.com/docs/voice/concepts/signature-validation
 */
export function validatePlivoSignature({
  authToken,
  signature,
  nonce,
  url,
  method,
  params,
}: PlivoSignatureOptions): boolean {
  if (!authToken || !signature || !nonce) return false
  const parsed = new URL(url)
  const base = `${parsed.protocol}//${parsed.host}${parsed.pathname}`
  const post = method.toUpperCase() === 'POST'
  // The fields of a GET are signed with those of its query string
  const query = sortedGroups([
    ...entries(parsed.searchParams),
    ...(post ? [] : entries(params)),
  ])
    .flatMap(([key, values]) => values.map((value) => `${key}=${value}`))
    .join('&')
  const fields = post ? entries(params) : []
  let data = query ? `${base}?${query}` : base
  if (fields.length) {
    data = `${base}?${query}${query ? '.' : ''}`
    data += sortedGroups(fields)
      .map(([key, values]) => values.map((value) => key + value).join(''))
      .join('')
  }
  const expected = createHmac('sha256', authToken)
    .update(`${data}.${nonce}`)
    .digest('base64')
  return signature
    .split(',')
    .some((candidate) => safeEqual(expected, candidate))
}

/** The pairs of fields, values as strings */
function entries(params: SignedParams | undefined): [string, string][] {
  if (!params) return []
  if (params instanceof URLSearchParams) return [...params.entries()]
  return Object.entries(params).flatMap(([key, value]) =>
    Array.isArray(value)
      ? value.map((item): [string, string] => [key, String(item)])
      : [[key, String(value ?? '')]]
  )
}

/** The fields grouped by name, names and values sorted */
function sortedGroups(fields: [string, string][]): [string, string[]][] {
  const groups = new Map<string, string[]>()
  for (const [key, value] of fields) {
    groups.set(key, [...(groups.get(key) ?? []), value])
  }
  return [...groups.keys()].sort().map((key) => [key, groups.get(key)!.sort()])
}

/** The address as given, without its default port and with it */
function urlVariants(url: string): string[] {
  const parsed = new URL(url)
  const secure = /^(https|wss):$/.test(parsed.protocol)
  const port = parsed.port || (secure ? '443' : '80')
  const authority = (withPort: boolean) =>
    `${parsed.protocol}//${parsed.hostname}${withPort ? `:${port}` : ''}`
  const rest = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '')
  return [...new Set([url, authority(false) + rest, authority(true) + rest])]
}

/** Compares two strings in constant time */
function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
