# Guide modes, voice clocks, decider, readiness and fast navigation

Date: 2026-12-24. Request, after my comparison of Freefall and ThinnyTT: "Go sur cela alors mais
aussi je veux la partie qui permet de navigué beaucoup plus rapidement sur mac os", with four points
pasted: a dry-run mode and a Guide mode, a decider for short questions with an offline fallback, the
measurement of the voice (six clocks, one JSONL file per run, a replay table, an offline bench), and a
readiness state with a doctor. Every choice was delegated: the gates of the design process were waived
by his standing rule, and each decision below says where it lives so it can be changed alone.

## What ships

1. **Hold to talk, and shortcuts that run while he speaks.** The same key gives a tap and a hold. A
   known spoken shortcut runs before the end of the request.
2. **The clocks of the voice.** Six times per request, one JSONL file per request, a table of medians in
   Settings, a replay command and an offline bench.
3. **A readiness report and a doctor.** What is missing, written by the app, shown in Settings, named in
   every refusal for a permission, with the System Settings page to open.
4. **Three modes of Computer Use.** `live` as today, `dry_run` which shows the target and posts nothing,
   `guide` which points, circles, highlights and draws arrows without ever acting.
5. **A decider.** Four short questions, an offline heuristic and the model of the assistant, asked where
   they cost no wait.
6. **Faster actions.** A click by element presses through Accessibility first; less waiting between the
   steps of a batch; thirteen more spoken shortcuts without a model.

## Found before designing

- The hotkey Option+Space is a click (`HotkeyManager.m`, Carbon, key pressed only): no hold exists.
- The end of a request is energy only: an RMS threshold, a timer every 0.15 s, a commit after 1.8 s of
  silence (`VoiceController.m`). With a cloud key the whole recording goes once to
  `/api/voice/transcribe`, then the text to `/api/assistant/message`. The partial transcripts of Apple are
  shown and never matched. `voice.ts` has no timeout.
- A click by element finds the element through Accessibility, then brings the app to the front and
  simulates a mouse move and a click at its center (`macos/ThinnyCUA/main.m`, `performClickAtPoint`).
- The setting `computerUseRequireApproval` (default off) is read for the status line only: no code asks
  before an action, although its line in Settings says "Chaque action interactive sur l'écran attend ton
  accord."
- The steps of a batch wait 120 ms between them by default (`defaultDelayMs`).
- No mode, no ink, no decision model, no readiness, no latency, no deep link to System Settings exist.

## Approaches weighed

- **Hold to talk.** Chosen: the Carbon hotkey as today, plus a reading of the physical state of the
  Space key every 30 ms. A listen-only event tap would work too, but asks a new permission (Input
  Monitoring). If the state cannot be read, every press is a tap: nothing is lost.
- **Shortcuts while he speaks.** Chosen: the shell sends each partial transcript to the daemon over the
  socket, which keeps one matcher in TypeScript. The other way, a list sent to the shell matched in
  Objective-C, duplicates the grammar.
- **Where the ink is drawn.** Chosen: one transparent window per display in the shell. The helper lives
  for one action and cannot hold a window; the console does not cover other applications.
- **The decider.** Chosen: a service with a local backend and the model of the assistant. A separate
  small model to install was not kept: none of his providers offers a decision API, and he asked for a
  heuristic as the fallback, not as the whole.
- **Press through Accessibility.** Chosen: press first, the simulated click only when the element has no
  press action or refuses it. A fallback on "nothing changed on screen" was rejected: a button with no
  visible feedback (Copy, Send) would be actioned twice.
- **Where the work lives.** Chosen: a worktree on a branch from `main`, developed by subagents, landed by
  a pull request. A clean export from a tree object (the round before) isolates as well but needs a
  landing by hand.

## Decisions

### D1. A tap and a hold on the same key

- Press Option+Space and release within 300 ms: a tap. Listening starts at the press. The request ends
  at the first of 1.2 s of silence (it was 1.8 s), a second tap, and the window of today (12 s).
