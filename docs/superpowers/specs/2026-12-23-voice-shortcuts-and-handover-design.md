# Voice shortcuts, handover guard and screen response

Date: 2026-12-23. Request: evaluate `saadkamal/opensky` for ThinnyTT, then "je te laisse faire
l'implementation le plan et les choix soit en autonomie et prend les recommandations". Built the
same evening; the decisions taken while building, which change some of the ones below, are listed
at the end.

## Verdict on OpenSky

OpenSky is a complete Electron application (`"private": true`, no `exports`, plain JavaScript),
not a library: it cannot be installed into ThinnyTT, and its headline feature (finding a button
through Accessibility and clicking it without moving the pointer) is already here
(`computer_click_element`, `computer_find_elements`). What is worth taking are three ideas,
ported by hand under its MIT licence. Not taken: Whisper, Gemini Live, numbered controls, the
Windows and Linux drivers, the application itself.

## What ships

1. **Spoken shortcuts.** A short spoken order that is a known shortcut runs with no model call.
2. **Handover guard.** A Computer Use run stops when the owner takes the keyboard, the mouse or
   the pointer back.
3. **Screen response.** After an input that should change the screen, the daemon looks whether it
   did, and tells the model when it did not.

## Decisions

Each decision says where it lives, so it can be changed on its own.

### D1. What a shortcut is

A shortcut matches only when the whole order is the phrase, after `normalizeSpokenOrder`:
lower case, accents removed, apostrophes opened ("l'onglet" gives "l onglet"), everything that is
not a letter, a digit or a space removed, and a leading politeness dropped (French "peux tu",
"est ce que tu peux", "s il te plait", "svp"; English "please", "can you", "could you").
"Ouvre le rapport" is not "ouvre Chrome": the order goes on to the model as before.

Where: `packages/shared/src/local-commands.ts` (`normalizeSpokenOrder`, `matchLocalCommand`).

### D2. Voice only, and a setting

Only an order whose source is `voice` is matched. A typed sentence keeps going to the assistant,
where the composer already has its own commands. The setting `voiceLocalCommands` (default `true`)
turns the shortcuts off; its switch sits in Settings > Voix with the list of the phrases.

Where: `Settings.voiceLocalCommands` in `packages/shared/src/index.ts` (type and defaults), the
switch in `packages/ui/src/components/settings/VoicePane.tsx`, the hook at the top of
`AssistantService.handleMessage` (right after the guard against the echo of its own replies).

### D3. How a shortcut runs

It maps to the existing Computer Use actions and calls `ComputerUseService.executeAction`. It
never goes through `executeTool`: the guard against a model repeating a call would block an
owner who says "descends" five times, and a confirmation proposal after the owner's own words
asks what was just answered. Owner rules still hold, from the server: a hard prohibition
("jamais", "never") refuses the shortcut, a rule that asks before acting is satisfied by the
order itself. Computer Use switched off in Settings: the service refuses, and the refusal is
spoken.

Where: `packages/daemon/src/local-commands-runner.ts` (`evaluateOwnerPolicy` with the tool name
of the mapped action; `decision: "deny"` stops, `"confirm"` goes on).

### D4. What a shortcut answers

