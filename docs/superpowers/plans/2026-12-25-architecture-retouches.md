# Plan: three retouches of the architecture

**Spec:** `docs/superpowers/specs/2026-12-25-portable-pocket-design.md` (Part A: D1, D2, D3)

**Goal:** one preparation of the order, one way to the model, settings normalized once. Nothing
changes for the owner.

**Branch:** `feat/architecture-retouches`, from `main`.

## Global Constraints

- For HTTP/WS changes, start in `packages/shared`; for the rest, the daemon alone changes here.
- Strict TypeScript, two spaces, double quotes, semicolons. Comments and tests in English.
- No new dependency. `packages/daemon` keeps `@thinnytt/shared` as its only one.
- Every task leaves the three suites green on macOS: `bun run typecheck`, then
  `bun --cwd packages/shared --timeout 20000 tests`, `bun run test:daemon all`,
  `bun --cwd packages/ui --timeout 20000 tests`. On a loaded machine run the daemon suite in
  slices and keep every run under `caffeinate -i`.
- Give a test file to `bun test` by path (`./packages/daemon/tests/<file>.test.ts`), never by a
  bare pattern from the root.
- Hooks of this repository: a "Fact-Forcing Gate" denies the first edit or creation of each file
  (state the facts it asks for in your text, then retry the identical call); a "Mimosa" hook
  refuses heredocs and shell redirections into source files, credential literals in tests, SQL
  built with template strings (bind parameters), and edits whose hunk contains a spawn or a
  request to a model (keep hunks away from those lines). A read-only command that uses `sed` on
  a source is refused too: read with the Read tool.
- Never dispatch subagents. Never commit on `main`. Commit on the branch with a message in the
  style of the repository (lowercase prefix, short French summary).

## Context the implementer needs

- The walk of 2026-12-25 measured: `orchestrator.ts` 4,689 lines with `sendMessageToSession`
  from line 2629 to 3308; `previewOrder` at 1534 to 1606; `prepareOrder` at 2499; the module of
  the assistant, 5,442 lines, with `runAnthropicToolLoop` at 4896, `staticEndpointForProvider`
  at 5021 to 5041, `askModel` at 5330, `runByokToolLoop` at 4090, `runOpenAiToolLoop` at 5141;
  provider endpoints in `llm-providers.ts:26-112`; `db.ts` `getSettings` 3783 to 3838 and
  `updateSettings` 3840 to 3933; the route checks a setting at `server.ts:2609-2654`.
- "The module of the assistant" below is the file of `packages/daemon/src/` that exports
  `askModel` (find it with `git grep -l "askModel" packages/daemon/src`). Its file name is a
  legacy name that the project keeps out of its documents: never write it in a document, a test
  asserts it (a test of `packages/shared` refuses the old name of the assistant in every file).
- Line numbers move once a task before yours lands: search by name, not by line.
- Tests use `tests/support/quietServer.ts` (`startQuietServer`, a `QuietAdapter` that records
  what it receives) and `tests/support/brief.ts`.

## Task 1: one preparation of the order (D1)

**Files:** `packages/daemon/src/orchestrator.ts`;
`packages/daemon/tests/order-preparation.test.ts` (new, or a nearby file of orders extended).

**Must:**
- One private step (a method or a function of the module) gathers everything `buildOrder` takes
  for a session and an order: settings, subagent, specialist, tagged order, skills, `attached`,
  project notes, the scheduled context, and resolves `taskRecap` once. `previewOrder`,
  `prepareOrder` and `sendMessageToSession` call it; none of the three gathers the inputs again.
- The two hand-written sequences disappear from `previewOrder` and from the start of the turn.
- The rule of `taskRecap` is written once: the preview of a scheduled order and the order a
  scheduled run sends agree.
- No change to `buildOrder` (`order-brief.ts`), which stays pure.

**Tests (write first, red then green):**
- With a recording adapter: the prompt the adapter receives for an order equals the brief
  `previewOrder` returns for the same session and the same text (compare the text sent, not the
  whole record).