- Hold Option+Space: listening starts at the press, the release ends the request at once.
- A tap while a request is open (outside the first 300 ms) ends it at once.
- The wake word and the always-on microphone keep 1.8 s: a person may think between two sentences.
- The release is read from the physical state of the Space key (`CGEventSourceKeyState`, HID system
  state) every 30 ms from the press. If the key never reads as down, every press is a tap.

Where: `macos/ThinnyShell/src/VoiceController.m` (`SILENCE_COMMIT_TAP`, the poll started after the
hotkey, the argument of the commit), `AppDelegate.m` (`handleVoiceToggle`).

### D2. A shortcut runs while he speaks

- The order recogniser of Apple runs for every request when the system recognizes the language on the
  device (fr-FR, en-US); `requiresOnDeviceRecognition` is on, so the audio stays on the Mac.
- Each partial transcript goes to the daemon as soon as it changes: `{ type: "voice.partial",
  requestId, text, seq, at }` over the socket.
- The daemon matches each partial with `matchLocalCommand`. A match runs after a grace of 250 ms without
  a new partial, or 600 ms when the matched phrase begins a longer phrase of the table
  (`localCommandIsPrefixOfLonger`: "descends" begins "descends un peu"). A new partial that matches
  nothing cancels the wait. A new partial that matches a more precise phrase restarts the grace with it.
- On the commit (release, silence, tap) the final text is matched at once, with no grace.
- A final order that begins with a phrase already run in the same request is dropped: the first run wins.
- The settings that rule a shortcut are the same as today (`voiceLocalCommands`, the owner rules, the
  mode of Computer Use through D10).
- When the request ends with no shortcut run, the recording goes to the cloud transcription as today;
  without a cloud key, or on its failure, the final transcript of Apple is used.
- Without the on-device recogniser (language, authorization) nothing changes: no partial, and the
  shortcuts run at the commit.
- The daemon emits `voice.shortcut` `{ requestId, kind, ok, at }` to the clients when a shortcut runs.

Where: `VoiceController.m` (the hook on partial results, the request id), `DaemonBridge.m`
(`sendVoicePartial:`), `server.ts` (the socket message), `packages/daemon/src/voice-shortcuts-live.ts`
(the grace, pure), `assistant.ts` (`considerVoicePartial`), `packages/shared/src/local-commands.ts`.

### D3. What each request carries

The shell creates `requestId` at the first sample and sends, with each partial and with the order:
`requestId`, `speechEndedAt` (epoch ms of the last voiced sample), `committedAt` (epoch ms of the end of
the request), `startedBy` (`hotkey_tap`, `hotkey_hold`, `wake_word`, `always_on`), `stt` (`local` or
`cloud`), `wakeWord` (boolean). All optional on the wire: an older shell is still served.

Where: `packages/shared/src/index.ts` (`VoiceRequestMeta`), `/api/assistant/message`, `DaemonBridge.m`.

### D4. Six clocks, and the time of the transcript beside them

In ms since the end of speech, one JSONL file per request, `~/.thinnytt/runs/voice-<requestId>.jsonl`:

| Clock | Meaning |
| --- | --- |
| `endpoint` | the end of the request was decided (a hold: about 0; a silence: the wait itself) |
| `feedback` | the first visible change for this request: the Slime left "listening" |
| `pointer` | the first ink that shows where an action lands |
| `action` | the first acting command acknowledged by the helper |
| `answer` | the first text of the reply |
| `done` | the turn ended |

- `transcript` (the final text was ready) is kept beside them, as a seventh time that the table does not
  count.
- A clock that does not apply is absent, never zero. An action that ran before the end of speech is
  negative: it says how long before.
- The shell alone sees the Slime: it sends `{ type: "voice.clock", requestId, clock: "feedback", at }`.
  The daemon stamps the others.
- The last line is a summary: the request id, the start, `startedBy`, `stt`, `kind` (`shortcut` or
  `turn`), the kind of the shortcut, the number of characters of the order, the model, `ok`, the clocks.
