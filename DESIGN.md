---
name: ThinnyTT
description: Calm desktop client for supervising parallel local AI coding agents by glance, voice, and text.
colors:
  console-modal-ground: "#161514"
  console-well: "#1a1917"
  console-ground: "#1f1e1c"
  console-surface: "#262522"
  console-strip: "#2e2d29"
  console-strip-hover: "#35342f"
  console-strip-active: "#3b3a35"
  console-raise: "#45443e"
  console-raise-hover: "#504f48"
  console-line: "#3a3934"
  console-line-strong: "#4a4943"
  console-text: "#f3f1ea"
  console-text-muted: "#b9b6ac"
  console-text-faint: "#a3a096"
  signal-yellow: "#f2b705"
  signal-yellow-hover: "#ffc61a"
  signal-yellow-text: "#f2d27a"
  signal-yellow-dim: "#3f3208"
  signal-green: "#4cc38a"
  signal-green-text: "#8fd9b6"
  signal-green-dim: "#16352a"
  signal-red: "#f06a6f"
  signal-red-text: "#f4a3a6"
  signal-red-dim: "#3c1a1d"
  signal-red-hover: "#4a2024"
  signal-grey: "#827f76"
  on-yellow: "#1b1d21"
typography:
  panel-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 600
    lineHeight: 1.2
  centre-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.2
  fiche-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: "22px"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
  micro:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
  mono:
    fontFamily: "ui-monospace, \"SFMono-Regular\", Menlo, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: "6px"
  default: "8px"
  lg: "12px"
  xl: "16px"
  pill: "999px"
spacing:
  sp-1: "4px"
  sp-2: "8px"
  sp-4: "16px"
  sp-6: "24px"
  sp-8: "32px"
  sp-12: "48px"
  sp-16: "64px"
components:
  button-primary:
    backgroundColor: "{colors.signal-yellow}"
    textColor: "{colors.on-yellow}"
    rounded: "{rounded.default}"
    height: "32px"
    padding: "0 16px"
  button-primary-hover:
    backgroundColor: "{colors.signal-yellow-hover}"
    textColor: "{colors.on-yellow}"
  button-secondary:
    backgroundColor: "{colors.console-strip}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.default}"
    height: "32px"
    padding: "0 16px"
  button-secondary-hover:
    backgroundColor: "{colors.console-strip-hover}"
    textColor: "{colors.console-text}"
  button-danger:
    backgroundColor: "{colors.signal-red-dim}"
    textColor: "{colors.signal-red-text}"
    rounded: "{rounded.default}"
    height: "32px"
    padding: "0 16px"
  button-danger-hover:
    backgroundColor: "{colors.signal-red-hover}"
    textColor: "{colors.signal-red-text}"
  button-small:
    backgroundColor: "{colors.console-strip}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.default}"
    height: "28px"
    padding: "0 8px"
  send-button:
    backgroundColor: "{colors.signal-yellow}"
    textColor: "{colors.on-yellow}"
    rounded: "{rounded.lg}"
    height: "40px"
    padding: "0 16px"
  action-chip:
    backgroundColor: "{colors.console-strip-hover}"
    textColor: "{colors.console-text-muted}"
    rounded: "{rounded.sm}"
    height: "24px"
    padding: "0 8px"
  filter-chip:
    backgroundColor: "transparent"
    textColor: "{colors.console-text-muted}"
    rounded: "{rounded.pill}"
    height: "28px"
    padding: "0 8px"
  filter-chip-active:
    backgroundColor: "{colors.console-strip-active}"
    textColor: "{colors.console-text}"
  segmented-option:
    backgroundColor: "{colors.console-ground}"
    textColor: "{colors.console-text-faint}"
    rounded: "{rounded.pill}"
    height: "24px"
    padding: "0 8px"
  segmented-option-active:
    backgroundColor: "{colors.console-strip-active}"
    textColor: "{colors.console-text}"
  input:
    backgroundColor: "{colors.console-well}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.default}"
    height: "36px"
    padding: "0 8px"
  fiche:
    backgroundColor: "{colors.console-strip}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.lg}"
    padding: "16px"
  simple-row:
    backgroundColor: "transparent"
    textColor: "{colors.console-text}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
  composer-shell:
    backgroundColor: "{colors.console-surface}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.xl}"
    height: "56px"
    padding: "4px 4px 4px 16px"
  approval-card:
    backgroundColor: "{colors.console-strip}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.lg}"
    padding: "16px"
  modal:
    backgroundColor: "{colors.console-surface}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.xl}"
    width: "560px"
    padding: "24px"
---

# Design System: ThinnyTT

## Overview

**Creative North Star: "The Calm Desktop Client"**

ThinnyTT is a local macOS orchestrator for a solo developer supervising multiple parallel AI coding agents (Claude Code, ZCode, Hermes, ACP) by voice and keyboard. Its control panel, served inside an on-demand WKWebView, is held to the craft level of Claude desktop and Codex desktop: a warm charcoal ground, ivory ink, rounded opaque surfaces, calm depth, and one short smooth transition on every state change. It is a desktop client, not a studio console; the earlier mixing-console world (cold charcoal steps, 4 px corners everywhere, square state dots, channel strips, level meters, sign bands) is retired.

Two dashboards answer the same question at two depths, behind one `Simple | Avancé` switch in the centre header. Simple is a centred list that goes straight to what needs the reader: rounded rows under three headings (what waits for the reader, what failed, what runs), the finished and idle sessions folded under one quiet line. Avancé is a deck of filter chips and wide tonal fiches grouped by project, each carrying the state, the figures and the actions of one session. Neither keeps a selection: opening a session replaces the centre with its page.

Every surface is opaque and warm; depth comes from a ladder of tonal steps reinforced by three soft shadows that never grow. A state is told by a round dot and by its word, never by a coloured stripe on a card. The interface is bilingual (French and English) and keeps the Jarvis voice-and-text command band, built as one raised rounded composer shell, at the foot of every view.

Confirmed visual rejections: the flat hardware look the user rejected, kanban boards and generic card grids where state is only a text tag, glassmorphism or translucent layers, colored or glowing borders, hover lift or growing shadows, hover-only hidden actions, and badges or pills posed above titles.

**Key Characteristics:**
- Warm charcoal surface ladder from the modal ground (`#161514`) to the raised chip (`#504f48`), every step opaque, with ivory ink (`#f3f1ea`).
- Rounded corners on a four-step scale (`6, 8, 12, 16 px`) plus pills for switches, chips and the microphone; round `8px` state dots everywhere.
- Depth as tonal steps plus three soft shadows (`--shadow-1` cards, `--shadow-2` raised shells, `--shadow-3` overlays), none of which ever grows on hover.
- One motion token: `150ms` on the curve `cubic-bezier(0.2, 0, 0, 1)`, and nothing else; a view change fades once, on entry only.
- Two dashboards behind one switch: the Simple list under three headings, the Advanced deck of fiches; the Jarvis composer shell as the signature move at the foot of every view.
- Native system sans and monospace with global tabular figures, custom 16px stroke SVG icons, and the CSS Slime as the one organic silhouette.

## Colors

A warm charcoal chassis stepped from near-black to a raised chip, paired with ivory ink and four functional signal hues that carry state without decorating containers.

