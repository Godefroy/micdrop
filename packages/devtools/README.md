<div align="center">

# 🖐️🎤 @micdrop/devtools

**See every turn of a call while it runs**

[![npm version](https://img.shields.io/npm/v/@micdrop/devtools?color=blue)](https://www.npmjs.com/package/@micdrop/devtools)
[![npm downloads](https://img.shields.io/npm/dm/@micdrop/devtools)](https://www.npmjs.com/package/@micdrop/devtools)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](https://github.com/Godefroy/micdrop/blob/main/LICENSE)

[Documentation](https://micdrop.dev/docs/client/devtools) · [GitHub](https://github.com/Godefroy/micdrop/tree/main/packages/devtools) · [Website](https://micdrop.dev)

</div>

![The Micdrop devtools panel, with the timeline of a call](https://raw.githubusercontent.com/Godefroy/micdrop/main/website/src/content/docs/client/devtools.jpg)

A panel in your page that shows when the user spoke, what was transcribed, the tools the agent ran, the answer and the voice, with a latency waterfall for each answer and what it consumed. A call exports as JSON, to attach to a bug report and open again later.

## Installation

```bash
npm install @micdrop/devtools
```

On the server, forward the metrics of each turn so the panel can show where the time went:

```typescript
import { forwardMetrics } from '@micdrop/server'

forwardMetrics(server)
```

## Quick start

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
import { Micdrop } from '@micdrop/web'

export function App() {
  return <MicdropDevtools client={Micdrop} />
}
```

The panel lives in a shadow DOM, so the styles of your app and its own stay apart. `@micdrop/devtools/core` holds the data model alone, without DOM, for React Native or a panel of your own.

## About Micdrop

[Micdrop](https://micdrop.dev) is an open source TypeScript SDK for real-time voice conversations with AI, in the browser, in React Native and on the phone, running on your own Node server.

- [Getting started](https://micdrop.dev/docs/getting-started), a first call in a few minutes
- [Examples and demos](https://micdrop.dev/docs/examples), from 150 lines to a talking planet
- [All the packages](https://github.com/Godefroy/micdrop#-packages)
- [Issues](https://github.com/Godefroy/micdrop/issues) and pull requests are welcome

## License

MIT

Created by [Godefroy de Compreignac](https://github.com/Godefroy), first for [Raconte](https://www.raconte.ai).
