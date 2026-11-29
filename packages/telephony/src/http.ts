/** A request to the API of a provider that did not succeed */
export class TelephonyApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: string
  ) {
    super(message)
    this.name = 'TelephonyApiError'
  }
}

/**
 * Calls the API of a provider, and throws with what it answered when the
 * request fails
 * @param what - What the request does, for the error message
 * @returns The JSON body of the answer, or undefined when there is none
 */
export async function callApi(
  what: string,
  url: string,
  init: RequestInit
): Promise<any> {
  const response = await fetch(url, init)
  const text = await response.text().catch(() => '')
  if (!response.ok) {
    throw new TelephonyApiError(
      `${what} failed: ${response.status} ${text.slice(0, 500)}`.trim(),
      response.status,
      text
    )
  }
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** Encodes fields as a form, for the APIs that read one */
export function formBody(fields: Record<string, unknown>): URLSearchParams {
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) {
      for (const item of value) body.append(key, String(item))
    } else {
      body.append(key, String(value))
    }
  }
  return body
}

/** Waits for a while */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Fails loudly when a credential the action needs is missing */
export function requireOption<T>(
  value: T | undefined | null | '',
  message: string
): T {
  if (value === undefined || value === null || value === '') {
    throw new Error(message)
  }
  return value
}
