# Guide modes, voice clocks, decider, readiness and fast navigation: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make ThinnyTT answer the voice faster (hold to talk, shortcuts that run while the owner speaks, six clocks), give Computer Use three modes with ink drawn by the shell, a decider for four short questions, and a readiness report with a doctor.

**Architecture:** The daemon stays the only matcher of spoken orders: the shell sends each partial transcript over the socket. The ink is drawn by the native shell in one transparent panel by display, from an event of the daemon. The decider and the readiness report are two services of the daemon built in the orchestrator. The console reads three new routes and three new events.

**Tech Stack:** Bun 1.2, TypeScript strict, `bun:test`, React (packages/ui), Objective-C with AppKit, CoreGraphics, Carbon and Speech (macos/ThinnyShell, macos/ThinnyCUA).

**Spec:** `docs/superpowers/specs/2026-12-24-guide-modes-voice-speed-design.md` (decisions D1 to D21; this plan cites them as Dn).

## Global Constraints

- Code, comments, tests and agent instructions in English. UI strings in French and in English, both in `packages/ui/src/i18n.ts` or `settingsStrings.ts`.
- Strict TypeScript, two spaces, double quotes, semicolons. PascalCase components, camelCase functions and hooks.
- Never an em dash (U+2014) in code nor in any text. Straight apostrophes in code. No emoji in the UI.
- No Lucide icons, no gradient text, no glassmorphism, neutral borders only, transitions of 200 ms at most, no lifting button, no ghost button, no scroll fade-in, spacing of the scale (4, 8, 16, 24, 32, 48, 64).
- When a server request builds a URL: only http and https; check the host before the request and refuse localhost, loopback, private and reserved addresses (except the daemon's own loopback routes, which are not fetched from the daemon).
- Never write the text of a spoken order, a reply, the name of an application or a key into a file of this round (`~/.thinnytt/runs/*.jsonl`, `~/.thinnytt/readiness.json`).
- An older shell is still served: every new field of a request is optional on the wire.
- An older daemon is still served by a new shell: a missing route or event is ignored without an error.
- HTTP and WS changes start in `packages/shared`.
- Tests: `bun:test`, under `packages/<ws>/tests/` or `tests/` for the native probes.
- Commits: lowercase prefix, optional scope, short French summary (for example `feat(voice): raccourcis pendant la parole`).

## How to work here

- Worktree: `/Users/anthonybailly/Projects/.sdd-work/wt-guide-voice`, branch `feat/guide-voice-speed`. Never touch `/Users/anthonybailly/Projects/ThinnyTT` (another session writes it).
- Run the tests of a package from its folder, or by absolute path: `bun test --cwd packages/daemon --timeout 20000 tests/<file>`; `bun test --cwd packages/shared --timeout 20000 tests/<file>`; `bun test --cwd packages/ui --timeout 20000 tests/<file>`; `cd tests && bun test --timeout 20000 native-ink.test.ts`. A relative path given from the root walks `dist/` and exhausts the file descriptors.
- The machine is short of memory: run the tests of your task and the typecheck of your package (`bun run --cwd packages/<ws> typecheck`), not the whole suite.
- The gates: a hook denies the first creation or edit of every file. State the facts it asks for in your text ("what it replaces, where it is linked, the instruction quoted"), then send the IDENTICAL call again. Another hook refuses heredocs that write `.ts` or `.py`, `sed -i` on sources, SQL built with templates, a key written in a test. Write files with the Write tool.
- If `git commit` is denied by a concluded scan: do not retry, do not use plumbing. Leave the tree as it is and say so in your report.
- Never start a daemon on port 47321, never play a sound, never move the pointer, never type with the helper, never change the settings of the owner.
- Three lanes run in parallel and never share a file:
  - lane A (daemon): `packages/daemon/src/**`, `scripts/doctor.ts`, `scripts/voice-replay.ts`, `scripts/bench-voice.ts`, `package.json`;
  - lane B (native): `macos/**`, `tests/native-*.test.ts`, `scripts/build-app.sh`;
  - lane C (console): `packages/ui/**`.
  Task 1 (`packages/shared/**`) is done before the three lanes start.

## File structure

| File | Responsibility | Task |
| --- | --- | --- |
| `packages/shared/src/index.ts` | the contract: types, defaults, events | 1 |
| `packages/shared/src/local-commands.ts` | thirteen kinds, `localCommandIsPrefixOfLonger`, `isGuideOrder` | 1 |
| `packages/shared/src/readiness.ts` | ids, pages, sentences in two languages | 1 |
| `packages/daemon/src/voice-shortcuts-live.ts` | the grace of a shortcut on a partial (pure) | 2 |
| `packages/daemon/src/voice-clocks.ts` | the recorder, percentiles, retention (pure, a folder) | 2 |
| `packages/daemon/src/server.ts`, `assistant.ts` | socket messages, route of latency, meta of a request | 2 |
| `scripts/voice-replay.ts`, `scripts/bench-voice.ts` | the table in the Terminal, the bench | 2 |
| `packages/daemon/src/readiness.ts` | the report, its file, the cache of the helper | 3 |
| `scripts/doctor.ts` | the report in plain words | 3 |
| `macos/ThinnyShell/src/ThinnyInkOverlay.{h,m}` | the ink: geometry and panels | 4 |
| `macos/ThinnyCUA/main.m` | the press by Accessibility, the rect of an element | 5 |
| `packages/daemon/src/computer-use.ts`, `computer-use-tools.ts`, `local-commands-runner.ts` | the three modes, the ink events, the action guide | 6 |
| `packages/daemon/src/decider.ts`, `assistant.ts` | the four questions and where they are asked | 7 |
| `macos/ThinnyShell/src/VoiceController.m`, `DaemonBridge.m`, `AppDelegate.m` | the tap and the hold, the partials, the meta, the clocks | 8 |
| `packages/ui/src/components/settings/ReadinessPane.tsx` and neighbours | the page, the notice, the button | 9 |
| `packages/ui/src/components/settings/MacControlPane.tsx`, `VoicePane.tsx`, `LiveLine.tsx` | the mode, the table, the badges | 10 |
| `README.md` | the bullets of the round | 11 |

---

### Task 1: The shared contract

**Files:**
- Modify: `packages/shared/src/index.ts` (Computer Use types at 1434-1517, `AssistantActionResult` at 582, `ServerEvent` at 1644, `Settings` at 1170-1200, defaults at 2324-2336)
- Modify: `packages/shared/src/local-commands.ts`
- Create: `packages/shared/src/readiness.ts`
- Test: `packages/shared/tests/protocol.test.ts`, `packages/shared/tests/local-commands.test.ts`, `packages/shared/tests/readiness.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: everything below. Tasks 2 to 10 import these names and no others from this task.

- [ ] **Step 1: Write the failing tests**

`protocol.test.ts` gains: the default settings hold `computerUseMode: "live"` and `deciderMode: "model"`; the `ServerEvent` union accepts `{ type: "voice.shortcut", payload: { requestId: "r1", kind: "scroll_down", ok: true, at: 1 } }`, `{ type: "computer_use.ink", payload: { shapes: [], ttlMs: 0, clearAll: true } }` and `{ type: "readiness.updated", payload: report }` (a type-level test with a value assigned to `ServerEvent`, as the file does for its other events).

`local-commands.test.ts` pins each new phrase, for example:

```ts
test("the thirteen new kinds match their phrases", () => {
  expect(matchLocalCommand("plein écran")).toEqual({ kind: "fullscreen" });
  expect(matchLocalCommand("full screen")).toEqual({ kind: "fullscreen" });
  expect(matchLocalCommand("bureau suivant")).toEqual({ kind: "next_space" });
  expect(matchLocalCommand("bureau précédent")).toEqual({ kind: "previous_space" });
  expect(matchLocalCommand("mission control")).toEqual({ kind: "mission_control" });
  expect(matchLocalCommand("affiche le bureau")).toEqual({ kind: "show_desktop" });
  expect(matchLocalCommand("show desktop")).toEqual({ kind: "show_desktop" });
  expect(matchLocalCommand("fenêtre suivante")).toEqual({ kind: "next_window" });
  expect(matchLocalCommand("next window")).toEqual({ kind: "next_window" });
  expect(matchLocalCommand("réduis la fenêtre")).toEqual({ kind: "minimize" });
  expect(matchLocalCommand("minimize")).toEqual({ kind: "minimize" });
  expect(matchLocalCommand("coupe")).toEqual({ kind: "cut" });
  expect(matchLocalCommand("cut")).toEqual({ kind: "cut" });
  expect(matchLocalCommand("nouvelle fenêtre")).toEqual({ kind: "new_window" });
  expect(matchLocalCommand("new window")).toEqual({ kind: "new_window" });
  expect(matchLocalCommand("efface l'écran")).toEqual({ kind: "clear_ink" });
  expect(matchLocalCommand("efface")).toEqual({ kind: "clear_ink" });
  expect(matchLocalCommand("clear")).toEqual({ kind: "clear_ink" });
  expect(matchLocalCommand("mode guide")).toEqual({ kind: "mode_guide" });
  expect(matchLocalCommand("guide mode")).toEqual({ kind: "mode_guide" });
  expect(matchLocalCommand("mode essai")).toEqual({ kind: "mode_dry_run" });
  expect(matchLocalCommand("essai à blanc")).toEqual({ kind: "mode_dry_run" });
  expect(matchLocalCommand("dry run")).toEqual({ kind: "mode_dry_run" });
  expect(matchLocalCommand("mode normal")).toEqual({ kind: "mode_live" });
  expect(matchLocalCommand("live mode")).toEqual({ kind: "mode_live" });
});

test("a phrase that begins a longer phrase waits longer", () => {
  expect(localCommandIsPrefixOfLonger("descends")).toBe(true);
  expect(localCommandIsPrefixOfLonger("descends un peu")).toBe(false);
  expect(localCommandIsPrefixOfLonger("recharge")).toBe(false);
  expect(localCommandIsPrefixOfLonger("bonjour")).toBe(false);
});

test("an order that asks to be shown runs in guide", () => {
  expect(isGuideOrder("montre moi où est le bouton envoyer")).toBe(true);
  expect(isGuideOrder("show me the save button")).toBe(true);
  expect(isGuideOrder("où se trouve le menu Fichier")).toBe(true);
  expect(isGuideOrder("how do I export a PDF")).toBe(true);
  expect(isGuideOrder("montre le bureau")).toBe(false);
});
```

`readiness.test.ts`:

```ts
test("each id has its page and a sentence in both languages", () => {
  for (const id of READINESS_CHECK_IDS) {
    if (id === "assistant_key" || id === "helper" || id === "shell_link" || id === "way_to_talk") {
      expect(readinessSettingsUrl(id)).toBeNull();
    } else {
      expect(readinessSettingsUrl(id)).toMatch(/^x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_/);
    }
    expect(readinessSentence(id, "fr")).toMatch(/\.$/);
    expect(readinessSentence(id, "en")).toMatch(/\.$/);
    expect(readinessSentence(id, "fr")).not.toBe(readinessSentence(id, "en"));
  }
});
```

- [ ] **Step 2: Run the tests and see them fail**

Run: `bun test --cwd packages/shared --timeout 20000 tests/protocol.test.ts tests/local-commands.test.ts tests/readiness.test.ts`
Expected: FAIL (the names are not exported).

- [ ] **Step 3: Add the types to `index.ts`**

```ts
/** The mode of Computer Use: live acts, dry_run shows its target and posts nothing, guide never acts (D10). */
export type ComputerUseMode = "live" | "dry_run" | "guide";

/** The mark a guide action draws (D12). */
export type ComputerUseGuideInk = "point" | "circle" | "highlight" | "arrow" | "label" | "clear";

/** A rect in points of the screen, top-left origin. */
export interface ComputerUseRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ComputerUsePoint {
  x: number;
  y: number;
}

/** How a click by element was carried out (D18). */
export type ComputerUsePressedBy = "accessibility" | "mouse";

/** How the owner started a voice request (D3). */
export type VoiceStartedBy = "hotkey_tap" | "hotkey_hold" | "wake_word" | "always_on";

/** The six clocks of a voice request, in ms since the end of speech (D4). */
export type VoiceClockName = "endpoint" | "feedback" | "pointer" | "action" | "answer" | "done";

/** What the shell sends with each partial and with the order (D3). Every field is optional on the wire. */
export interface VoiceRequestMeta {
  requestId: string;
  speechEndedAt?: number;
  committedAt?: number;
  startedBy?: VoiceStartedBy;
  stt?: "local" | "cloud";
  wakeWord?: boolean;
}

export type VoiceLatencyGroupName = "shortcut_live" | "shortcut" | "turn";

export interface VoiceLatencyStat {
  p50: number;
  p95: number;
  n: number;
}

export interface VoiceLatencyGroup {
  group: VoiceLatencyGroupName;
  count: number;
  /** The time of the transcript is kept beside the six clocks and counted apart. */
  clocks: Partial<Record<VoiceClockName | "transcript", VoiceLatencyStat>>;
}

export interface VoiceLatencyReport {
  groups: VoiceLatencyGroup[];
  generatedAt: string;
  /** The orders dropped as not for him (D16). */
  ignored: number;
  /** When the oldest request kept started; null with no request. */
  since: string | null;
}

/** A verdict of the decider (D15). */
export interface DeciderVerdictDto {
  kind: "for_me" | "done" | "risky" | "stale";
  answer: boolean | null;
  confidence: number;
  reason: string;
  backend: "local" | "model";
  ms: number;
}

export type ComputerUseInkKind = "target" | "ring" | "point" | "circle" | "highlight" | "arrow" | "label";

export interface ComputerUseInkShape {
  id: string;
  kind: ComputerUseInkKind;
  /** The frame of a ring, a circle, a highlight and a label. */
  rect?: ComputerUseRect;
  /** The point of a target, a point and the tip of an arrow. */
  tip?: ComputerUsePoint;
  /** Where the tail of an arrow starts. */
  tail?: ComputerUsePoint;
  /** The words of a label, 60 characters at most. */
  text?: string;
}

/** What the daemon asks the shell to draw (D11, D12). */
export interface ComputerUseInkEvent {
  shapes: ComputerUseInkShape[];
  ttlMs: number;
  /** True to erase every mark before drawing the shapes. */
  clearAll: boolean;
}
```

Then the additions to the existing declarations:

```ts
export type ComputerUseActionName = /* the seventeen names of today */ | "guide";

// ComputerUseActionRequest gains:
  /** For guide: the mark to draw. */
  ink?: ComputerUseGuideInk;
  /** For guide: the rect the mark frames. */
  rect?: ComputerUseRect;
  /** For guide with ink arrow: where the tail starts. */
  fromX?: number;
  fromY?: number;
  /** For guide with ink label: the words, 60 characters at most. */
  caption?: string;
  /** For click_element: auto presses through Accessibility first, mouse clicks as before. */
  press?: "auto" | "mouse";

export type ComputerUseStopReason = "owner" | "no_change" | "cancelled" | "stale";

// ComputerUseActionResult gains:
  /** True when nothing was posted: the action ran in dry_run. */
  simulated?: boolean;
  /** What a simulated action would have touched. */
  target?: ComputerUseRect | ComputerUsePoint | null;
  summary?: string;
  /** True when the mode refused the action. */
  refused?: boolean;
  /** Why the action was refused, when it was. */
  reason?: string;
  pressedBy?: ComputerUsePressedBy;
  /** Whether the screen changed after a press: null without ScreenCaptureKit. */
  verified?: boolean | null;
  /** The judgment of the decider on this action, when it was asked. */
  risk?: DeciderVerdictDto;
  mode?: ComputerUseMode;

// ComputerUseBatchResult gains:
  /** The judgment at the end of the batch, when it was asked; null when it timed out. */
  done?: DeciderVerdictDto | null;
  riskySteps?: number;
  mode?: ComputerUseMode;

// ComputerUseStepEvent gains:
  mode?: ComputerUseMode;
  risk?: DeciderVerdictDto;

// AssistantActionResult gains:
  /** For open_settings: the id of the readiness check whose page opens. */
  target?: string;

// Settings gains:
  computerUseMode: ComputerUseMode;
  deciderMode: "local" | "model";
// DEFAULT settings gains: computerUseMode: "live", deciderMode: "model"

// ServerEvent gains:
  | { type: "voice.shortcut"; payload: { requestId: string; kind: LocalCommandKind; ok: boolean; at: number } }
  | { type: "computer_use.ink"; payload: ComputerUseInkEvent }
  | { type: "readiness.updated"; payload: ReadinessReport }
```

If a function normalizes, validates or fills a settings object field by field (a list of the known keys), add `computerUseMode` and `deciderMode` there too, so that `PATCH /api/settings` keeps them: grep `computerUseRequireApproval` in `packages/shared/src` and follow every site.

Export the readiness module from `index.ts`: `export * from "./readiness";` (if the file uses named re-exports for its modules, follow its way).

- [ ] **Step 4: Write `packages/shared/src/readiness.ts`**

```ts
/**
 * The readiness of ThinnyTT on this Mac: what each check is, the page of System Settings that
 * fixes it, and one sentence by language. Shared by the daemon (the spoken reply, the doctor)
 * and by the console (the page, the notice).
 */

export type ReadinessCheckId =
  | "screen_recording"
  | "accessibility"
  | "microphone"
  | "speech_recognition"
  | "assistant_key"
  | "helper"
  | "shell_link"
  | "way_to_talk";

export type ReadinessCheckState = "ok" | "problem" | "optional";

export type ReadinessFix =
  | { kind: "system_settings"; url: string }
  | { kind: "assistant" }
  | { kind: "mac" }
  | { kind: "voice" };

export interface ReadinessCheck {
  id: ReadinessCheckId;
  state: ReadinessCheckState;
  fix: ReadinessFix;
}

/** What the shell alone knows; each value is null when it could not be read. */
export interface ShellReadiness {
  microphone: boolean | null;
  speechRecognition: boolean | null;
  hotkey: boolean | null;
  wakeWord: boolean | null;
  /** Epoch ms of the last post of the shell. */
  at: number;
}

export interface ReadinessReport {
  checkedAt: string;
  ok: boolean;
  checks: ReadinessCheck[];
  /** True when the shell is connected (it posted in the last five minutes). */
  shell: boolean;
}

export const READINESS_CHECK_IDS: readonly ReadinessCheckId[] = Object.freeze([
  "screen_recording",
  "accessibility",
  "microphone",
  "speech_recognition",
  "assistant_key",
  "helper",
  "shell_link",
  "way_to_talk",
]);

const SECURITY = "x-apple.systempreferences:com.apple.preference.security?Privacy_";
const PAGES: Partial<Record<ReadinessCheckId, string>> = Object.freeze({
  screen_recording: `${SECURITY}ScreenCapture`,
  accessibility: `${SECURITY}Accessibility`,
  microphone: `${SECURITY}Microphone`,
  speech_recognition: `${SECURITY}SpeechRecognition`,
});

/** The page of System Settings that grants the permission, or null when the check has none. */
export function readinessSettingsUrl(id: ReadinessCheckId): string | null {
  return PAGES[id] ?? null;
}

const SENTENCES: Readonly<Record<ReadinessCheckId, { fr: string; en: string }>> = Object.freeze({
  screen_recording: {
    fr: "Il manque l'autorisation Enregistrement de l'écran à ThinnyTT.",
    en: "Screen Recording is not allowed for ThinnyTT.",
  },
  accessibility: {
    fr: "Il manque l'autorisation Accessibilité à ThinnyTT.",
    en: "Accessibility is not allowed for ThinnyTT.",
  },
  microphone: {
    fr: "Il manque l'autorisation Micro à ThinnyTT.",
    en: "The microphone is not allowed for ThinnyTT.",
  },
  speech_recognition: {
    fr: "Il manque l'autorisation Reconnaissance vocale à ThinnyTT.",
    en: "Speech Recognition is not allowed for ThinnyTT.",
  },
  assistant_key: {
    fr: "Aucune clé n'est configurée pour l'assistant.",
    en: "No key is configured for the assistant.",
  },
  helper: {
    fr: "L'outil de contrôle de l'écran est absent : réinstalle-le depuis Réglages, page Mac.",
    en: "The screen control tool is missing: install it again from Settings, Mac.",
  },
  shell_link: {
    fr: "L'application du Mac n'est pas reliée au démon.",
    en: "The Mac app is not connected to the daemon.",
  },
  way_to_talk: {
    fr: "Aucun moyen de parler à ThinnyTT : active le mot de réveil ou enregistre le raccourci.",
    en: "No way to talk to ThinnyTT: turn on the wake word or register the hotkey.",
  },
});

/** One sentence that says what is missing, in the language of the console. */
export function readinessSentence(id: ReadinessCheckId, lang: "fr" | "en"): string {
  return SENTENCES[id][lang];
}

/** What the three fixes that are not a page of System Settings open in the settings of the console. */
export function readinessSettingsTab(id: ReadinessCheckId): "providers" | "mac" | "voice" | null {
  if (id === "assistant_key") return "providers";
  if (id === "helper" || id === "shell_link") return "mac";
  if (id === "way_to_talk") return "voice";
  return null;
}
```

- [ ] **Step 5: Add the phrases to `local-commands.ts`**

`LocalCommandKind` gains `"fullscreen" | "next_space" | "previous_space" | "mission_control" | "show_desktop" | "next_window" | "minimize" | "cut" | "new_window" | "clear_ink" | "mode_guide" | "mode_dry_run" | "mode_live"`.

One row by kind in `COMMAND_ROWS` (the table `COMMAND_GROUP_ROWS` gains a row "Mac" with one example by language, as its rows do), with these patterns after normalization (accents are gone, punctuation is a space):

```ts
{ pattern: /^(?:plein ecran|full screen)$/, build: () => ({ kind: "fullscreen" }) },
{ pattern: /^(?:bureau suivant|next space)$/, build: () => ({ kind: "next_space" }) },
{ pattern: /^(?:bureau precedent|previous space)$/, build: () => ({ kind: "previous_space" }) },
{ pattern: /^mission control$/, build: () => ({ kind: "mission_control" }) },
{ pattern: /^(?:affiche le bureau|show desktop)$/, build: () => ({ kind: "show_desktop" }) },
{ pattern: /^(?:fenetre suivante|next window)$/, build: () => ({ kind: "next_window" }) },
{ pattern: /^(?:reduis la fenetre|minimize)$/, build: () => ({ kind: "minimize" }) },
{ pattern: /^coupe$|^cut$/, build: () => ({ kind: "cut" }) },
{ pattern: /^(?:nouvelle fenetre|new window)$/, build: () => ({ kind: "new_window" }) },
{ pattern: /^(?:efface l ecran|efface|clear the screen|clear)$/, build: () => ({ kind: "clear_ink" }) },
{ pattern: /^(?:mode guide|guide mode)$/, build: () => ({ kind: "mode_guide" }) },
{ pattern: /^(?:mode essai|essai a blanc|dry run|dry run mode)$/, build: () => ({ kind: "mode_dry_run" }) },
{ pattern: /^(?:mode normal|live mode|normal mode)$/, build: () => ({ kind: "mode_live" }) },
```

Mind the order of the rows: `matchLocalCommand` returns the first row that matches, so read the rows already there for "efface", "clear" and "coupe" (a conflict with an existing phrase is settled by the longer phrase first) and pin the result.

```ts
/** True when the order is a phrase of the table that begins a longer phrase ("descends" begins "descends un peu"). */
export function localCommandIsPrefixOfLonger(text: string): boolean {
  const normalized = normalizeSpokenOrder(text);
  if (matchLocalCommand(normalized) === null) return false;
  return LOCAL_COMMAND_PHRASE_TEXTS.some((phrase) => phrase.startsWith(normalized + " "));
}

/** The words by which an order asks to be shown where a thing is: that turn runs in guide (D13). */
export const GUIDE_ORDER_PREFIXES: readonly string[] = Object.freeze([
  "montre moi",
  "show me",
  "ou est",
  "ou se trouve",
  "where is",
  "how do i",
]);

export function isGuideOrder(text: string): boolean {
  const normalized = normalizeSpokenOrder(text);
  return GUIDE_ORDER_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(prefix + " "));
}
```

`LOCAL_COMMAND_PHRASE_TEXTS` is the list of the normalized forms of every phrase the table accepts. Build it from the patterns: export a `LOCAL_COMMAND_PHRASE_TEXTS` array of the spoken phrases by row (every alternative of every pattern, normalized), or add a `phrases: string[]` field to the rows. The test of Step 1 is the judge.

- [ ] **Step 6: Run the tests and see them pass**

Run: `bun test --cwd packages/shared --timeout 20000 tests/protocol.test.ts tests/local-commands.test.ts tests/readiness.test.ts`, then `bun run --cwd packages/shared typecheck`.
Expected: PASS on all three files; the existing tests of the two files still pass.

- [ ] **Step 7: Commit**

`git add packages/shared && git commit -m 'feat(shared): contrat des modes, des horloges, du décideur et de la préparation'`

---

### Task 2: The clocks of the voice and the shortcuts that run while he speaks (lane A)

**Files:**
- Create: `packages/daemon/src/voice-shortcuts-live.ts`, `packages/daemon/src/voice-clocks.ts`
- Modify: `packages/daemon/src/server.ts` (the socket `message` at 443-461; `POST /api/assistant/message` at 1771; a new route), `packages/daemon/src/assistant.ts` (`AssistantInput` at 105, `handleMessage` at 696-720, `runVoiceShortcut` at 889, `finalizeReply`)
- Create: `scripts/voice-replay.ts`, `scripts/bench-voice.ts`
- Modify: `package.json` (scripts)
- Test: `packages/daemon/tests/voice-shortcuts-live.test.ts`, `packages/daemon/tests/voice-clocks.test.ts`, `packages/daemon/tests/voice-live-route.test.ts`

**Interfaces:**
- Consumes (Task 1): `VoiceRequestMeta`, `VoiceClockName`, `VoiceLatencyReport`, `VoiceLatencyGroup`, `LocalCommandMatch`, `matchLocalCommand`, `localCommandIsPrefixOfLonger`, `ServerEvent` `voice.shortcut`.
- Produces:
  - `class LiveShortcutTracker` (below), used again by nobody else;
  - `class VoiceClockRecorder` (below), used by Task 7 (`stamp(requestId, "action" | "pointer")`), Task 9 and Task 10;
  - `AssistantInput.voice?: VoiceRequestMeta`;
  - `Assistant.considerVoicePartial(msg: { requestId: string; text: string; seq: number; at: number }): Promise<void>`, which runs the shortcut and emits `voice.shortcut`;
  - `GET /api/voice/latency?days=7` answering `{ report: VoiceLatencyReport }`;
  - socket messages from the shell: `{ type: "voice.partial", requestId, text, seq, at }` and `{ type: "voice.clock", requestId, clock, at }`;
  - `bun run voice:replay [--days 7]`, `bun run bench:voice [--out <file>]`.

- [ ] **Step 1: Write the failing tests of the tracker**

```ts
import { LiveShortcutTracker } from "../src/voice-shortcuts-live";
import { matchLocalCommand } from "@thinnytt/shared";

