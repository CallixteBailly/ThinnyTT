# Voice shortcuts, handover guard and screen response Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A short spoken order runs with no model call, a Computer Use run stops when the owner takes the keyboard or the mouse back, and the assistant is told when an input changed nothing on screen.

**Architecture:** The phrase table and its matcher live in the shared package (pure functions). The daemon maps a match onto the existing Computer Use actions and hooks it at the top of `AssistantService.handleMessage`, after the guard against the echo of its own replies. The native helper gains two read-only commands (`activity`, `screen-signature`) and a pointer check while it types; `ComputerUseService` reads them before each step of a batch and around each action that should change the screen.

**Tech Stack:** Bun 1.3.14, strict TypeScript, React (settings and feed), Objective-C helper compiled by `scripts/build-app.sh`, ScreenCaptureKit (weakly linked, minimum macOS 13.0 kept), `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-23-voice-shortcuts-and-handover-design.md`

## Global Constraints

- The work happens in an export of the tree with no `.git`: nobody commits, stashes, checks out or resets. A task ends with its report.
- Code, comments and tests in English. Strings of the interface in French and in English, straight apostrophes. No em dash (U+2014), no curly apostrophe (U+2019) in any string of the interface, no emoji anywhere.
- Strict TypeScript, two spaces, double quotes, semicolons. Tests with `bun:test` under the `tests/` of each workspace.
- Minimum macOS 13.0. `captureImageInRect:` is called under `@available(macOS 15.2, *)` only. ScreenCaptureKit is linked weakly.
- A shortcut matches an order whose source is `voice` only, and only when the whole normalized order is the phrase.
- Exact values: pointer tolerance 10 points; margin after an input of the agent 150 ms; miniature 64 by 36 cells; a cell changed beyond 8 (of 255); settle 250 ms, second look 450 ms later; scroll dy -8 (default), -3 (a little), -30 (a lot), positive upwards; "encore" window 15 s.
- A check that cannot run (no permission, no ScreenCaptureKit, a failed capture) never stops a run: its flag stays absent.
- Owner rules: a hard prohibition refuses a shortcut; a rule that asks before acting does not, the order of the owner is the agreement.
- Rules of the interface of the owner: neutral borders, no gradient, no glassmorphism, no emoji, no icon library Lucide, transitions of 200 ms at most, a button visible at rest, no lift on hover, spacing on the scale of the tokens.
- Implementers dispatch no subagents.

---

### Task 1: Shared contract

**Files:**
- Create: `packages/shared/src/local-commands.ts`
- Modify: `packages/shared/src/index.ts` (the `Settings` type near line 1178, its defaults near line 2293, the Computer Use types near lines 1414 to 1498, one export line near line 74)
- Test: `packages/shared/tests/local-commands.test.ts`, `packages/shared/tests/protocol.test.ts` (one assertion on the new default)

**Interfaces:**
- Consumes: nothing from another task.
- Produces (later tasks rely on these exact names):

```ts
// packages/shared/src/local-commands.ts, re-exported by index.ts through `export * from "./local-commands";`
export type LocalCommandKind =
  | "scroll_down" | "scroll_up" | "scroll_more" | "scroll_top" | "scroll_bottom"
  | "next_tab" | "previous_tab" | "new_tab" | "reopen_tab" | "tab_number" | "last_tab"
  | "back" | "forward" | "address_bar" | "find_in_page" | "reload"
  | "zoom_in" | "zoom_out" | "zoom_reset"
  | "open_app" | "switch_app"
  | "copy" | "paste" | "select_all" | "save"
  | "enter" | "escape" | "arrow" | "page_down" | "page_up"
  | "click" | "double_click" | "right_click" | "stop";
export type LocalScrollAmount = "default" | "little" | "lot";
export interface LocalCommandMatch {
  kind: LocalCommandKind;
  /** The app an open_app order names, as the helper resolves it ("Chrome", "Safari"). */
  app?: string;
  /** The tab an order names, 1 to 9. */
  number?: number;
  direction?: "up" | "down" | "left" | "right";
  amount?: LocalScrollAmount;
}
export interface LocalCommandPhrase {
  kind: LocalCommandKind;
  /** One example by language, as the settings page shows it. */
  fr: string;
  en: string;
}
/** The phrases of the settings page, in rows: one id by row of the table of the spec (D5). */
export const LOCAL_COMMAND_GROUPS: ReadonlyArray<{ id: string; phrases: ReadonlyArray<LocalCommandPhrase> }>;
export function normalizeSpokenOrder(text: string): string;
/** The shortcut an order is, or null when the order is not one. */
export function matchLocalCommand(text: string): LocalCommandMatch | null;
```

