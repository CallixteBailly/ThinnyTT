---
version: 1
slug: "packages-ui-src-app-tsx"
primary_target: "packages/ui/src/App.tsx"
related_targets: ["packages/ui/src/components/ConsoleShell.tsx"]
---

# Surface brief: Control panel (packages/ui/src/App.tsx)

<!-- impeccable:surface-brief 1 -->

## Scope and mode

Scope: the web control panel served in the WKWebView, every view (channels, session transcript, Jarvis, project overview, new session, settings). Mode: **Operate**. The visitor completes a task: see every open session's state at a glance, read a transcript, approve or refuse a tool, give Jarvis an order, archive a session.

## Audience and job

A solo macOS developer running several AI coding agents across many projects, voice-first, glancing at the screen in short bursts. Task: know what runs, what waits, what failed, and act. Proof on screen: live session state, real transcripts, real approvals. Constraints: the user's binding UI rules (no emoji, no Lucide, no gradient text, no glass, neutral borders only, transitions 200 ms or less, spacing 4/8/16/24/32/48/64, no badge above a title, no em dash, no hover-only buttons, no hover lift). Interface in French and English.

## Chosen direction: Console de mixage (the mixing console)

THESIS: every open session is a channel strip on a studio console, and its graduated level meter shows live activity. It refuses the category default of a flat list of cards or a kanban board, where state is a coloured label you must read.

OWN-WORLD: ground `#1b1d21`, surface `#1f2126`, strip `#2a2d33`, neutral borders `#3a3e45` and `#4a4f58`, text `#e9e7e2`, muted `#6f7887`, signal yellow `#f2b705` (running and primary action), green `#4cc38a` (done), red `#e5484d` (failed), grey `#6f7887` (idle/waiting). Dense, tabular figures, square 4px corners, narrow left rail of project initials, and the level meter with graduated segment lines as the one signature move.

STORY: the visitor sees how many channels are live and how full each one is before reading a word, opens one channel, reads its transcript on the right, and speaks or types to Jarvis in the bottom band.

FIRST VIEWPORT (1440 x 900): 64px rail on the left with the logo and one button per project; 280px session list grouped by project; the centre holds the channel strips 124px wide, gap 16px, each with channel number, title, project and agent, state, meter and figures; 360px inspector on the right with the selected session title, transcript and two actions; 96px Jarvis band across the bottom with the Slime, mic, text input and send.

FORM: chosen form is the mixing console, position 7 on the ordered list; the roll assigned it. seed:ed38a5e3d9387ccb. Chosen sketch: `.impeccable/mocks/decision/assigned.html`.

Raises kept from the weighed challengers: the active session takes its colour and the others stay muted while it has focus (from the character catalog); a closed or archived session is never hidden, it stays listed with its state mark (from the ticket wallet).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Direction contract: thème Simple du tableau de bord (Bandes de passage)

THESIS: the centre of the Simple theme is a corridor of sign bands: one full-width band per session that still needs the reader (waiting for approval, failed, running), each carrying one message and the time elapsed since its state began. It refuses the console's deck of tall strips and the flat list of identical cards, where what needs the reader is found by scanning labels.

OWN-WORLD: the console world, unchanged: strip bands `#2a2d33` with a 1px `#3a3e45` border, 4px corners, system sans with tabular figures. The signature move is the arrow square locked to the left edge of each band, filled with the state colour of the session list (grey to validate, yellow running, red failed), beside the elapsed figure in 20px.

STORY: the reader comes back, sees in one glance what waits for them and for how long, opens it with its always-visible button, reads its recap in the inspector, and gives the next order by voice or by text in the bottom band.

FIRST VIEWPORT (1440 x 900): the shell of the console stays (64px rail, 280px session list, 360px inspector with a Récap tab, 96px Jarvis band); the centre header adds the segmented control Simple | Avancé. Below it, bands 64px high, 8px apart, 24px padding: waiting first, then failed, then running; under them one quiet line that unfolds the finished and inactive sessions in place.

