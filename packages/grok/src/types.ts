/**
 * Voices shared by Grok Voice and the Grok text to speech. Any other string is
 * the id of a custom voice.
 *
 * @see https://docs.x.ai/developers/model-capabilities/audio/text-to-speech
 */
export type GrokVoiceName =
  | 'eve'
  | 'ara'
  | 'leo'
  | 'rex'
  | 'sal'
  | 'atlas'
  | 'naksh'
  | 'carina'
  | 'zagan'
  | 'helix'
  | 'orion'
  | 'luna'
  | 'iris'
  | 'altair'
  | 'zenith'
  | 'perseus'
  | 'helios'
  | 'lux'
  | 'kepler'
  | 'rigel'
  | 'cosmo'
  | 'celeste'
  | 'ursa'
  | 'sirius'
  | 'lumen'
  | 'castor'
  | (string & {})

/**
 * A tool the Grok Voice API runs itself, during the answer.
 *
 * @see https://docs.x.ai/developers/model-capabilities/audio/speech-to-speech
 */
export type GrokServerTool =
  | {
      type: 'web_search'
      /** Only these domains, 5 at most, without `excluded_domains` */
      allowed_domains?: string[]
      /** Never these domains, 5 at most, without `allowed_domains` */
      excluded_domains?: string[]
      location?: {
        country?: string
        city?: string
        region?: string
        timezone?: string
      }
      enable_image_understanding?: boolean
    }
  | {
      type: 'x_search'
      /** Only posts of these handles, 20 at most */
      allowed_x_handles?: string[]
      /** Never posts of these handles, 20 at most */
      excluded_x_handles?: string[]
      /** First day of the posts, as `YYYY-MM-DD` */
      from_date?: string
      /** Last day of the posts, as `YYYY-MM-DD` */
      to_date?: string
    }
  | {
      type: 'file_search'
      /** Ids of the collections to search */
      vector_store_ids: string[]
      max_num_results?: number
    }
  | {
      type: 'mcp'
      server_url: string
      server_label?: string
      allowed_tools?: string[]
      authorization?: string
      headers?: Record<string, string>
    }