```ts
// packages/shared/src/index.ts
export type ComputerUseStopReason = "owner" | "no_change" | "cancelled";
// ComputerUseActionResult gains:
stopped?: ComputerUseStopReason | null;
visibleChange?: boolean;
// ComputerUseBatchResult and ComputerUseStepEvent gain:
stopped?: ComputerUseStopReason | null;
// Settings gains (type and defaults):
voiceLocalCommands: boolean;   // default true
```

- [ ] **Step 1: Write the failing test** `packages/shared/tests/local-commands.test.ts`. It covers, by behaviour:
  - `normalizeSpokenOrder`: "Peux-tu descendre un peu, s'il te plaît ?" gives "descendre un peu"; "S'il te plaît, ouvre l'onglet suivant." gives "ouvre l onglet suivant"; "  Onglet   SUIVANT ! " gives "onglet suivant"; "Could you scroll down, please?" gives "scroll down"; "Échappe." gives "echappe".
  - Every kind of `LocalCommandKind` is matched by at least one French and one English order (the table of D5), including forms after "peux tu" (the infinitive: "peux tu ouvrir chrome", "peux tu copier", "peux tu enregistrer").
  - Amounts: "descends" gives `amount: "default"`, "descends un peu" and "scroll down a bit" give `"little"`, "descends beaucoup" and "scroll down a lot" give `"lot"`.
  - Numbers: "onglet trois", "troisième onglet", "onglet 3", "tab three", "third tab", "tab 3" give `number: 3` and `kind: "tab_number"`.
  - Apps: "ouvre chrome" gives `app: "Chrome"`; "lance safari", "open terminal", "ouvre vscode" (gives "Visual Studio Code"), "ouvre thinnytt" (gives "ThinnyTT"), "ouvre les fichiers" (gives "Finder").
  - These orders give null: "ouvre le rapport", "annule", "valide", "suivant", "next", "descends le fichier", "ouvre une application au hasard", "ferme l onglet", "annule la saisie", "ca descend vite", "" (empty), "ouvre " + an app outside the list.
  - `LOCAL_COMMAND_GROUPS`: their ids are exactly `scroll`, `tabs`, `navigation`, `zoom`, `apps`, `text`, `keys`, `pointer`; every kind but `scroll_more` and `stop` appears in exactly one group; every phrase of the table matches its own kind through `matchLocalCommand` (a French example and its English example both).
- [ ] **Step 2: Run it to see it fail**: `cd <export>/packages/shared && bun test --timeout 20000 ./tests/local-commands.test.ts`. Expected: a failed import.
- [ ] **Step 3: Write the module.** Rules of the matcher: one table of rows `{ pattern, build }` where `pattern` is a `RegExp` anchored over the normalized order (`^...$`) and `build(match)` returns the `LocalCommandMatch`; verbs are accepted in their imperative and infinitive forms; a leading optional article ("l ", "le ", "la ", "les ", "the ") is allowed before "onglet"/"tab"; number words in French (un to neuf) and in English (one to nine) and the digits; the app list is `VOICE_APPS`, a frozen record of canonical name and aliases (Chrome: chrome; Safari: safari; Firefox: firefox; Arc: arc; Terminal: terminal; Notes: notes; Calendar: calendar, agenda; Finder: finder, fichiers, files; Messages: messages; Mail: mail, courrier; Music: music, musique; Maps: maps, plans; Photos: photos; Calculator: calculator, calculatrice; Visual Studio Code: vscode, vs code, code; Codex: codex; ZCode: zcode; ThinnyTT: thinnytt, thinny). `scroll_more` matches "encore", "un peu plus", "a little more", "a bit more"; `stop` matches "stop", "stoppe", "stoppe toi", "arrete", "arrete toi", "arrete tout", "halt", "stop it", "stop everything".
- [ ] **Step 4: Add the shapes** in `index.ts` (the type, the three optional fields, `voiceLocalCommands: boolean` in `Settings`, `voiceLocalCommands: true` in the defaults, `export * from "./local-commands";` beside the other re-exports) and one assertion in `protocol.test.ts` that the defaults hold `voiceLocalCommands: true`.
- [ ] **Step 5: Run the tests**: the two files pass; `bun run --cwd packages/shared typecheck` is clean.