- The same for an order of a scheduled task: `taskRecap` is on in both.
- The same for an order with skills and project notes: both carry them.
- An order without a scheduled context: `taskRecap` off in both.

**Done when:** the four tests pass, `git grep -c "buildOrder(" packages/daemon/src/orchestrator.ts`
answers 1 (one call site in the orchestrator), the three suites are green.

## Task 2: one way to the model (D2)

**Files:** the module of the assistant, `packages/daemon/src/llm-client.ts`,
`packages/daemon/src/llm-providers.ts` (read, change only if a table must move there);
tests beside the loops of the assistant (find them with
`git grep -l "askModel\|runAnthropicToolLoop" packages/daemon/tests`).

**Must:**
- The module of the assistant makes no request of its own to a provider: `git grep -c
  "api.anthropic.com" packages/daemon/src` answers 0 there, and `staticEndpointForProvider` is
  gone. The endpoints of the providers live in `llm-providers.ts` alone.
- `askModel` goes through `llm-client.ts` and returns a result that tells a refusal, an empty
  answer and a provider that cannot be reached apart (a discriminated union or a typed error;
  the callers that only need the text keep a one-line way to get it or `null`). No `catch`
  returns `null` for every failure.
- The Anthropic tool loop of the assistant runs on the client (the generic loop already used by
  `runByokToolLoop`, or a method of the client), not on a raw `fetch`.
- The prompts, the tools and the answers stay as they are: the existing tests of the assistant
  pass unchanged in what they assert.

**Tests:**
- A provider that answers an error: `askModel` returns the failure with its kind; a provider
  that answers an empty content: the empty answer; a provider that cannot be reached: the
  network failure. Three tests, one per kind.
- One test of the tool loop through the client: two rounds with a fake `fetch` (a tool call,
  then the final text), the same as the loop asserted before.
- A test that reads the sources: the module of the assistant holds no URL of a provider and no
  `staticEndpointForProvider`.

**Done when:** the counts answer 0, the tests pass, the three suites are green.

## Task 3: settings normalized once (D3)

**Files:** `packages/shared/src/index.ts` (or a new `settings.ts` of the package, re-exported by
the barrel); `packages/daemon/src/db.ts`; `packages/daemon/src/server.ts`;
`packages/shared/tests/settings-normalize.test.ts` (new); `packages/daemon/tests/settings.test.ts`
(or the nearby file of settings extended).

**Must:**
- `normalizeSettings(raw: unknown): ThinnySettings` in `packages/shared`: pure, the defaults and
  the coercions of every setting written once (booleans, numbers with their bounds, enums, the
  strings kept or reset to their default). A setting absent from `raw` takes its default.
- `db.getSettings` builds the settings through it (the list of 57 lines goes);
  `db.updateSettings` merges the patch into the current settings through it (the list of 94 lines
  goes); the route `PATCH /api/settings` validates through it and answers 400 with the name of the
  first setting it refuses (an unknown key, a value of the wrong kind). The check written in the
  route for one setting (`subagentContextMode`) is removed: the function holds it.
- Every setting of today keeps its default and its stored form. No setting is added here.
- The settings the other parts of the program will add (TLS, push) go through this function
  alone: that is the proof of the task.

**Tests:**
- `normalizeSettings({})` equals the defaults; a wrong type falls back to the default; a number
  out of its bounds is clamped (or refused, as the function decides: say which in its comment);
  an unknown key is dropped.
- Read: a row that holds a value of the wrong shape answers the default through `getSettings`.
- Write then read: a patch through `updateSettings` then `getSettings` answers the same settings
  as `normalizeSettings` applied to the merge.
- Route: a patch with an unknown key answers 400; a patch with a wrong type answers 400 with the
  name; a valid patch answers as before.

**Done when:** `git grep -n "subagentContextMode" packages/daemon/src/db.ts` finds the key once
at most, the tests pass, the three suites are green.
