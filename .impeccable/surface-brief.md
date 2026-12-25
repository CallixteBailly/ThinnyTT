# Surface brief: Control panel (packages/ui/src/App.tsx)

<!-- impeccable:surface-brief 1 -->

## Scope and mode

Scope: the web control panel served in the WKWebView, every view (channels, session transcript, the assistant, project overview, new session, settings). Mode: **Operate**. The visitor completes a task: see every open session's state at a glance, read a transcript, approve or refuse a tool, give the assistant an order, archive a session.

## Audience and job

A solo macOS developer running several AI coding agents across many projects, voice-first, glancing at the screen in short bursts. Task: know what runs, what waits, what failed, and act. Proof on screen: live session state, real transcripts, real approvals. Constraints: the user's binding UI rules (no emoji, no Lucide, no gradient text, no glass, neutral borders only, transitions 200 ms or less, spacing 4/8/16/24/32/48/64, no badge above a title, no em dash, no hover-only buttons, no hover lift). Interface in French and English.

## Chosen direction: Console de mixage (the mixing console)

THESIS: every open session is a channel strip on a studio console, and its graduated level meter shows live activity. It refuses the category default of a flat list of cards or a kanban board, where state is a coloured label you must read.

OWN-WORLD: ground `#1b1d21`, surface `#1f2126`, strip `#2a2d33`, neutral borders `#3a3e45` and `#4a4f58`, text `#e9e7e2`, muted `#6f7887`, signal yellow `#f2b705` (running and primary action), green `#4cc38a` (done), red `#e5484d` (failed), grey `#6f7887` (idle/waiting). Dense, tabular figures, square 4px corners, narrow left rail of project initials, and the level meter with graduated segment lines as the one signature move.

STORY: the visitor sees how many channels are live and how full each one is before reading a word, opens one channel, reads its transcript on the right, and speaks or types to the assistant in the bottom band.

FIRST VIEWPORT (1440 x 900): 64px rail on the left with the logo and one button per project; 280px session list grouped by project; the centre holds the channel strips 124px wide, gap 16px, each with channel number, title, project and agent, state, meter and figures; 360px inspector on the right with the selected session title, transcript and two actions; 96px assistant band across the bottom with the Slime, mic, text input and send.

FORM: chosen form is the mixing console, position 7 on the ordered list; the roll assigned it. seed:ed38a5e3d9387ccb. Chosen sketch: `.impeccable/mocks/decision/assigned.html`.

Raises kept from the weighed challengers: the active session takes its colour and the others stay muted while it has focus (from the character catalog); a closed or archived session is never hidden, it stays listed with its state mark (from the ticket wallet).

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Unresolved decisions

- Steps and message counts shown on a strip are not tracked by the daemon today; the strip shows what exists (last activity, elapsed, message count when loaded) and leaves the rest empty rather than inventing figures.