The order and its result stay in the thread, like every exchange. A shortcut that worked says
nothing aloud: its effect is on the screen (a page that scrolls, an app that opens). One that
failed or was blocked is spoken, in one sentence of the language of the reply ("Je n'ai pas
pu.", or the sentence that says Computer Use is switched off); its reason stays in the thread.
The Slime shows that it is thinking while the shortcut runs. The message carries one action,
`{ tool: "local_command", ok, summary }`. The thread of the Simple console draws the confirmation
of the shortcut alone (it draws an action only when it opens a session); the label of the tool is
seen in the Expert console.

Where: `finalizeReply` called with `quiet: true` on success in `local-commands-runner.ts`; the
label of the tool in `packages/ui/src/components/chat/toolPresentation.ts` and
`packages/ui/src/components/AssistantThread.tsx`.

### D5. The phrases

Both languages are matched whatever the language of the console or of the voice. A phrase may
name an amount ("descends un peu"), a number ("onglet trois", "tab 3", digits or words from 1 to
9) or an app from a fixed list (Chrome, Safari, Firefox, Arc, Terminal, Notes, Calendar, Finder,
Messages, Mail, Music, Maps, Photos, Calculator, Visual Studio Code, Codex, ZCode, ThinnyTT).

| Kind | French | English | Action |
| --- | --- | --- | --- |
| `scroll_down`, `scroll_up` | descends, monte (un peu, beaucoup) | scroll down, scroll up (a bit, a lot) | `scroll`, dy -8, -3, -30 (up: positive) |
| `scroll_top`, `scroll_bottom` | tout en haut, tout en bas | top of the page, bottom of the page | `key` home, end |
| `next_tab`, `previous_tab` | onglet suivant, onglet précédent | next tab, previous tab | `key` ctrl+tab, ctrl+shift+tab |
| `new_tab` | nouvel onglet, nouveau onglet | new tab | `key` cmd+t |
| `reopen_tab` | rouvre l'onglet fermé | reopen closed tab | `key` cmd+shift+t |
| `tab_number`, `last_tab` | onglet trois, troisième onglet; dernier onglet | tab three, third tab; last tab | `key` cmd+3, cmd+9 |
| `back`, `forward` | retour, précédent; avance | go back, back; forward | `key` cmd+[, cmd+] |
| `address_bar`, `find_in_page`, `reload` | barre d'adresse; cherche dans la page; recharge, actualise | address bar; find on page; reload, refresh | `key` cmd+l, cmd+f, cmd+r |
| `zoom_in`, `zoom_out`, `zoom_reset` | zoome, zoom avant; dézoome, zoom arrière; zoom normal | zoom in; zoom out; reset zoom | `key` cmd+=, cmd+-, cmd+0 |
| `open_app` | ouvre Chrome, lance Safari | open Chrome, launch Safari | `open_app` |
| `switch_app` | change d'application; passe sur Firefox | switch apps; switch to Safari | `key` cmd+tab; with an app named, `open_app` of that app |
| `copy`, `paste`, `select_all`, `save` | copie; colle; sélectionne tout; enregistre | copy; paste; select all; save | `key` cmd+c, cmd+v, cmd+a, cmd+s |
| `enter`, `escape` | entrée, appuie sur entrée; échappe | enter, press enter; escape | `key` return, escape |
| `arrow`, `page_down`, `page_up` | flèche bas (haut, gauche, droite); page suivante, page précédente | arrow down (up, left, right); page down, page up, next page, previous page | `key` down..., pagedown, pageup |
| `click`, `double_click`, `right_click` | clique; double-clique; clic droit | click; double click; right click | `click` at the pointer (read first) |

Left out on purpose: a bare "annule" (the owner cancels something), "valide" (it approves a
request), a bare "suivant" or "next" (ambiguous), undo and redo, closing a tab.

The table is pinned phrase by phrase by a test of the shared package, so that a phrase a pattern
forgets fails the suite. In Settings > Voix, each phrase is shown in French and in English on its
line (the two naming the same app in the rows of apps), since both are matched whatever the
language.

Where: the tables of `packages/shared/src/local-commands.ts`; the actions in
`local-commands-runner.ts`.

### D6. Two phrases that depend on what just happened

"Stop", "stoppe", "arrête" cancel the Computer Use run in progress. When none runs, the order goes
on to the model, which may have a mission to stop. "Encore", "un peu plus", "a little more"
repeat the last shortcut scroll when it was less than fifteen seconds ago; otherwise they go on.
A note under the list of phrases in Settings > Voix says both, so that they can be found.

Where: `LocalCommandRunner` (`lastScrollAt`), `ComputerUseService.cancelRun`.

### D7. Handover guard in a run of several steps

Before each step of a batch the daemon reads the pointer and the time since the last key-down,
left click, right click and scroll. The owner took the hand back when one of these events is more
recent than the last input of that kind the agent made (or the start of the batch, margin 150 ms),
or the pointer is more than 10 points away from where the agent left it (or from where it was at
the start of the batch). The run then stops: the step does not run, the steps after it neither,
the result says `stopped: "owner"`, and what was taken travels with the result and the step event
(`handover`: keyboard, mouse or pointer). The Slime says "Arrete : tu as repris la main"
(unaccented, like the other labels of the daemon) and the live line of the console says it in
the language of the console (D13).

Why before each step and not only during: the helper lives for one action, so what happens
between two steps is the only place a handover can be seen without a watcher process.

Where: `packages/daemon/src/computer-use-guard.ts` (`TakeoverWatch`), used in
`ComputerUseService.executeBatch`.

### D8. Handover guard while typing

Typing is the one action that lasts. Between two characters the helper reads the pointer; moved
by more than 10 points, it stops typing and answers an error with the number of characters typed.
Inside a batch or outside one, the result carries `stopped: "owner"` and `handover: "pointer"`.

Where: the command `type` of `macos/ThinnyCUA/main.m`.

### D9. No guard on a single action

Outside a batch, an action runs as before. The owner keeps using the Mac while the assistant
works; a guard on every single action would stop ordinary use. D8 holds everywhere.

### D10. Screen response

After an action that should change the screen (click, click_element, a key with no modifier but
shift, a text of three characters or more, scroll, open_app, open_url) the daemon takes a
miniature before it and 250 ms after it: 64 by 36 cells of mean luminance.
A cell changed when it moved by more than 8 (of 255): below that, a caret that blinks does not
count. When no cell changed, the daemon looks again 450 ms later. Still nothing: the step carries
`visibleChange: false`. In a batch, click, click_element, the keys without modifier and a text of
three characters or more then stop the run (`stopped: "no_change"`): the model is told, in the
text of the stop, which step changed nothing, and to look at the screen again before going on.
Scroll, open_app, open_url and the keys with a modifier only carry the flag, since a scroll at
the end of a page or a save that shows nothing are ordinary.

The two hidden steps of `computer_run_command` (it opens the terminal and types the line itself)
are not looked at: the screen response is for the steps of the model.

Without Screen Recording, before macOS 15.2, or when the capture fails, nothing is looked at and
the flag stays absent: a check that cannot run never stops a run.

The miniature is a signature of 2304 bytes held in memory for one check. Nothing of the screen is
written, kept or sent. It covers every active display (the union of their bounds; the main one
alone when none is listed).

Where: the command `screen-signature` of the helper (`macos/ThinnyCUA/ScreenSignature.h`),
`changedCells` in `computer-use-guard.ts`, the look in `ComputerUseService.executeAction` and
`executeBatch`.

### D11. Shapes

`ComputerUseStopReason = "owner" | "no_change" | "cancelled"` and
`ComputerUseHandoverKind = "keyboard" | "mouse" | "pointer"`. `ComputerUseActionResult` gains
`stopped?: ComputerUseStopReason | null`, `handover?: ComputerUseHandoverKind | null` and
`visibleChange?: boolean`. `ComputerUseBatchResult` and `ComputerUseStepEvent` gain `stopped?` and
`handover?`.

Where: `packages/shared/src/index.ts`.

### D12. Cancelling a run

`ComputerUseService.cancelRun()` marks every batch in progress: one token by batch, so that a
stop asked while two batches overlap reaches both and the start of the second cannot erase it (a
batch that starts after a stop is a new run). A running batch stops at its next step; a wait
between two steps and a step `wait` itself end at once, and a wait that is cut reports the time it
really waited. Three ways in: the spoken stop (D6), `POST /api/computer-use/cancel`, and a button
"Stop" on the live line of the console while a batch runs (on the feed of Computer Use in the
Expert console).

### D13. Interface

Settings > Voix: the switch of D2 and, under it, the phrases grouped as in D5, each in French and
in English; the titles of the groups in the language of the console.

The Simple console, the one the owner sees (the Expert console is closed by a flag): its live
line is active while a batch of Computer Use runs and for nine seconds after a run stopped; while
a batch runs it carries the button of D12, visible at rest; after a stop its headline is the line
of the stop ("Arrêté : tu as repris la main (pointeur)", "Arrêté : rien n'a changé à l'écran",
"Arrêté : sur ta demande"), in the language of the console. Its steps open by themselves when a
batch starts or a stop lands, on a line that was already there (the line of the real console is
mounted before the batch begins); their details give the line of a stopped step and the error of a
failed one. A running step more than two minutes old no longer counts as running: a daemon that
dies in the middle of a batch does not leave the line awake with a button that can do nothing.
The Expert console: its feed of Computer Use carries the same button and the same line. One logic
builds the line for both.

The chat: the label of `local_command`. Strings in French and in English, straight apostrophes.

Where: `packages/ui/src/components/LiveLine.tsx`, `SimpleWorkspace.tsx`, `ComputerUseFeed.tsx`,
`settings/VoicePane.tsx`; the strings in `nodStrings.ts` and `settingsStrings.ts`.

### D14. The helper

Two read-only commands: `activity` (the pointer and the four times since) and `screen-signature`
(the miniature), both answered without the Accessibility permission. The build links
ScreenCaptureKit weakly, so the minimum stays macOS 13.0.

### D15. Tests

Shared: `packages/shared/tests/local-commands.test.ts`. Daemon:
`computer-use-guard.test.ts`, `computer-use-run.test.ts`, `computer-use-cancel-route.test.ts`,
`local-commands-runner.test.ts` under `packages/daemon/tests/`. Native: `tests/native-cua.test.ts`.
Interface: `voice-pane-shortcuts.test.tsx`, `computer-use-feed-stop.test.tsx`,
`live-line-stop.test.tsx` under `packages/ui/tests/`.

## Taken while building

Decisions taken during the round, by the controller, that complete or change the ones above.

- The screen signature covers every active display, not the main one alone: on a second display a
  click would otherwise change nothing in the miniature and stop a batch wrongly. Verified on one
  display alone.
- A `switch_app` that names an app ("passe sur Firefox") brings that app forward through
  `open_app`; without an app it presses cmd+tab.
- The kind of a handover travels with the result (`handover`) instead of being read back from the
  text of the model.
- A shortcut runs before its order is stored in the thread, so that an order that falls through
  to the model ("stoppe" with no run) leaves nothing behind.
- The state "thinking" of the Slime is set before the shortcut runs.
- A run that stops is said in the console in the language of the console, with accents; the form
  without accents stays for the Slime and the labels of the daemon.
- The live line of the Simple console, not the feed of the Expert console, is where the owner
  meets the button and the line of a stop: the first build put them in the feed alone, which the
  owner never sees.
- A stop asked by the owner had one flag for the whole service: with two batches that overlap, the
  start of the second erased it. One token by batch (D12).
- The state "thinking" of the Slime is put back in a `finally`, so that an exception of the
  runner cannot leave it there until the next turn.
- A wait cut by a stop reported the delay asked for; it reports the time it waited.
- Each phrase of the list is shown with the same app named in both languages: the first build
  read "Ouvre Chrome / Open Safari".
- A running step of the live line more than two minutes old no longer counts as running (D13).

Limits recorded, not fixed:

- With the console in French, an English order that carries no English signal word gets French
  texts; the action is right and a success is silent. The clean fix is a language on the match.
- After a failed action that moves the pointer (`stopOnError: false`), the reference of the
  pointer stays where it was, and the next check can read the move of the agent as a handover:
  a blind update would create a false stop when the helper did not move.
- When the first reading of `activity` fails, the guard starts at the next step that reads one;
  a probe that never answers never stops anything.
- A union across several real displays and the keyboard handover were proven by tests and by
  reading, not live: one display on the machine of the build, and no harmless lone key accepted
  by the validator.