### Task 2: Native helper

**Files:**
- Create: `macos/ThinnyCUA/ScreenSignature.h`
- Modify: `macos/ThinnyCUA/main.m` (the `type` command near line 957; two new commands before the line that checks Accessibility, near line 899)
- Modify: `scripts/build-app.sh` (the compile of the helper, lines 45 to 52)
- Test: `tests/native-cua.test.ts`

**Interfaces:**
- Consumes: nothing from another task.
- Produces: the JSON of two commands of `thinny-cua`, read by Task 3.

```json
{"ok":true,"pointer":{"x":812.5,"y":433.0},"sinceKeyDown":1.25,"sinceLeftMouseDown":9.5,"sinceRightMouseDown":44.0,"sinceScrollWheel":3.5}
```
`activity`: the pointer in global coordinates (origin at the top left, the coordinates `click` takes) through `CGEventGetLocation(CGEventCreate(NULL))`; each `since*` is `CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, type)` for key down, left mouse down, right mouse down and scroll wheel. No permission is asked.

```json
{"ok":true,"columns":64,"rows":36,"cells":"<base64 of 2304 bytes>"}
```
`screen-signature`: the miniature of the main display by `+[SCScreenshotManager captureImageInRect:completionHandler:]` (waited on a semaphore, 3 s at most), every byte the mean luminance of a cell. Without Screen Recording, before macOS 15.2, or on a failure: `{"ok":false,"error":"..."}` and exit 1.

```c
// macos/ThinnyCUA/ScreenSignature.h
#import <CoreGraphics/CoreGraphics.h>
static const NSInteger THINNY_GRID_COLUMNS = 64;
static const NSInteger THINNY_GRID_ROWS = 36;
/// Mean luminance (0 to 255) of each cell of `image` drawn into the grid. `out` holds
/// columns * rows bytes. False when the image or its context is missing.
static BOOL ThinnyGridFromImage(CGImageRef image, UInt8 *out);
/// True when `point` is further than `tolerance` points from `origin`.
static BOOL ThinnyPointerLeft(CGPoint origin, CGPoint point, CGFloat tolerance);
/// The pointer in global coordinates (origin at the top left), or CGPointZero.
static CGPoint ThinnyPointerLocation(void);
```

In `type`: before the first character the pointer is read; after each character it is read again; moved by more than 10 points, typing stops and the answer is
`{"ok":false,"error":"Typing stopped: the pointer moved","interrupted":true,"typed":<characters typed>,"length":<total>}` with exit 1.

- [ ] **Step 1: Write the failing test** `tests/native-cua.test.ts`, on the pattern of `tests/native-palette.test.ts` (skip when `clang --version` fails). It compiles `macos/ThinnyCUA/main.m` with the flags of the build (`-fobjc-arc -O2 -Wall -Wno-unused-parameter -mmacosx-version-min=13.0 -framework Cocoa -framework ApplicationServices -framework CoreGraphics -framework Carbon -weak_framework ScreenCaptureKit`) into a temporary folder, and runs a binary through `spawnSync` with a fixed argument array and an explicit `env: { HOME: workDir, CFFIXED_USER_HOME: workDir }`. It asserts:
  - `activity` answers `ok: true`, two finite numbers under `pointer`, four finite numbers `since*`.
  - `screen-signature`: when `ok` is true, `columns` 64, `rows` 36 and `cells` decodes from base64 to 2304 bytes, each at most 255; when `ok` is false, `error` is a non-empty string (the shell that runs the test may lack Screen Recording).
  - A second probe, compiled from a source written by the test that includes `ScreenSignature.h`: a 64 by 36 image, black on the left half and white on the right, gives a grid whose left cells are below 32 and right cells above 223; `ThinnyPointerLeft` is false at 10 points exactly and true at 11; `ThinnyGridFromImage(NULL, out)` is false.
  - The command `type` is never run by the test (it would type on the screen of the owner).