FORM: the sign band, the priority list (position 1 of the ordered list) wearing the signature move of the airport sign system, a challenger that kept its place; the user locked it on the decision page. seed:173af02bfc35d87e. Chosen sketch: `.impeccable/mocks/decision/simple-signs.html`.

Raises kept from the weighed challengers: a short measure on every line (reference-setting page); one text size in a band, rank by weight and rule (timetable rack); no box inside a band (design annual); what remains leads and the finished sessions stay listed (ticket wallet); a band keeps its place while its state changes (split-flap board).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Extensions decided with the user on 2026-12-05

- Récap de fin de tâche: the inspector of a session whose last finished turn carries a recap (a scheduled task or a mission step) opens on a Récap tab placed first, three to five lines in plain words with the order and the time it ended, and two quiet actions (see the detail, copy). The transcript keeps everything and draws the recap block as a labelled block. The article of a scheduled task shows the headline of the recap of its last run.
- Console enrichie (thème Avancé): the channel strip keeps its meter and gains the full title on three lines, a summary line, the duration of its last turn and the cost of its session; the state is written once.

## Unresolved decisions

- Steps and message counts shown on a strip are not tracked by the daemon today; the strip shows what exists (last activity, elapsed, message count when loaded) and leaves the rest empty rather than inventing figures.
- Which theme a fresh install shows first: proposed Simple, to confirm with the user.

## Direction contract: page de session et rapport de tâche (Fiche technique)

THESIS: the page of a session is a data sheet before it is a transcript: the facts of the task in a grid, then what it did in plain numbered points, then its answer as a document. It refuses the category default of a chat log opened in a narrow side panel, where a report is read through 360 px.

OWN-WORLD: the console world, unchanged: ground `#1b1d21`, strip `#2a2d33`, 1 px neutral borders, 4 px corners, system sans with tabular figures. The signature moves are the facts grid separated by hairlines with no box, and the band under it where each tool call occupies its own duration.

STORY: the reader comes back, opens a task from a band, a strip, the list or the schedules view, and the page reads in one screen: what was asked, when, for how long, at what cost, with what result; then the recap, then the answer; the tool calls stay one tab away, and a follow-up order can be typed at the foot.

FIRST VIEWPORT (1440 x 900): the 64 px rail and the 280 px session list stay, there is no inspector; the centre is the page: a 48 px top bar (Retour, the title of the session over its meta line, the actions), a 40 px tab row (Rapport, Transcript, Tâches, Diff, Contexte), then a 760 px reading column centred (facts grid, duration band, numbered points, document, signature); the 96 px Jarvis band closes the window.

FORM: the data sheet, position 3 on the ordered list, the dealt lead; the user chose it through the structured question on 2026-12-05, after the decision page closed unanswered. seed:7c34c0c30b648772. Chosen sketch: `.impeccable/mocks/decision/session-sheet.html`.

Raises kept from the declined challengers: duration as length (Partition Laban); the signature at the foot (Feuille de broderie); three depths, recap, answer, detail under a tab (Écran de cracktro); numbered figures in the margin (Notice de briques); a column without colour, the state colour at its margin (Bord de nuage).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Direction contract: la page de rapport écrite pour la demande

Added on 2026-12-05 after the user's redirect of about 17:40, quoted in FORM. The contract above stays the law of the page of a session and of its data sheet; this one governs what the Rapport tab shows when the agent wrote a page for its order.

THESIS: a report is a page written for one order, not a fixed sheet filled with the answer. The agent builds an HTML page for what it was asked (figures for a digest, a table for a reconciliation, steps for an audit); the console rebuilds it from an allowlist and draws it first. It refuses the category default of one summary card that looks the same whatever the task did.

OWN-WORLD: unchanged console world (ground `#1b1d21`, 1 px neutral hairlines, system sans with tabular figures); inside the frame, the page carries the console tokens under the `r-` vocabulary: lead paragraph, KPI figures, check list, steps, two columns, a note; state colours only on a word or a figure.

