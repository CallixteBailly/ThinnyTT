# Session page and task report: design

Date: 2026-12-05. Status: decided, built in autonomy (the user asked for complete autonomy on 2026-12-05 at about 16:04).

## Request

"pour chaque cron les rapport doit être dans une page complete lissible en mode rapport ou en fonction des demandes / Lorsque j'ouvre une session aussi il faut que ça soit une page complete".

Two things: the report of a scheduled task reads on a full page, and a session opens on a full page.

## Decisions

- Opening a session replaces the centre of the console with its page. The rail and the session list stay, so another session is one click away. The 360 px inspector on the right disappears: the console is the rail, the list, the centre, and the assistant band.
- The dashboard (Simple or Advanced) shows when no session is open. Its header (title, counts, theme switch, New Session, Sync) shows on the dashboard only.
- A button `Retour` in the page closes it. It returns to the view the page was opened from (the schedules, the assistant thread, a project) when there was one, else to the dashboard. A session opened from the list while another page shows keeps that view: Retour goes back to where the reader came from before browsing sessions.
- The structure of the page is the data sheet (Fiche technique), chosen by the user among four structures on 2026-12-05. Mode: read.
- The report tab is the first tab of a session whose last finished turn carries a recap (a scheduled task or a mission). It opens by itself, as the recap tab did. Any other session opens on its transcript.
- A scheduled task that takes over the screen is not launched to verify this page: its next planned run produces its report.

Decisions taken while building (2026-12-05, in autonomy):

- The report opens on the first frame. The record of a session carries `recapAt` when its last turn wrote a recap: the page opens on the report tab before the messages arrive (a line `Chargement` while they load), instead of flashing an empty thread.
- A view of the rail (the assistant thread, the scheduled tasks, a project) closes the open session: no session stays open behind the view.
- A session closed or archived from its page leaves the page (back to the view it came from, else the dashboard).
- While the record of the open session is still on its way, the page already offers `Retour`.
- The facts grid follows the widths measured in the browser, not one breakpoint: six cells on one row stop fitting under about 1050 px of centre.
- The answer of the agent is a document: its tables read at 14 px. The headings of the Markdown were never styled (the renderer names them `chat-h-h2`, the stylesheet said `.chat-h2`); they now follow the scale of `DESIGN.md`, in the transcript as in the report.
- The header of the dashboard (theme switch, New Session, Sync) shows on the dashboard only: `Synchroniser` is one `Retour` away.

## The page

From top to bottom, inside the centre (`section.session-page`, a flex column):

1. **Top bar (48 px).** `Retour` (small secondary button with a left chevron), then the title of the session (20 px, semibold, one line with an ellipsis) over a meta line (12 px, faint: project, agent, the time it was created, the state word in the colour of its state). At the right, the actions that were in the footer of the inspector: `Relancer` when the session sits on its error and the retry is not already in the transcript, `Fermer` or `Rouvrir`, `Archiver` (not when archived). `Annuler le tour` stays what it is today: the Stop button of the composer, or a danger button in the top bar when the session runs and has no composer.
2. **Tab row (40 px).** `Rapport` (only when the session carries one), `Transcript`, `Tâches`, `Diff`, `Contexte`. Same tabs and order as the inspector; the recap tab is named `Rapport` because it now holds the whole report.
3. **Scroll area.** The body is a reading column at most 760 px wide, centred, with 32 px of padding above the content. The diff tab alone takes 1200 px. What the column holds depends on the tab:
   - **Rapport:** the facts grid, the duration band, the recap, the answer of the agent, the signature (below).
   - **Transcript:** the pending approval cards, then the thread, as today, in the wider column (800 px). The jump button and the follow-to-bottom behaviour are unchanged.
   - **Tâches, Diff, Contexte:** the views of today.
4. **Composer.** The follow-up composer and the outcome of the last command typed sit under the scroll area, in the column of the page, for every session that is not archived. Nothing else sits at the foot.

### The report

- **Facts grid.** Cells separated by 1 px hairlines, no boxes. One row from 1050 px of centre; two rows from 720 to 1049 px (the order with the result at its right, then the rest); two columns under 720 px. Each cell is a 12 px semibold faint label over a value. The cells, left to right:
  - `Ordre envoyé`: the order that led to the recap (the widest cell, two lines at most).
  - `Tâche planifiée`: the title of the schedule, its rhythm in words on a faint second line (`Veille des dépendances` over `Chaque jour à 07:30`), when a schedule in the state of the app leads to this session (its reused session or the session of its last run). Else `Début`: when the session was created.
  - `Dernier lancer`: the time of the last run of that schedule. Else `Dernière activité`: the last activity of the session. Both dates of a plain session read as relative times, as the schedules and the strips write them.
  - `Durée`: the duration of the last turn. A dash when unknown.
  - `Coût`: the cost of the session, formatted as the Context tab does. A dash when unknown.
  - `Résultat`: the state word, in the colour of its state.
- **Duration band.** Under the grid, on the well tone with a neutral border: one segment per tool call of the last turn whose duration is known (at least one second), widths proportional to their durations, three neutral tones in turn, 2 px between segments. When the sum is shorter than the duration of the turn, a last segment on the strip tone closes the band: it is the time spent outside the tool calls (thinking, writing). Under the band, the legend names the four longest calls (the category of the tool card, then what the call acted on, and its duration), then the closing segment when there is one. The band is hidden when no call of the last turn has a duration: nothing is invented.
- **Recap.** A 16 px semibold opener in solid ink, then the lines of the recap (16 px, line height 1.6) each numbered by a large faint figure in a 48 px margin column, as on the sketch the user chose. A pending approval adds a notice under the points (the warn tones of the console, one line: the count of approvals to give). `Voir le détail` and `Copier` follow the points, as today.
- **Answer of the agent.** When the last turn says more than its recap block, an opener `Réponse de l'agent`, then that text as Markdown (headings, lists, tables, code) in the reading column.
- **Signature.** A hairline, then one 12 px faint line: `Rapport écrit par {agent} le {date} à {time}`, followed by `Dernier tour : … · Coût : …` when they are known.
- The column carries no colour of its own; a notice is its only coloured part. The yellow bar at the margin of the opener on the sketch is not built: the console keeps its yellow for state, primary action and focus, and its borders neutral.

### Reading and writing

- Text of the page in French and in English, through the translator of the interface.
- The assistant band stays at the bottom of the page, as on every view.
- Widths: the centre is 1096 px at a window of 1440, 856 px at 1200, 596 px at 900 (the minimum of the app). The column never exceeds the centre; the facts grid wraps; the top bar keeps its title one line and its actions at the right.

## What changes in the console

- `console-main` holds the rail, the list and the centre. The variable of the inspector width and the rule that folded it under 1200 px are removed; the list still narrows under 980 px.
- No session is selected while the dashboard shows, so the muting of the other strips around a selected one, and the scrolling of the selected strip into view, are removed with the inspector.
- The schedules view: each line of the history of a task that has a session gets an `Ouvrir` button that opens the report of that run.

## Out of scope

A report written by a real model is not produced by this change (it comes from the closing note of the order, already built). Exporting or printing a report, and a table of contents for long answers, are not built.

## Checks

- Unit tests of the pure helpers: the facts of a session of a schedule and of a plain session, the segments of the duration band (proportions, the closing segment, nothing without durations).
- Static renders: the page of a session with a recap (grid, numbered points, answer, signature), the page of a plain session (transcript), the shell with a session open (no dashboard header) and without (the dashboard).
- In a browser on an isolated daemon: 1440, 1200 and 900 px, in French and in English; the recap tab of a finished task; the back button; the history of a task opening a report.