- Never written: the text of the order, the reply, the names of applications.
- Retention: the last 400 files. Older files are deleted after every fiftieth write.
- A failure of the recorder (folder missing, disk full) never fails a request.

Where: `packages/daemon/src/voice-clocks.ts` (recorder, summary, percentiles, retention), the hooks in
`server.ts`, `assistant.ts`, `local-commands-runner.ts`, `computer-use.ts` (action, pointer);
`VoiceController.m`, `DaemonBridge.m`.

### D5. The replay table

- `GET /api/voice/latency?days=7` answers `{ groups, generatedAt, ignored }`. A group is
  `shortcut_live` (the action ran before the end of speech), `shortcut` or `turn`, with its count and
  the p50, p95 and n of each clock. `ignored` counts the orders dropped as not for him (D16).
- Settings > Voix shows the table: three rows, the columns retour (feedback), premiere action (action),
  premiere reponse (answer), fin (done), each cell "p50 / p95", and a line that says what is measured
  and since when.
- `bun run voice:replay` prints the same table and the last 20 requests.

Where: `voice-clocks.ts`, `server.ts`, `scripts/voice-replay.ts`,
`packages/ui/src/components/settings/VoicePane.tsx`.

### D6. The bench

`bun run bench:voice` starts a daemon in the process (a temporary database, a stand-in helper through the
existing `customRunner`, a stub model that answers after a fixed 1200 ms) and sends 30 requests by
scenario over the real routes and socket: `scroll_live` (a partial, then silence), `scroll_end` (an order
at the commit), `turn` (an order to the stub model). It prints the p50 and p95 from the transcript to the
first action and to the first answer, says "simulator: stub model, stand-in helper" on its first line,
and writes the raw runs with `--out <file>`.

Where: `scripts/bench-voice.ts`, `package.json`.

### D7. The readiness report

- `GET /api/readiness` answers `{ report }`: `checkedAt`, `ok`, `checks`, `shell`. A check is an id,
  a state (`ok`, `problem`, `optional`) and a fix (`system_settings` with its URL, `assistant`, `mac`,
  `voice`). The ids: `screen_recording`, `accessibility`, `microphone`, `speech_recognition`,
  `assistant_key`, `helper`, `shell_link`, `way_to_talk` (the hotkey is registered or the wake word is
  on).
- The shell alone knows the microphone, the recognition and the hotkey: it posts `POST
  /api/shell/readiness` at its start, when it comes back to the front, after each voice request and
  every 60 s.
- The daemon asks the helper for Accessibility and Screen Recording only while Computer Use is on, and
  at most once a minute. Without the shell (a daemon alone), the three checks of the shell are
  `optional`.
- `assistant_key` is a boolean by provider (configured or not). Never a key, never an account.
- `~/.thinnytt/readiness.json` is written when the report changes, before each voice request and before
  each Computer Use run.
- `ok` is true when no check is a `problem`. An `optional` check never blocks.

Where: `packages/daemon/src/readiness.ts`, `server.ts`, `orchestrator.ts` (wiring), `DaemonBridge.m`,
`AppDelegate.m`, `VoiceController.m`.

### D8. Every refusal for a permission says what and where

- `readinessSentence(id, lang)` gives one sentence by id in French and in English, for example "Il
  manque l'autorisation Accessibilite a ThinnyTT." (the spoken and Slime texts stay unaccented, as
  today).
- When a voice request or a Computer Use action fails for a permission, the reply carries the sentence
  and an action `{ tool: "open_settings", target: <id> }`. The thread draws it as a button "Ouvrir
  Reglages" which opens the page through `openExternalUrl`.
- The pages: `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility`,
  `Privacy_ScreenCapture`, `Privacy_Microphone`, `Privacy_SpeechRecognition`.
- The model receives the same fact in English with the name of the page.

Where: `readiness.ts`, `assistant.ts`, `computer-use.ts` (the error of the helper),
`packages/ui/src/components/AssistantThread.tsx`, `api.ts` (`openExternalUrl`).