### Primary
- **Signal Yellow** (`#f2b705`): Running session state (round dot, state word, live project rail mark, working or listening Slime), primary action fills (New Session, Add Project, Send), keyboard focus ring, text selection background, text caret, checkbox accent, the `TT` rail logo, the static block cursor of a streaming answer, and the glyphs that say an agent is working.
- **Signal Yellow Hover** (`#ffc61a`): Hover background for primary action buttons and the Jarvis Send button.
- **Signal Yellow Text** (`#f2d27a`): Legible ink on Signal Yellow Dim surfaces: warn notices, search match marks, the report's warn words, the reasoning glyph while it streams.
- **Signal Yellow Dim** (`#3f3208`): Opaque background for warn notices, the pending-approval notice under a recap, search match marks, and the in-progress task box fill.
- **On-Yellow Ink** (`#1b1d21`): Dark text and icons placed on Signal Yellow backgrounds (the only place the old console ground tone survives).

### Secondary
- **Signal Green** (`#4cc38a`): Completed session state (dot, word), success glyphs (done tool calls, ok actions, finished task boxes, task-list checks), and the default idle Slime fill.
- **Signal Green Text** (`#8fd9b6`): Legible light green text on Signal Green Dim backgrounds.
- **Signal Green Dim** (`#16352a`): Opaque background for success notices, unified git diff addition lines, and done task boxes.

### Tertiary
- **Signal Red** (`#f06a6f`): Failed session state (dot), error glyphs, and the error Slime mood.
- **Signal Red Text** (`#f4a3a6`): High-contrast light coral text on Signal Red Dim backgrounds: error blocks, danger buttons, failed state words, diff deletions.
- **Signal Red Dim** (`#3c1a1d`): Opaque background for danger buttons (Cancel turn, Deny, Delete project), the composer Stop, error notices and failure blocks, the daemon disconnected banner, failed tool rows, and unified git diff deletion lines.
- **Signal Red Hover** (`#4a2024`): Hover background for danger buttons and failed tool rows.

### Neutral
- **Modal Ground** (`#161514`): Opaque full-viewport backdrop behind modal dialogs; the darkest step of the ladder.
- **Console Well** (`#1a1917`): Deepest recessed surface for form fields, the session search, code blocks, diffs, tool input and output, inline code, file chips, task boxes, the recap block, and the duration band bar.
- **Console Ground** (`#1f1e1c`): Root viewport background, the whole left sidebar (rail and session list read as one surface, no line between them), the Jarvis band, resting microphone button, unselected segmented options, run histories, skill rows, agent question options, and even rows of a chat table.
- **Console Surface** (`#262522`): The centre work surface, modal container, Jarvis composer shell, code block heads, Markdown tables, Computer Use feed, schedule form, and custom select menus.
- **Console Strip** (`#2e2d29`): The tonal card tone: Advanced fiches, approval and mission cards, secondary buttons, the follow-up composer, chat table head rows, report notes, skill chips, and hovered rows and table lines.
- **Console Strip Hover** (`#35342f`): Hover surface of strips, fiches, secondary buttons, rows and table rows; the resting tone of an action chip that sits on the ground or surface tones.
- **Console Strip Active** (`#3b3a35`): Selected session list row, active segmented option, active filter chip, user chat bubbles, the highlighted command menu entry, and the first tone of a report duration band.
- **Console Raise** (`#45443e`): The chip tone on cards (an action chip on a fiche or approval card under the pointer, the Jump-to-latest pill at rest) and the hovered scrollbar thumb.
- **Console Raise Hover** (`#504f48`): Hover of raised chips; the lightest step of the ladder.
- **Console Line** (`#3a3934`): The standard hairline: dividers between rows, sections and table lines, borders of fields, cards, diffs, code blocks, notices and chips.
- **Console Line Strong** (`#4a4943`): The control border: hover border of secondary buttons, borders of the modal, the Jarvis composer shell, menus and pickers, task boxes, pinned chips, connection banner bottom edge, link underlines, and scrollbar thumbs.
- **Console Text** (`#f3f1ea`): Primary warm ivory ink for titles, body copy, active states, values and figures.
- **Console Text Muted** (`#b9b6ac`): Secondary ink for form labels, tool categories, summaries, descriptions, command results, and action chips at rest.
- **Console Text Faint** (`#a3a096`): Tertiary ink for timestamps, placeholders, table headers, section heads, group heads, waiting/idle/archived words, micro figures, and the border a focused text field steps up to.
- **Signal Grey** (`#827f76`): Neutral state fill for idle, waiting-approval, and archived dots, the third tone of a duration band, the figures that number recap points, and the idle/waiting/standby Slime.

### Named Rules
**The State-Only Signal Rule.** Signal yellow, green, red, and grey exist exclusively to communicate live session state, primary commitment actions, and keyboard focus. Never use them as decorative accents.

**The Neutral Border Rule.** Every divider and border in the interface uses only `#3a3934` or `#4a4943`, with one exception: the border of a focused text field, `#a3a096`, which says where the caret is. Never apply colored, luminous, or gradient borders to any element.

**The Opaque Surface Rule.** Every background, card, rail, band, and modal backdrop (`#161514`) is 100% opaque. Never apply `backdrop-filter` or translucent surfaces.

**The Dot and the Word Rule.** A session's state is told by its round `8px` dot and by its state word in the signal colour of that state. Never paint the state as a stripe, a band, a filled edge, or a tinted card: a fiche keeps one surface tone whatever its state.

## Typography

**UI & Body Font:** `-apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif`
**Monospace Font:** `ui-monospace, "SFMono-Regular", Menlo, monospace`

**Character:** The native macOS system sans paired with system monospace for code, tool names, and git diffs. No display face, no serif accent, no novelty fonts; hierarchy relies on six restrained size steps, semibold (600) headers, and tabular numerals.

### Hierarchy
- **Panel Title** (600, 28px, 1.2 line-height): The heading of a generic panel (project overview body, settings, new session). Each view keeps its single heading in the centre header; secondary panels repeat no title.
- **Centre, Page & Modal Title** (600, 20px, 1.2 line-height): Main console header title (open sessions or active view), the session title in the top bar of a session page (one line, ellipsis), and modal dialog headings (`New Session`, `Settings`). A regular `12px` faint summary line under the header title counts what the view holds.
- **Fiche & Sub-Panel Title** (600, 16px, 22px line-height): Advanced fiche titles (two-line clamp), scheduled task titles, report openers, the Jarvis identity label, the schedule form heading, and the top of a written report page. No Markdown heading of an agent answer rises above the `16px` opener above it.
- **Body** (400, 14px, 1.45 line-height): Simple row titles (600 weight, 20px line), transcript bubbles, session list rows, project table cells, form fields, buttons, and fiches' summaries at `12px`. Prose written by an agent or by Jarvis uses a `1.6` line-height; the written report page reads at `16px` with a measure of `72` characters.
- **Label** (600, 12px): Section headers, group heads and their counts, table column headers, rail initials, form labels, segmented controls, filter chips, session page tabs, state words, message author headers. Regular 12px carries timestamps' neighbours: subtitles, metadata, hints, and the labels and signature of a report.
- **Micro** (400, 11px): The `since` label under a Simple row's elapsed figure, fiche figures, bubble metadata, legend of the duration band, file flags, and chip flags (600 weight where a micro item is a state or an outcome).
- **Monospace** (400, 12px, 1.5 line-height on code): Inline tool identifiers, approval tool headers, commands, skill names, file chips, fenced code blocks, and unified git diffs.

