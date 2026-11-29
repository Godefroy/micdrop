import type { Logger } from '../Logger'
import type { MicdropAnswerMetadata } from '../types'

/**
 * Reworks the answers of an agent: the text spoken while it is written, and
 * the message recorded once it is complete.
 *
 * Transforms run in the order the agent was given them, each one on what the
 * one before left.
 */
export interface AnswerTransform {
  /**
   * Filters the text sent to the voice while the answer is written.
   *
   * Called once per answer, so the function it returns can keep the state of
   * that answer. It receives each piece of text as it comes and returns what
   * to speak of it, an empty string to keep it silent.
   */
  speech?(): (text: string) => string

  /**
   * Rewrites the complete answer before it goes in the conversation, and can
   * add to the metadata of the message
   */
  message?(
    message: string,
    context?: AnswerTransformContext
  ): {
    message: string
    metadata?: MicdropAnswerMetadata
  }
}

/** What a transform gets to work with, besides the answer */
export interface AnswerTransformContext {
  /** Logger of the agent */
  logger: Logger
}

export interface ExtractOptions {
  /** Called with the parsed value */
  callback?: (value: any) => void
  /** Keeps the parsed value in the metadata of the message, as `extracted` */
  saveInMetadata?: boolean
  /** @deprecated JSON is the only format, this flag changes nothing */
  json?: true
}

/** @deprecated Use `ExtractOptions` */
export type ExtractJsonOptions = ExtractOptions

/**
 * Reads a JSON value the model writes at the end of its answer, from its
 * first `{`, and keeps it out of the voice and of the message.
 *
 * The voice stops at the `{` while the answer is written. The value is cut
 * from the message and parsed once the answer is complete.
 */
export function extractJson(options: ExtractOptions = {}): AnswerTransform {
  return {
    speech() {
      let extracting = false
      return (text) => {
        if (extracting) return ''
        const start = text.indexOf('{')
        if (start === -1) return text
        extracting = true
        return text.slice(0, start).trimEnd()
      }
    },

    message(message, context) {
      const start = message.indexOf('{')
      if (start === -1) return { message }
      const end = message.lastIndexOf('}')
      const extractedText = message
        .slice(start, end === -1 ? undefined : end + 1)
        .trim()

      let metadata: MicdropAnswerMetadata | undefined
      try {
        const value = JSON.parse(extractedText)
        options.callback?.(value)
        if (options.saveInMetadata) metadata = { extracted: value }
      } catch (error) {
        context?.logger.warn('Unreadable JSON at the end of the answer', {
          text: extractedText,
          error,
        })
      }

      // Remove extracted value from message
      return { message: message.slice(0, start).trimEnd(), metadata }
    },
  }
}
