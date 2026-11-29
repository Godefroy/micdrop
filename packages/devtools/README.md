# @micdrop/devtools

[Micdrop website](https://micdrop.dev) | [Documentation](https://micdrop.dev/docs/client/devtools)

A panel that shows the turns of a Micdrop call while it runs: when the user spoke, what was transcribed, the tools the agent ran, the answer and the voice, with a latency waterfall for each answer and what it consumed. A call exports as JSON, to attach to a bug report and open again later.

## Installation

```bash
npm install @micdrop/devtools
```

On the server, forward the metrics of each turn so the panel can show where the time went:

```typescript
import { forwardMetrics } from '@micdrop/server'

forwardMetrics(server)
```

## Usage

```typescript
import { Micdrop } from '@micdrop/web'

if (import.meta.env.DEV) {
  const { mountDevtools } = await import('@micdrop/devtools')
  mountDevtools(Micdrop)
}
```

In React:

```tsx
import { MicdropDevtools } from '@micdrop/devtools/react'

<MicdropDevtools client={Micdrop} />
```

The panel lives in a shadow DOM, so the styles of your app and its own stay apart. `@micdrop/devtools/core` holds the data model alone, without DOM, for React Native or a panel of your own.

## Documentation

Read the full [documentation of the devtools](https://micdrop.dev/docs/client/devtools) on the [website](https://micdrop.dev).

## License

MIT

## Author

Originally developed for [Raconte.ai](https://www.raconte.ai), created and open sourced by [Godefroy de Compreignac](https://github.com/Godefroy)