### Named Rules
**The Tabular Figures Rule.** `font-variant-numeric: tabular-nums` is applied globally on `body` so counts, elapsed figures, timestamps, costs, and durations stay aligned as live data streams in.

**The Flat Solid Heading Rule.** Every heading renders in solid `#f3f1ea` ink. Never apply gradient text, italic serif accent words, Space Grotesk, emojis, or adjacent pill badges.

**Bilingual punctuation.** The interface reads in French or English. A colon after a label is spaced in French (`Branche : main`) and tight in English (`Branch: main`); the page element carries the language of the interface (`lang`), which one header rule keys on (`:lang(fr)`).

## Layout

The control panel occupies a fixed `100vh` viewport (`overflow: hidden` on `body`) organized as a vertical flex shell with an optional top connection/error banner (`48px` minimum height), a flexible middle workspace (`console-main`), and the pinned `96px` Jarvis band along the bottom edge. The native window never goes below `900 x 600`; there is no mobile viewport, and the interface is dark only (the native shell and the Slime force the dark appearance).

### First Viewport (1440 x 900)
1. **Left Sidebar (rail `64px` + session list `280px`, one surface):** Both sit on `#1f1e1c` ground with no line between them; the list carries the sidebar's only border, a `1px` right hairline. The rail (`16px` vertical padding, `8px` gap) holds the `32x32px` `TT` logo on Signal Yellow (`12px` radius, the way back to the dashboard, hover dims to `0.86` opacity), the Jarvis thread toggle (the first two letters of the assistant name), the clock button of the scheduled tasks, one `40x40px` two-letter button per project group (lowercase initials, `8px` radius; a project with a running session wears a `10px` round yellow mark at its bottom-right corner, cut from the button by a `2px` ring in the tone behind it), a flexible spacer, and bottom Settings and New Session icon buttons.
2. **Session List (`280px`):** A `48px` head (`Sessions` alone, the total open count, the `Ajouter un projet` chip), a `36px` search field on the well tone (searches titles, summaries and transcripts; results replace the list while words are typed, each a row of title, project/agent/state meta, and a snippet with the matched words marked on the dim yellow tone), an optional collapsible Add Project form, and a scrollable list of open sessions grouped by project. Rows are `36px` tall, inset `8px` from the list edges so the rounded highlight reads as a row: an `8px` round state dot, a truncated `14px` title, and a right-aligned `12px` state word. Projects with zero open sessions collapse to a quiet header line at `0.7` opacity.
3. **Centre Surface (fluid `flex: 1`, `min-width: 0`, `#262522`):** A `48px` header (`24px` horizontal padding, hairline underneath): the `20px` view title over a `12px` faint summary line (dashboard: the open sessions count alone, the states are counted right below by the Simple headings and the Advanced chips; schedules and project views count their own figures), the `Simple | Avancé` pill switch (dashboard only), then `Nouvelle session` (primary, small) and `Synchroniser` (secondary, small). Below the header sits one of the centre views:
   - Simple dashboard (default): a centred `760px` column of rounded rows under three headings.
   - Advanced dashboard: a centred `960px` column of filter chips, then wide tonal fiches grouped by project.
   - Project view: scrollable panel with a fixed-layout session history table.
   - Jarvis view: the conversation thread with language and voice segmented controls, approvals, missions.
   - Scheduled tasks view: the task list, the creation form and the run histories.
   An open session replaces the header and every view with its page. A change of view remounts the centre with a single `150ms` opacity fade; the first view, on load, never fades.
4. **Session Page (fluid, replaces the centre while a session is open):** a flex column of a `48px` top bar, a `40px` tab row, a scroll area, and the follow-up composer under it. The rail and the session list stay, so another session is one click away.
   - **Top bar (`48px`):** a small secondary `Retour` button with a left chevron; then the session title (`20px` semibold, one line, ellipsis) over a `12px` faint meta line (`project · agent · created time · state word in its state colour`). At the right, the actions as `28px` buttons, always visible: `Cancel turn` (danger) when the session runs and has no composer, `Retry` when it sits on its error, `Close` or `Reopen`, and `Archive` (not when archived).
   - **Tab row (`40px`):** `Rapport` first when the session carries a report, then `Transcript`, `Tâches`, `Diff`, `Contexte`.
   - **Scroll area:** a reading column centred and at most `760px` wide (`800px` for the transcript, `1200px` for the diff), `32px` of padding above the content. Pending approval cards sit above the thread; a `Jump to latest` pill floats over the bottom edge while the reader is away from the bottom during a stream.
   - **Composer:** the follow-up composer, with the outcome of the last command typed above it while it is fresh, sits under the scroll area for every session that is not archived. No action footer: the actions live in the top bar.
5. **Bottom Jarvis Band (`96px` fixed, full width, `#1f1e1c`, no top border, `24px` side padding):** the `44x36px` Slime, the assistant name over its status line (free to grow from `96px` to `280px`), and the signature Jarvis composer: one raised rounded shell (`56px` tall, `#262522` surface, `1px solid #4a4943`, `16px` radius, shadow-2) holding the `36px` round microphone button, the fluid text input, and the `40px` Send button on Signal Yellow (`12px` radius). Focus steps the shell's border up to the faint tone, like a field.

### Responsive Breakpoints
- **`max-width: 980px` (window):** the session list narrows from `280px` to `240px`.
- **Centre container queries** (the centre is a `container-type: inline-size` context named `centre`):
  - `649px` of centre or less: the two header buttons show their icon only, the tail of a Simple row (project, agent) hides so the state sentence keeps the row, and a fiche keeps only its elapsed figure (the other figures hide).
  - `549px` of centre or less: the header summary line hides (it never shows cut), and the fiche's side column of figures hides with it.
  - `650px` to `709px` of centre in French (`:lang(fr)` on the page element): the summary line hides while the button labels are back.

### Spacing Rhythm & Motion
All padding, gaps, and structural offsets adhere strictly to the 7-step spacing scale: `4px` (`sp-1`), `8px` (`sp-2`), `16px` (`sp-4`), `24px` (`sp-6`), `32px` (`sp-8`), `48px` (`sp-12`), and `64px` (`sp-16`). One duration and one curve govern motion: `--speed: 150ms` and `--ease: cubic-bezier(0.2, 0, 0, 1)`, applied to `background`, `border-color`, `color`, `opacity`, the chevron rotation, the fold of the Simple board (a `grid-template-rows` transition), and the entry fade of a changed view. No looping decorative animation exists; the stream cursor is a static block. Under `prefers-reduced-motion: reduce`, all transition and animation durations are forced to `0ms`.

## Elevation & Depth

Depth is a hybrid: a warm tonal ladder carries the structure, and three soft shadows lift only what floats over it. The ladder steps from darkest to lightest, each tone one step above the one behind it, a strict order the design tests hold:

1. `#161514` (Modal Ground) - opaque backdrop isolating modal dialogs.
2. `#1a1917` (Well) - recessed fields, code blocks, diffs, chips.
3. `#1f1e1c` (Ground) - root shell, the left sidebar, the Jarvis band.
4. `#262522` (Surface) - the centre, modal body, forms, menus.
5. `#2e2d29` (Strip) - the tonal card: fiches, approval and mission cards, secondary buttons, composers.
6. `#35342f` (Strip Hover) - hovered strips, fiches, buttons and rows; resting tone of a chip on the ground tones.
7. `#3b3a35` (Strip Active) - selected rows, active segmented options and chips, user bubbles.
8. `#45443e` (Raise) - chips on cards under the pointer, the Jump-to-latest pill.
9. `#504f48` (Raise Hover) - hover of raised chips.

