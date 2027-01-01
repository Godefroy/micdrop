---
name: add-model
description: Evaluate a speech to text, text to speech, LLM or realtime model for Micdrop, hosted or local, then integrate it with its package, tests, advanced demo, documentation and Bibop content plan. Use when the user asks whether a new model or provider is worth adding ("tu penses que ça vaut le coup d'intégrer X ?", "X vient de sortir"), asks to add, support or integrate one, or asks to move a provider to its new model version. Takes the model name or its URL as argument.
---

# Add a model

The work runs in steps, and the user decides between them. Start at the step the request names:
a question ("is it worth it?") stops after the verdict, "add X" goes through the evaluation
first, then carries on without waiting when nothing in it argues against the model.

| Step | Ends with |
| --- | --- |
| 1. Research | A verdict, and the user's go for a prototype |
| 2. Prototype | Measures, samples to hear, and the user's go to integrate |
| 3. Integrate | A package with its tests |
| 4. Demo | The model in the advanced demo |
| 5. Document | Its page, and every list and comparison that should name it |
| 6. Verify and ship | A commit, then a publication, each approved by the user |
| 7. Plan content | Items in Bibop |

## 1. Research

Find what the model is from its own sources: model card, repository, API reference, pricing page,
license text. Read the license itself, never a summary of it. Search the repository too
(`git grep -i <name>`): a post, an exploration page or a package may already cover it.

Identify which case it is, since it sets the size of the work:

- **A new model of a provider Micdrop has**: often a model id, its options and its figures in the
  docs. Check whether the API itself changed before writing code.
- **An LLM**: look first at whether `@micdrop/ai-sdk` already runs it, through its AI SDK provider,
  OpenRouter or an OpenAI compatible server (Ollama, llama.cpp). If so, no package: a demo entry and
  docs are enough.
- **A new hosted provider**: a package over its streaming API.
- **A local model**: a package that runs it in the Node process if it can, on a local server if not.

Compare it with what Micdrop already offers for the same part, on what matters in a call:

- **Gap**: what it brings that no current provider does (language, latency, price, quality,
  cloning, EU hosting). Without one, recommend leaving it out.
- **Streaming**: audio or text that arrives while it is generated, and a cancel that stops it.
  A model without a usable cancel cannot be interrupted.
- **Languages**, French included, and a catalog of voices or models an API can list.
- **Cost and terms**: price per minute of call, commercial use, revenue thresholds, redistribution
  of the weights and binaries, where the data is processed.
- **Access**: key, waiting list, gated weights, preview status, announced shutdown.
- **Local models only**: runtime usable from Node (WebAssembly, ONNX, C library, HTTP server),
  platforms with a published binary, download size, memory, telemetry to turn off.

Give the verdict first, then the table against the current providers, the blockers, the
implementation you would choose and its real cost. Label the vendor's figures as such.

## 2. Prototype

Write it in the scratchpad, never in the repository. Skip it for a model id added to an existing
provider: a few real requests in step 6 do the job.

Get approval before any billed call, with the provider, the number of calls and the estimated cost.
When a key, a token or accepted terms are missing, ask for them through a private secret prompt
if there is one, otherwise as a variable the user sets themselves. Never read `.env`, never print
a secret.

Measure on real sentences, in French and English at least, with the same sentences on the closest
current provider. Warm up first, and give medians with the number of runs and the machine.

| Kind | Measure | Have the user judge |
| --- | --- | --- |
| TTS | First audio chunk, silence at its start, generation time per second of speech | Samples next to a current provider: greeting, date and time, amount, question |
| STT | Delay from the end of speech to the final transcript, word errors, numbers and names, silence and noise | Transcripts that differ |
| LLM | First token and first full sentence with reasoning off, tool calls in the right format over several turns, language held, short speakable answers | A conversation |
| Realtime | First audio after the end of a turn, interruption, tools, transcripts of both sides | A call |

For every kind, cancel in the middle of an answer: nothing arrives late and the next request is
complete. For a local model, add the memory, the load time, the longest block of the main thread
and several requests at once.

Report the measures, the samples and what was not tested, then recommend. **Wait for the user's go**:
the voice or the quality of a language is theirs to judge.

When the model is turned down after a real test, propose a page in
`website/src/content/docs/local-models/explorations/` (local models) with the measures and the
reason, and stop there.

## 3. Integrate

Read the nearest package and the guide of its kind before writing, and follow them (`docs/` is
`website/src/content/docs/`):