// The order of the existing table decides which kind a phrase is: the test reads it from the matcher.
const kindOf = (text: string) => matchLocalCommand(text)?.kind;
```

Write these cases (each one a test; the names are the contract):

1. `onPartial("recharge", 1000)` answers `{ run: undefined, dueAt: 1250 }`; `onTick(1249)` answers `{}`; `onTick(1250)` answers `{ run: { kind: kindOf("recharge") } }` and clears the wait.
2. `onPartial("descends", 1000)` answers `{ dueAt: 1600 }` (it begins "descends un peu").
3. A partial that matches nothing cancels the wait: `onPartial("recharge", 1000)` then `onPartial("recharge la page de", 1100)` answers `{}` and `onTick(1300)` answers `{}`.
4. A more precise phrase restarts the grace with it: `onPartial("descends", 1000)` then `onPartial("descends un peu", 1300)` answers `{ dueAt: 1550 }` with the match `scroll_down` and amount `little`; the tick at 1550 runs that one.
5. The same match again keeps the first grace: `onPartial("recharge", 1000)` then `onPartial("recharge", 1100)` answers `{ dueAt: 1250 }`.
6. Only one run by request: after the run, `onPartial("recharge", 1300)` answers `{}`.
7. The first run wins at the commit: after "descends" ran, `onFinal("descends un peu", 2000)` answers `{ run: undefined, remainder: "" }`.
8. What follows the phrase already run is an order of its own: after "descends" ran, `onFinal("descends quel temps fera-t-il demain", 2000)` answers `{ remainder: "quel temps fera t il demain" }`.
9. Without a live run, the final is matched at once: `onFinal("descends un peu", 2000)` answers `{ run: { kind: "scroll_down", amount: "little" }, remainder: "" }`.
10. A final that is not a shortcut answers `{ remainder: <the normalized order> }`.
11. Partials of another request do not count: `reset()` between two requests.

- [ ] **Step 2: Run them and see them fail**

Run: `bun test --cwd packages/daemon --timeout 20000 tests/voice-shortcuts-live.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Write the tracker**

