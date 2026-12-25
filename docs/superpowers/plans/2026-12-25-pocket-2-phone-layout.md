# Pocket 2: the phone layout

Plan of the spec `docs/superpowers/specs/2026-12-25-portable-pocket-design.md` (deliverable D8).
Branch `feat/phone-layout`, cut from `main` once the plan `2026-12-25-pocket-1-https-glance.md`
is merged.

## Global constraints

The same as the plan of the same day `2026-12-25-pocket-1-https-glance.md`: strict TypeScript, no
new dependency, no em dash, tests by path under `tests/`, the notes on the hooks, no subagent, no
commit on `main`, a French commit message. And the rules of design of the owner, which the guard
`packages/ui/tests/design-system.test.ts` already enforces on the sheets of the console:
- icons from the set of the project (`components/Icons.tsx`, `NodIcons.tsx`), never Lucide;
- no emoji in a heading, a label, a badge or a button;
- opaque surfaces, no `backdrop-filter`, no translucent panel;
- neutral borders alone (the greys of the tokens);
- every transition under 200 ms, no keyframe that loops for its own sake;
- spacing on the scale of the tokens (`--sp-*`), never a value picked by eye;
- nothing appears on scroll: all the content is drawn at the load;
- the typography tokens of the Mac sheet (the tokens `--fs-11`, `--fs-12`, `--fs-14`, `--fs-16`,
  `--fs-20`, `--fs-28` are gone): read `DESIGN.md` and `mac.css` before writing a rule;
- a control stays readable at rest; the press answers by its two per cent, a lift never;
- corners of 6, 8, 12 and 16 px and the pill, nothing else.

## What is true today

- `App.tsx` draws one of two shells: `SimpleWorkspace` when the experience is Simple,
  `ConsoleShell` (a rail and a centre) otherwise. Both are made for a window of a Mac.
- `api.ts` has `isPairedPhone()`, which nothing calls.
- `sessionsSection.ts` sorts sessions in four states (running, waiting, error, done) and
  `simpleBoard.ts` has `bandStateOf`, `stateStartMs`, `elapsedText`, `formatElapsed`.
- The assistant is drawn by `AssistantThread` (with `FollowUpComposer`) and `AssistantBand`;
  the tasks by `SchedulesPanel`.
- `SessionPage` is a whole page that takes a back control (`onBack`).
- `SettingsPanel` is a column of pages with a search.
- `index.html` declares a viewport without `viewport-fit=cover`, and a manifest for the home
  screen.
- The words live in `i18n.ts` (`dict.fr`, `dict.en`, `useT()`), the words of the settings in
  `settingsStrings.ts`.

## Task 1: the switch and the shell

**Files.** `packages/ui/src/phoneLayout.ts` (new), `packages/ui/src/components/PhoneShell.tsx`
(new), `packages/ui/src/phone.css` (new, imported beside the other sheets),
`packages/ui/src/i18n.ts`, `packages/ui/index.html`, `packages/ui/tests/design-system.test.ts`
(the new sheet joins its lists).
**Tests.** `packages/ui/tests/phone-layout.test.ts`, `packages/ui/tests/phone-shell.test.tsx`.

**Requirements.**

1. `PHONE_LAYOUT_MAX_WIDTH = 640` in `phoneLayout.ts`. `usePhoneLayout()` is true when the width
   of the window is under it (`matchMedia("(max-width: 639px)")`), follows a change of the width,
   and answers false where `matchMedia` does not exist (a test, a server).
2. `PhoneShell` takes: a title, the state of the console (`slimeState`), three panels
   (`assistant`, `sessions`, `tasks`), one page (`page`, shown alone over the three panels, with
   its own back control), a panel for the settings, the language. It draws:
   - a head of 48 px: the name of the console, at its right three marks with their count (at
     work, waiting for the owner, failed; a mark at zero is drawn dim, never hidden) and a button
     for the settings;
   - a body that scrolls, the panel of the tab chosen;
   - a foot of 56 px above the safe area (`env(safe-area-inset-bottom)`): three tabs, Assistant,
     Sessions, Tasks, each with its icon and its word; the tab chosen wears the accent of the
     theme; a badge on a tab shows the count of what asks for the owner (sessions waiting).
3. The shell fills `100dvh`, keeps the safe areas of a notched phone at the top and at the foot,
   and never scrolls the page itself: the body alone scrolls. `index.html` adds
   `viewport-fit=cover` to its viewport.
4. The rules of `phone.css` are written under `.phone-shell` alone and inside
   `@media (max-width: 639px)`: the console of a Mac does not change by one pixel. A capture of
   the desktop console at 1240 by 820 before and after the branch proves it (same bytes, or the
   difference explained).
5. The tab bar is a `tablist` with three `tab` roles, the panel a `tabpanel` with its label;
   every target is at least 44 by 44 px; the marks of the head have a text that a reader says.