### Shadow Vocabulary
- **Shadow 1, resting card** (`box-shadow: 0 1px 2px rgba(0, 0, 0, 0.24)`): approval and mission cards, the Computer Use feed, the schedule form: a card that sits on a surface of its own.
- **Shadow 2, raised shell** (`box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3)`): the Jarvis composer, the follow-up composer, and the Jump-to-latest pill: shells that float over their view.
- **Shadow 3, overlay** (`box-shadow: 0 12px 32px rgba(0, 0, 0, 0.44), 0 2px 8px rgba(0, 0, 0, 0.28)`): the modal, select menus, the command menu, and the skill picker.

### Named Rules
**The Still Shadow Rule.** A shadow belongs to a surface at rest. It never grows on hover, and no control ever lifts: hover changes background, border, or text colour only.

**The Tonal Fiche Rule.** An Advanced fiche is one tonal step lighter than the centre, with no border and no shadow of its own: the step alone groups what belongs to the session, and a border on every fiche would stack boxes on the page.

## Shapes

Corners are round. The scale has four steps plus the pill, and every surface and control takes one:

- **16px** (`--radius-xl`): the modal and the Jarvis composer shell, the two biggest raised surfaces.
- **12px** (`--radius-lg`): cards and fiches, Simple rows, chat bubbles, diffs, code blocks, Markdown tables, the Computer Use feed, select menus, the command menu, run histories, skill lists and forms.
- **8px** (`--radius`, the default): buttons, fields, session list rows, fold rows, notices, error blocks, tool input and output blocks, select options, the session search, the duration band bar.
- **6px** (`--radius-sm`): action chips (mini buttons), file chips, report check-list boxes, keyboard keys, inline code, task state boxes and search match marks.
- **Pill** (`999px`): the segmented controls and their options, the filter chips of the Advanced deck, the round microphone button and chip close buttons, the Jump-to-latest pill, and the scrollbar thumb.

Borders are neutral and quiet: the hairline `#3a3934` separates, the stronger `#4a4943` bounds a control (on hover, on selection, on overlays). State marks are round: `8px` dots in the list, rows and fiches; a `10px` round live mark on rail buttons. No square state marks anywhere; the square hardware dots of the retired console are gone.

One intentional organic silhouette exists in the entire interface: the **Slime** (`.slime-blob`), drawn in pure CSS at `44x36px` with an asymmetric rounded contour (`46% 54% 42% 42% / 64% 64% 36% 36%`) and two `5x8px` dark eyes at a `2px` radius. The `2px` eye predates this build and is the avatar's shape, not a system value: it is the one raw radius outside the scale, recorded as an exception, never as a scale step.

Two further values sit off the grid on purpose, recorded here as known deviations:
- The segments of a report duration band are `2px` apart instead of a `1px` hairline: a data graphic reads by its separations, and a `1px` gap vanished on the well tone (checked in a browser).
- The `28px` faint figures that number the recap points (Signal Grey, in a `48px` margin column) come from the sketch the user chose: a section number that carries the position of a point in the recap, not a decorative number.

Icons (`Icons.tsx`) are minimal custom inline SVGs on a `16x16` viewBox with `1.5px` stroke width, round linecaps and linejoins, and `currentColor` inheritance. No icon library is imported.

## Components

Calm, opaque, and always visible at rest; every interactive control answers with a flat colour shift within `150ms`. Buttons, rows and rail entries carry the `2px` yellow keyboard focus ring; a focused text field answers with a faint border instead (see Inputs / Fields).

### Buttons
- **Shape:** rounded rectangle (`8px` radius, `12px` for the Send button), `1px` neutral border (`#3a3934` at rest on standard buttons, `#4a4943` on hover; `0` border on primary, danger, chips and the Send button).
- **Primary (`.btn-go`):** Signal Yellow (`#f2b705`) fill, On-Yellow Ink (`#1b1d21`), `600` weight, `32px` height, `0 16px` padding. Hover shifts to `#ffc61a`. Disabled state retains Signal Yellow fill and `#1b1d21` text at `0.55` opacity so primary actions stay legible.
- **Send (`.send-btn`):** `40px` height, `0 16px` padding, `12px` radius, Signal Yellow fill, hover `#ffc61a`, disabled `0.55` opacity on yellow.
- **Secondary (`.btn`):** Console Strip (`#2e2d29`) fill, `#f3f1ea` text, `32px` height, `0 16px` padding; hover shifts to `#35342f` with the border stepping to `#4a4943`.
- **Small (`.btn-sm`):** `28px` height, `0 8px` padding, `12px` font; used in centre headers, the session page top bar, banners, and modal actions.
- **Danger (`.btn-danger`):** Signal Red Dim (`#3c1a1d`) fill, `#f4a3a6` text; hover shifts to `#4a2024`.
- **Action chip (`.mini-btn`):** `24px` height, `0 8px` padding, `12px` text, `6px` radius, no border, muted text. Its tone is contextual, carried by the `--console-chip` alias: `#35342f` at rest where it sits on the ground or surface tones, `#45443e` where it sits on a card; hover takes the matching higher step and the text brightens to `#f3f1ea`. Used in the session list head, project tables, fold rows, schedules, and the skill bar.
- **Written actions (`.fiche-actions`, `.table-actions`):** the actions of a fiche and of a project table row are written, not boxed: a filled chip on every fiche made a wall of buttons. They stay readable at rest (`transparent` background, muted text) and take the raised chip (`#45443e`) under the pointer.
- **Focus:** Global `:focus-visible` applies a `2px solid #f2b705` outline with `1px` offset on buttons, rows, rail entries and tabs; text fields use their own focus border (see Inputs / Fields). No translate, scale, or shadow change on hover.

### Segmented Controls
- **Style:** Inline flex group (`align-self: flex-start`, `width: auto` so it never stretches across modals), `1px solid #3a3934` outer border, pill (`999px`) radius, `2px` padding, `2px` gap between segments.
- **States:** Unselected options use `#1f1e1c` ground and `#a3a096` `12px` semibold text (`24px` height, `0 8px` padding, pill radius); hover brightens text to `#f3f1ea` on `#2e2d29`; selected (`.is-on`) fills with `#3b3a35` and `#f3f1ea` text. Used for the dashboard layout (`Simple | Avancé`, centre header only), Language (FR / EN / Auto), Voice Mode (Local / Cloud), and Workspace Source (Project / Custom directory).

### Filter Chips (Advanced dashboard)
- **Style:** Pill-shaped `28px` buttons, `0 8px` padding, `12px` semibold, transparent at rest on the centre surface, muted text.
- **State:** Hover fills `#2e2d29`; active (`.is-on`) fills `#3b3a35` with `#f3f1ea` text. Each chip names a state (`Tout`, `À valider`, `En échec`, `En cours`, `Terminées`, `Inactives`) followed by its count in the same muted ink, regular weight: on the active chip the faint tone would fall under `4.5:1`.