```ts
import {
  LOCAL_COMMAND_PHRASE_TEXTS,
  localCommandIsPrefixOfLonger,
  matchLocalCommand,
  normalizeSpokenOrder,
  type LocalCommandMatch,
} from "@thinnytt/shared";

/** What a partial made the tracker decide: a run now, or a run at dueAt unless a new partial comes. */
export interface LiveDecision {
  run?: LocalCommandMatch;
  dueAt?: number;
}

/** The decision at the commit. */
export interface FinalDecision {
  run?: LocalCommandMatch;
  /** The order without the phrases already run, normalized; empty when nothing remains. */
  remainder: string;
}

export const LIVE_GRACE_MS = 250;
export const LIVE_GRACE_PREFIX_MS = 600;

/**
 * The shortcut of a request while it is spoken (D2). Pure: the daemon feeds the partials and asks
 * at the time of each due date; nothing here waits by itself.
 */
export class LiveShortcutTracker {
  private pending: { match: LocalCommandMatch; phrase: string; until: number } | null = null;
  private ranPhrases: string[] = [];

  onPartial(text: string, at: number): LiveDecision {
    if (text.trim() === "") return {};
    const normalized = normalizeSpokenOrder(text);
    const match = matchLocalCommand(normalized);
    if (!match) {
      this.pending = null;
      return {};
    }
    if (this.ranPhrases.includes(normalized)) return {};
    if (this.pending && this.pending.phrase === normalized) return { dueAt: this.pending.until };
    const grace = localCommandIsPrefixOfLonger(normalized) ? LIVE_GRACE_PREFIX_MS : LIVE_GRACE_MS;
    this.pending = { match, phrase: normalized, until: at + grace };
    return { dueAt: this.pending.until };
  }

  /** Called by the daemon at each due date it was given. */
  onTick(at: number): LiveDecision {
    if (!this.pending || at < this.pending.until) return {};
    const { match, phrase } = this.pending;
    this.pending = null;
    this.ranPhrases.push(phrase);
    return { run: match };
  }

  /** The commit: the final text is matched at once, without a grace. */
  onFinal(text: string, at: number): FinalDecision {
    this.pending = null;
    let remainder = normalizeSpokenOrder(text);
    // The first run wins (ruling R19): a final that is a whole phrase of the table and begins
    // with a phrase already run gives no run and nothing to the model.
    if (matchLocalCommand(remainder) && this.ranPhrases.some((p) => remainder === p || remainder.startsWith(p + " "))) {
      return { remainder: "" };
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const phrase of this.ranPhrases) {
        if (remainder === phrase) {
          remainder = "";
          changed = true;
        } else if (remainder.startsWith(phrase + " ")) {
          remainder = remainder.slice(phrase.length + 1);
          changed = true;
        }
      }
    }
    if (remainder === "") return { remainder: "" };
    const run = matchLocalCommand(remainder);
    if (!run) return { remainder };
    // The phrase of the table that matched is the longest one the order begins with.
    const matched = LOCAL_COMMAND_PHRASE_TEXTS
      .filter((phrase) => remainder === phrase || remainder.startsWith(phrase + " "))
      .sort((a, b) => b.length - a.length)[0] ?? remainder;
    this.ranPhrases.push(matched);
    return { run, remainder: remainder.slice(matched.length).trim() };
  }

  reset(): void {
    this.pending = null;
    this.ranPhrases = [];
  }
}
```