STORY: the reader opens a task from a band, a strip, the list or the history of a task and lands on the page of that run: a line of facts about the run, the order, then the page itself; the recap of the turn and its duration band wait folded under it; a session a task reuses keeps one page per run, chosen in a field at the top, each reachable from the card of its turn and from its row in the history.

FIRST VIEWPORT (1440 x 900): same bars as the data sheet; an 880 px column; a 12 px line of facts (task, last launch or the launch of the run, duration, cost, result for the last run only), the order on two lines at most, then the page in its frame from 300 px down; at 900 px the facts fold on two rows and the page keeps one column.

FORM: the page written for the order, inside the frame the user chose for the data sheet (position 3, seed:7c34c0c30b648772). The direction is the user's own, given in words, no roll dealt for it: « bas non justement je veux un page rapport specifique a chaque demandes donc il faut que ça soit un html bien construit et qui s'affiche directement en fonction des demandes ».

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Direction contract: le client de bureau (the calm desktop client)

Added on 2026-12-06 on the user's request quoted in FORM. It replaces the visual world of every contract above: the mixing console is retired, with its sign bands and its channel strips. What the earlier contracts decided about structure and content stays in force where this one does not say otherwise (the session page, its data sheet and its written page).

THESIS: ThinnyTT is a native macOS client, not a studio console: a warm charcoal ground, ivory ink, rounded opaque surfaces and one short smooth transition on every state change, held to the craft level of Claude desktop and Codex desktop. It refuses the flat hardware look the user rejected: cold charcoal steps, 4px corners, square state dots, hard hairlines, no depth.

OWN-WORLD: ground `#1f1e1c` (the sidebar and the Jarvis band), surface `#262522` (the centre), strip `#2e2d29` (cards, secondary buttons), well `#1a1917` (fields, code); one hairline `#3a3934` to separate, one control border `#4a4943`; text ivory `#f3f1ea`, muted `#b9b6ac`, faint `#a3a096`. Corners of 6, 8, 12 and 16 px, pills for the switches and the chips. Three soft shadows with an offset and a blur (cards, raised shells, overlays), never grown on hover. The four signals stay for state only and yellow stays the accent; a state is told by its round dot and by its word, never by a coloured stripe on a card. The signature move is the Jarvis composer: one raised rounded shell at the foot of every view.

STORY: the reader comes back, reads in one list what waits, what failed and what runs, opens a session, reads its report, and gives the next order by voice or by text in the composer.

FIRST VIEWPORT (1440 x 900): a 64 px rail and a 280 px session list on the ground tone, the list rows inset and rounded; the centre on the surface tone with a 48 px header (the title, the count of open sessions, the Simple | Avancé switch, two buttons). Simple draws a centred column of rounded rows under three headings (waiting, failed, running), each row a round state dot, the title, one line of context and the time spent in its state; the finished and idle sessions wait folded under one line. Avancé draws filter chips, then wide tonal fiches grouped by project, a step lighter than the centre with no line and no stripe: a round state dot, the title, the state, the summary, the project and the agent, the figures (time in its state, last turn, cost, messages) and its actions, written as text. A 96 px Jarvis band closes the window.

FORM: the category standard, taken by the user in words; no roll was dealt. Simple is the list and Avancé the detailed fiche: both were put to the user as recommended options on 2026-12-06 and the question came back unanswered, so they are the designer's choice until he says otherwise. Appearance: since 2026-12-18 the console follows the Mac, or the scheme chosen in Réglages, across nine themes (the contract of the themes is in the brief of the settings); the Slime of the desktop keeps its own colours. seed: none (unavailable).

Raises carried over from the retired world: the time a session has spent in its state stays on every row that needs the reader (the sign band); a closed or archived session is never hidden (the ticket wallet).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Direction contract: toucher et goût (the press and the calm lines)

Added on 2026-12-19 on the user's request quoted in FORM. It refines the world above and changes none of its structures, colours or themes.