| Case | Start from |
| --- | --- |
| Hosted TTS | `packages/inworld`, `docs/text-to-speech/custom.mdx` |
| Hosted STT | `packages/deepgram`, `docs/speech-to-text/custom.mdx` |
| Agent | `packages/mistral`, `docs/agents/custom.mdx` |
| Realtime | `packages/grok`, `docs/realtime/index.mdx` |
| Local, WebAssembly or ONNX | `packages/phonon`, `packages/tinyasr`, `packages/kokoro` |
| Local, C library | `packages/neutts` |
| Local, binary or server | `packages/piper`, `packages/qwen-tts` |

- Use what `@micdrop/server` already has: `SentenceTTS`, `SharedInstances`, `ModelWorker`,
  `decodeWav`, `cachedModels`, the voice and model list types. Code that a third package would copy
  goes there.
- Sensible defaults, so that the shortest constructor works. Expose `listVoices()` and
  `listModels()` when the provider has them.
- A cancel stops the work at the source, and a failure emits `Failed` with a message that says what
  to do. A refused key, a missing model, a dropped connection and a crashed worker are all covered.
- A package leaves the reasoning level to the model. Examples turn it off.
- Downloaded weights and binaries are pinned to a version, and binaries checked by their hash.
  Vendor telemetry is off.
- A license limit appears in the package README and on the doc page, next to the installation.
- Unit tests run offline, against a fake server or a fake model. The e2e file is a few lines over
  the shared scenarios (`e2e/README.md`).

`references/places.md` lists every file that registers a package or a model. Go through it now for
the code, and again in step 5 for the docs.

## 4. Demo

Add one entry to the right registry of `examples/advanced/server/src/providers/`. The client fills
its selects from it. Give it its models, voices by language, `requiredEnv` or `isAvailable`, so that
it is greyed out rather than failing when something is missing. Document the variable in
`.env.example` and the setup in the README when it needs more than a key.

Run `pnpm dev:advanced`, check that the catalog lists the model and that the server produces a real
answer with it. Give the user the demo by its Tailscale address, leave it running, and ask for a
call at the microphone: say plainly that you have not made one.

## 5. Document

Follow the website rules of `CLAUDE.md`. Load `bibop-content-rules` when it is available.

- Write the page of the package from the latest page of the same kind: what it is and for whom,
  installation, usage, voices or models, options, latency, limits, license. For a local model, also
  the download, the platforms, the memory, several calls at once and offline use.
- Update the lists, comparisons and recommendations of `references/places.md`. Change the
  recommendation itself when the new model is now the best choice for a case, and correct the
  sentences it makes false on other pages (`git grep` the claim: "the only", "no local voice").
- Only figures you measured or that the vendor publishes, each presented as what it is.
- Blog posts are left to step 7, except a sentence that is now wrong.

## 6. Verify and ship

Run in parallel what does not depend on each other, after one `pnpm build`:

- `pnpm test`, the typecheck of the new package, of `examples/advanced` and of `e2e`, and the
  website typecheck and build.
- `pnpm test:templates` when `create-micdrop` changed.
- `E2E_ENV=none pnpm test:e2e <name>` for a local model. For a hosted one, the e2e run is billed:
  ask first.
- A short script outside the demo that speaks, transcribes or answers once and exits by itself.
- For a local model with native code, a run in Linux containers, x64 and ARM64.

Then report what was checked and what was not, and propose the version bump of every modified
package, `create-micdrop` included. Commit and push only on approval.

For a new package, give the first publication commands of `CLAUDE.md` **before** the push to `main`:
the push puts its doc page online, and the install command fails until npm has the package. When it
depends on a new `@micdrop/server`, that version has to be on npm first, or published in the same
go. After the push, check CI, the versions on npm and the live doc page.

## 7. Plan content

Run it once the integration is on `main`, in the same session when the user asked for it. It needs the
Bibop skills: in a worktree that lacks them, use those of the main checkout by absolute path
(`git worktree list` names it first) from the current directory. Read `bibop-api`, its
`references/backlog-items.md`, then `bibop-plan`, whose steps 3 and 4 judge and record each idea. This run covers the
model and its neighbours only, never every source of `bibop-plan`.

1. **Refreshes first.** List the published posts the integration makes wrong or incomplete:
   rankings of its kind, comparisons, language posts, alternatives, pricing. Look in
   `website/src/content/blog` and in the backlog, and enrich an open item rather than add one.
2. **New posts.** Measure in one call the searches around the name (`<model>`, `<model> vs X`,
   `<model> pricing`, `<model> license`, `X alternative`), its languages and its use cases. Keep a
   subject only when Micdrop answers it better than what ranks, and set the others aside.
3. **Self-sufficient briefs.** The routine that writes has not seen this session: put in `details`
   the measures with their conditions, the license and its limits, the doc page, the sentences to
   correct, and a check that the package is on npm before giving its install command.

End with the items created, their dates, and anything that must happen before the first one, such as
a manual publication.