- [ ] **Step 4: Run the tests and see them pass**

Run: `bun test --cwd packages/daemon --timeout 20000 tests/voice-shortcuts-live.test.ts`. Expected: 11 PASS.

- [ ] **Step 5: Write the failing tests of the recorder**

Cases (`voice-clocks.test.ts`, with a folder of `mkdtempSync` under the folder of test of the OS, and a clock given: `new VoiceClockRecorder({ dir, now: () => t })`):

1. `open("r1", { startedAt: 1000, startedBy: "hotkey_tap", stt: "local" })` writes a first line `{ t: "start", requestId: "r1", at: 1000, startedBy: "hotkey_tap", stt: "local" }`.
2. `stamp("r1", "feedback", 1900)` appends `{ t: "clock", requestId: "r1", clock: "feedback", at: 1900 }`.
3. `end("r1", { speechEndedAt: 1800, committedAt: 1500, kind: "shortcut", shortcutKind: "scroll_down", orderChars: 8, model: null, ok: true })` appends `{ t: "summary", ... , clocks: { endpoint: -300, feedback: 100 } }`: each clock is `at - speechEndedAt`, rounded; a clock never stamped is absent.
4. With no `speechEndedAt`, the summary holds `clocks: {}`.
5. `latency(7)` groups: a request whose `action` is negative and whose kind is `shortcut` goes to `shortcut_live`; a `shortcut` with no negative action goes to `shortcut`; a `turn` goes to `turn`. Each group counts its requests and gives `p50`, `p95` (nearest rank) and `n` by clock. `ignored` counts the summaries with `ignored: true`.
6. Retention: with `keep: 3` and `pruneEvery: 1`, a sixth request leaves the three newest files only (the default of `pruneEvery` is 50).
7. A folder that cannot be created throws nothing: every method returns, and the error is kept in `lastError`.
8. A stamp on an unknown request is ignored.
9. The file never holds a word of the order: write a summary, read the file, and assert that the order given to the test ("ouvre safari et cherche") is absent.

- [ ] **Step 6: Write the recorder**

```ts
export interface VoiceRunEnd {
  speechEndedAt?: number;
  committedAt?: number;
  kind: "shortcut" | "turn";
  shortcutKind?: string;
  orderChars: number;
  model: string | null;
  ok: boolean;
  /** True when the decider dropped the order as not for him (D16). */
  ignored?: boolean;
}

export class VoiceClockRecorder {
  lastError: string | null = null;
  constructor(options: { dir: string; now?: () => number; keep?: number; pruneEvery?: number })
  /** Opens the file of a request and writes its first line. */
  open(requestId: string, meta: { startedAt: number; startedBy?: VoiceStartedBy; stt?: "local" | "cloud"; wakeWord?: boolean }): void
  stamp(requestId: string, clock: VoiceClockName | "transcript", at?: number): void
  end(requestId: string, end: VoiceRunEnd): void
  latency(days: number): VoiceLatencyReport
}
```

The file is `voice-<requestId>.jsonl` in `dir`; the requestId is kept only when it matches `/^[A-Za-z0-9-]{1,64}$/` (else the recorder does nothing: never a path built from a foreign string). Each line is `JSON.stringify` followed by `\n`, appended with `appendFileSync`. A summary line is `{ t: "summary", requestId, startedAt, startedBy, stt, kind, shortcutKind?, orderChars, model, ok, ignored?, clocks }`.

- [ ] **Step 7: Run the tests of the recorder**

Run: `bun test --cwd packages/daemon --timeout 20000 tests/voice-clocks.test.ts`. Expected: 9 PASS.

- [ ] **Step 8: Wire the daemon (tests first)**

`voice-live-route.test.ts` starts the server in memory as the other route tests of the folder do (read `computer-use-cancel-route.test.ts` for the harness: a temporary database, a `ThinnyOrchestrator`, a port 0) with an assistant whose supervisor answers a fixed text, and checks:

1. A socket message `{ type: "voice.partial", requestId: "r1", text: "recharge", seq: 1, at: Date.now() }` followed by 300 ms makes the daemon emit `voice.shortcut` with `kind: "reload"`; the Computer Use runner given to the test received the `key` command.
2. A message with a foreign `requestId` ("../../x") is ignored.
3. `POST /api/assistant/message` with `{ text: "bonjour", source: "voice", requestId: "r2", startedBy: "hotkey_hold", speechEndedAt, committedAt }` answers 200, and the folder of runs of the test (the recorder takes its folder from an option of the orchestrator; default `join(home(), ".thinnytt", "runs")`) holds `voice-r2.jsonl` with a summary of kind `turn`.
4. `GET /api/voice/latency?days=7` answers `{ report }` with the three groups (empty ones count 0).
5. A message `{ type: "voice.clock", requestId: "r2", clock: "feedback", at }` stamps the clock.

- [ ] **Step 9: Implement the wiring**

- `server.ts`, socket `message`: `voice.partial` calls `void assistant.considerVoicePartial(...)`, guarded by the same try; `voice.clock` calls `orchestrator.stampVoiceClock(requestId, clock, at)` when `clock` is one of the six names.
- `AssistantInput` gains `voice?: VoiceRequestMeta`. `/api/assistant/message` copies `requestId`, `speechEndedAt`, `committedAt`, `startedBy`, `stt`, `wakeWord` of the body into it.
- `Assistant.handleMessage`: for `source === "voice"` with `input.voice?.requestId`, `voiceClocks.open(requestId, ...)` at the entry (no-op when already open); after the shortcut hook or the turn: `end(...)`. The first text of the reply stamps `answer` (in `finalizeReply`, when the reply is not empty); the end of the turn stamps `done`; the text of the order received stamps `transcript`.
- `considerVoicePartial`: a tracker by `requestId` (a `Map`, emptied by `onFinal` and by a timeout of 30 s); one timer by tracker for `dueAt`; on `run`: the same path as `runVoiceShortcut` (the settings, the owner rules, the mode of D10) then `broadcast({ type: "voice.shortcut", payload: { requestId, kind, ok, at } })`, `voiceClocks.open(...)`, `voiceClocks.stamp(requestId, "action", Date.now())`. A partial does not open a turn.
- `handleMessage` at the commit: when the request had a tracker, `onFinal(text)` replaces the plain `matchLocalCommand`: `run` runs the shortcut at once, and a non-empty `remainder` goes on to the model (an empty remainder ends the request: nothing is said beyond the sentence of the shortcut).
- The orchestrator builds `VoiceClockRecorder` with `dir: join(home(), ".thinnytt", "runs")` unless an option of the constructor says otherwise, and exposes `stampVoiceClock`.
- `GET /api/voice/latency`: `days` is read as an integer from 1 to 90 (default 7).

- [ ] **Step 10: The two scripts**

`scripts/voice-replay.ts`: reads `~/.thinnytt/runs`, builds a recorder on that folder and prints the table of `latency(days)` (three rows, the columns of D5) and the last 20 summaries (the request id, the kind, the clocks; never a text). `--days N`.

`scripts/bench-voice.ts`: as D6. It imports the server and the orchestrator of the daemon (a relative import), builds them in memory with a runner of Computer Use that answers `{ ok: true }` to every command after 5 ms and an assistant whose supervisor lane answers "Bien." after 1200 ms (the harness of `assistant.test.ts` shows how a lane is faked), sends 30 requests by scenario and prints:

```
simulator: stub model (1200 ms), stand-in helper
scenario      n   transcript->action p50 / p95   transcript->answer p50 / p95
scroll_live  30   ...
scroll_end   30   ...
turn         30   ...
```

`--out <file>` writes the raw summaries as JSON lines.

`package.json`: `"voice:replay": "bun scripts/voice-replay.ts"`, `"bench:voice": "bun scripts/bench-voice.ts"`.

- [ ] **Step 11: Typecheck, tests, commit**

Run: `bun run --cwd packages/daemon typecheck && bun test --cwd packages/daemon --timeout 20000 tests/voice-shortcuts-live.test.ts tests/voice-clocks.test.ts tests/voice-live-route.test.ts tests/assistant.test.ts tests/assistant-speech.test.ts tests/local-commands-runner.test.ts`, then `bun run bench:voice`.
Expected: PASS; the bench prints its three lines.

`git add -A packages/daemon scripts package.json && git commit -m 'feat(voice): horloges de la voix et raccourcis pendant la parole'`

---

### Task 3: The readiness report and the doctor (lane A, after Task 2)

**Files:**
- Create: `packages/daemon/src/readiness.ts`, `scripts/doctor.ts`
- Modify: `packages/daemon/src/server.ts` (two routes), `packages/daemon/src/orchestrator.ts` (the wiring)
- Modify: `package.json`
- Test: `packages/daemon/tests/readiness.test.ts`

**Interfaces:**
- Consumes (Task 1): `ReadinessReport`, `ReadinessCheck`, `ShellReadiness`, `readinessSentence`, `READINESS_CHECK_IDS`.
- Produces: `class ReadinessService`, `GET /api/readiness`, `POST /api/shell/readiness`, the event `readiness.updated`, `~/.thinnytt/readiness.json`, `bun run doctor [--lang en]`, and for Task 7 `orchestrator.readiness.sentencesFor(ids, lang)`.

- [ ] **Step 1: Write the failing tests**

```ts
test("the report says what is missing and how to fix it", async () => {
  const service = new ReadinessService({
    getSettings: () => ({ ...DEFAULT_SETTINGS, computerUseEnabled: true }),
    probeHelper: async () => ({ accessibility: false, screenRecording: true }),
    helperInstalled: () => true,
    assistantConfigured: () => true,
    now: () => 1_000_000,
  });
  await service.setShell({ microphone: true, speechRecognition: false, hotkey: true, wakeWord: false, at: 1_000_000 });
  const report = await service.report();
  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
  expect(byId.accessibility).toEqual({ id: "accessibility", state: "problem", fix: { kind: "system_settings", url: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" } });
  expect(byId.screen_recording.state).toBe("ok");
  expect(byId.speech_recognition.state).toBe("problem");
  expect(byId.way_to_talk.state).toBe("ok");       // the hotkey is registered
  expect(byId.shell_link.state).toBe("ok");
  expect(report.ok).toBe(false);
});
```