THESIS: a control answers the hand before it answers the click, and the page draws only what says something. A press is one tone and, for a button alone, two per cent; a row is a line, not a box; a marker sits on a day that spent.

SCOPE, in the words of the option the user took: « État appuyé sur toutes les commandes, coupures de texte soignées (équilibre des titres), cartes d'accord compactes (boutons à côté du texte), journal d'activité en lignes calmes sans boîtes, marqueurs du graphique seulement là où ça compte. Le monde, les couleurs, les neuf thèmes et les structures ne changent pas. » The option not taken renamed the Simple | Avancé switch and the rail initials: both stay as they are.

THE PRESS, in the words of the option the user took: « Le bouton rentre de 2 % pendant 120 ms, en plus d'un ton plus sombre. Jamais au survol, coupé si le Mac demande de réduire les animations. Les lignes, onglets et segments ne font que changer de ton. » (The Press Rule, in DESIGN.md.)

FORM: the request, « inspire toi des designs https://gelatinui.com/showcase », named eight references (AffectUI, Impeccable, Taste Skill, Make Interfaces Feel Better, ThinkUI, the Web Interface Guidelines of Vercel, Anti UI Slop, the skills of Emil Kowalski). Two questions were asked as recommended options and answered on 2026-12-18; the decisions below were taken in his place. One block of rules at the end of `console.css` holds every pressed state, so that the test of the design system can hold every rule that answers the pointer to a pressed state; the four controls whose hover takes two steps on the light themes press one step past it, in `themes.css`. The wrapping of a text goes through `text-wrap-style` alone: the shorthand had put the title of the centre on two lines and was dropping the line breaks of an approval (found on a specimen page, guarded by a test). The approval card of the Jarvis thread and of the page of a session puts its two buttons beside its text, and below it under 720 px of centre; the Simple workspace keeps its own card. The chart of the usage marks the days that spent and the selected day, and keeps an invisible target on every day. Declined on purpose at the time: a pill that slides between two segments, figures that roll (movement without a purpose). The contract of the movement that explains, below, takes both up the same day, each tied to the change it explains.

FINISH: seen in Chromium (four themes, the press measured on a specimen page and on the isolated console, Reduce Motion) and in WebKit (the specimen in Sombre and Menthe, the console in Expert and dark); the pressed state was not captured in WebKit, whose probe cannot hold a pointer down. The finish review, by a fresh reviewer, returned "fix" on four points of the ladder of the press (a segment and a project tab not in use, the active filter chip and the active rail button, the action chip, the jump button); all four were fixed or written as exemptions and measured again, and its verdict pass said "ship" at about 00:40 on 2026-12-19. In service since 00:47 that day, the interface alone.

## Direction contract: le mouvement qui explique (the movement that explains)

Added on 2026-12-19 on the user's request quoted in FORM. It takes up, on purpose, what the contract of touch and taste declined (a pill that slides between two segments, figures that roll): the request names movement as the subject, and each movement taken up now answers a change the reader would otherwise have to find again. It changes no colour, theme or structure, and nothing moves on hover or with the scroll.

THESIS: a thing that changes place or value is carried there, never replaced; the console explains a change by the path of what changed. Everything arrives in `200ms` or less, nothing loops, and a Mac set to reduce animations sees every state change at once.

SCOPE: the Simple board (a session that fails, waits, finishes or arrives), the state dot of the session list, the active fill of a segment, of the settings tabs and of the tabs of a project, the marker of the chosen day in the chart of the usage, the four figures of the budget, the card of an approval. The Expert console was closed by a flag during the round (`1134743`, another session of the same day, in service at 15:21), which leaves the Simple workspace as the only surface of the owner: the round was carried there the same afternoon, into the cards of the thread that ask for the reader (an approval, a proposal, a mission to decide), the dot of the bar of the tasks docked above the composer, the dot of a card of the view of the tasks and the dot of a card of mission; the board, the session list and the fiches of the Expert keep their movement for the day it opens again. Out of scope, by decision: a journal line, a message and a transcript (content that streams in must not pull the eye); the filter chips of the Advanced board (they stand apart from each other, and a pill flying from one to the next would read badly); the switch Simple | Expert (it changes the whole page in one frame, so a glide would never be seen: found on the real console, and the specimen had shown it on a page that does not change); a card that changes place in the list of the tasks when its session is answered (it jumps to the head of the list: left as a lead); any loop.

