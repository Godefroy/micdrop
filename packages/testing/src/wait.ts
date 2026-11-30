/** Lets the event loop run for a while */
export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Waits for a condition, so a test does not depend on fixed delays
 * @param check - The condition, checked every few ms
 * @param label - What is awaited, for the error
 * @param timeout - How long to wait before throwing, in ms
 */
export async function waitFor(
  check: () => boolean,
  label: string,
  timeout = 5000
): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeout) {
      throw new Error(`Timed out after ${timeout} ms waiting for ${label}`)
    }
    await sleep(5)
  }
}