And these cases:
2. Without the shell (no post in the last five minutes), `microphone`, `speech_recognition`, `way_to_talk` and `shell_link` are `optional`, and `ok` stays true.
3. `assistant_key` is `problem` with the fix `{ kind: "assistant" }` when no provider is configured, `ok` otherwise. The report never holds a key: `JSON.stringify(report)` does not contain the string of a key given to the test (build that string at run time from pieces).
4. `helper` is `problem` when `helperInstalled` answers false.
5. The helper is probed at most once a minute while Computer Use is on, and never while it is off (then `accessibility` and `screen_recording` are `optional`).
6. `readiness.json` (the path is an option of the constructor, `filePath`) is written when the report changes and not when it does not (compare the mtime).
7. Each failure of the report has a sentence in both languages, by `sentencesFor(["accessibility"], "fr")`.
8. The route: `GET /api/readiness` answers `{ report }`; `POST /api/shell/readiness` with a body of four booleans answers 204 and makes the daemon emit `readiness.updated`.

- [ ] **Step 2: Run them and see them fail**

Run: `bun test --cwd packages/daemon --timeout 20000 tests/readiness.test.ts`. Expected: FAIL.

- [ ] **Step 3: Write the service**

```ts
export interface ReadinessServiceOptions {
  getSettings: () => ThinnySettings;
  /** What the helper says of its permissions; null when it cannot be asked. */
  probeHelper: () => Promise<{ accessibility: boolean; screenRecording: boolean } | null>;
  helperInstalled: () => boolean;
  assistantConfigured: () => boolean;
  now?: () => number;
  filePath?: string;
}

export class ReadinessService {
  constructor(options: ReadinessServiceOptions)
  /** The shell posts what it knows. */
  setShell(readiness: ShellReadiness): Promise<void>
  /** The report as it stands: the helper is asked again at most once a minute. */
  report(): Promise<ReadinessReport>
  /** Asks the helper again whatever the cache: before a voice request and before a Computer Use run (D7). */
  refresh(): Promise<ReadinessReport>
  /** The sentences of the checks in a state of problem, in the language of the console. */
  sentencesFor(ids: ReadonlyArray<ReadinessCheckId>, lang: "fr" | "en"): string[]
  /** The ids in a state of problem. */
  problems(): ReadinessCheckId[]
}
```

`report()` builds the eight checks in the order of `READINESS_CHECK_IDS`:
`screen_recording` and `accessibility` from the helper (`problem` when false, `ok` when true, `optional` when Computer Use is off or the helper answered null); `microphone` and `speech_recognition` from the shell (`optional` without the shell); `assistant_key`; `helper`; `shell_link` (`ok` when the shell posted in the last five minutes, else `optional`); `way_to_talk` (`ok` when the hotkey is registered or the wake word is on).

When the report differs from the last one written, it is written to the file and the change is returned to the caller (the orchestrator broadcasts `readiness.updated`).

- [ ] **Step 4: The routes and the wiring**

- `server.ts`: `GET /api/readiness` answers `{ report: await orchestrator.readiness.report() }`; `POST /api/shell/readiness` reads `{ microphone, speechRecognition, hotkey, wakeWord }` (each `boolean | null`), calls `setShell({ ...parsed, at: Date.now() })`, broadcasts the event and answers 204.
- `orchestrator.ts`: builds the service with `probeHelper` running the helper for its `status` command through the same runner Computer Use uses (`ComputerUseService.getStatus()` already answers `accessibility` and `screenRecording`: reuse it), `helperInstalled` from the path of the helper, `assistantConfigured` from what the daemon already knows of the lanes of the assistant, `filePath: join(home(), ".thinnytt", "readiness.json")`.
- Before a voice request (`Assistant.handleMessage` with `source === "voice"`) and before each Computer Use run (`executeAction` and `executeBatch` when an acting action is in it), call `readiness.refresh()` but never await more than 300 ms: `Promise.race([refresh, sleep(300)])`.

- [ ] **Step 5: The doctor**

`scripts/doctor.ts`: reads the port and the token of `~/.thinnytt/daemon.json` (never prints the token), calls `GET /api/readiness`, prints in French (`--lang en` for English): one line by check, the dot of the state, the sentence of each problem and the page or the tab to open, then "Rien ne manque." or "N points à corriger." Exits 0 when `ok`, 1 when a problem exists, 2 when the daemon does not answer.

`package.json`: `"doctor": "bun scripts/doctor.ts"`.

- [ ] **Step 6: Typecheck, tests, commit**

Run: `bun run --cwd packages/daemon typecheck && bun test --cwd packages/daemon --timeout 20000 tests/readiness.test.ts tests/computer-use-run.test.ts tests/assistant.test.ts`.
Expected: PASS.

`git add -A packages/daemon scripts package.json && git commit -m 'feat(daemon): état de préparation et docteur'`

---

### Task 4: The ink in the shell (lane B)

**Files:**
- Create: `macos/ThinnyShell/src/ThinnyInkOverlay.h`, `macos/ThinnyShell/src/ThinnyInkOverlay.m`
- Modify: `macos/ThinnyShell/src/DaemonBridge.h`, `DaemonBridge.m` (the chain of events at 483-536; a new delegate method), `AppDelegate.m` (one overlay, fed by the bridge)
- Modify: `scripts/build-app.sh` only if the sources of the shell are listed by name
- Create: `macos/ThinnyShell/tests/ink-main.m`, `tests/native-ink.test.ts`

**Interfaces:**
- Consumes (Task 1): `ComputerUseInkEvent`, `ComputerUseInkShape` (the JSON of the event, read as `NSDictionary`).
- Produces:

```objc
// ThinnyInkGeometry: Foundation and CoreGraphics only, no window, so a probe can render it.
/// The frame of a shape clipped to its display; CGRectNull when the shape is entirely outside.
CGRect ThinnyInkFrame(NSDictionary *shape, CGRect display);
/// The points of an arrow: the tip and the tail, the tail placed by default below and left of the tip when none is given.
BOOL ThinnyInkArrow(NSDictionary *shape, CGRect display, CGPoint *tip, CGPoint *tail);
/// Renders the shapes into a bitmap (points, a scale of 2), for the probe and the sheet.
CGImageRef ThinnyInkRender(NSArray<NSDictionary *> *shapes, CGRect canvas, CGColorRef accent) CF_RETURNS_RETAINED;

// ThinnyInkOverlay: the panels.
@interface ThinnyInkOverlay : NSObject
- (instancetype)initWithAccent:(NSColor *)accent;
/// { shapes: [...], ttlMs, clearAll }
- (void)apply:(NSDictionary *)event;
- (void)clear;
/// The numbers of the panels on screen (the tests).
- (NSArray<NSNumber *> *)visiblePanels;
@end
```

- DaemonBridge: `} else if ([type isEqualToString:@"computer_use.ink"]) { ... [self.delegate daemonBridge:self didReceiveInk:event]; }` with `@optional - (void)daemonBridge:(DaemonBridge *)bridge didReceiveInk:(NSDictionary *)event;`
- AppDelegate: owns the overlay and forwards.

- [ ] **Step 1: Write the probe and its failing test**

`tests/native-ink.test.ts` compiles `macos/ThinnyShell/tests/ink-main.m` with the sources of the shell it needs (`ThinnyInkOverlay.m`, and no `main.m`), as `tests/native-slime.test.ts` does (read it for the command and the stand-ins), feeds lines on stdin and reads `key=value` lines on stdout.

The probe answers these lines:

| stdin | stdout expected |
| --- | --- |
| `frame point x=100 y=200 w=800 h=600` | `frame=84,184,32,32` (a dot of 10 with its halo, centred) |
| `frame point x=-50 y=200 w=800 h=600` | `frame=null` |
| `frame circle x=100 y=100 w=200 h=80` | `frame=92,92,216,96` (8 of margin) |
| `frame circle x=780 y=580 w=200 h=80` (crosses the edge of a display of 800 x 600) | `frame=772,572,28,28` (clipped) |
| `arrow x=400 y=300` | `tip=400,300 tail=280,440` (120 left, 140 down) |
| `arrow x=20 y=20` (the default tail would leave the display at its left) | `tip=20,20 tail=140,160` (120 right, 140 down) |
| `render <path>` | writes the PNG of a canvas of 800 x 600 with the six kinds and answers `render=ok` |
| `overlay apply` then `overlay panels` | `panels=1` |
| `overlay clear` then `overlay panels` | `panels=0` |

The arrow: the tail defaults to the tip moved 140 down and 120 to the left when that point fits the display; when it does not, 140 down and 120 to the right; when neither fits, 140 up and 120 to the left; else the centre of the display.

- [ ] **Step 2: Run and see it fail**

Run: `cd tests && bun test --timeout 20000 native-ink.test.ts`. Expected: FAIL (the sources do not exist).

- [ ] **Step 3: Write the geometry and the overlay**

D14: one `NSPanel` by display that has ink (`NSWindowStyleBorderless`, `NONACTIVATING`, `floating` level minus one step so the Slime stays above, `collectionBehavior` with `CanJoinAllSpaces` and `FullScreenAuxiliary`, `ignoresMouseEvents = YES`, `opaque = NO`, `backgroundColor = clear`); the shapes are layers (`CAShapeLayer` for the strokes, `CATextLayer` for a label on a pill); a fade of 160 ms in and out; each panel hides itself when its last shape is gone.

Colours: the accent of the console (`accent` given at the construction: AppDelegate reads the accent the shell already uses for its rings, or the control accent of the system), a stroke of 3, a halo of alpha 0.25.

- [ ] **Step 4: Run and see it pass**

