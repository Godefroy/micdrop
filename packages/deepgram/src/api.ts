/** Address of the Deepgram API */
export const DEFAULT_API_URL = 'wss://api.deepgram.com'

export type QueryValue =
  string | number | boolean | undefined | null | Array<string | number>

/**
 * Builds a query string, leaving out the values not set and repeating the
 * parameters given a list, as Deepgram reads `keyterm` and `tag`
 */
export function queryString(params: Record<string, QueryValue>): string {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    const values = Array.isArray(value) ? value : [value]
    for (const item of values) query.append(name, String(item))
  }
  return query.toString()
}

export function authHeaders(apiKey: string) {
  return { Authorization: `Token ${apiKey}` }
}

/** The HTTP address of an API given by its WebSocket one */
export function toHttpUrl(url: string): string {
  return url.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/+$/, '')
}

export function requireApiKey(name: string, apiKey: string | undefined) {
  if (!apiKey) {
    throw new Error(
      `${name}: apiKey is required, get one at console.deepgram.com`
    )
  }
}