FORM: the request, « JE t'ai demander de t'inspierer de tout ses ressources », over "14 repos that make your AI agent way better at animation". What each gave: affectui, the pill carried by its leading edge; remotion-dev/skills, the curve of arrival `cubic-bezier(0.16, 1, 0.3, 1)` and its duration marks, brought under `200ms`; motion, continuity (an element that moves is followed, not replaced), its damped spring of near half a second set aside; lottie-web, motion as data (tokens shared by the styles and the script); anime, the stagger of a group that arrives, capped at `40ms`; motion-canvas, a value read from the clock at each frame; Manim, the dot that indicates once and the lag of a group; two.js, a loop open only while a movement runs; konva, every movement can be stopped; TweenJS, the end of a movement is announced; lume, one shared clock for the four figures; gifenc, the film as the proof (shot with Playwright, cut with ffmpeg, which follows the same chain); shifty, from, to, duration, render; ola, a new target starts from where the roll is. No library of the fourteen entered the project: the findings are written with the Web Animations API, three CSS transitions and one loop of `requestAnimationFrame`. No question was asked. The decisions taken in his place, and where to change each:

- Three durations and one curve of arrival (`MOTION`, `EASE_ARRIVE` in `packages/ui/src/motion.ts`; the tokens `--motion-fast`, `--motion`, `--motion-slow`, `--ease-arrive` of `console.css`), beside the `150ms` of colour: his sixth rule caps everything at `200ms`, which set aside the spring of motion.
- A session that changes state travels as a copy already in its new state, and the real row stays hidden until the copy lands (`travel`, in `packages/ui/src/elementMotion.ts`): a copy of the old row swapped its content on landing, and a single keyframe made the browser read the end as the start.
- The copy is opaque, on the tone of a strip (`.row-ghost` in the block of the Motion Rule at the end of `console.css`): rows that crossed read as a mess without it.
- The dot announces once, a quarter wider with a ring of its colour (`pulseDot`): discreet on purpose; the curve sits on the rise alone, so the swelling lasts `70ms` and is seen (with the curve on the whole movement it peaked in `14ms`, read on the real console); on a travelling row the copy carries it, since the real row is hidden. In the Simple, the dot of the bar of the tasks, of a card of the view of the tasks, of a row of its popover and of a card of mission in the thread announce the same way (`useDotPulse` over their container; each row carries `data-sid` or `data-session-id`). The dots are read after every render of the component, not only when the sessions change: the list of the view of the tasks is mounted when the view opens, without a change of sessions, and on the real page its cards had never been seen before their dot changed, so nothing was announced (found by the take of that view; a server render could not show it, and the test of the motion now holds that the hook takes no source).
- The sliding fill covers a segment, the settings tabs and the tabs of a project (`SLIDE_GROUPS`), installed once in `main.tsx`; under the slide the active child shows no colour, so the copy is the only fill; a click the page did not follow (a segment of several choices) ends cleanly. A page that follows its click only after a round trip is waited for up to `200ms` (`awaitingPage`), the copy standing unseen on the active choice: the theme of the dashboard is kept by the daemon, and the copy had given up one frame after the click, about `16ms` into a round trip of `22ms`, so the segment jumped on the real console (read by the probe of WKWebView on the page itself, and fixed the same day). Nothing of the wait is seen, and a click that comes since ends it.
- The figures roll from the value they showed, on one clock (`useTweenedNumber`), and a hidden page shows the target at once: a window nobody sees has no frame to roll on.
- The marker of the chosen day is one element that follows the curve; a first choice arrives without a journey (`UsagePanel.tsx`). Its key changed between the first and the second choice, so the first move was a jump (read in WebKit: no transition on the second click on the chart); the key is its own since, and only a choice that appears where there was none mounts a new element. The day is chosen by a click alone: the target of every day also took the pointer entering it, so the marker glided on hover, against the owner's rule that the hover changes a colour or an opacity and nothing else (found by the finish review). The pointer passing over a day now lights a faint disc by its fill alone, a step more when pressed (`.nod-chart-hit:hover`, `.nod-chart-hit:active`); an exemption written in his place was the other way, and his rules leave no room for it.
- A card that asks for the reader arrives from four pixels above by `@starting-style`, so it does not replay when the page redraws: in the thread of the Simple, the approval, the proposal and the mission to decide share one class (`.approval`, `.nod-action-card`).
- Under Reduce Motion every movement is cut and the state changes at once: each helper asks `prefersReducedMotion()` before it moves anything.