Run: `cd tests && bun test --timeout 20000 native-ink.test.ts && bun test --timeout 20000 native-slime.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

`git add -A macos tests scripts && git commit -m 'feat(shell): calque de dessin pour le mode guide'`

---

### Task 5: The press by Accessibility in the helper (lane B, after Task 4)

**Files:**
- Modify: `macos/ThinnyCUA/main.m` (`find-elements` and `click-element` at 748-847)
- Test: `tests/native-cua.test.ts` (it already compiles and drives the helper: add its cases)

**Interfaces:**
- Consumes: the flag `--press mouse` (default `auto`).
- Produces: `click-element` answers `{ ok, pressedBy: "accessibility" | "mouse", verified: true | false | null, rect: { x, y, width, height }, ... }`; `find-elements` answers, for each element, `x`, `y`, `width`, `height` beside its fields of today.

- [ ] **Step 1: Write the failing tests**

`tests/native-cua.test.ts` never spawns a command that acts on the screen (its tripwire keeps `click-element` out), so the proof is by pure static functions of `main.m`, called through the probe that includes it: `ThinnyClickUsePress(pressFlag, clicks, targetIsFrontmost, hasPressAction)` (yes only with `auto`, one click, the frontmost application and a press action; no for two clicks, another application, no press action, or `mouse`), `ThinnyClickPressedBy`, `ThinnyElementRect`, `ThinnyClickResult`, the entry of `find-elements` with its rect, and the threshold of `verified`. The real press is proven by the first real use after the deployment.

- [ ] **Step 2: Run and see it fail**

Run: `cd tests && bun test --timeout 20000 native-cua.test.ts`. Expected: FAIL (no `pressedBy`).

- [ ] **Step 3: Implement**

In `click-element`, once the element is found: the press path is taken only with `--press auto` (the default), one click, the frontmost application (a press never activates the app, so a following `type` or `key` would go elsewhere: ruling R22) and a `kAXPressAction` on the element. Then `AXUIElementPerformAction` answers `pressedBy: "accessibility"` without moving the pointer. `verified` compares the miniature of the screen taken before the press and 250 ms after (the code of `screen-signature`, 64 x 36), counts a change only past 0.5 % of the cells, and is `null` without Screen Recording (then there is no wait). `kAXErrorCannotComplete` answers `uncertain: true` and never falls back (the action would run twice). In every other case the path of today (`performClickAtPoint`, after activation) answers `pressedBy: "mouse"`.

- [ ] **Step 4: Run and see it pass**

Run: `cd tests && bun test --timeout 20000 native-cua.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

`git add -A macos tests && git commit -m 'feat(helper): appui par Accessibilité avant le clic simulé'`

---

### Task 6: The three modes, the target and the action guide (lane A, after Task 3)

**Files:**
- Modify: `packages/daemon/src/computer-use.ts` (`getConfig` at 257, the constructor at 271, `getStatus` at 367, `executeAction` at 418, `executeBatch` at 733), `packages/daemon/src/computer-use-tools.ts` (the schemas at 15-232, `TOOL_ACTIONS` at 235, `computerBatchFromTool` at 348), `packages/daemon/src/local-commands-runner.ts`, `packages/daemon/src/orchestrator.ts` (`getConfig` gains `mode`; the emit of the ink)
- Test: `packages/daemon/tests/computer-use-modes.test.ts`, `packages/daemon/tests/local-commands-runner.test.ts` (its cases), `packages/daemon/tests/computer-use-command.test.ts`

**Interfaces:**
- Consumes (Task 1): `ComputerUseMode`, `ComputerUseGuideInk`, `ComputerUseInkEvent`, the new fields of the request and of the result.
- Produces:
  - `ComputerUseService` options gain `onInk?: (event: ComputerUseInkEvent) => void` and `onClock?: (clock: "pointer" | "action", at: number) => void`; `getConfig` gains `mode: ComputerUseMode`;
  - `executeAction` and `executeBatch` behave as below; the acting actions are those of `MUTATING_ACTIONS`;
  - the tool `computer_guide` with the arguments `ink`, `x`, `y`, `rect`, `fromX`, `fromY`, `caption`; `computer_click_element` gains `press`;
  - `runLocalCommand` runs the thirteen new kinds.

- [ ] **Step 1: Write the failing tests**

`computer-use-modes.test.ts` (a service built with a `runner` that records its calls, as `computer-use-run.test.ts` does):

1. `guide`: `executeAction({ action: "click", x: 10, y: 20 })` answers `{ ok: false, refused: true, reason: "guide_mode" }` and the runner received nothing; `executeAction({ action: "screenshot" })` calls the runner.
2. `guide`: `executeAction({ action: "guide", ink: "circle", rect: { x: 10, y: 10, width: 100, height: 50 } })` answers `ok: true` and `onInk` received `{ shapes: [{ kind: "circle", rect }], ttlMs: 8000, clearAll: false }`; the runner received nothing.
3. `guide`: `ink: "clear"` sends `{ shapes: [], ttlMs: 0, clearAll: true }`.
4. `guide`: a rect outside the screens (`x: -5000`) answers `ok: false` with an error that says the mark is outside the displays.
5. `guide`: `ink: "arrow", x: 400, y: 300, fromX: 100, fromY: 500` sends the tip and the tail; `ink: "label"` with 61 characters is refused.
6. `dry_run`: `click` answers `{ ok: true, simulated: true, target: { x: -4, y: 6, width: 28, height: 28 } }` (a ring of 28 around the point) and `onInk` received the ring with `ttlMs: 2500`; `type` answers `simulated: true` with a summary that says how many characters and whether Return would be pressed; `wait` runs.
7. `live`: `click` makes `onInk` receive the target marker (`kind: "target"`, `tip`, `ttlMs: 900`) before the runner is called, and `onClock` receive `("pointer", t)` then `("action", t)`.
8. `executeBatch`: `defaultDelayMs` unset gives 60 between two steps (the test reads the delay through a spy of the sleep the service already uses); the result carries `mode`.
9. The tool: `computerBatchFromTool({ steps: [{ action: "guide", ink: "point", x: 1, y: 2 }] })` keeps the step; the schema of `computer_click_element` accepts `press`.

- [ ] **Step 2: Run and see it fail**

Run: `bun test --cwd packages/daemon --timeout 20000 tests/computer-use-modes.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement (D10, D11, D12)**

`executeAction` at its entry:

```ts
const mode = this.getConfig().mode ?? "live";
if (req.action === "guide") {
  const event = guideInkEvent(req, this.displays());
  if ("error" in event) return { ok: false, action: "guide", refused: true, error: event.error, reason: "outside_displays" };
  this.options.onInk?.(event);
  return { ok: true, action: "guide", data: event, mode };
}
if (mode !== "live" && MUTATING_ACTIONS.has(req.action)) {
  if (mode === "guide") return { ok: false, action: req.action, refused: true, error: "guide_mode", reason: "guide_mode", mode };
  return this.simulate(req, mode);        // dry_run: the read-only parts call the runner, nothing is posted
}
if (mode === "live" && (req.action === "click" || req.action === "click_element")) {
  this.options.onInk?.(targetMarker(req));  // the marker is sent first; the action does not wait for it
  this.options.onClock?.("pointer", Date.now());
}
```

`displays()` comes from the last status of the helper (the frame of each display) or defaults to one display of 1440 x 900 at the origin. `guideInkEvent` is a pure function of the module (exported for the tests): the TTL is 8000, and 10000 for a label and a highlight; the arrow places its tail as the geometry of the shell does; the caption is cut to 60 characters.

After an acting action acknowledged by the helper in `live`: `this.options.onClock?.("action", Date.now())`.

`executeBatch`: `defaultDelayMs` unset gives 60 (the clamp of 3000 stays); in `guide` the acting steps are refused and the batch goes on (they count as errors when `stopOnError` is on, as any refused step does).

The tools: `computer_guide` (described as: "Shows where a thing is on the screen with a mark, without acting: a point, a circle, a highlight, an arrow or a label. Use it to guide the owner instead of clicking."), added to `TOOL_ACTIONS` and to the names the tools of the assistant accept; `computer_click_element` gains `press` (`auto` or `mouse`).

`local-commands-runner.ts`:

| kind | what runs |
| --- | --- |
| `fullscreen` | `key` `ctrl+cmd+f` |
| `next_space` | `key` `ctrl+right` |
| `previous_space` | `key` `ctrl+left` |
| `mission_control` | `key` `ctrl+up` |
| `show_desktop` | `key` `f11` |
| `next_window` | `key` `cmd+\`` |
| `minimize` | `key` `cmd+m` |
| `cut` | `key` `cmd+x` |
| `new_window` | `key` `cmd+n` |
| `clear_ink` | `onInk({ shapes: [], ttlMs: 0, clearAll: true })` and the sentence "L'écran est effacé." / "The screen is cleared." |
| `mode_guide`, `mode_dry_run`, `mode_live` | the settings are patched (`computerUseMode`), the ink is cleared, and the sentence says the mode ("Mode guide : je montre sans agir.", "Mode essai : je montre la cible sans agir.", "Mode normal : j'agis.") |

Read the format the helper gives `key` (its `performKeyPress`) before writing the combos. A shortcut that acts is refused in `guide` with one spoken sentence ("Mode guide : je montre sans agir. Dis mode normal pour agir."), except the three that change the mode.

- [ ] **Step 4: Run the tests**

Run: `bun run --cwd packages/daemon typecheck && bun test --cwd packages/daemon --timeout 20000 tests/computer-use-modes.test.ts tests/local-commands-runner.test.ts tests/computer-use-command.test.ts tests/computer-use-run.test.ts tests/computer-use-guard.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

`git add -A packages/daemon && git commit -m 'feat(computer-use): modes guide et essai, cible et action de guidage'`

---

### Task 7: The decider and where its questions are asked (lane A, after Task 6)

**Files:**
- Create: `packages/daemon/src/decider.ts`
- Modify: `packages/daemon/src/computer-use.ts` (`executeBatch`, `executeAction`), `packages/daemon/src/assistant.ts` (`handleMessage`, `executeTool`, the proposal of an approval), `packages/daemon/src/orchestrator.ts` (the wiring)
- Test: `packages/daemon/tests/decider.test.ts`, `packages/daemon/tests/computer-use-decider.test.ts`, `packages/daemon/tests/assistant-guide-order.test.ts`

**Interfaces:**
- Consumes (Task 1): `DeciderVerdictDto`, `deciderMode`, `computerUseRequireApproval`.
- Produces:

```ts
export type DeciderKind = "for_me" | "done" | "risky" | "stale";

export type DeciderContext =
  | { kind: "for_me"; text: string; wakeWord: boolean; hotkey: boolean }
  | { kind: "done"; steps: ReadonlyArray<{ acting: boolean; visibleChange: boolean | null }> }
  | { kind: "risky"; action: ComputerUseActionName; targetName: string | null; targetRole: string | null; fieldType: "secure" | "text_area" | "text_field" | null; lineBreak: boolean }
  | { kind: "stale"; before: string | null; after: string | null };

export interface DeciderOptions {
  getMode: () => "local" | "model";
  /** Asks the model of the assistant without tools; null when there is no lane or it failed. */
  askModel?: (kind: DeciderKind, facts: string) => Promise<string | null>;
  now?: () => number;
  timeoutMs?: number;
}

export class Decider {
  constructor(options: DeciderOptions)
  ask(context: DeciderContext): Promise<DeciderVerdictDto>
}

