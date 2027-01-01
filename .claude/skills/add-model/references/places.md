# Where a model is registered

Compare with the closest existing provider to catch a place this list lacks:
`git grep -il <provider> -- ':!website/src/content/blog' ':!packages/<provider>' ':!pnpm-lock.yaml'`.
When that finds a new place, add it here.

## A new package

- `packages/<name>/`: `package.json` (keywords, `repository.directory`, `publishConfig`, the
  lowest `@micdrop/server` version that works), `README.md`, `src/`, `tests/`, `tsconfig.json`,
  `tsup.config.ts`. The root build and test commands find it by themselves.
- `README.md`: the table of hosted providers or the one of local models.
- `packages/server/README.md`: the same lists.
- `e2e/`: `package.json`, `tests/<name>/<kind>.test.ts`, `.env.example`. A local model also goes in
  `README.md`, and in `src/local.ts` when it has to be found on the machine.
- `packages/create-micdrop/`: `src/providers.ts`, `src/versions.ts`, `README.md` and the tests, when
  an npm install and at most a key are enough to run it. Then the options table of
  `website/src/content/docs/templates.mdx`.

## The advanced demo

- `examples/advanced/package.json`
- `examples/advanced/server/src/providers/`: `text2Speech.ts`, `speech2Text.ts`, `agents.ts` or
  `realtime.ts`
- `examples/advanced/server/src/failures.ts`, when a failure needs its own advice
- `examples/advanced/.env.example` and `README.md`
- `examples/advanced/server/src/benchmarks/`, when a measure quoted in the docs should be
  reproducible

## The docs, in `website/src/content/docs/`

- The page: `text-to-speech/`, `speech-to-text/`, `agents/` or `realtime/<name>.mdx`, with an
  `order` between its neighbours
- The `index.mdx` of that folder: the list and the comparison table
- `providers/index.mdx`, and `providers/sovereign-voice-ai.mdx` (in French) for a European or local
  model
- A local model: `local-models/index.mdx`, the page of its part (`text-to-speech.mdx`,
  `speech-to-text.mdx`, `agent.mdx`), and `performance.mdx` (stacks, latency, memory)
- The pages of its closest alternatives, when they compare or recommend
- `website/src/pages/llms.txt.ts`
- `website/src/navigation.ts` and the integrations named in `website/src/content/pages/index.mdx`,
  for a provider worth showing there: ask the user

## A new model of a provider Micdrop has

- The package: default model, option types, model list, tests, and the README. Changing a default
  changes the voice, the price or the answers of existing users: propose it, with the version bump
  it deserves.
- `git grep` the previous model id, across packages, `examples/`, `packages/create-micdrop`
  (templates included), `e2e/` and the docs. Leave it where a page tells its history or its price.
- The price, latency and language figures of the provider, on its page and in the comparison tables