### D9. Where the readiness shows

- A page "Preparation" in the column of Settings, right after General: the checks with their state dot,
  the sentence of each problem, one button by problem, the time of the check. The page wears the
  attention dot while a problem exists.
- A notice at the top of the Simple console and of the Expert console while a problem blocks the voice
  or Computer Use: one sentence, "Ouvrir Reglages", "Voir" (the page).
- `bun run doctor` prints the report in plain words in French (`--lang en`), and exits 0 when `ok`,
  1 when a problem exists, 2 when the daemon does not answer.

Where: `packages/ui/src/components/settings/ReadinessPane.tsx`, `SettingsPanel.tsx`,
`SimpleWorkspace.tsx`, `ConsoleShell.tsx`, `scripts/doctor.ts`.

### D10. Three modes of Computer Use

- `live` as today. `dry_run`: the read-only actions run, the acting actions post nothing and answer
  `{ ok: true, simulated: true, target, summary }`. `guide`: the acting actions are refused with
  `{ ok: false, refused: true, reason: "guide_mode" }`; `computer_guide` and the read-only actions run.
- In `dry_run`: a click by point gives a target of 28 points around it; a click by element finds the
  element (a read-only call) and gives its rect, or "no element matches" as today; a text says how many
  characters and whether it would press Return; a key says the combination; a scroll says its amounts;
  an opening says what it would open; a wait runs (it changes nothing).
- The setting `computerUseMode` (default `live`) is changed in Settings > Mac, on the live line, by the
  voice (`mode_guide`, `mode_dry_run`, `mode_live`, which run in every mode: they are the way out) and by
  `PATCH /api/settings`. The assistant has no tool to change it: a mode is the word of the owner.
- A spoken shortcut that acts is refused in `guide`, with one spoken sentence.

Where: `packages/shared/src/index.ts`, `computer-use.ts` (`executeAction`, `executeBatch`),
`local-commands-runner.ts`, `MacControlPane.tsx`, `LiveLine.tsx`.

### D11. The target before the action

- In `live`, right before a click by point or by element, the daemon emits `computer_use.ink` with a
  target marker (a ring 28 points wide and a cross at the point), kept 900 ms. The action does not wait
  for it.
- In `dry_run` the marker is a ring around the target rect with the label "Essai", kept 2.5 s.
- That emission is the clock `pointer`.

Where: `computer-use.ts`, `orchestrator.ts` (emit).

### D12. The guide marks

- The action `guide` (the tool `computer_guide`): `ink` is `point`, `circle`, `highlight`, `arrow`,
  `label` or `clear`. A mark takes a rect in points of the screen (top-left origin); `point` takes `x`,
  `y`; `arrow` takes the tip (`x`, `y`) and the tail (`fromX`, `fromY`), the tail defaults to the tip
  moved 140 points down and 120 to the left when it fits the display; `label` takes a text of 60
  characters at most (`caption`).
- `circle` is an ellipse around the rect with 8 points of margin. `highlight` is a translucent fill with
  a border of 2 points. `point` is a dot of 10 points with a halo.
- A rect entirely outside the displays is refused. A mark is clipped to its display.
- Marks are kept 8 s (a label and a highlight: 10 s). They are cleared by `clear`, by the next acting
  action in `live`, by the spoken phrase `clear_ink`, and when the mode changes.
- The event `computer_use.ink` is `{ shapes, ttlMs, clearAll }`. A shape is an id, a kind (`target`,
  `ring`, `point`, `circle`, `highlight`, `arrow`, `label`), a rect, a tip, a tail and a text.
- `computer_find_elements` gives the rect of each element in the same units.

Where: `packages/shared/src/index.ts`, `computer-use-tools.ts`, `computer-use.ts`,
`macos/ThinnyCUA/main.m` (`find-elements` returns `x`, `y`, `width`, `height`).

### D13. "Montre-moi" for one turn