### Cards / Containers
- **Approval Card (`.approval`):** `#2e2d29` background, `1px solid #3a3934` border, `12px` radius, `16px` padding, `8px` internal gap, shadow-1. A head row pairs the yellow alert glyph with the semibold monospace tool name and the yellow `Approval required` state on the right; a `14px` muted description follows; `Deny` (secondary) and `Allow` (primary) sit right-aligned. Chips on the card take the raised tones.
- **Mission Card (`.mission`):** `#2e2d29` background, `1px solid #3a3934` border, `12px` radius, `16px` padding, shadow-1, showing mission goal, coloured state label, `Stop` button, step rows and their controls when paused.
- **Notices (`.notice`) & Connection Banner (`.conn-banner`):** `8px` radius, `8px 16px` padding, `12px` text with opaque dim backgrounds and matching tinted ink (warn `#3f3208` / `#f2d27a`, ok `#16352a` / `#8fd9b6`, error `#3c1a1d` / `#f4a3a6`). Connection banner spans full top width at `48px` min-height on `#3c1a1d` with `#4a4943` bottom border.
- **Modal (`.modal`):** `560px` width, `88vh` max-height, `#262522` surface, `1px solid #4a4943` border, `16px` radius, `24px` padding, shadow-3, centered over the opaque `#161514` backdrop. Dismissible via Escape key, backdrop click, close icon, or Cancel button.
- **Project Table (`.table`):** Full-width fixed-layout table with `12px` faint headers, `8px` cell padding, `1px solid #3a3934` row hairlines, `#2e2d29` row hover, and single-line ellipsis truncation. Five columns sized by importance: the title column takes the rest (title over a `12px` faint summary line, the working folder as a third line in the no-project group); agent `72px`, state `88px`, activity `104px`, actions `208px`. Actions are written chips holding `Open`, `Close` (or `Reopen`) and `Archive` on one line; a failure adds `Retry` and the row wraps. The view keeps one title: the centre header carries the project name and its counts, the panel head shows only the path, the branch and the buttons (`New session in project`, `Delete project`). Lists every session in the project (`group.allSessions`), never hiding closed or archived sessions: they remain visible with their status label and an always-visible `Reopen` chip.

### Inputs / Fields
- **Text, Number & Select (`.field`):** Full width, `36px` height (`auto` with `8px` padding and vertical resize for `textarea`), `#1a1917` well background, `1px solid #3a3934` border, `8px` radius, `0 8px` padding, `#f3f1ea` text, `#a3a096` placeholder, `#f2b705` caret. The session search draws its own neutral cancel cross over the native blue one. Custom selects render a CSS chevron in `#a3a096`; the ConsoleSelect replaces the native popup with a `#262522` menu (`1px solid #4a4943`, `12px` radius, shadow-3) whose options are `8px` rounded rows, hover `#35342f`, selected `#3b3a35` semibold.
- **Focus:** A focused text field (`.field`, the session search shell, the Jarvis composer shell and the composer order box through `:focus-within`, the skill picker field) steps its border up to the faint text tone `#a3a096`, where the line colour reads under `3:1`; the outline stays `none`. Text inputs take no yellow ring: the ring stays on buttons, rows and rail entries. The caret keeps `#f2b705`.
- **Checkbox (`.check`):** Inline flex row (`8px` gap, `14px` text) with native checkbox styled via `accent-color: #f2b705`.

### Navigation
- **Left Rail (`.rail`):** `64px` wide on the ground tone. Project buttons are `40x40px` (`8px` radius, transparent at rest), showing lowercase 2-letter project initials (`np` for no-project) in `12px` semibold `#a3a096`. Hover fills `#2e2d29`; active (`.is-on`) uses `#3b3a35` fill and `#f3f1ea` text; projects with at least one running session (`.is-live`) display the `10px` round Signal Yellow mark near the bottom edge, ringed by the tone behind the button so it never floats.
- **Session List (`.session-list`):** `280px` wide, continuous with the rail on the ground tone, closed by a `1px` right hairline. Rows are `36px` tall, inset `8px` from the edges (`8px` radius), with an `8px` round state dot, a truncated `14px` title (the whole title rides on the row as a hover `title`), and a right-aligned `12px` state word. Inside a project group the rows order running first, then by activity. Hover fills `#2e2d29`; selected (`.is-sel`) fills `#3b3a35` and raises the state word contrast to `#f3f1ea`.
- **Session Page Tabs (`.session-tab`):** Compact `12px` semibold buttons (`4px 8px` padding, `8px` radius, transparent with a transparent border at rest) in a single `40px` row switching between `Rapport`, `Transcript`, `Tâches`, `Diff` and `Contexte`; active tab fills `#2e2d29`.

### The Jarvis Composer (Signature Component)
Every view of the console closes on the same raised shell, the one surface that always floats: the Jarvis command composer at the foot of the `96px` band.
- **Shell (`.jarvis-band-form`):** `56px` tall, `#262522` surface, `1px solid #4a4943`, `16px` radius, shadow-2, `4px 4px 4px 16px` padding. Focus-within steps its border to `#a3a096`.
- **Microphone Toggle (`.mic-btn`):** `36px` round button, transparent on the shell's ground tone at rest, hover `#2e2d29`, yellow mic glyph; flips to solid `#f2b705` with `#1b1d21` icon while live-listening.
- **Input (`.jarvis-input`):** Fluid, transparent, `#f3f1ea` text, faint placeholder naming the assistant.
- **Send (`.send-btn`):** `40px` tall, `12px` radius, Signal Yellow, `600` weight, hover `#ffc61a`, disabled at `0.55` opacity on yellow.
- **Slime Indicator (`.slime-blob`):** `44x36px` CSS blob beside the shell whose fill reflects live mood (`#f2b705` when working or listening, `#f06a6f` on error, `#827f76` when idle, waiting or standing by, `#4cc38a` at rest).
- **Identity & Status (`.jarvis-id`):** the assistant name (`16px` semibold) over a single truncated `12px` faint status line; the block is free to grow from `96px` to `280px` wide. The line counts what waits (`2 accords à donner`), then listening status, the last reply, or the current mood, in the language of the interface.

### Dashboard: the Simple List (`.board`)
The default dashboard. A centred `760px` column under the header: three groups in the order the reader is needed, then the fold.
- **Group (`.board-group`):** a `12px` semibold faint heading (`À valider`, `En échec`, `En cours`) with its count in regular weight at the right, `16px` side padding; groups sit `24px` apart.
- **Row (`.srow`):** one quiet rounded row (`12px` radius) per session that needs the reader, ordered waiting first, then failed, then running, the most recent first inside each state. Its hit area pads `8px 16px` with a `16px` gap: the `8px` round state dot centred on the title line, the text column (one-line ellipsis `14px` semibold title over a `12px` muted line where the state sentence is followed inline by its tail ` · project · agent`), and the time spent in the state at the right (`14px` semibold elapsed figure over an `11px` faint `depuis` label, `64px` at least, right-aligned; the figure is counted from the date the daemon keeps for the state). A failed row says its reason, a waiting row the tool it waits on, a running row its current step. At the right of a failed row sits a `Retry` small button, always visible. Hover fills `#2e2d29`. The sentence alone shortens when the row is tight; the tail hides under `649px` of centre.
- **Fold (`.board-fold`):** finished and idle sessions fold under one quiet toggle line (`9 terminées · 1 inactive`, a `12px` chevron and faint text, `8px` radius, hover `#2e2d29`). Unfolding raises the rows with the single `150ms` `grid-template-rows` transition (the rows stay in the page and leave the tab order while hidden): `40px` rows with the state dot, the title capped at `240px`, a faint `12px` summary, a right-aligned `12px` time over `96px`, and an `Archive` chip. An empty board shows the Slime at rest over `No open sessions`.
- **No selected state:** opening a session takes the centre with its page, so no row stays selected behind it.