export function localVerdict(context: DeciderContext, now?: () => number): DeciderVerdictDto;
/** The share of cells that differ between two signatures of the screen; null when one is missing. */
export function signatureChange(before: string | null, after: string | null): number | null;
```

- [ ] **Step 1: Write the failing tests of the local answers**

```ts
test("for_me is true with the wake word or the key", () => {
  expect(localVerdict({ kind: "for_me", text: "quelle heure est-il", wakeWord: true, hotkey: false }).answer).toBe(true);
  expect(localVerdict({ kind: "for_me", text: "bonjour, quel temps demain", wakeWord: false, hotkey: false }).answer).toBe(true);   // a word that calls, or a question
  expect(localVerdict({ kind: "for_me", text: "je pense que oui", wakeWord: false, hotkey: false }).answer).toBe(false);
  expect(localVerdict({ kind: "for_me", text: "recharge", wakeWord: false, hotkey: false }).answer).toBe(true);   // a phrase of the shortcuts
});

test("done says whether the batch changed the screen", () => {
  expect(localVerdict({ kind: "done", steps: [{ acting: true, visibleChange: true }] }).answer).toBe(true);
  expect(localVerdict({ kind: "done", steps: [{ acting: true, visibleChange: true }, { acting: true, visibleChange: false }] }).answer).toBe(false);
  expect(localVerdict({ kind: "done", steps: [{ acting: false, visibleChange: null }, { acting: true, visibleChange: null }] }).answer).toBeNull();
});

test("risky reads the name of the target and the kind of text", () => {
  expect(localVerdict({ kind: "risky", action: "click_element", targetName: "Envoyer", targetRole: "button", fieldType: null, lineBreak: false }).answer).toBe(true);
  expect(localVerdict({ kind: "risky", action: "type", targetName: null, targetRole: null, fieldType: "text_area", lineBreak: true }).answer).toBe(true);
  expect(localVerdict({ kind: "risky", action: "type", targetName: "Recherche", targetRole: "text_field", fieldType: "text_field", lineBreak: false }).answer).toBe(false);
  expect(localVerdict({ kind: "risky", action: "click_element", targetName: "OK", targetRole: "button", fieldType: null, lineBreak: false }).answer).toBe(false);
  expect(localVerdict({ kind: "risky", action: "open_url", targetName: null, targetRole: null, fieldType: null, lineBreak: false }).answer).toBeNull();
});

test("stale reads the share of the screen that changed", () => {
  expect(signatureChange("a".repeat(100), "a".repeat(100))).toBe(0);
  expect(signatureChange("a".repeat(100), "b".repeat(40) + "a".repeat(60))).toBe(0.4);
  expect(signatureChange("a".repeat(100), null)).toBeNull();
  expect(localVerdict({ kind: "stale", before: "a".repeat(100), after: "b".repeat(40) + "a".repeat(60) }).answer).toBe(true);    // over 35 %
  expect(localVerdict({ kind: "stale", before: "a".repeat(100), after: "b".repeat(5) + "a".repeat(95) }).answer).toBe(false);   // under 10 %
});
```

- [ ] **Step 2: Run and see it fail**

Run: `bun test --cwd packages/daemon --timeout 20000 tests/decider.test.ts`. Expected: FAIL.

- [ ] **Step 3: Write the decider (D15)**

The local answers, with their confidences:

| kind | answer | confidence | when |
| --- | --- | --- | --- |
| `for_me` | true | 0.9 | wake word or key |
| `for_me` | true | 0.6 | the order begins with a word that calls the assistant (`thinnytt`, `thinny`, `bonjour`, `hello`, `hey`), holds a question mark in its raw form or one of the words of a question (`quel`, `quelle`, `quand`, `ou`, `combien`, `pourquoi`, `comment`, `who`, `what`, `when`, `where`, `why`, `how`), or is a phrase of the shortcuts |
| `for_me` | false | 0.6 | otherwise |
| `done` | true | 0.5 | every acting step changed the screen |
| `done` | false | 0.7 | the last acting step changed nothing |
| `done` | null | 0.5 | otherwise |
| `risky` | true | 0.8 | the name of the target, the role or the text holds a risky word: envoyer, supprimer, payer, paiement, acheter, achat, commander, transferer, publier, mot de passe, send, delete, remove, pay, purchase, buy, checkout, submit, sign in, password |
| `risky` | true | 0.5 | a line break that presses Return in a text area |
| `risky` | false | 0.9 | the fast path: a button whose name holds no risky word, or one plain line in a text field whose name holds no risky word |
| `risky` | null | 0.5 | otherwise |
| `stale` | true | 0.7 | over 0.35 of the miniature changed |
| `stale` | false | 0.8 | under 0.10 |
| `stale` | null | 0.5 | otherwise |

The model backend: `askModel(kind, facts)` receives the facts in English without the text of the order (its length and its words of question only, for `for_me`; the name of the target and the kind of action for `risky`; the counts for `done` and `stale`) and must answer one JSON object `{ "answer": true | false | null }`. A failure, a timeout (`timeoutMs`, default 2500) or an answer that does not parse falls back to `localVerdict`, and `backend` says `local`. With `deciderMode: "local"`, or without `askModel`, every answer is local.

- [ ] **Step 4: The wiring (tests first)**

`computer-use-decider.test.ts`:
1. `stale`: a batch of three acting steps whose signatures change by 0.5 between the second and the third stops with `stopped: "stale"` and the third step is not run; the model would be told to look again (the step event carries `stopped: "stale"`). `stale` is never asked to the model (`askModel` is not called).
2. `risky` on the fast path: a batch of ten ordinary steps calls `askModel` zero times; each result carries `risk` with `backend: "local"` and `answer: false`.
3. `risky` off the fast path: a step whose target is named "Envoyer" calls `askModel` once with `kind: "risky"`; while the answer is awaited the preparation of the step is already under way (the test's `askModel` resolves after the test's runner was called once); the step event carries `risk`.
4. With `computerUseRequireApproval: true` and a verdict `risky: true` of 0.8, the option `confirm` of the service is called with the risk before the step; denied, the step is refused with `reason: "owner_denied"` and `ok: false`; granted, it runs. With the switch off, `confirm` is never called.
5. `done`: a batch of two acting steps asks `done` once at its end, and the result carries `done`; a batch of one step does not ask it; an answer that comes after 900 ms gives `done: null`.
6. In `guide` nothing is asked: no `risky`, no `done`.

`assistant-guide-order.test.ts`:
1. "montre moi où est le bouton envoyer" by voice runs its turn with the acting tools refused: `computer_click` answers `refused: true, reason: "guide_mode"` for that turn alone, and the next turn acts again.
2. The prompt of that turn holds the sentence: "Guide the owner: show where the thing is with computer_guide. Do not act: clicks, typing and keys are refused for this turn."
3. `for_me`: a voice request with `voice.startedBy` absent and no wake word, whose order "je pense que oui" is judged false, answers without a turn: no call to the model, the request counts as `ignored` in its summary of clocks, and one sentence is said ("Je ne crois pas que c'était pour moi.").
4. With the wake word or the key, `for_me` is not asked.
5. A refusal for a permission: when Computer Use answers an error of permission (the text of the helper says that Accessibility or Screen Recording is missing), the reply holds the sentence of `readinessSentence` and an action `{ tool: "open_settings", ok: true, summary: "Ouvrir Réglages", target: "accessibility" }`.

- [ ] **Step 5: Implement the wiring (D13, D16, D17)**

- `ComputerUseService` options gain `decider?: Decider` and `confirm?: (ask: { title: string; detail: string; risk: DeciderVerdictDto }) => Promise<boolean>`.
- `executeBatch`: from the second step, `stale` compares the signature taken at the end of the previous step (the one `visibleChangeAfter` already takes) with the one taken before this one; true stops the batch with `stopped: "stale"`. Before each acting step in `live`, `risky` is started in parallel with the preparation of the step and awaited at most until the step is ready; the verdict goes on the result and on the step event. When `requireApproval` is on and the verdict is `true` with a confidence of 0.6 or more, `confirm` is awaited before the step. At the end of a batch of two acting steps or more, `done` is awaited at most 900 ms.
- `orchestrator.ts`: builds the `Decider` with `getMode: () => settings.deciderMode`, `askModel` through the lane of the assistant (a small method of `Assistant`: `askDecider(kind, facts)`, with no tool and 80 tokens at most), and `confirm` through the approval of the owner that already exists for a tool (the proposal of `policy-guard.ts`: create the request, wait for its resolution, true when approved).
- `assistant.ts`: `handleMessage` asks `for_me` when `source === "voice"`, `input.voice?.wakeWord` is not true and `startedBy` is not `hotkey_tap` nor `hotkey_hold` (the always-on microphone and the standby after a reply); a false answer ends the request with the sentence. `isGuideOrder(input.text)` sets a flag of the turn: the prompt gains the sentence of the test and `executeTool` refuses the acting tools of Computer Use with `reason: "guide_mode"`.
- D8: the error of a permission, read in `executeTool` (the result of a Computer Use tool whose `error` names a permission), adds the action `open_settings` and the sentence to the reply.

- [ ] **Step 6: Run the tests, typecheck, commit**

Run: `bun run --cwd packages/daemon typecheck && bun test --cwd packages/daemon --timeout 20000 tests/decider.test.ts tests/computer-use-decider.test.ts tests/assistant-guide-order.test.ts tests/computer-use-modes.test.ts tests/assistant.test.ts tests/computer-use-guard.test.ts`. Expected: PASS.

`git add -A packages/daemon && git commit -m 'feat(daemon): décideur à quatre questions et mode guide pour un tour'`

---

### Task 8: The tap, the hold, the partials and the clocks in the shell (lane B, after Task 5)

**Files:**
- Modify: `macos/ThinnyShell/src/VoiceController.m`, `macos/ThinnyShell/src/DaemonBridge.h`, `DaemonBridge.m`, `macos/ThinnyShell/src/AppDelegate.m` (`handleVoiceToggle` at 514)
- Create: `macos/ThinnyShell/tests/voice-hold-main.m`, `tests/native-voice-hold.test.ts`

**Interfaces:**
- Consumes (Task 1): `VoiceRequestMeta`, `VoiceStartedBy`, `VoiceClockName`; (Task 2) the socket messages `voice.partial` and `voice.clock`; (Task 3) `POST /api/shell/readiness`.
- Produces: the messages the shell sends (below), and nothing read by the other tasks.

- [ ] **Step 1: Write the probe and its failing test**

`tests/native-voice.test.ts` already compiles `macos/ThinnyShell/tests/voice-recognition-main.m` with stand-ins for `SFSpeechRecognizer` (read it: the command, the stand-ins by `class_replaceMethod`). The new probe `voice-hold-main.m` does the same with `AVAudioEngine`, injects the state of the Space key by a block (`[VoiceController setKeyStateProvider:^BOOL{ ... }]` for the tests: a hook that returns the state read by `CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, kVK_Space)` in production) and an injectable clock, then prints one line by scenario:

| scenario | line expected |
| --- | --- |
| the key is down 100 ms, then up (a tap), speech then silence | `tap=committed_after_silence silence=1200` |
| the key is down 700 ms, then up (a hold) | `hold=committed_at_release` |
| the state never reads down | `unreadable=tap` |
| a tap while a request is open after its first 300 ms | `tap_again=committed_at_once` |
| three partials then the final | `partial=3 final=1 requestId=same` |
| the state leaves listening | `clock=feedback` |

- [ ] **Step 2: Run and see it fail**

Run: `cd tests && bun test --timeout 20000 native-voice-hold.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement (D1, D2, D3, D4, D7)**