- [ ] **Step 2: Run it to see it fail**: from `<export>`, `cd tests && bun test --timeout 20000 native-cua.test.ts`. Expected: the two commands answer "Unknown command".
- [ ] **Step 3: Write the header, the two commands and the pointer check while typing.**
- [ ] **Step 4: Link the framework**: add `-weak_framework ScreenCaptureKit` to the compile of the helper in `scripts/build-app.sh`, with a comment of one line that says why (the minimum stays macOS 13.0).
- [ ] **Step 5: Run the test** (it passes).

### Task 3: Daemon service

**Files:**
- Create: `packages/daemon/src/computer-use-guard.ts`
- Modify: `packages/daemon/src/computer-use.ts` (`ALLOWED_SUBCOMMANDS` near line 66, the constructor near line 246, `executeAction` near line 370, `executeBatch` near line 623)
- Modify: `packages/daemon/src/orchestrator.ts` (`recordComputerUseStep`, lines 605 to 647)
- Modify: `packages/daemon/src/server.ts` (a route beside `/api/computer-use/steps`, near line 2304)
- Test: `packages/daemon/tests/computer-use-guard.test.ts`, `packages/daemon/tests/computer-use-run.test.ts`

**Interfaces:**
- Consumes: Task 1 (the three optional fields); Task 2 (the JSON of `activity` and `screen-signature`, the error `interrupted: true` of `type`).
- Produces (Task 4 relies on `cancelRun`, `isRunning`, `pointerLocation`, `executeAction`):

```ts
// packages/daemon/src/computer-use-guard.ts
export interface ActivityProbe {
  pointer: { x: number; y: number };
  /** Seconds since the last event of that kind, null when the system says nothing. */
  sinceKeyDown: number | null;
  sinceLeftMouseDown: number | null;
  sinceRightMouseDown: number | null;
  sinceScrollWheel: number | null;
}
/** The JSON of `activity`, or null when the pointer is missing or not two finite numbers. */
export function parseActivity(raw: Record<string, unknown>): ActivityProbe | null;
/** The bytes of `cells`, or null when the base64 is not columns * rows bytes. */
export function decodeScreenSignature(raw: Record<string, unknown>): Uint8Array | null;
export const SCREEN_COLUMNS = 64;
export const SCREEN_ROWS = 36;
export const SCREEN_CELL_DELTA = 8;
/** How many cells moved by more than SCREEN_CELL_DELTA. */
export function changedCells(before: Uint8Array, after: Uint8Array): number;
export const POINTER_TOLERANCE = 10;
export const INPUT_MARGIN_MS = 150;
export type InputKind = "key" | "leftClick" | "rightClick" | "scroll";
export type HandoverKind = "keyboard" | "mouse" | "pointer";
export class TakeoverWatch {
  constructor(options?: { now?: () => number });
  /** The first reading, taken before the first step. */
  start(probe: ActivityProbe): void;
  /** The agent made an input of that kind; `at` is when its action ended. */
  agentInput(kind: InputKind, at: number): void;
  /** The agent put the pointer there. */
  agentPointer(x: number, y: number): void;
  /** What the owner took since the last input of the agent, or null. */
  check(probe: ActivityProbe): HandoverKind | null;
}
/** The kind of input an action is, or null when it makes none. */
export function inputKindOf(req: ComputerUseActionRequest): InputKind | null;
/** Whether the action should change the screen (D10). */
export function shouldLookAtScreen(req: ComputerUseActionRequest): boolean;
/** Whether a run of several steps stops when the action changed nothing (D10). */
export function stopsWhenNothingChanged(req: ComputerUseActionRequest): boolean;
```

```ts
// ComputerUseService
constructor(options: { ...the two options of today..., sleep?: (ms: number) => Promise<void>; now?: () => number });
/** Asks every batch in progress to stop; true when one was running. */
public cancelRun(): boolean;
public isRunning(): boolean;
/** The pointer in global coordinates, or null when the helper answers nothing. */
public async pointerLocation(): Promise<{ x: number; y: number } | null>;
```

`executeAction` looks at the screen around an action of `shouldLookAtScreen`: the signature before the call of the helper, then `sleep(250)`, then the signature; no cell changed, `sleep(450)` and a third signature. Still none: `data.visibleChange` is `false` and `data.note` is `"The screen did not change after this action."`; the result carries `visibleChange`. A failed capture leaves the flag absent. An error `interrupted: true` of `type` gives a result with `stopped: "owner"` and the error `"Typing stopped after N characters: the owner moved the pointer. Look at the screen again before going on."`.