A voice order that begins, after `normalizeSpokenOrder`, with one of `GUIDE_ORDER_PREFIXES` ("montre
moi", "show me", "ou est", "ou se trouve", "where is", "how do i") runs that turn in guide even in
`live`: The assistant is told to guide, and the acting tools are refused for that turn alone.

Where: `packages/shared/src/local-commands.ts` (`isGuideOrder`), `assistant.ts`.

### D14. The ink window

- One transparent window per display that has ink: an `NSPanel` that does not activate, ignores the
  mouse, sits at the floating level (above the applications, below the Slime), on every Space and over
  full-screen applications.
- The shapes are layers. The colour is the accent of the console, a stroke of 3 points. A label sits on
  a pill. A shape fades in over 160 ms and out over 160 ms. Nothing else moves.
- The geometry is a pure class (`ThinnyInkShapes`, Foundation and CoreGraphics), so a probe renders it
  into a bitmap without a window on his screen.

Where: `macos/ThinnyShell/src/ThinnyInkOverlay.h`, `ThinnyInkOverlay.m`, `DaemonBridge.m`,
`AppDelegate.m`, the probe `macos/ThinnyShell/tests/ink-main.m`, `tests/native-ink.test.ts`.

### D15. The decider

- `Decider.ask({ kind, context })` answers `{ answer, confidence, reason, backend, ms }`. The kinds:
  `for_me`, `done`, `risky`, `stale`. `answer` is `true`, `false` or `null` (not known).
- `local` answers in microseconds, offline. `model` asks the model of the assistant through the lane it
  uses, without tools, 80 tokens at most, a timeout of 2.5 s. A failure, a timeout or an answer that
  does not parse falls back to `local`, and `backend` says `local`.
- The setting `deciderMode` is `model` (default) or `local`. With no model lane (a deterministic
  assistant, a local CLI), the decider is local.
- Local answers:
  - `for_me`: true with the wake word or the key (0.9); true with a word that calls the assistant, a
    question or a shortcut phrase (0.6); else false (0.6).
  - `done`: true when every acting step changed the screen (0.5); false when the last one changed
    nothing (0.7); else null.
  - `risky`: true when the name of the target or the kind of text holds a risky word (0.8): envoyer,
    supprimer, payer, paiement, acheter, achat, commander, transferer, publier, mot de passe; send,
    delete, remove, pay, purchase, buy, checkout, submit, sign in, password. True for a line break that
    presses Return in a text area (0.5). False on the fast path (0.9): an element of an ordinary named
    text field with one plain line, or a button whose name holds no risky word. Else null.
  - `stale`: true when more than 35 % of the miniature changed between the end of the previous step and
    the start of this one (0.7); false under 10 % (0.8); else null.

Where: `packages/daemon/src/decider.ts`, `packages/shared/src/index.ts` (`DeciderVerdictDto`,
`deciderMode`), Settings > Assistant.

### D16. Where each question is asked

- `stale`: before each step of a batch from the second on, local only, from the two signatures the
  screen response already takes: no extra call. True stops the batch with `stopped: "stale"`, and the
  model is told to look again.
- `risky`: before each acting step. The fast path answers false locally. Otherwise the model is asked in
  parallel with the preparation of the step (the search of the element, the signature), so nothing waits
  when the answer comes in time; a late answer is kept with the step. The verdict travels with the step
  event, with the result of the batch, on the live line (a badge), and is told to the model.
- `computerUseRequireApproval` becomes real: when it is on (default off) and `risky` is `true` with a
  confidence of 0.6 or more, the existing approval card asks before the step, and then the step waits
  for the answer. Its line in Settings says "Les actions jugées risquées (envoi, suppression, paiement,
  identifiant) attendent ton accord."
- `done`: once at the end of a batch of two steps or more, in the backend of the setting. The result
  waits for it at most 900 ms; after that the answer is null with the reason "timeout".
- `for_me`: only for a request that began without the wake word and without the key. False drops the
  order: no turn, a count on the table of latency.