### Dashboard: the Advanced Deck (`.deck`)
The detailed dashboard. A centred `960px` column: filter chips, then one fiche per session grouped by project.
- **Filters (`.deck-filters`):** one pill chip per state with its count (see Filter Chips).
- **Group (`.deck-group`):** a `12px` faint head carrying the project name in muted semibold and its count, `16px` side padding; groups sit `24px` apart, fiches `8px` apart inside a group. When a project is picked in the rail the deck shows that project alone and drops its head (the centre header already names it).
- **Fiche (`.fiche`):** a wide tonal card, one step lighter than the centre (`#2e2d29`), no border and no shadow (see the Tonal Fiche Rule), `12px` radius, `16px` padding, hover `#35342f`. Left: the title line (the `8px` round state dot, a two-line clamped `16px` semibold title, the state word in `12px` semibold in its colour), then the summary (`12px` muted, one line; a waiting fiche names the tool it waits for), then the foot: `project · agent` in faint `12px` and the written actions at its right (`Retry` on error, `Close`, `Archive`). Right: the time spent in the state (`14px` semibold), then the figures in faint `12px`: the last turn duration, the cost with its `$` unit as the Context tab writes it, and the message count when loaded, joined by ` · `. The side column hides under `549px` of centre; the figures hide under `649px`.
- **No selected state:** opening a session takes the centre with its page; nothing stays selected behind it.

### Chat Thread (Session Transcript and Jarvis Thread)
The grammar of a modern chat thread, drawn with the client's warm surfaces. The same parts serve the transcript tab of a session page and the Jarvis view.
- **Turns:** One message of yours is a turn; everything the agent produced until your next message (reasoning, tool calls, answer, failure) is one agent turn whose parts keep the order the agent produced them. Turns are `24px` apart, the parts of a turn `8px`.
- **Your Message (`.msg-user`):** a bubble aligned right on `#3b3a35` (`8px 16px` padding, `12px` radius with a `6px` bottom-right corner, `14px` text), kept clear of the left edge by `48px`, with its time in `11px` faint text underneath (24-hour clock without seconds, the same clock everywhere a message time is shown). No name, no header.
- **Agent Turn (`.msg-agent`):** plain full-width text with no bubble, avatar or repeated name (the agent is named once in the top bar of the session page). While the agent runs and has produced nothing yet, a muted row with the yellow open ring says it is waiting for the agent.
- **Reasoning (`.reasoning`):** one quiet bordered row (`8px` radius): thought-bubble glyph, `Réflexion`, the measured duration in tabular figures, chevron at the right. It stays open and follows its newest lines (body capped at `192px`) while the reasoning streams, then folds with the final duration once stored. Content is muted `12px` text.
- **Tool Group (`.tool-group`) and Tool Row (`.tool-row`):** the consecutive tool calls of a turn share one bordered group (`12px` radius) under a line that sums them up (`2 tool calls`, plus `1 failed` in red). The group is open while the calls run and whenever one failed; it folds when all succeeded, and a reader's own open or close choice stands. Each call is a row: state glyph, category, the file it acted on (a file chip that reveals it in Finder) or a single-line monospace subject, the duration when it took a second or more, the outcome, and a chevron; the row opens on its files, input and output. A failed row is tinted `#3c1a1d` (hover `#4a2024`).
- **Reply Actions (`.msg-actions`, `.icon-btn`):** a quiet `Copy reply` action under every agent answer, always visible at rest in the muted text colour (`24px` icon buttons, `12px` semibold label when named). The Jarvis thread adds `Replay` next to it.
- **Jarvis Action Rows (`.action-row`):** under a Jarvis reply, one quiet `12px` row per action: green check or red alert glyph, the action name in semibold muted text (a translated label per Jarvis tool in both languages, the raw name as the fallback), a one-line summary, the outcome in `11px`, and an `Open` chip when the action drove a session.
- **Markdown Answers:** headings step `20 / 16 / 14 / 14 / 12 px` with more air above than below, lists indent `24px`, inline code sits on the well tone without a border (`6px` radius), code blocks carry a header (language, `Copy`) on a `12px` radius, tables have a muted header row on `#2e2d29` and hairlines between columns and scroll sideways when they do not fit.
- **Failure (`.msg-error`):** a `#3c1a1d` block (`8px` radius, neutral border) with the red alert glyph, the error in monospace `#f4a3a6`, and `Retry` right-aligned inside when the turn ended there.
- **Recap Block (`.recap-inline`):** when a finished answer carries a recap block, the transcript shows it at the end as a small block on the well tone (`8px` radius) under a faint `11px` `Récap` label, ahead of the technical detail.
- **Jump to Latest (`.jump-btn`):** a `24px` pill button on the raised tone with shadow-2, centred over the bottom of the scroll area, shown only while the reader is away from the bottom during a stream.
- **Follow-up Composer (`.composer`):** a raised shell on `#2e2d29` (`1px solid #3a3934`, `12px` radius, shadow-2) holding a field that grows with its text up to `144px` and a `32px` Send button (Signal Yellow, `8px` radius) at the right. Focus steps the shell's border to the faint tone. Enter sends, Shift+Enter breaks the line. While the agent runs the button becomes Stop (`#3c1a1d`, red square) and cancels the turn.
- **Command Menu (`.cmd-menu`):** an opaque `#262522` list (`1px solid #4a4943`, `12px` radius, shadow-3) over the composer while a command name is being typed after a slash. Each entry is the command in monospace over its description in muted `12px` text; the highlighted entry fills `#3b3a35`. Tab or Enter completes the name; Enter on a complete name runs the command. The outcome of a command is a `12px` note in a `#2e2d29` bordered block above the composer.
- **Full Output (`.tool-more`, `.tool-io.is-full`):** a tool call whose output was clipped offers a `24px` secondary button under its preview; the whole output then replaces the preview in a block scrolling at `320px`, and the button reads `Collapse`.

### Task Board, Context and Deliverables (session page tabs)
Sections are `12px` semibold headings with faint `12px` figures at their right, separated by `24px`, and their rows by `1px #3a3934` hairlines. No boxes inside boxes.
- **Tasks (`.tasklist`):** one row per task: a `16x16px` state box (`6px` radius, `1px solid #4a4943`) whose fill alone carries the state (well for to do, Signal Yellow Dim with an `8px` yellow round dot for in progress, Signal Green Dim with a green check for done), the task in `14px`, its description or active form in faint `12px`, and the state label at the right. The proposed plan is Markdown under a `Proposed plan` heading; the questions of the agent list their options on the ground tone; invoked agents show their name, outcome and description.
- **Context (`.usage`, `.goal-actions`):** the objective of the session as `14px` text with its phase coloured by state (yellow active, grey paused, red blocked, green reached), its rounds in faint figures, and `28px` secondary buttons (`Pause`, `Resume`, `Mark reached`, `+10 rounds`, `Remove objective`). Usage is a plain two-column table: faint labels at the left, tabular figures right-aligned, hairline rows. The working folder is monospace text.
- **Deliverables (`.deliverables-list`):** above the diff, one row per changed file: a file chip, the flags `new`, `deleted`, `binary` in faint `11px`, and the counts in tabular monospace on Signal Green Dim (`+`) and Signal Red Dim (`-`, only when some line was removed). The heading carries the totals as counted nouns (`2 files, +18 additions, -10 deletions`).