`VoiceController`:
- `static const NSTimeInterval SILENCE_COMMIT_TAP = 1.2;` beside `SILENCE_COMMIT`; `checkSilenceTimeout` uses it when the request began by the key.
- A new entry `- (void)beginHotkeyRequest` called by `handleVoiceToggle`: when no request is open, it starts listening as `toggleListening` does, marks the request `hotkey`, notes `pressDownAt` and starts a timer of 30 ms that reads the state of the key. When the key reads up: under 300 ms since the press, the request goes on as a tap (it will end at the silence, at a second tap or at the window); 300 ms or more, the request is committed at once (`stopListeningAndCommit:YES`) with `startedBy: "hotkey_hold"`. When the first three readings say up, the request is a tap and the timer stops.
- When a request is open and the key is pressed again after its first 300 ms: `stopListeningAndCommit:YES`.
- `requestId` (`NSUUID`), `startedAt`, `speechEndedAt` (`lastSpeechActivityTime` in epoch ms at the commit), `committedAt`: carried to `deliverOrder:` and to the delegate.
- The partial: where `didPartialTranscript:` is called, the delegate also receives the request id and a sequence number (a new method `voiceController:didPartialTranscript:requestId:seq:`; the old one stays).
- The clock `feedback`: when the state leaves `listening`, `[self.delegate voiceController:self didClock:@"feedback" requestId:...]`.
- `- (NSDictionary *)readiness` answers the microphone, the recognition, the hotkey and the wake word as the controller knows them.

`DaemonBridge`:
- `- (void)sendVoicePartial:(NSString *)text requestId:(NSString *)requestId seq:(NSInteger)seq;` sends `{ type: "voice.partial", requestId, text, seq, at }`.
- `- (void)sendVoiceClock:(NSString *)clock requestId:(NSString *)requestId;` sends `{ type: "voice.clock", requestId, clock, at }`.
- The message to `/api/assistant/message` and the transcribe gain the meta (`requestId`, `speechEndedAt`, `committedAt`, `startedBy`, `stt`, `wakeWord`).
- `- (void)postShellReadiness:(NSDictionary *)readiness;` posts `/api/shell/readiness` and ignores a 404 (an older daemon).

`AppDelegate`: `handleVoiceToggle` calls `beginHotkeyRequest`; the readiness is posted at the start, when the app comes back to the front, after each voice request and every 60 s.

`MainWindowController`, beside the action `openExternal` (ruling R20): the action `{ action: "openSettingsPage", check }` opens the page of System Settings of one of the four ids (`accessibility`, `screen_recording`, `microphone`, `speech_recognition`), each mapped to one exact address; anything else is ignored. The console never builds the address.

- [ ] **Step 4: Run and see it pass**

Run: `cd tests && bun test --timeout 20000 native-voice-hold.test.ts native-voice.test.ts native-wake.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit**

`git add -A macos tests && git commit -m 'feat(shell): appui bref ou maintenu, transcriptions partielles et horloges'`

---

### Task 9: The page of readiness, the notice and the button (lane C)

**Files:**
- Create: `packages/ui/src/components/settings/ReadinessPane.tsx`
- Modify: `packages/ui/src/components/settings/settingsNav.ts` (`SettingsTab` gains `"readiness"`, placed right after `"general"` in the group of preferences; its label key), `settingsStrings.ts` (fr and en), `SettingsPanel.tsx` (the page, the dot of attention), `packages/ui/src/api.ts` (`getReadiness`), `packages/ui/src/components/SimpleWorkspace.tsx`, `ConsoleShell.tsx` (the notice), `AssistantThread.tsx` (the button), `i18n.ts` (the words of the notice and of the pane that are not settings strings)
- Test: `packages/ui/tests/readiness-pane.test.tsx`, and the test that pins the count of the pages of the settings (it gains one)

**Interfaces:**
- Consumes (Task 1): `ReadinessReport`, `ReadinessCheck`, `readinessSentence`, `readinessSettingsUrl`, `readinessSettingsTab`; (Task 3) `GET /api/readiness`, the event `readiness.updated`; (Task 7) the action `{ tool: "open_settings", target }`.
- Produces: `getReadiness(): Promise<ReadinessReport>` in `api.ts`; the component `ReadinessPane`; the hook `useReadiness()` (the report, kept current by the event `readiness.updated` and read again every 60 s).

- [ ] **Step 1: Write the failing tests**

`readiness-pane.test.tsx` renders the pane with a report of two problems (`accessibility` in French, `assistant_key`) and asserts: the eight checks are listed in the order of the report with their state dot; the sentence of each problem is shown; a button "Ouvrir Réglages" stands under the accessibility check and calls `openExternalUrl` with the page of Accessibility; the check `assistant_key` shows a button that opens the page of the providers; the time of the check is shown. A report without problem shows "Tout est prêt." and no button.

The notice: a workspace whose report holds a problem that blocks the voice or Computer Use shows one sentence and two buttons ("Ouvrir Réglages", "Voir"); a report without such a problem shows no notice.

`AssistantThread`: an action `{ tool: "open_settings", ok: true, summary: "Ouvrir Réglages", target: "microphone" }` draws a button that opens the page of the microphone.

- [ ] **Step 2: Run and see it fail**

Run: `bun test --cwd packages/ui --timeout 20000 tests/readiness-pane.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement (D8, D9)**

Follow the rules of the Mac application (DESIGN.md: inset grouped cards, controls of 24 and 20 px, the dot of the state at 16 px, a hover of colour only, 150 ms). `ReadinessPane` is a list of the checks: the dot (the marks of the state dots of the theme), the name of the check, the sentence when it is a problem, and one button by problem. The notice is the `.notice` of the stylesheet with two buttons. The page wears the dot of attention while a problem exists (the mechanism already used for the providers). `openExternalUrl` opens the page of System Settings for a `system_settings` fix, and `onChangeTab(readinessSettingsTab(id))` for the other three.

- [ ] **Step 4: Run and see it pass**

Run: `bun run --cwd packages/ui typecheck && bun test --cwd packages/ui --timeout 20000 tests/readiness-pane.test.tsx tests/settings-byok.test.tsx`. Expected: PASS (the count of the pages is now one more; update the test that pins it and say so).

- [ ] **Step 5: Commit**

`git add -A packages/ui && git commit -m 'feat(ui): page de préparation, notice et bouton Ouvrir Réglages'`

---

### Task 10: The mode, the table of latency and the badges (lane C, after Task 9)

**Files:**
- Modify: `packages/ui/src/components/settings/MacControlPane.tsx` (the segmented control of the mode, the line on the marker), `VoicePane.tsx` (the table of latency, the line on the tap and the hold), `AssistantPane.tsx` (the switch local or model), `LiveLine.tsx`, `ComputerUseFeed.tsx` (the mode, the badge of a risky step, the sentence of a stale stop), `AssistantThread.tsx` (the label of `computer_guide`), `api.ts`, `settingsStrings.ts`, `i18n.ts`
- Test: `packages/ui/tests/mac-mode-control.test.tsx`, `packages/ui/tests/voice-latency-table.test.tsx`

**Interfaces:**
- Consumes (Task 1): `ComputerUseMode`, `VoiceLatencyReport`, `DeciderVerdictDto`, `ComputerUseStepEvent`; (Task 2) `GET /api/voice/latency`.
- Produces: `getVoiceLatency(days?: number): Promise<VoiceLatencyReport>` in `api.ts`.

- [ ] **Step 1: Write the failing tests**

`mac-mode-control.test.tsx`: the pane shows a segmented control of three segments (Normal, Essai, Guide; Live, Dry run, Guide) with the one of the setting selected; a click calls `patchSettings({ computerUseMode: "guide" })`.

`voice-latency-table.test.tsx`: with a report of three groups the pane shows three rows and the columns retour, première action, première réponse, fin, each cell "p50 / p95" in ms, and the line that says what is measured and since when; a report with no request shows "Aucune mesure pour l'instant."

The labels: `computer_guide` in the thread reads "Montre : <caption or the kind>"; a step event with `risk.answer === true` shows a badge "risqué" beside its label; a batch stopped by `stale` shows the sentence "Le plan ne correspond plus à l'écran : j'ai arrêté." on the live line; the mode is shown on the live line when it is not `live`.

- [ ] **Step 2: Run and see it fail**

Run: `bun test --cwd packages/ui --timeout 20000 tests/mac-mode-control.test.tsx tests/voice-latency-table.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement (D5, D21)**

Every word in both languages. The badge is a plain pill with a neutral border and the colour of the warning of the theme; the table uses the inset card and tabular figures; no chart library.

- [ ] **Step 4: Run and see it pass**

Run: `bun run --cwd packages/ui typecheck && bun test --cwd packages/ui --timeout 20000 tests/mac-mode-control.test.tsx tests/voice-latency-table.test.tsx tests/live-line.test.tsx`. Expected: PASS (if `live-line.test.ts` has another name, run the test of the live line that exists).

- [ ] **Step 5: Commit**

`git add -A packages/ui && git commit -m 'feat(ui): mode de contrôle, tableau de latence et badges du décideur'`

---

### Task 11: The whole verified, the bullets of the README

**Files:**
- Modify: `README.md` (the list of what the app does: six bullets, in French)
- Test: every suite

- [ ] **Step 1: The suites in slices**

Run, one package at a time and by slices of 25 files (the machine is short of memory): `bun test --cwd packages/shared --timeout 20000 tests`, `bun test --cwd packages/daemon --timeout 20000 tests/<slice>`, `bun test --cwd packages/ui --timeout 20000 tests/<slice>`, then `cd tests && bun test --timeout 20000 native-*.test.ts`, then `bun run typecheck`.
Expected: every file PASS; a slice that crosses its limit of 20 s under load is run again alone before it is read as a failure.

- [ ] **Step 2: The bundle and its test**

Run: `bun run build:app && bun run test:e2e`.
Expected: the build succeeds; the e2e passes (it launches the bundle built on a port of test).

- [ ] **Step 3: The bench before and after**

On `main` and on the branch: `bun run bench:voice`. Both tables go into the sheet of the round.

- [ ] **Step 4: The bullets**

Six bullets in the README, one by point of "What ships" of the spec.

- [ ] **Step 5: Commit**

`git add -A && git commit -m 'docs: modes guide, voix mesurée et préparation dans le README'`
