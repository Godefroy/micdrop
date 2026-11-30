# @micdrop/speechmatics

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/speech-to-text/speechmatics)

Speechmatics real-time speech to text for [@micdrop/server](https://micdrop.dev/docs/server).

## Installation

```bash
npm install @micdrop/speechmatics
```

## Usage

```typescript
import { SpeechmaticsSTT } from '@micdrop/speechmatics'
import { MicdropServer } from '@micdrop/server'

const stt = new SpeechmaticsSTT({
  apiKey: process.env.SPEECHMATICS_API_KEY || '',
  language: 'fr', // Default: 'en'
  region: 'eu', // Default: 'eu', or 'us', 'au', 'global'
  model: 'enhanced', // Default: 'enhanced', or 'standard', 'melia-1', 'oak-1'
})

new MicdropServer(socket, {
  stt,
  // ... other options
})
```

Each utterance ends with `ForceEndOfUtterance`, so its transcript comes as soon
as the Micdrop turn closes, without waiting for a silence on the Speechmatics
side.

## Options

| Option                 | Type                                           | Default      | Description                                                 |
| ---------------------- | ---------------------------------------------- | ------------ | ----------------------------------------------------------- |
| `apiKey`               | `string`                                       | Required     | Your Speechmatics API key                                   |
| `region`               | `'eu' \| 'us' \| 'au' \| 'global'`             | `'eu'`       | Region of the endpoint                                      |
| `url`                  | `string`                                       | Optional     | Address of a container hosted on your own servers           |
| `language`             | `string`                                       | `'en'`       | Language of the speech, `multi` for Melia and Oak           |
| `model`                | `string`                                       | `'enhanced'` | `standard`, `enhanced`, `melia-1` or `oak-1`                |
| `maxDelay`             | `number`                                       | `0.7`        | Longest delay before a word is final, in seconds            |
| `settings`             | `DeepPartial<SpeechmaticsTranscriptionConfig>` | Optional     | Any other field of `transcription_config`, such as `domain` |
| `connectionTimeout`    | `number`                                       | `5000`       | Time to open the session, in milliseconds                   |
| `transcriptionTimeout` | `number`                                       | `4000`       | Time an utterance waits for its transcript once it ended    |
| `retryDelay`           | `number`                                       | `1000`       | Delay between two connection attempts, in milliseconds      |
| `maxRetry`             | `number`                                       | `3`          | Failed attempts in a row before `Failed`                    |

See the [documentation](https://micdrop.dev/docs/speech-to-text/speechmatics) for more.