### The Session Report (Rapport tab of the session page)
When a task launched without the reader (a scheduled task or a mission) finishes, the Rapport tab shows the page the agent wrote for its order: an HTML page built for what was asked, drawn first in a frame of its own. A run that wrote no page keeps the data sheet: the facts of the task in a grid, then what it did in plain numbered points, then its answer as a document. The reading column carries no colour of its own beyond the state words; a notice is its only other coloured part.
- **Page written for the order (`.report.is-page`):** an `880px` column centred in the centre. From the top: when the session holds several runs, a `12px` label (`Run affiché` / `Run shown`) and the select of the console, `480px` at most, the latest run first; a `12px` line of facts, each value after its name and the colon of the language (`Tâche planifiée`, `Dernier lancer`, `Durée`, `Coût`, `Résultat`), wrapping as needed; the order on two lines at most in muted `14px`; then the page itself in a frame without border, as tall as its content; `Voir le détail` and `Copier le rapport`; two closed annexes under hairlines, the recap of the turn and `Déroulé du run` (the duration band); the signature. A run other than the last one shows only what it says itself: the task, `Lancer` with the date and the time of its launch, the order.
- **The frame (`ReportDocument`):** an `iframe` with `sandbox="allow-same-origin"`, where no script runs and nothing loads: its document carries its own policy (`default-src 'none'`, inline styles only), the tokens of the console read when the document is built and passed under their names (values included, so the page matches whatever the console computes), and the stylesheet `report-document.css` inlined, whose `var()` fallbacks are those same system values. The page is rebuilt from an allowlist before it gets there (`sanitizeReportHtml`): headings, paragraphs, lists, tables, emphasis, links, details, and the layout classes `r-lead`, `r-kpis`, `r-todo`, `r-steps`, `r-grid`, `r-note` with the state classes `is-done`, `is-todo`, `is-failed`, `is-skipped`, `is-good`, `is-warn`, `is-bad`; nothing else survives (no script, style, image, form, event or id, and no link but `http(s)`). A link opens in the default browser through the bridge of the console.
- **Vocabulary of a page:** a `20px` `h1` title; a lead paragraph (`.r-lead`) in the `16px` ink of the body with a measure of `72` characters; KPI figures as `12px` faint names over `20px` values, a hairline between two; a check list with `16px` state boxes (`6px` radius) whose fill alone carries the state, drawn ticks and crosses included; steps with their rank in the margin; a two-column grid (one column under `640px` of the page); a note as a `16px`-padded aside on `#2e2d29` with a neutral border (`12px` radius), on the dim tone of its state when it carries one; tables with a faint head row on `#2e2d29` and hairlines; native `details` (`8px` radius) with the chevron of the console drawn in CSS, turning over `150ms`. State colours land on a word or a figure only (Signal Green Text for good, Signal Yellow Text for warn, Signal Red Text for bad), the result word of the line of facts included. Links are underlined in the strong hairline tone (`#4a4943`).
- **Runs of a reused session:** a task that sends every run to the same session gets one page per run in that session. The tab shows the last one; the reader picks another in the field at the top; the card of a turn in the transcript (`Rapport`, the title of its page, `Ouvrir le rapport` / `Open the report`) opens the page of that turn; a row in the history of the task opens the report of the run of that launch. A launch that no order answers falls back on the last run.
- **Presence:** the first tab of the page, present only when the session carries a report page or a recap (scheduled tasks and missions; the last turn of a session that sits on its error or still runs counts for no report). It opens by itself on the first frame when the record of the session carries `recapAt`, before its messages arrive, and while the reader has chosen no tab; a report that disappears falls back to the transcript.
- **Data sheet, when the run wrote no page.** Facts grid (`.report-facts`): a CSS grid of named areas whose cells are separated by `1px` hairlines, no boxes inside boxes: one row from `1050px` of centre, two rows from `720` to `1049`, two columns under `720`. Each cell is a `12px` semibold faint label on one line over a `14px` value, `16px` padding on each side, the first cell of a row flush left and the last flush right. The cells, left to right: the order that led to the report (the widest cell, two lines at most), the scheduled task with its rhythm in words on a faint `12px` second line (else `Started`), the last run of that task (else `Last activity`), the duration of the last turn (a dash when unknown), the cost as the Context tab formats it, and the result: the state word in the colour of its state.
- **Duration band (`.report-band`):** a `16px` bar on the well tone with a `1px` neutral border and `8px` corners, one segment per tool call of the turn with a known duration (a second or more), widths proportional, three neutral tones in turn (`#3b3a35`, `#4a4943`, `#827f76`), `2px` between segments (see Shapes). When the calls are shorter than the last turn, a closing segment on the strip tone stands for the time spent outside the tool calls. Under it, an `11px` faint legend names the four longest calls in the order of the band, each behind an `8px` round swatch of the tone of its segment, then the closing segment with its swatch (`Hors appels d'outils` / `Outside tool calls`). The band is hidden when no call of the turn has a duration: nothing is invented.
- **Recap points:** a `16px` semibold opener (`Récap` / `Recap`), then each line of the recap in `16px` text at `1.6` line-height, numbered by a `28px` faint figure (Signal Grey) in a `48px` margin column (see Shapes). A pending approval adds a one-line notice on the warn tones (`#3f3208` background, `#f2d27a` text) under the points, then `See the detail` and `Copy` buttons.
- **Answer of the agent:** when the turn says more than its two blocks, a `16px` opener (`Réponse de l'agent` / `Answer of the agent`), then that text as Markdown in the reading column, its body stepped up to `16px`, its tables to `14px`, and none of its headings larger than the opener above it.
- **Signature (`.report-sign`):** a hairline, then one `12px` faint line naming the agent that wrote the report with the date and the time of its recap, followed by the duration of the last turn and the cost when they are known.
- **Closing note:** an order sent without the user is closed by a note that asks the agent for two fenced blocks: a `report` block holding an HTML page built for that order from the vocabulary of a report, then a `recap` block of three to five plain lines (what was done, the result, what needs attention, no tool names or paths). A typed order gets no note and keeps its direct answer. The note is not stored with the order.