EVIDENCE: two specimens built from the same source before and after the round, the same example content and the same gestures, filmed in Chromium at scale 2 (pairs of GIF in slow motion, strips of five frames 80 ms apart), under `packages/ui/.impeccable/review/motion/`, with the sheet `avant-apres.html`; then the real console on both sides, the interface in service and the interface of the round served by two isolated trial daemons over the same seeded data: nine views at rest identical (eight pixel for pixel, one at a pixel), the movements filmed at real speed in pairs (a row that joins « En échec », the segment, the settings tabs, the marker of the chart, a row closed, an approval refused) and read in the page frame by frame (`mesures.md`: the copy of a row covers 58 % of its way at `33ms` and 95 % at `92ms` of `200ms`; the interface in service jumps between two frames), bursts of stills while the engine played the animation forty times slower, and the same page read in WebKit, the engine of the window, through a probe of WKWebView; Reduce Motion on. The Expert console was then closed by a flag (`1134743`, another session), so the round was carried into the Simple, the only experience open, and read on a second pair: before, the interface in service since 16:03 (`ef2adf9`); after, that commit plus the files of the round, built in a clean export. Seven views at rest in each scheme (four identical, three apart only by trial data); a state change written in the trial base by a helper of the loopback, the page reading the snapshot again through its channel of events reopened; the dot of a card of the view of the tasks (`1.203` at `25ms`, `1.25` at `67ms`, back to `1` at `208ms`), the dot of the bar (`1.25` at `66ms`), a card arriving in the thread (opacity `0.30` at `16ms`, `0.92` at `66ms`, `1` at `141ms`) and the marker chosen by a click (`40 %` of its way at `17ms`), filmed at real speed, read frame by frame, cut into strips and GIF under `gif/simple/`; the same five scenarios read in WebKit on both sides (`console/webkit-simple-*`). The first take showed a card announcing nothing: the hook read the dots only when the sessions changed, and the list mounts when its view opens; it reads them after every render since, and a test holds that the hook takes no source. 600 tests of the interface on the export of `ef2adf9` plus the files of the round, of which 25 hold the motion.

FINISH: seen in Chromium (the specimen in its pairs of films and strips; the real console on two isolated trial daemons, in Expert before its closure and in the Simple since, dark and light, at real speed and read frame by frame, Reduce Motion) and in WebKit, the engine of the window (the specimen; the console in Expert; the Simple on both sides, five scenarios). The finish review, by a fresh reviewer over the whole surface as it stood after the carry into the Simple, judged the four points of the review before it resolved (the marker that glided on hover, the comment of `main.tsx`, the blank tiles of the strip of the dot, the radius of the eye of the Slime), matched every row of its matrix or named it an adaptation, and returned "fix" on one point: the Motion Rule of DESIGN.md named three dots of the Simple and left out the dot of a row of the popover of the bar. The sentence was completed, and the verdict pass said "ship" at about 16:35 on 2026-12-19, covering that fix. In service since 16:51 that day, the interface alone over the daemon of `ef2adf9`; 600 tests of the interface on the export of `de1d5b3` plus the files of the round, and the eight tests of the installed bundle.