Where: `decider.ts`, `computer-use.ts` (`executeBatch`, `executeAction`), `assistant.ts` (`executeTool`,
`handleMessage`), the existing proposal of the approval card.

### D17. What the decider costs

With `deciderMode: "model"`, a batch of ten ordinary steps asks the model nothing on its hot path; a
batch with risky names asks once by such step (about 200 tokens each) and once at its end. The planner
is told about the risky steps and the judgment, so it spends fewer turns looking at the screen.

### D18. Press through Accessibility first

- `click-element` asks the element for its press action (`AXPress`) without activating the application
  and without moving the pointer. The helper then reads whether the screen changed anywhere (the
  miniature of the whole display): `verified` is true or false.
- The simulated click is used only when the element has no press action or refuses it. There is no
  fallback on "nothing changed": a button without visible feedback would be actioned twice.
- The result says `pressedBy` (`accessibility` or `mouse`) and `verified` (true, false, or null without
  ScreenCaptureKit). The tool `computer_click_element` gains `press` (`auto`, the default, or `mouse`),
  so the model can ask a real click when a press did nothing.

Where: `macos/ThinnyCUA/main.m`, `computer-use-tools.ts`, `computer-use.ts`,
`packages/shared/src/index.ts`.

### D19. Less waiting between the steps of a batch

`defaultDelayMs` of a batch: default 120 ms becomes 60 ms (the maximum of 3000 stays). The screen
response still stops a batch when a click changes nothing.

### D20. Thirteen more shortcuts without a model