`executeBatch`: creates a `TakeoverWatch`, reads `activity` before the first step and before each step; a handover stops the run before the step (`stopped: "owner"`); the cancelled flag stops it the same way (`stopped: "cancelled"`); after a step that went through, the watch is told the input of the agent (`inputKindOf`, the pointer when the action placed it: `click`, `move`, `scroll` with x and y, `click_element` through `data.x` and `data.y`). A step that carries `visibleChange: false` and `stopsWhenNothingChanged` stops the run (`stopped: "no_change"`). A stopped run has one more result, that of the step that did not run: `{ ok: false, action, error, stopped, durationMs: 0 }`, and a step event `status: "error"` with the same text and `stopped`. The batch result carries `stopped`. The waits between two steps end at once when the run is cancelled.

The texts for the model (English, in `error`):
- owner, keyboard: `Stopped before step 2/5 (Touche cmd+t): the owner typed on the keyboard. Look at the screen again before going on.`
- owner, mouse: `... the owner used the mouse or the trackpad. ...`
- owner, pointer: `... the owner moved the pointer. ...`
- no change: `Stopped at step 2/5 (Clic "Envoyer"): nothing changed on screen. Look at the screen again (computer_screenshot or computer_read_ui) before going on.`
- cancelled: `Stopped before step 2/5 (Touche cmd+t): the owner asked to stop.`

The texts of the feed and of the Slime (French, unaccented, like the labels of the file): `Arrete : tu as repris la main (clavier)`, `Arrete : tu as repris la main (souris)`, `Arrete : tu as repris la main (pointeur)`, `Arrete : rien n a change a l ecran`, `Arrete : sur ta demande`. In `recordComputerUseStep`, a step with `stopped` shows its text as the subtitle, without the prefix `Erreur :`.

Route: `POST /api/computer-use/cancel` answers `{ cancelled: <boolean> }`.

- [ ] **Step 1: Write the failing tests.** `computer-use-guard.test.ts` (pure, with a fake clock): `parseActivity` and `decodeScreenSignature` accept a well formed answer and refuse a missing, non finite or wrongly sized one; `changedCells` counts a cell moved by 9 and not one moved by 8; `TakeoverWatch`: a key pressed 500 ms after the start gives `keyboard`; the agent typing at t then a probe at t + 300 gives null; a key of the owner 400 ms after a key of the agent gives `keyboard`; the pointer 9 points away gives null, 11 points gives `pointer`; after `agentPointer(500, 300)` the pointer at (505, 302) gives null; a left click of the owner between two keys of the agent gives `mouse` (one reference by kind); a probe with null times is ignored for that kind; `inputKindOf`, `shouldLookAtScreen` and `stopsWhenNothingChanged` follow the table below over every action name.
  `computer-use-run.test.ts` (the `service()` helper of `computer-use-and-providers.test.ts`, extended with a fake runner that answers `activity` and `screen-signature`, a `sleep` that records its durations and resolves at once, and a `now` of its own): a batch of three keys where the owner presses a key before step 2 runs one step and answers `stopped: "owner"` with the text of the keyboard; a batch where nothing changed after a click stops (`stopped: "no_change"`) while one where nothing changed after a scroll goes on with `visibleChange: false` on that step; `cancelRun` during a batch stops it with `stopped: "cancelled"` and returns true, and returns false with no batch; a step event with `stopped` is emitted for the step that did not run; a single `click` with an unchanged miniature carries `visibleChange: false`; a single `key` with modifiers is not looked at (no `screen-signature` call); when `screen-signature` answers `ok: false` the flag stays absent and the batch goes on; `type` answering `interrupted` gives `stopped: "owner"`; `pointerLocation` answers the pointer of `activity`.

  | Action | `shouldLookAtScreen` | `stopsWhenNothingChanged` |
  | --- | --- | --- |
  | click, click_element | true | true |
  | key, no modifier but shift | true | true |
  | key with cmd, ctrl or alt | false | false |
  | type of 3 characters or more | true | true |
  | type shorter | false | false |
  | scroll, open_app, open_url | true | false |
  | the others | false | false |