**Tests to write.** `usePhoneLayout` under a false `matchMedia` (under, at, above the limit; a
change of the width); the shell draws the three tabs, the three marks with their counts, the page
alone when one is given and its back control; a tab keeps its name and its count; the sheet
`phone.css` passes every rule of the design guard (the guard reads it).

## Task 2: the three panels and the pages

**Files.** `packages/ui/src/components/phone/` (new folder: `PhoneAssistant.tsx`,
`PhoneSessions.tsx`, `PhoneTasks.tsx`, `PhoneSettings.tsx`), `packages/ui/src/App.tsx`,
`packages/ui/src/i18n.ts`.
**Tests.** `packages/ui/tests/phone-panels.test.tsx`, `packages/ui/tests/phone-app.test.tsx`.

**Requirements.**

1. When `usePhoneLayout()` is true, `App.tsx` draws `PhoneShell` whatever the experience mode
   (Simple or Expert). The two other shells are not drawn.
2. **Assistant**: the thread of the assistant (`AssistantThread`), scrolled to its last message,
   and its composer (`FollowUpComposer`): an order typed there goes where it goes today. The
   proposal of the assistant and the cards of approval are drawn there as today.
3. **Sessions**: the sessions in their four states, in the order of `SESSION_STATES`, each a row
   of 56 px at least: the mark of its state, its title (cut after two lines), its agent, how long
   it has been in its state (`elapsedText`); a group holds at most eight rows and a control "See
   all" unfolds the rest. A row with an approval pending shows two controls, Allow and Deny, that
   answer at once. A tap opens the session as a page (`SessionPage`, with a back control).
4. **Tasks**: the scheduled tasks with their next run and the state of their last run, the
   missions with their state; a tap opens the task (the panel of the task as a page).
5. **Settings**: the button of the head opens the settings as a page: the column of
   `SettingsPanel` on its own, with a back control.
6. Nothing else of the console is hidden without a way: projects, usage, memory and the new
   session are reached from the three panels (a session starts from the Assistant; a project from
   its session). Write in the report of the task what a phone cannot do that a Mac can.
7. Every word goes through `useT()`: the new keys are written in French and in English, in the
   plain words of the console.

**Tests to write.** Each panel draws its rows from given records (states, counts, order, a long
title cut); the controls of an approval call what they were given; a tap opens the page and the
back control returns; `App` drawn under the phone layout draws `PhoneShell` and neither
`SimpleWorkspace` nor `ConsoleShell`; above the limit, it draws one of the two.

## Task 3: the captures, before and after

**Files.** `docs/screenshots/phone/` (new): `before-assistant.png`, `before-sessions.png`,
`before-session.png`, `after-assistant.png`, `after-sessions.png`, `after-session.png`,
`after-tasks.png`, `after-settings.png`; `docs/sheets/2026-12-25-phone-layout/index.html`.

**Requirements.**

1. A daemon of rehearsal apart: a false home, its own port and base, `THINNY_WRITE_DAEMON_JSON=false`,
   `THINNY_SECRETS_STORE=memory`, nothing of the owner read (the recipe is in the notes of the
   project: `env -i HOME=<false home> PATH=/usr/bin:/bin THINNY_DB_PATH=... THINNY_PORT=...
   THINNY_TOKEN=<a throwaway written in the command> THINNY_UI_DIR=packages/ui/dist`). Seeded
   after it prints its URL, with absolute times: a session at work for four minutes, a session
   waiting for an approval, a session in error, two sessions done, two scheduled tasks (one
   enabled, one that failed at its last run), a thread of the assistant of four messages.
2. Captures at 390 by 844, scale 2, in the browser driven by Playwright (a context of its own:
   `browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })`, opened
   with `/?token=<throwaway>`). Before: the console of the base commit (a clean export of `main`
   at the base, built in a folder apart). After: the branch.
3. The sheet shows the pairs side by side, in French, with a line under each pair saying what
   changed. It is one HTML file with the images beside it, opened in the browser of the owner by
   the controller.
4. The captures hold none of the data of the owner: they come from the false home.

**Acceptance.**

- `bun run typecheck` clean; the tests above green; `design-system.test.ts` green with the new
  sheet.
- `bun test packages/ui/tests` as whole: the one red test from before the program is either
  fixed by the plan B or still the only one.
- The eight captures exist and the sheet opens.
- On the rehearsal: no horizontal scrollbar on any of the three panels at 390 px
  (`document.documentElement.scrollWidth === 390`), the foot never hides the last row, and the
  page of a session scrolls by itself.

## Task 4: two readings

The controller asks two readers, after the review of the code: the accessibility of the shell
(targets, roles, contrast on the nine themes), and the design against the references of the
owner (the application of the Mac). Their findings that are real are fixed on the branch before
the pull request; the others are written in the report of the plan.

## Dispatch

Three implementers in sequence (Task 1, Task 2, Task 3), a review of each, the two readings,
then the review of the branch and the pull request. The implementers never push; the controller
opens the sheet to the owner in the chat and in his browser.