| Kind | French | English | Action |
| --- | --- | --- | --- |
| `fullscreen` | plein écran | full screen | `key` ctrl+cmd+f |
| `next_space`, `previous_space` | bureau suivant, bureau précédent | next space, previous space | `key` ctrl+right, ctrl+left |
| `mission_control` | mission control | mission control | `key` ctrl+up |
| `show_desktop` | affiche le bureau | show desktop | `key` f11 |
| `next_window` | fenêtre suivante | next window | `key` cmd+\` |
| `minimize` | réduis la fenêtre | minimize | `key` cmd+m |
| `cut` | coupe | cut | `key` cmd+x |
| `new_window` | nouvelle fenêtre | new window | `key` cmd+n |
| `clear_ink` | efface l'écran, efface | clear the screen, clear | clears the ink (D12) |
| `mode_guide` | mode guide | guide mode | `computerUseMode: "guide"` |
| `mode_dry_run` | mode essai, essai à blanc | dry run, dry-run mode | `computerUseMode: "dry_run"` |
| `mode_live` | mode normal | live mode, normal mode | `computerUseMode: "live"` |

Left out again: closing a tab or a window, undo, quitting an application.

Where: `packages/shared/src/local-commands.ts`, `local-commands-runner.ts`.

### D21. Where each thing shows in the console

- Settings > Mac: a segmented control of the mode and a line on the target marker.
- Settings > Voix: the table of latency, a line on the tap, the hold and the tap that ends a request.
- Settings > Assistant: the switch of the decider (local or model).
- Settings > Préparation: the checks (D9).
- The live line: the mode when it is not `live`, a badge on a risky step, the sentence of a stale stop.
- The thread: the label of `computer_guide` ("Montre : Search"), the button of D8.
- The notices of D9.

## Limits said in advance

- The hold and the live shortcut are proven by a probe with a stand-in recognizer and an injected key
  state: nobody can hold his key for him. On his Mac the first real request tells the truth, and the
  clocks show it.
- If the state of the key cannot be read on his Mac, the hold falls back to the tap with 1.2 s.
- A pause longer than 600 ms inside "descends un peu" runs the default scroll, and the rest is dropped.
- A button pressed through Accessibility that changes nothing on screen is not pressed again: the model
  is told and decides.
- `stale` on an animated screen (a video, a ticker) stops a batch of two steps or more: the model then
  works in steps of one.

## Verification

- Shared: the types and defaults in `protocol.test.ts`; the new phrases pinned one by one;
  `localCommandIsPrefixOfLonger`; `isGuideOrder`.
- Daemon: the recorder (summary, percentiles, retention, no text), the live shortcuts (grace, cancel,
  first run wins), the readiness (report, file, route, cache of one minute, never a key), the modes
  (targets of `dry_run`, refusals of `guide`, the phrases of the mode), the ink events (marker and its
  life), the decider (each local answer, the timeout that falls back, the fast path, the card when
  `requireApproval` is on, the stale stop, the judgment at the end), `pressedBy`, the delay of 60 ms.
- Native: the ink probe (geometry, a render offscreen written as PNGs for the sheet, pixel checks), the
  voice probe (tap against hold from an injected key state, partials sent, the clocks of the shell), the
  helper (a press on a button of a window of the probe).
- Console: the static markup of the panes, of the table and of the notice; every key in both languages;
  the tests that refuse the em dash, the curly apostrophe and emoji.
- The bench on `main` and on the branch: both tables go in the sheet.
- On his Mac after the deployment: `/health`, `/api/readiness`, `/api/voice/latency`,
  `tests/e2e-bundle.test.ts`.

## Out of scope and leads

A gate by kind of action (he left it out; D16 makes one existing switch real and nothing more), a
helper that lives for more than one action, typing by element through Accessibility, speech models on
the device other than Apple, a duration of silence or a hotkey of his own, the execution of a plan as it
streams, the deltas of a reply shown by the shell.

## Deployment

- Branch `feat/guide-voice-speed`, merged into `main` by its pull request. `main` (`e6a0afd`) was
  merged into the branch first (`f2d9e8c`): ten files in conflict, both sides combined everywhere;
  the column of the settings counts nineteen pages since (the eighteen of `main` and the page of
  readiness).
- The whole suite on the merged tree: types green on the three packages; shared 171, console 892,
  daemon 1,611 by slices of twenty files through `scripts/test-daemon.ts`, the native probes of the
  root and the test of the bundle (79 on the last export). Four counts in the tests were one behind
  the code they read (the tool `computer_guide`, the page of readiness): corrected in `2dd800a` and
  `c0ae8e1`.
- Built by `scripts/build-app.sh` from a clean export of `5ec661b`: stamp `5ec661b`, `dirty: false`,
  built at 19:55:45. In service since 19:57:01 on 2026-12-24, after a copy of the bundle before
  (`dist/backup/ThinnyTT-before-guide-voice-fix-2026-12-24-1956.app`, stamp `c0ae8e1`, itself in
  service from 19:48:54 after `dist/backup/ThinnyTT-before-guide-voice-2026-12-24-1949.app`, stamp
  `c917a52`, the service of 17:10). No session was cut: the four at work were sessions of ZCode,
  which the daemon reads.
- A defect found on the daemon in service and corrected in `5ec661b`: the post of the readiness at
  the start of the shell left one second before the daemon answered, so the page said the link and
  the way to talk "optional" for the first minute after each launch. The shell posts again as soon
  as it is connected (`daemonBridgeDidConnect:`); ten seconds after the relaunch the report says
  both `ok`.
- Verified on the daemon in service: its stamp; `/health`; `/api/readiness` (`ok: true`); `bun run
  doctor` ("Rien ne manque."); `/api/voice/latency` (three groups, empty until his first requests);
  the two settings at their defaults (`live`, `model`); `tests/e2e-bundle.test.ts`, 8 of 8, run from
  the export.
- The sheet before and after lives outside the repository, which ignores the captures of review
  since `7e0ea64`: `.sdd-work/guide-voice-shots/avant-apres.html`, beside its pictures.
  Its views "after" were taken on a trial daemon of the bundle `c0ae8e1`, with an empty base and a
  HOME of its own; the numbers of its table are the simulated requests of the bench, written by the
  real recorder in the folder of that trial daemon.
- Not verified: a real press of the key (a tap or a hold), a real press by Accessibility on an
  element, a phrase really said to the microphone, the ink on a real screen (R18).