- [ ] **Step 2: Run them to see them fail**: `cd <export>/packages/daemon && bun test --timeout 20000 ./tests/computer-use-guard.test.ts ./tests/computer-use-run.test.ts`. Expected: a failed import.
- [ ] **Step 3: Write the module and the changes of the service**, the route and the subtitle.
- [ ] **Step 4: Run the two files, then the three files of Computer Use already there** (`computer-use-and-providers.test.ts`, `computer-use-command.test.ts`, `computer-use-sessions.test.ts`), then `bun run --cwd packages/daemon typecheck`.

### Task 4: The assistant runs a spoken shortcut

**Files:**
- Create: `packages/daemon/src/local-commands-runner.ts`
- Modify: `packages/daemon/src/assistant.ts` (`handleMessage`, lines 691 to 710)
- Test: `packages/daemon/tests/local-commands-runner.test.ts`

**Interfaces:**
- Consumes: Task 1 (`matchLocalCommand`, `LocalCommandMatch`, `Settings.voiceLocalCommands`); Task 3 (`cancelRun`, `isRunning`, `pointerLocation`, `executeAction` with its new fields).
- Produces:

```ts
// packages/daemon/src/local-commands-runner.ts
export interface LocalCommandDeps {
  computerUse: Pick<ComputerUseService, "executeAction" | "cancelRun" | "isRunning" | "pointerLocation">;
  /** The owner rules, read on the server. */
  policy: (toolName: string, args: Record<string, unknown>) => PolicyDecision;
  now?: () => number;
}
export interface LocalCommandOutcome {
  ok: boolean;
  /** What the thread keeps. */
  replyText: string;
  /** Said aloud only when the shortcut failed or was blocked. */
  speechText: string;
  action: AssistantActionResult;
}
export class LocalCommandRunner {
  constructor(deps: LocalCommandDeps);
  /** Null when the order depends on a context that is absent: a stop with no run, an encore too late. */
  run(match: LocalCommandMatch, language: "fr" | "en"): Promise<LocalCommandOutcome | null>;
}
```

The actions of each kind are those of the table of D5. A click reads the pointer first (`pointerLocation()`), then runs `click` there (`clicks: 2` for a double click, `button: "right"` for a right click); no pointer, the outcome is a failure.

In `handleMessage`, right after the guard against the echo (line 704 to 706) and before `currentQuestion` is written:

```ts
if (input.source === "voice" && settings.voiceLocalCommands !== false) {
  const shortcut = matchLocalCommand(input.text);
  if (shortcut) {
    const outcome = await this.runVoiceShortcut(shortcut, language, input.text);
    if (outcome) return outcome;
  }
}
```

`runVoiceShortcut` stores the order as a message of the user (as the main path does), sets the voice state to `thinking`, runs the shortcut, and calls `finalizeReply` with `quiet: true` when the outcome is `ok` (nothing is said aloud) and `quiet: false` otherwise. The tool name of the policy is that of the mapped action (`computer_scroll`, `computer_key`, `computer_open_app`, `computer_click`); `decision: "deny"` answers, spoken, "Cette action est bloquée par tes règles." / "This action is blocked by your rules."; `decision: "confirm"` goes on.

- [ ] **Step 1: Write the failing test** `local-commands-runner.test.ts`, on the pattern of `assistant.test.ts` (a supervisor built bare, a `globalThis.fetch` stub that fails the test if a model is called, a fake `computerUse` that records its calls). It asserts: "Onglet suivant." by voice runs `key` `ctrl+tab`, answers `Onglet suivant`, emits no `assistant.speak` event and keeps one action `local_command`; "Onglet suivant." typed goes to the model; the same by voice with `voiceLocalCommands: false` goes to the model; "Ouvre Chrome" runs `open_app` with `Chrome`; "Clique" runs `click` at the pointer the fake answers; an action that fails answers with a `assistant.speak` event a text that holds the reason; a policy that denies answers exactly "Cette action est bloquée par tes règles." and runs no action; a policy that confirms runs the action; "Stoppe" with a batch in progress answers "C'est arrêté." after `cancelRun`, and with none goes to the model; "Encore" within 15 s of a shortcut scroll repeats it, and 16 s later goes to the model; "Descends." five times in a row runs five scrolls.
- [ ] **Step 2: Run it to see it fail**: `cd <export>/packages/daemon && bun test --timeout 20000 ./tests/local-commands-runner.test.ts`. Expected: a failed import.
- [ ] **Step 3: Write the runner and the hook.**
- [ ] **Step 4: Run the file, then `assistant.test.ts` and `assistant-speech.test.ts`, then the typecheck of the daemon.**

