import type { Readable } from 'stream'

/**
 * Resolves true as soon as the stream holds something to read, false if it ends
 * without ever carrying anything.
 *
 * The chunk read to find out is put back, so the consumer that follows sees the
 * whole stream from its first byte.
 */
export function hasContent(stream: Readable): Promise<boolean> {
  return new Promise((resolve) => {
    const onReadable = () => {
      const chunk = stream.read()
      if (chunk === null) return
      stream.unshift(chunk)
      done(true)
    }
    // A stream destroyed before its end carried nothing either
    const onEnd = () => done(false)
    const done = (result: boolean) => {
      stream.off('readable', onReadable)
      stream.off('end', onEnd)
      stream.off('close', onEnd)
      stream.off('error', onEnd)
      resolve(result)
    }
    stream.on('readable', onReadable)
    stream.on('end', onEnd)
    stream.on('close', onEnd)
    stream.on('error', onEnd)
  })
}

/** Reads a text stream to its end */
export function readText(stream: Readable): Promise<string> {
  return new Promise((resolve) => {
    let text = ''
    stream.on('data', (chunk) => (text += chunk.toString()))
    stream.once('end', () => resolve(text))
    stream.once('error', () => resolve(text))
  })
}

/** Reads a stream to its end, for when nothing else consumes it */
export function drain(stream: Readable): Promise<void> {
  return new Promise((resolve) => {
    stream.on('data', () => {})
    stream.once('end', () => resolve())
    stream.once('error', () => resolve())
    stream.once('close', () => resolve())
  })
}