### Scheduled Tasks View and Skills
- **Scheduled Tasks (`.sched`, centre view):** the list first, one article per task separated by hairlines: `16px` semibold title, the next run coloured by state (green when planned, faint when paused), the order the task sends, then a faint `12px` line naming the agent, the rhythm (words, not arithmetic: `Chaque jour` / `Every day`), the session target and the folder. A faint `12px` line reports the last run and, when that session wrote a recap or a report page, `Dernier rapport` / `Last report` with its summary and an `Open the report` chip (else `Dernier résultat` / `Last result` and `Open`). A row of `24px` chips (`Pause`, `Run now`, `History`, `Delete`) is always visible. The history is a bordered block on the ground tone (`12px` radius), one line per run with its time, outcome and reason; a line whose run has a session carries an `Open` chip that opens the page of that session. The creation form is a `#262522` bordered block (`12px` radius, shadow-1) using the standard fields, selects and segmented controls; it opens on the project picked in the rail and scrolls into view, without animation, and its order field is labelled `Ordre à envoyer` / `Order to send`. When the folder of a task is gone, its name follows `Folder missing` in the red signal tone, on the same line.
- **Skills (`.skills`, settings):** a bordered list on the ground tone (`12px` radius), `240px` at most in height: the skill name in monospace, its origin and family in faint `11px`, its description in muted `12px`, its folder truncated in faint `11px`. A select above picks the project whose skills are shown.
- **Skill base (`.skillbase-head`, settings):** a `14px` semibold title with a faint `12px` line of the count and, at its right, the standard checkbox that switches the automatic call off.
- **Skill sources (`.skill-sources`, settings):** a bordered list on the ground tone (`12px` radius), `320px` at most in height, one row per source separated by hairlines: the source name as an underlined semibold `14px` link that opens its repository in the default browser, a faint tabular `11px` line (version, count, license, commit) at the right of the name, its description in muted `12px`, then a `12px` state line, faint when the source is ready and in the yellow signal tone when its tool is missing on the machine. Under the list, a standard text field searches the base through the daemon, so a French word finds an English skill.
- **Skill bar (`.skillbar`, above the order field):** one row closed by a hairline: a faint `11px` label (`Aucune épinglée` / `None pinned` when nothing is pinned), pill chips with a neutral hairline (the name in monospace `12px`, a `20px` round close icon always visible) and a `24px` secondary button at the right; the chips take the width they need, so a tight row folds cleanly with the button passing below instead of one word wrapping alone. A pinned chip wears the stronger neutral border; a skill set aside for the order is a dashed chip with a faint, struck-through name and a `+` that restores it. A chip whose skill lacks its tool on this machine carries a faint `11px` `tool missing` flag after its name. The picker opens below as an opaque bordered menu (`12px` radius, shadow-3): a standard field, then a list at most `200px` tall. Enter pins the first skill found, Escape closes. Nothing lifts, nothing waits for a hover.

### Assistant Name and Wake Word (settings)
- **Assistant name (`.panel-section`, under the voice controls):** the faint `12px` semibold section title is the name itself; a standard `.form-row` holds the `Assistant name` field (`24` characters at most) over a faint `12px` hint. The name fills every text that names the assistant in the interface, the rail button (its first two letters), the daemon prompts and the wake phrase.
- **Wake word (`.panel-section` Microphone):** the standard `Always-on microphone` checkbox, then `Wake with "hello {name}"`, disabled and dimmed until the always-on microphone is on. In that mode the assistant rests in `standby`, shown like idle (`#827f76` Slime, label `Standing by`), until the phrase is heard.

### Kept Raise: Persistent Session History
Closing or archiving a session removes it from the dashboards and the session list, but closed and archived sessions are never hidden from the workspace: they remain listed inside their project's `ProjectTable` with explicit `closed` or `archived` state words and an always-visible `Reopen` chip. The Jarvis band stays at the foot of every view, including the session page and the secondary views.

## Do's and Don'ts

These guardrails combine the built calm-desktop-client system with ThinnyTT's 16 binding UI commitments.

### Do:
- **Do** use custom minimal inline SVGs (`Icons.tsx`, 16x16 viewBox, 1.5px stroke) when an icon is needed.
- **Do** render all headings in solid flat colour (`#f3f1ea`).
- **Do** write headings, section labels, state words, and buttons in plain text (or minimal inline SVGs) without emojis.
- **Do** build every card, panel, bar, and modal backdrop (`#161514`) with 100% opaque surfaces.
- **Do** use only the two neutral border greys (`#3a3934`, `#4a4943`) for every divider and border, except the border of a focused text field (`#a3a096`).
- **Do** cap every CSS transition at `200ms` or less (`150ms` standard, curve `cubic-bezier(0.2, 0, 0, 1)`) and disable motion under `prefers-reduced-motion: reduce`.
- **Do** place clean headings directly above plain metadata text without decorative title pills.
- **Do** use simple, factual product terminology (`session`, `project`, `running`, `waiting`, `failed`, `archive`, `reopen`) in French and English.
- **Do** restrict all padding, gaps, and margins to the 7-step spacing scale (`4, 8, 16, 24, 32, 48, 64 px`).
- **Do** render all views and content immediately visible on load with no scroll-triggered reveals.
- **Do** style any future chart or data visualization to match the warm tonal tokens, neutral grids, and tabular typography (preferring purpose-built graphics like the duration band).
- **Do** use the native system sans stack and system monospace stack with `tabular-nums`.
- **Do** take corners from the radius scale (`4, 6, 8, 12, 16 px`, pills for switches, chips and round controls).
- **Do** tell a session's state with its `8px` round dot and its state word, and keep cards to one surface tone.
- **Do** use the three shadows for what they name: `--shadow-1` under resting cards, `--shadow-2` under raised shells, `--shadow-3` under overlays.
- **Do** use simple hyphens (`-`) or clear punctuation in all code, labels, and documentation.
- **Do** keep all row, fiche, card, and panel action buttons visible and legible at rest (including disabled primary actions at `0.55` opacity on `#f2b705`).
- **Do** restrict hover feedback to flat background, border, or text colour changes.
- **Do** carry the state of a task, a schedule or an objective with fills and text alone; their boxes keep neutral borders.
- **Do** show the focus of a text field as its border stepping to the faint tone (`#a3a096`), keeping the yellow ring for buttons, rows and rail entries.
- **Do** keep closed and archived sessions visible in the project overview table with explicit state words and a `Reopen` control.

### Don't:
- **Don't** import `lucide-react` or paste Lucide SVGs anywhere in the codebase.
- **Don't** apply gradient text (`background-clip: text`) to any title or heading.
- **Don't** insert emojis in `h1`-`h6` headings, section headers, status labels, badges, or buttons.
- **Don't** use glassmorphism (`backdrop-filter: blur()` or semi-transparent backgrounds) on cards, panels, bars, or modals.
- **Don't** use colored, glowing, or gradient borders (use neutral `#3a3934` or `#4a4943` only).
- **Don't** author transitions longer than `200ms` or looping decorative keyframe animations.
- **Don't** place small badges or pills (e.g., "New", "v2") above or next to titles.
- **Don't** use hype or marketing buzzwords ("revolutionary", "powerful", "ultimate", "magic", "reinvent", "new era", or French equivalents).
- **Don't** use arbitrary off-scale spacing values outside `4, 8, 16, 24, 32, 48, 64 px`.
- **Don't** add scroll-driven fade-in animations (`IntersectionObserver`, `whileInView`, `data-animate`).
- **Don't** drop unstyled default shadcn/Recharts charts into the interface.
- **Don't** load Space Grotesk or use italic serif accent words inside titles.
- **Don't** overlay grain, noise filters, or SVG turbulence textures on any background.
- **Don't** use em dash characters (`U+2014`) anywhere in code, UI copy, or documentation.
- **Don't** hide action buttons until hover or style an action as invisible at rest (the written actions of fiches and table rows stay readable muted text at rest).
- **Don't** lift, scale, or grow a `box-shadow` on hover (`translateY`, `scale`, and shadow growth are banned).
- **Don't** paint a state as a coloured stripe, band, filled edge, or tinted card; the retired sign bands and channel strips, the square state dots and the level meter are gone and stay gone.
- **Don't** reintroduce the retired cold charcoal palette or the flat 4 px hardware corner on cards, fiches and modals: the warm ladder and the radius scale above are the system.
- **Don't** hide closed or archived sessions from project history or remove the bottom Jarvis band on secondary views.