### Task 5: Interface

**Files:**
- Modify: `packages/ui/src/components/settings/VoicePane.tsx` (beside the switch of the wake word, lines 348 to 357)
- Modify: `packages/ui/src/settingsStrings.ts` (the French and the English dictionaries)
- Modify: `packages/ui/src/api.ts` (one function beside those of Computer Use)
- Modify: `packages/ui/src/components/ComputerUseFeed.tsx`
- Modify: `packages/ui/src/components/chat/toolPresentation.ts` (the map of icons, near line 135, and the label of the tool where the others are)
- Test: `packages/ui/tests/voice-pane-shortcuts.test.tsx`, `packages/ui/tests/computer-use-feed-stop.test.tsx`

**Interfaces:**
- Consumes: Task 1 (`LOCAL_COMMAND_GROUPS`, `Settings.voiceLocalCommands`); Task 3 (`POST /api/computer-use/cancel`, `stopped` on a step).
- Produces: `cancelComputerUse(): Promise<{ cancelled: boolean }>` in `api.ts`, the strings of the two dictionaries.

- [ ] **Step 1: Write the failing tests.** `voice-pane-shortcuts.test.tsx` (`renderToStaticMarkup` inside `LangProvider`, as `settings-pages.test.tsx` does): with `voiceLocalCommands: true` the switch is checked and, below it, the phrases of `LOCAL_COMMAND_GROUPS` are drawn in French; with the language `en` they are drawn in English; with `voiceLocalCommands: false` the switch is unchecked and the list is not drawn. `computer-use-feed-stop.test.tsx`: a step `running` with a `batchId` draws a button "Arrêter" ("Stop" in English); none running in a batch draws no such button; a step with `stopped` draws its text without "Erreur".
- [ ] **Step 2: Run them to see them fail**: `cd <export>/packages/ui && bun test --timeout 20000 ./tests/voice-pane-shortcuts.test.tsx ./tests/computer-use-feed-stop.test.tsx`.
- [ ] **Step 3: Write the switch, the list, the button, the label and the strings.** Keys: `voiceShortcutsSwitch`, `voiceShortcutsHint`, `voiceShortcutsGroup_<id>` for the eight ids, `computerUseStop`. The list uses the primitives of `packages/ui/src/components/settings/primitives.tsx` and the tokens of the page (a `details` closed by default whose summary is the hint, one line by phrase). The button sits in the head of the feed, visible at rest, with the class of the small neutral button of the console.
- [ ] **Step 4: Run the two files and the detector of the owner**: `/Users/anthonybailly/.zcode/skills/impeccable/scripts/impeccable detect src --json` from `<export>/packages/ui` (its answer is an array; the two known advisories aside, nothing new), then `bun run --cwd packages/ui typecheck`.

### Task 6: Documentation

**Files:**
- Modify: `README.md` (the list of features, after the bullet `**Inventory.**`)

- [ ] **Step 1:** add one bullet, two sentences at most, in the style of the file: `- **Voice shortcuts.** A short spoken order ("scroll down", "next tab", "open Chrome") runs with no model call, in French and in English. A Computer Use run stops when the owner takes the keyboard or the mouse back, and the assistant is told when an input changed nothing on screen.`
- [ ] **Step 2:** check that the bullet holds no em dash, no curly quote and no emoji.

---

## Self-review

- Spec coverage: D1 to D6 in Tasks 1 and 4; D7 to D11 in Tasks 2 and 3; D12 in Tasks 3, 4 and 5; D13 in Task 5; D14 in Task 2; D15 is the list of tests of each task.
- Names used across tasks: `matchLocalCommand`, `LocalCommandMatch`, `LOCAL_COMMAND_GROUPS`, `voiceLocalCommands`, `ComputerUseStopReason`, `ActivityProbe`, `parseActivity`, `decodeScreenSignature`, `changedCells`, `TakeoverWatch`, `inputKindOf`, `shouldLookAtScreen`, `stopsWhenNothingChanged`, `cancelRun`, `isRunning`, `pointerLocation`, `LocalCommandRunner`, `LocalCommandOutcome`, `cancelComputerUse`.
