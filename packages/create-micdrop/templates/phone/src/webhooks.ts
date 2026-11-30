// What the telephony provider sends the server, and how the server trusts it.
// https://micdrop.dev/docs/transports/telephony#securing-the-webhooks

import { createHmac } from 'node:crypto'
import type { IncomingHttpHeaders } from 'node:http'

export interface WebhookRequest {
  /** The address the provider called, parsed */
  url: URL
  /** The same address, as the provider signed it */
  href: string
  method: string
  headers: IncomingHttpHeaders
  /** The raw body, as the provider signed it */
  body: string
}

export interface WebhookAnswer {
  contentType: string
  body: string
}

/** A route of the provider: answers with a document, or with nothing */
export type Webhook = (request: WebhookRequest) => Promise<WebhookAnswer | void>

/** A call the server places, with `POST /call` */
export interface OutboundCall {
  /** Number to call, in E.164 format */
  to: string
  /** Number of your account that calls */
  from: string
  /** Public host of this server */
  host: string
}

/**
 * Checks that each webhook comes from the provider, by its signature. On by
 * default, VERIFY_SIGNATURES=false turns it off while you try things out.
 */
export const verifySignatures = process.env.VERIFY_SIGNATURES !== 'false'

/** Reads a header of the request */
export function header(
  headers: IncomingHttpHeaders,
  name: string
): string | undefined {
  const value = headers[name.toLowerCase()]
  return Array.isArray(value) ? value[0] : value
}

/**
 * Reads a variable the signature checks need, and says how to set it when it
 * is missing
 */
export function signingSecret(name: string, why: string): string {
  const value = process.env[name]
  if (verifySignatures && !value) {
    throw new Error(
      `${name} is missing: ${why}. Set it in .env, or set VERIFY_SIGNATURES=false to try the server without checking the signatures.`
    )
  }
  return value ?? ''
}

/**
 * The path the provider opens the stream of each call at. With signatures
 * checked, it ends with a secret derived from a secret of the account, which
 * only the signed webhooks reveal, so nobody else can open a call. Every
 * instance of the server derives the same one.
 */
export function securePath(path: string, secret: string): string {
  if (!verifySignatures || !secret) return path
  const token = createHmac('sha256', secret)
    .update(`micdrop-stream:${path}`)
    .digest('hex')
    .slice(0, 32)
  return `${path}/${token}`
}

/** An XML answer */
export function xml(body: string): WebhookAnswer {
  return { contentType: 'text/xml', body }
}

/** A JSON answer */
export function json(value: unknown): WebhookAnswer {
  return { contentType: 'application/json', body: JSON.stringify(value) }
}
