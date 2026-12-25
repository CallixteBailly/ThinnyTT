---
version: 1
slug: "macos-thinnyshell-src-slimepanelcontroller-m"
primary_target: "macos/ThinnyShell/src/SlimePanelController.m"
related_targets: ["macos/ThinnyShell/src/ThinnyQuickView.m","macos/ThinnyShell/src/ThinnyModels.m","macos/ThinnyShell/src/DaemonBridge.m"]
---

# Surface brief: Quick view of the Slime (macos/ThinnyShell/src/SlimePanelController.m)

<!-- impeccable:surface-brief 1 -->

## Scope and mode

Scope: the native panel that opens when the floating Slime is clicked, and on its own when a permission is asked: what it shows, in which order, and how it is written. It is drawn in AppKit, without a web view, beside the web console. Mode: **Operate**. The reader opens it for a few seconds: talk or type, see what is at work, read the last report of an automatic task.

## Audience and job

A solo macOS developer, voice-first, who glances at the screen between tasks. Job: give an order to the assistant by voice or by text, see without opening the window which conversations are at work and which ones wait for him, and read how the last run of each automatic task ended, with the opening of its report. Content: the sessions at work, the missions of the assistant, the permissions asked, the scheduled tasks with their last run and its recap, all sent by the daemon in the slime state. Constraints: the binding UI rules and DESIGN.md; French and English; the new words say "tu" with the straight apostrophe; opaque surfaces only; nothing lifts on hover; the panel is built without Xcode.

## Direction contract: The quick view in three bands (identity, reading, composer)

Added on 2026-12-14 on the user's request quoted in FORM. It replaces the drawer of 2026-12-04: a cool navy panel of 368 x 464 with a titled header, an assistant box, then cards of approvals and of open sessions carrying Open, Close and Archive.

THESIS: the quick view is a glance and a word, not a second console. Three bands, in the order the hand meets them from the Slime: the identity of the assistant and its state, one reading column of two counted groups (what is at work, then the automatic tasks with the report of their last run), and the assistant composer docked at the foot. It refuses the category default of a panel of bordered cards each carrying its row of buttons, and the fixed height that leaves an empty well when nothing runs.

OWN-WORLD: the console world, in AppKit. The panel is an overlay of the system: the Surface tone (#262522), 12 px corners, the strong hairline (#4a4943), the deepest shadow. Rows are quiet rounded rows on the surface (hover #35342f), told by the 8 px round dot and by its word. The foot band takes the Ground tone (#1f1e1c) and holds the signature composer shell (56 px, Surface, 16 px corners, the yellow Send). Inside the shell, Parler is a labelled pill: a yellow microphone glyph and its word, which becomes Arrêter while the dictation runs and Interrompre while the assistant speaks. Height follows the content up to the height of the screen less its margins, then the reading column scrolls.

STORY: he clicks the Slime. The name of the assistant sits over one line that counts what waits. Under it come the conversations at work (a permission waited for carries Autoriser and Refuser on its own row), then his routines: each with its next run at the right, how its last run ended, and the first lines of the recap the agent wrote; Rapport opens the page in the window. At the foot, the composer: Parler starts the dictation, the field takes an order, Envoyer sends it.

FIRST VIEWPORT (400 px wide, bottom right of the screen, above the Slime): a 66 px header (16 above, a band of 24 where the name in 13 pt semibold shares the line with the chips FR, Tableau de bord and Fermer, a 14 px line of state in 11 pt faint, 12 to the divider; when the assistant speaks the line of its reply sits under the state line and the header grows by its lines and 12); the reading column with 16 px side padding and a 12 pt semibold faint heading per group, its count at the right; one row per conversation (dot, 14 pt semibold title, the chip Ouvrir, a 11 pt faint line of state and tail); one row per routine (dot, title, the next run at the right in tabular figures, the rhythm and the outcome of the last run, the excerpt in 12 pt muted over two lines, the chip Rapport); the foot band with the composer shell. When nothing is at work the group of conversations is absent and the state line says so. Every padding is on the scale (4, 8, 16, 24, 32); an excerpt cut at two lines ends on a whole word and its ellipsis, never on a doubled punctuation.

FORM: one reading column under counted groups with the composer docked at the foot, position 1 on the list of four structures weighed (that column; segmented tabs En cours and Routines; two fixed halves; a stack of bordered cards as in Nod). Shaped directly, without a roll: a narrowly specified panel inside the settled world. Tabs hide one of the two lists the user asked to see; fixed halves waste one half when nothing runs; stacked cards bring back the wall of boxes the console left. seed: none (unavailable). The structured question was asked once and stayed unanswered: the three decisions on content were taken on recommendation and are listed below.

## Unresolved decisions

- Taken in his place, each one reversible: the list of conversations holds what runs, what waits for his permission and what failed in an open session; a routine shows an excerpt of its last recap and the whole page opens in the window; paused routines stay listed after the active ones.
- Adaptation of the third, 2026-12-14, after reading his base: a failure is read here only when the daemon launched that conversation and it failed in the last hour, three rows at the most, the state line still counting them all. The agents leave their own sub-sessions open in error by the dozen (24 that evening, some a few minutes old), and those are read in the window.
- Adaptations after the verdict, same evening, on the same base rendered offscreen: a mission that waits for his answer is not counted as at work (the state line counts it apart, `3 missions en attente`, and its row says since when, as the window does, which never counts a waiting mission as running; his base holds three such questions from 2026-12-04); a run without a recap block shows the last answer of the agent with its Markdown marks removed, as any excerpt, and the em dash of its prose is a hyphen here.
- A conversation that ended well leaves the quick view at once; its report is read in the window. The last three finished ones could join it if he asks.
- Close and Archive left the quick view with the cards of sessions; they stay in the window.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
