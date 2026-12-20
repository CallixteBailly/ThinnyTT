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
  switch:
    backgroundColor: "{colors.console-raise}"
    rounded: "{rounded.pill}"
    width: "40px"
    height: "24px"
  switch-checked:
    backgroundColor: "{colors.signal-yellow}"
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
- Motion in two registers, and nothing else: colour answers in `150ms` on `cubic-bezier(0.2, 0, 0, 1)` and a view change fades once, on entry; a thing that changes place or value is carried there in `120` to `200ms` on the curve of arrival `cubic-bezier(0.16, 1, 0.3, 1)` (The Motion Rule, under Spacing Rhythm & Motion).
- Two dashboards behind one switch: the Simple list under three headings, the Advanced deck of fiches; the Jarvis composer shell as the signature move at the foot of every view.
- The settings are a page of the centre, not a modal: one tab per job in both shells, faint group headings over rows split by hairlines, controls flush right on one shared track, every change applied at once.
- Native system sans and monospace with global tabular figures, custom 16px stroke SVG icons, and the Slime as the one organic silhouette (the CSS blob of the window, the floating avatar of the desktop).

## Colors

A warm charcoal chassis stepped from near-black to a raised chip, paired with ivory ink and four functional signal hues that carry state without decorating containers.

### Primary
- **Signal Yellow** (`#f2b705`): Running session state (round dot, state word, live project rail mark), the Slime at work, listening, speaking or waiting for the owner (its body, its badge of approvals, the open ring of a session that waits), primary action fills (New Session, Add Project, Send), keyboard focus ring, text selection background, text caret, checkbox accent, the `TT` rail logo, the static block cursor of a streaming answer, and the glyphs that say an agent is working.
- **Signal Yellow Hover** (`#ffc61a`): Hover background for primary action buttons and the Jarvis Send button.
- **Signal Yellow Text** (`#f2d27a`): Legible ink on Signal Yellow Dim surfaces: warn notices, search match marks, the report's warn words, the reasoning glyph while it streams, and the fill of a Slime that thinks.
- **Signal Yellow Dim** (`#3f3208`): Opaque background for warn notices, the pending-approval notice under a recap, search match marks, and the in-progress task box fill.
- **On-Yellow Ink** (`#1b1d21`): Dark text and icons placed on Signal Yellow backgrounds (the only place the old console ground tone survives).

### Secondary
- **Signal Green** (`#4cc38a`): Completed session state (dot, word, the done session dots around the floating Slime), success glyphs (done tool calls, ok actions, finished task boxes, task-list checks). Never a Slime fill: a Slime at rest is Signal Grey.
- **Signal Green Text** (`#8fd9b6`): Legible light green text on Signal Green Dim backgrounds.
- **Signal Green Dim** (`#16352a`): Opaque background for success notices, unified git diff addition lines, and done task boxes.

### Tertiary
- **Signal Red** (`#f06a6f`): Failed session state (dot, the failed session dots of the floating Slime), error glyphs, and the Slime on failure.
- **Signal Red Text** (`#f4a3a6`): High-contrast light coral text on Signal Red Dim backgrounds: error blocks, danger buttons, failed state words, diff deletions.
- **Signal Red Dim** (`#3c1a1d`): Opaque background for danger buttons (Cancel turn, Deny, Delete project), the composer Stop, error notices and failure blocks, the daemon disconnected banner, failed tool rows, and unified git diff deletion lines.
- **Signal Red Hover** (`#4a2024`): Hover background for danger buttons and failed tool rows.

### Neutral
- **Modal Ground** (`#161514`): Opaque full-viewport backdrop behind modal dialogs; the darkest step of the ladder.
- **Console Well** (`#1a1917`): Deepest recessed surface for form fields, the session search, code blocks, diffs, tool input and output, inline code, file chips, task boxes, the recap block, and the duration band bar.
- **Console Ground** (`#1f1e1c`): Root viewport background, the whole left sidebar (rail and session list read as one surface, no line between them), the Jarvis band, resting microphone button, unselected segmented options, run histories, agent question options, and even rows of a chat table.
- **Console Surface** (`#262522`): The centre work surface, modal container, Jarvis composer shell, code block heads, Markdown tables, Computer Use feed, schedule form, custom select menus, and the settings page, whose tab row, panes and rows draw no tone of their own.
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
- **Signal Grey** (`#827f76`): Neutral state fill for idle, waiting and archived dots, the session dots at rest around the floating Slime, the third tone of a duration band, the figures that number recap points, and the Slime at rest or in standby, in the window and on the desktop.

### Named Rules
**The State-Only Signal Rule.** Signal yellow, green, red, and grey exist exclusively to communicate live session state, primary commitment actions, and keyboard focus. Never use them as decorative accents.

**The Neutral Border Rule.** Every divider and border in the interface uses only `#3a3934` or `#4a4943`, with one exception: the border of a focused text field, `#a3a096`, which says where the caret is. Never apply colored, luminous, or gradient borders to any element.

**The Opaque Surface Rule.** Every background, card, rail, band, and modal backdrop (`#161514`) is 100% opaque. Never apply `backdrop-filter` or translucent surfaces.

**The Dot and the Word Rule.** A session's state is told by its round `8px` dot and by its state word in the signal colour of that state. Never paint the state as a stripe, a band, a filled edge, or a tinted card: a fiche keeps one surface tone whatever its state.

### Themes of the console
The values above are those of the theme **Sombre**, the `:root` of `console.css`: the default, and the one the native shell paints with until the page says otherwise. Since 2026-12-18 the console has nine themes, each a block of `themes.css` under `data-theme="<id>"` on the page element: five dark (Sombre, Nuit, Ardoise, Forêt, Prune) and four light (Clair, Sépia, Glacier, Menthe). A theme changes the tones and the inks alone; every measure, radius and rule of this page stays, and the hex values quoted in the Named Rules are read through the tokens on another theme.
- **Ladders:** generated in OKLCH on the profile of Sombre. A dark theme steps from the veil of a modal up to the chip. A light theme has its window as the lightest tone and steps into shade: the field is hollow (`well` darker than the ground) and the veil of a modal is the darkest. The eight blocks other than Sombre come from `scripts/gen-themes.ts`: `ASK=css bun scripts/gen-themes.ts` prints them after checking their contrasts and ladders (`--signal-yellow-pale` is set by hand on each block).
- **Marks (`--mark-yellow`, `--mark-green`, `--mark-red`, `--mark-grey`):** equal to the signal fills on a dark theme, darkened on a light one. **The Mark Rule.** A button, a bar and the Slime keep the signal fills; a state dot, a word, a glyph, a thin stroke or a focus ring that carries a state takes the mark: on a light ground the yellow fill would not read as a line, and an `8px` dot of it would fade on a card.
- **Signals:** the four fills keep their value on every theme. `--signal-yellow-pale` is the fill of a Slime that thinks: the yellow text tone on a dark theme, lighter on a light one.
- **Reach, verified for each theme by the test of the design system:** every ink at `4.5:1` or more on the surfaces it is painted on, every mark at `3:1` or more on the cards, no two tones of a ladder alike.
- **Choice:** Réglages > Apparence: the scheme (`Auto` follows the Mac, `Clair`, `Sombre`) and one theme for each appearance (`colorScheme`, `themeLight`, `themeDark`). The page is painted before its first render; the shell paints the window, the quick view of the Slime and its button with the tokens the page sends it. The Slime of the desktop keeps its own colours.

## Typography

**UI & Body Font:** `-apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif`
**Monospace Font:** `ui-monospace, "SFMono-Regular", Menlo, monospace`

**Character:** The native macOS system sans paired with system monospace for code, tool names, and git diffs. No display face, no serif accent, no novelty fonts; hierarchy relies on six restrained size steps, semibold (600) headers, and tabular numerals.

### Hierarchy
- **Panel Title** (600, 28px, 1.2 line-height): The heading of a generic panel (project view, Jarvis thread, the New Session dialog). Each view keeps its single heading in the centre header; secondary panels repeat no title.
- **Centre, Page & Modal Title** (600, 20px, 1.2 line-height): Main console header title (open sessions or active view, the settings included), the session title in the top bar of a session page (one line, ellipsis), and the heading of the one remaining dialog, `New Session`. A regular `12px` faint summary line under the header title counts what the view holds; under Réglages it is not a count but the one sentence that says each setting applies as soon as it is changed.
- **Fiche & Sub-Panel Title** (600, 16px, 22px line-height): Advanced fiche titles (two-line clamp), scheduled task titles, report openers, the Jarvis identity label, the schedule form heading, and the top of a written report page. No Markdown heading of an agent answer rises above the `16px` opener above it.
- **Body** (400, 14px, 1.45 line-height): Simple row titles (600 weight, 20px line), transcript bubbles, session list rows, project table cells, form fields, buttons, and fiches' summaries at `12px`. Prose written by an agent or by Jarvis uses a `1.6` line-height; the written report page reads at `16px` with a measure of `72` characters.
- **Label** (600, 12px): Section headers, group heads and their counts, table column headers, rail initials, form labels, segmented controls, filter chips, session page and settings tabs, state words, message author headers. Regular 12px carries timestamps' neighbours: subtitles, metadata, hints, and the labels and signature of a report.
- **Micro** (400, 11px): The `since` label under a Simple row's elapsed figure, fiche figures, bubble metadata, legend of the duration band, file flags, and chip flags (600 weight where a micro item is a state or an outcome).
- **Monospace** (400, 12px, 1.5 line-height on code): Inline tool identifiers, approval tool headers, commands, skill names, file chips, fenced code blocks, and unified git diffs.

### Named Rules
**The Tabular Figures Rule.** `font-variant-numeric: tabular-nums` is applied globally on `body` so counts, elapsed figures, timestamps, costs, and durations stay aligned as live data streams in.

**The Flat Solid Heading Rule.** Every heading renders in solid `#f3f1ea` ink. Never apply gradient text, italic serif accent words, Space Grotesk, emojis, or adjacent pill badges.

**Bilingual punctuation.** The interface reads in French or English. A colon after a label is spaced in French (`Branche : main`) and tight in English (`Branch: main`); the page element carries the language of the interface (`lang`), which one header rule keys on (`:lang(fr)`).

**The Whole-Word Cut Rule.** A text capped at a number of lines is cut by the interface itself: it ends on a whole word followed by one ellipsis, and the punctuation before the cut is dropped. Never let an automatic truncation double the mark it meets (`relancés....`).

**The Wrap Rule.** The wrapping of a text is set by `text-wrap-style` alone, never by the shorthand `text-wrap`, which would also put the wrapping mode back to wrap. The title of a fiche (two lines at most) breaks into lines of even length (`balance`); the description and the note of a setting, the hint of a group, the text of an approval, a summary sentence, the hint of a field and an empty state avoid a last line of one word (`pretty`). The title of the centre keeps its single line and its ellipsis, the description of an approval keeps its line breaks, and long prose, code and the transcript keep the default wrapping.

## Layout

The control panel occupies a fixed `100vh` viewport (`overflow: hidden` on `body`) organized as a vertical flex shell with an optional top connection/error banner (`48px` minimum height), a flexible middle workspace (`console-main`), and the pinned `96px` Jarvis band along the bottom edge. The native window never goes below `900 x 600`; there is no mobile viewport, and the console follows the appearance of the Mac, or the one chosen in Réglages (see Themes of the console): the native shell paints the window, the quick view of the Slime and its button with the theme the page sends it.

### First Viewport (1440 x 900)
1. **Left Sidebar (rail `64px` + session list `280px`, one surface):** Both sit on `#1f1e1c` ground with no line between them; the list carries the sidebar's only border, a `1px` right hairline. The rail (`16px` vertical padding, `8px` gap) holds the `32x32px` `TT` logo on Signal Yellow (`12px` radius, the way back to the dashboard, hover dims to `0.86` opacity), the Jarvis thread toggle (the first two letters of the assistant name), the clock button of the scheduled tasks, one `40x40px` two-letter button per project group (lowercase initials, `8px` radius; a project with a running session wears a `10px` round yellow mark at its bottom-right corner, cut from the button by a `2px` ring in the tone behind it), a flexible spacer, and bottom Settings and New Session icon buttons (the Settings entry takes the active fill while the settings are the open view).
2. **Session List (`280px`):** A `48px` head (`Sessions` alone, the total open count, the `Ajouter un projet` chip), a `36px` search field on the well tone (searches titles, summaries and transcripts; results replace the list while words are typed, each a row of title, project/agent/state meta, and a snippet with the matched words marked on the dim yellow tone), an optional collapsible Add Project form, and a scrollable list of open sessions grouped by project. Rows are `36px` tall, inset `8px` from the list edges so the rounded highlight reads as a row: an `8px` round state dot, a truncated `14px` title, and a right-aligned `12px` state word. Projects with zero open sessions collapse to a quiet header line at `0.7` opacity.
3. **Centre Surface (fluid `flex: 1`, `min-width: 0`, `#262522`):** A `48px` header (`24px` horizontal padding, hairline underneath): the `20px` view title over a `12px` faint summary line (dashboard: the open sessions count alone, the states are counted right below by the Simple headings and the Advanced chips; schedules and project views count their own figures; settings: the one sentence that says each setting applies as soon as it is changed), the `Simple | Avancé` pill switch (dashboard only), then `Nouvelle session` (primary, small) and `Synchroniser` (secondary, small). Below the header sits one of the centre views:
   - Simple dashboard (default): a centred `760px` column of rounded rows under three headings.
   - Advanced dashboard: a centred `960px` column of filter chips, then wide tonal fiches grouped by project.
   - Project view: scrollable panel with a fixed-layout session history table.
   - Jarvis view: the conversation thread with language and voice segmented controls, approvals, missions.
   - Scheduled tasks view: the task list, the creation form and the run histories.
   - Settings view: a tab row of eight tabs under the header, then the centred column of the open tab (see Components, Settings).
   An open session replaces the header and every view with its page. A change of view remounts the centre with a single `150ms` opacity fade; the first view, on load, never fades.
4. **Session Page (fluid, replaces the centre while a session is open):** a flex column of a `48px` top bar, a `40px` tab row, a scroll area, and the follow-up composer under it. The rail and the session list stay, so another session is one click away.
   - **Top bar (`48px`):** a small secondary `Retour` button with a left chevron; then the session title (`20px` semibold, two lines at most, then an ellipsis; the whole of it in its `title`) over a `12px` faint meta line (`project · agent · created time · state word in its state colour`). At the right, the actions as `28px` buttons, always visible: `Cancel turn` (danger) when the session runs and has no composer, `Retry` when it sits on its error, `Close` or `Reopen`, and `Archive` (not when archived). The head wraps: under `768px` of the page of the session (its own container, named `session`) the actions pass under the title, flush right, and the two rows breathe `8px` from its edges; the meta line gives way first, its facts cut with an ellipsis, and its state word is never cut.
   - **Tab row (`40px`):** `Rapport` first when the session carries a report, then `Transcript`, `Tâches`, `Diff`, `Contexte`.
   - **Scroll area:** a reading column centred and at most `760px` wide, the same for the transcript, the diff and every other tab, `32px` of padding above the content. Pending approval cards sit above the thread; a `Jump to latest` pill floats over the bottom edge while the reader is away from the bottom during a stream.
   - **Composer:** the follow-up composer, with the outcome of the last command typed above it while it is fresh, sits under the scroll area for every session that is not archived. No action footer: the actions live in the top bar.
5. **Bottom Jarvis Band (`96px` fixed, full width, `#1f1e1c`, no top border, `24px` side padding):** the `44x36px` Slime, the assistant name over its status line (free to grow from `96px` to `280px`), and the signature Jarvis composer: one raised rounded shell (`56px` tall, `#262522` surface, `1px solid #4a4943`, `16px` radius, shadow-2) holding the `36px` round microphone button, the fluid text input, and the `40px` Send button on Signal Yellow (`12px` radius). Focus steps the shell's border up to the faint tone, like a field.

### Responsive Breakpoints
- **`max-width: 980px` (window):** the session list narrows from `280px` to `240px`.
- **Centre container queries** (the centre is a `container-type: inline-size` context named `centre`):
  - `649px` of centre or less: the two header buttons show their icon only, the tail of a Simple row (project, agent) hides so the state sentence keeps the row, and a fiche keeps only its elapsed figure (the other figures hide).
  - `549px` of centre or less: the header summary line hides (it never shows cut), and the fiche's side column of figures hides with it.
  - `650px` to `709px` of centre in French (`:lang(fr)` on the page element): the summary line hides while the button labels are back.
- **Settings container** (the settings view is its own `inline-size` container named `settings`, in both shells): `639px` of view or less steps the side padding down to `16px`, narrows the control track from `320px` to `200px`, and stacks a field row, its field and buttons going under the text.
- **Session container** (the page of a session is its own `inline-size` container named `session`, in both shells, since the Simple workspace has no `centre` to hold it): `767px` of page or less wraps the head, its actions passing under the title; `719px` or less puts an approval on one column, its buttons under the text, and the facts of a report sheet on two columns (four tracks on two rows from `720` to `1049`, one row of seven tracks above, the order spanning two).

### Spacing Rhythm & Motion
All padding, gaps, and structural offsets adhere strictly to the 7-step spacing scale: `4px` (`sp-1`), `8px` (`sp-2`), `16px` (`sp-4`), `24px` (`sp-6`), `32px` (`sp-8`), `48px` (`sp-12`), and `64px` (`sp-16`); the scale has no other step (`sp-3` is not a token), and a test of the interface (`packages/ui/tests/style-tokens.test.ts`) refuses any token a style sheet reads that no sheet and no component declares, since such a read empties the whole declaration that holds it. One duration and one curve govern the transitions of colour: `--speed: 150ms` and `--ease: cubic-bezier(0.2, 0, 0, 1)`, applied to `background`, `border-color`, `color`, `opacity`, the chevron rotation, the fold of the Simple board (a `grid-template-rows` transition), and the entry fade of a changed view; three durations and one curve of arrival govern what is carried from one place or value to another (The Motion Rule, below). No looping decorative animation exists; the stream cursor is a static block. Under `prefers-reduced-motion: reduce`, all transition and animation durations are forced to `0ms`, and every movement of the Motion Rule is cut.

**The Motion Rule.** A thing that changes place or value is carried to its new place; it is not replaced there. Three durations and one curve of arrival govern it (`--motion-fast: 120ms`, `--motion: 160ms`, `--motion-slow: 200ms`, `--ease-arrive: cubic-bezier(0.16, 1, 0.3, 1)`, the same values in `motion.ts`), beside the `150ms` of colour. A session that changes state on the Simple board travels to its group in `200ms` as a copy already in its new state, the real row hidden until the copy lands; the rows it crosses slide to make room in `160ms`; a new row arrives from four pixels above, a row that leaves fades where it stood in `120ms`. The Expert console is closed by a flag today; its board, its list of sessions and its fiches keep these movements for the day it opens again. A segment, a row of settings tabs and a project tab carry their active fill from the old choice to the new one in `160ms`, stretched from the edge that leads, the label staying still above it; a click during the slide starts again from where the copy is; a choice its page follows only after a round trip (the theme of the dashboard, kept by the daemon) is waited for up to `200ms`, the copy standing unseen on the active choice meanwhile. The Simple | Expert switch does not: it changes the whole page at once, and a glide there would never be seen. The marker of the chosen day in the chart of the usage is one element from the first choice on, which follows the curve in `120ms`; the day is chosen by a click alone, and the pointer passing over a day lights a faint disc by its fill alone (`.nod-chart-hit:hover`), since nothing moves on hover. The four figures of the budget roll from the value they showed in `160ms`, on one shared clock. A card that asks for the reader arrives from four pixels above in `160ms`: a card of approval, a proposal, a mission to decide, each one its own card (`.approval`, `.nod-action-card`). A state dot announces its change once: a quarter wider at `70ms`, then back evenly, with a ring of its own colour widening to `200ms`; on a row that travels, the copy carries the announcement. In the Simple, the dot of the bar of the tasks docked above the composer, the dot of a row of its popover, the dot of a card of the view of the tasks and the dot of a card of mission in the thread announce the same way; the dots are read after every render of their component, so a list that opens late knows its rows before they change. Nothing moves on hover, nothing follows the scroll, nothing loops; a journal line, a message and a transcript stay still, and so do the filter chips of the Advanced board, apart from each other, because content that arrives must not pull the eye. Under `prefers-reduced-motion: reduce` every one of these is cut and the state changes at once; a hidden page shows the target of a figure at once. Each movement asks `prefersReducedMotion()` before it starts, runs a loop only while it runs, can be stopped, and is told its end. The helpers live in `motion.ts` and `elementMotion.ts`, the styles in the block of the Motion Rule at the end of `console.css`, and the test of motion holds the durations, the tokens, the reduced motion and the final states.

**The Press Rule.** A control answers the press before it answers the click, and never the hover with movement. A standalone button (`.btn`, `.mini-btn`, `.icon-btn`, `.mic-btn`, `.send-btn`, the buttons of the composer, `.jump-btn`, the buttons of the rail, the filter chips and the small toggles named at the end of `console.css`) gives two per cent for `120ms` (`--press: 0.98`, `--speed-press: 120ms`) and steps one tone past its hover. Three answers are exempt from the step, by design: the go button, the danger button, Send and Stop keep their fill; a yellow toggle in use keeps the yellow of its hover; a button whose hover already sits on the top of the ladder (the jump button, an action chip on a card) answers by its two per cent alone. A row, a tab, a segment, a fiche or a menu entry steps one tone past its hover, whatever its state, and never moves: a filter chip or a button of the rail in use steps from the active strip to the raised tone. A selected row of sessions, which already sits on that step, answers nothing; neither does a disabled control. Space held on a focused control answers as the pointer does; Enter activates at once, without a visible press. The scale is declared under `prefers-reduced-motion: no-preference` alone: under Reduce Motion the tone answers, without movement. The rules of the press live in one block at the end of `console.css`, and the test of the design system holds that every rule that answers the pointer has a pressed state and that no rule moves on hover. On the light themes the hover of four controls (the rail buttons, the rows of sessions, the rows of a search, the segments) already takes two steps; there they press one step past it (`themes.css`).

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
- **12px** (`--radius-lg`): cards and fiches, Simple rows, chat bubbles, diffs, code blocks, Markdown tables, the Computer Use feed, select menus, the command menu, run histories, and the schedule form.
- **8px** (`--radius`, the default): buttons, fields, session list rows, fold rows, notices, error blocks, tool input and output blocks, select options, the session search, the duration band bar, and the tabs of the session page and of the settings.
- **6px** (`--radius-sm`): action chips (mini buttons), file chips, report check-list boxes, keyboard keys, inline code, task state boxes and search match marks.
- **Pill** (`999px`): the segmented controls and their options, the filter chips of the Advanced deck, the round microphone button and chip close buttons, the Jump-to-latest pill, the scrollbar thumb, and the settings switch and its knob.

Borders are neutral and quiet: the hairline `#3a3934` separates, the stronger `#4a4943` bounds a control (on hover, on selection, on overlays). State marks are round: `8px` dots in the list, rows and fiches; a `10px` round live mark on rail buttons. No square state marks anywhere; the square hardware dots of the retired console are gone.

One intentional organic silhouette exists in the entire interface: the **Slime** (`.slime-blob`), drawn in pure CSS at `44x36px` with an asymmetric rounded contour (`46% 54% 42% 42% / 64% 64% 36% 36%`) and two `5x8px` dark eyes at a `2px` radius. The `2px` eye predates this build and is the avatar's shape, not a system value: it is the one raw radius outside the scale, recorded as an exception, never as a scale step. On the desktop the same silhouette is the floating Slime, drawn in Core Graphics in a `128x128` panel (see The Floating Slime).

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
- **Action chip (`.mini-btn`):** `24px` height, `0 8px` padding, `12px` text, `6px` radius, no border, muted text. Its tone is contextual, carried by the `--console-chip` alias: `#35342f` at rest where it sits on the ground or surface tones, `#45443e` where it sits on a card; hover takes the matching higher step (`--console-chip-hover`) and the text brightens to `#f3f1ea`; pressed takes the next rung (`--console-chip-active`), which on a card is the tone of its hover, the top of the ladder. Used in the session list head, project tables, fold rows, schedules, and the skill bar.
- **Written actions (`.fiche-actions`, `.table-actions`):** the actions of a fiche and of a project table row are written, not boxed: a filled chip on every fiche made a wall of buttons. They stay readable at rest (`transparent` background, muted text) and take the raised chip (`#45443e`) under the pointer, then `#504f48` pressed.
- **Focus:** Global `:focus-visible` applies a `2px solid #f2b705` outline with `1px` offset on buttons, rows, rail entries and tabs; text fields use their own focus border (see Inputs / Fields). No translate, scale, or shadow change on hover.
- **Pressed:** a secondary button steps to `#3b3a35` with its border on `#4a4943`; an action chip takes the third rung of its surface (`#45443e` on the ground, `#504f48` on a card); the written actions of a fiche or of a table step to `#504f48`. The go button, the danger button, Send and Stop keep the fill of their hover, and the jump button the tone of its hover, the top of the ladder. Each of them gives two per cent (The Press Rule, under Spacing Rhythm & Motion).

### Segmented Controls
- **Style:** Inline flex group (`align-self: flex-start`, `width: auto` so it never stretches across modals), `1px solid #3a3934` outer border, pill (`999px`) radius, `2px` padding, `2px` gap between segments.
- **States:** Unselected options use `#1f1e1c` ground and `#a3a096` `12px` semibold text (`24px` height, `0 8px` padding, pill radius); hover brightens text to `#f3f1ea` on `#2e2d29`; selected (`.is-on`) fills with `#3b3a35` and `#f3f1ea` text. Pressed, a segment changes tone and never moves, one step past its hover: `#35342f` for a segment not in use on a dark theme, `#45443e` for one in use; the segment in use in the sidebar of the Simple workspace keeps the yellow of its hover. Used for the dashboard layout (`Simple | Avancé`, centre header only), Language (FR / EN / Auto), Voice Mode (Local / Cloud), and Workspace Source (Project / Custom directory).

### Filter Chips (Advanced dashboard)
- **Style:** Pill-shaped `28px` buttons, `0 8px` padding, `12px` semibold, transparent at rest on the centre surface, muted text.
- **State:** Hover fills `#2e2d29`; pressed `#35342f` for a chip not in use and `#45443e` for the active chip (the chip gives two per cent); active (`.is-on`) fills `#3b3a35` with `#f3f1ea` text. Each chip names a state (`Tout`, `À valider`, `En échec`, `En cours`, `Terminées`, `Inactives`) followed by its count in the same muted ink, regular weight: on the active chip the faint tone would fall under `4.5:1`.

### Cards / Containers
- **Approval Card (`.approval`):** `#2e2d29` background, `1px solid #3a3934` border, `12px` radius, `16px` padding, `8px` internal gap, shadow-1. A head row pairs the yellow alert glyph with the semibold monospace tool name and the yellow `Approval required` state on the right; a `14px` muted description follows; `Deny` (secondary) and `Allow` (primary) sit right-aligned. Chips on the card take the raised tones.
- **Mission Card (`.mission`):** `#2e2d29` background, `1px solid #3a3934` border, `12px` radius, `16px` padding, shadow-1, showing mission goal, coloured state label, `Stop` button, step rows and their controls when paused.
- **Notices (`.notice`) & Connection Banner (`.conn-banner`):** `8px` radius, `8px 16px` padding, `12px` text with opaque dim backgrounds and matching tinted ink (warn `#3f3208` / `#f2d27a`, ok `#16352a` / `#8fd9b6`, error `#3c1a1d` / `#f4a3a6`). Connection banner spans full top width at `48px` min-height on `#3c1a1d` with `#4a4943` bottom border.
- **Modal (`.modal`):** the one dialog left, `New Session` (the settings left the modal for a centre view; `NewSessionPanel` is the only component that renders `.modal`): `560px` width, `88vh` max-height, `#262522` surface, `1px solid #4a4943` border, `16px` radius, `24px` padding, shadow-3, centered over the opaque `#161514` backdrop. Dismissible via Escape key, backdrop click, close icon, or Cancel button.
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
- **Slime Indicator (`.slime-blob`):** `44x36px` CSS blob beside the shell whose fill follows the palette of the floating Slime, from one rule shared by every Slime of the window (`slimeBlob.ts`): `#827f76` at rest and in standby, `#f2d27a` while it thinks, `#f2b705` at work, listening, speaking or waiting for an approval, `#f06a6f` on error.
- **Identity & Status (`.jarvis-id`):** the assistant name (`16px` semibold) over a single truncated `12px` faint status line; the block is free to grow from `96px` to `280px` wide. The line counts what waits (`2 accords à donner`), then listening status, the last reply, or the current mood, in the language of the interface.

### The Quick View of the Slime (native overlay)
The first surface of the world drawn in AppKit rather than in the web view: the panel that opens on a click on the floating Slime. It is a glance and a word, built only from the tokens of the console, and it holds what runs, the automatic tasks with the report of their last run, and the composer. What it lists is decided in its own surface brief; what follows is its visual grammar.
- **Panel:** `400px` wide, `#262522` surface, `12px` corners, `1px solid #4a4943`, the shadow of a system panel. Its height follows its content up to `640px`; beyond that the reading column scrolls. Three bands: the identity, the reading column, the composer on a `#1f1e1c` foot band (`88px`).
- **Header (`66px`):** `16px` above; a band of `24px` where the name of the assistant (`13px` semibold) shares the line with the action chips `FR`, `Tableau de bord` and `Fermer`; a `14px` line of state in faint `11px` that counts what waits and what runs; `12px` to the hairline. A reply of the assistant adds its line (`12px` muted, two lines at most) under the state line, and the header grows by it.
- **Rows:** the Simple rows of the dashboard without their time column: `12px` radius, `8px 16px` padding, inset `8px` from the edges, the `8px` round state dot centred on a `24px` first line (an open ring of Signal Yellow, `2px` wide, for a row that waits for the owner, as on the Slime; a filled dot in the colour of its state otherwise), a `14px` semibold title, a faint `11px` line of state with the state word in its colour and its time after it, and the excerpt in muted `12px` over two lines (the current step of a conversation, the first lines of the recap of a task). The next run of a task sits at the right of its title in faint tabular `12px` semibold words.
- **Actions on a row:** always visible at rest. A row with somewhere to go carries its action chip (`Ouvrir`, `Rapport`: `24px`, `6px` radius, `#35342f` in muted `12px`, `#45443e` in ivory under the pointer). A permission carries `Autoriser` (primary) and `Refuser` (secondary) right-aligned on their own line: `28px` high, `6px` radius, `16px` side padding. Hover fills a row with `#35342f`, and only a row that has an action.
- **Composer:** the Jarvis composer shell (`56px`, `16px` radius, `#4a4943` border, shadow-2, the `40px` Send on its `12px` radius), with a labelled pill in place of the round microphone: `36px` high, pill radius, a yellow microphone glyph and its word, transparent at rest; `Arrêter` on the danger tones (`#3c1a1d`, `#f4a3a6`) while the dictation runs, `Interrompre` on the secondary tones (`#2e2d29`) while the assistant speaks.

### The Floating Slime (native avatar)
The same character on the desktop: a `128x128` borderless panel that never takes the focus from the app in front, with no background and no shadow, drawn in Core Graphics (`SlimeCanvasView`). What it shows is decided without drawing (`ThinnySlime.m`), so that tests read it without a window. It is the one part of the world that leaves the window, so it wears the signals of the console and nothing else.
- **Body:** the droplet of the window's blob, in Bezier curves, no point further than `35pt` from its centre, filled with the tone of its mood and closed by a `2pt` ink outline (`#1b1d21`, round joins). Under its lower edge a flat shade band (the fill darkened `14%`, feathered over `12pt`) gives its weight; one ivory highlight pill at `0.26` alpha sits on the left shoulder. Nothing is glossy. A new mood crossfades the tone in `150ms` on the console curve; the face changes at once.
- **Tone and face per mood:** idle is Signal Grey, eyes open, a smile. Standby is the same grey with sleepy lids (the upper half of each eye cut) and its smile. Working is Signal Yellow, a flat mouth and three dots of thought. Listening is Signal Yellow with the mouth open and the ring of the microphone. Speaking is Signal Yellow with three bars for a mouth. Thinking is Yellow Text (`#f2d27a`) with three dots. `needs_approval` is Signal Yellow with raised brows and an `O` mouth. Error is Signal Red with knit brows and an arc. A mood the shell does not know rests like idle.
- **Motion, each under `150ms`:** the moods that work breathe (the body `0.7pt` wider at most, then back); the eyes blink for `0.13s` every `3.5` to `6s`; the eyes turn `2pt` at most towards the pointer; the body yields under the click (`5%` wider, `7%` lower, about its base). At rest no timer runs between two blinks. Under Reduce Motion the breathing, the gaze and the press are off.
- **Session dots:** the open sessions sit on an arc from `117` to `366` degrees, `52pt` from the centre of the body (it starts above the left shoulder, runs under the body and ends below the badge), ten at the most: what waits for the owner first, then what runs, what failed, the rest. A dot is a `5.5pt` circle on an ink backing `1.5pt` wider, in the colour of its state dot in the window: yellow running, red failed, green done, grey otherwise. A session that waits for the owner is an open ring (`2pt` stroke in Signal Yellow), the waiting glyph of the window, because no word sits beside it. A click opens the session; its tool tip reads `title · state word`.
- **Badge:** at the top right, a pill `22pt` high (`22pt` wide, `28pt` from three figures) with an `11pt` semibold tabular figure over a `2pt` ring of ink. In ink (`#1b1d21`, a `1pt` `#4a4943` rim, an ivory figure) it counts the open sessions. In Signal Yellow (On-Yellow Ink) it counts the approvals that wait, which outrank the sessions. It hides at zero and writes `99+` beyond ninety nine. From one session to ten, on both widths, no dot sits under it, under another dot or at the edge: a test holds it.
- **Ring of the microphone:** while the assistant listens, and in standby when a sound is loud enough, the outline of the body is echoed `4` to `7pt` further out as the sound rises: a `1.6pt` Signal Yellow line between two ink hairlines of `0.5pt`. At its widest it stays inside the session dots, whatever their number.
- **Pointer and reader:** the hand cursor over the body, a dot or the badge; the arrow elsewhere. To a screen reader the Slime is a button labelled `name · status line of the quick view`, with the help `Opens the quick view. A double-click talks to {name}.`

### Dashboard: the Simple List (`.board`)
The default dashboard. A centred `760px` column under the header: three groups in the order the reader is needed, then the fold.

The Simple workspace is the whole experience since 2026-12-19: while `EXPERT_MODE_AVAILABLE` is `false` (`packages/shared/src/index.ts`), the Simple | Expert switch and the Expert button of its collapsed sidebar are not drawn and Cmd+Shift+E leads nowhere. The Expert console, its code and the stored choice of the owner stay in place; the flag at `true` opens it again.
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
- **Approval Card (`.approval`, the Jarvis thread and the page of a session):** what the agent wants to run, and the decision beside it. A `12px` radius card on `#2e2d29` (neutral border, shadow-1) in two columns: the tool in monospace with its state on the first line, the text under it in muted `14px` keeping its line breaks, and the two buttons (`Refuser`, then `Autoriser`) in the second column, spanning the two lines and centred. The card is `77px` high with a text of one line and `62px` without: no band sits empty under the text. Under `720px` of centre, or under `720px` of the page of a session in the Simple, the buttons go below the text. The Simple workspace keeps its own compact card (`.nod-action-card`), whose buttons always stand under the text in the thread.
- **Jarvis Action Rows (`.action-row`):** under a Jarvis reply, one quiet `12px` row per action: green check or red alert glyph, the action name in semibold muted text (a translated label per Jarvis tool in both languages, the raw name as the fallback), a one-line summary, the outcome in `11px`, and an `Open` chip when the action drove a session.
- **Markdown Answers:** headings step `20 / 16 / 14 / 14 / 12 px` with more air above than below, lists indent `24px`, inline code sits on the well tone without a border (`6px` radius), code blocks carry a header (language, `Copy`) on a `12px` radius, tables have a muted header row on `#2e2d29` and hairlines between columns and scroll sideways when they do not fit.
- **Failure (`.msg-error`):** a `#3c1a1d` block (`8px` radius, neutral border) with the red alert glyph, the error in monospace `#f4a3a6`, and `Retry` right-aligned inside when the turn ended there. A long path or command in it breaks after a slash only (`withSlashBreaks`), never inside a word, so a narrow page keeps the closing parenthesis with the last segment. A head the daemon wrote when an agent could not start (`Running:`, `Error:`, `ZCode not available (node=missing, script=…`) is said in the language of the console (`agentWords`); the words of the agent after it stand as written.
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
- **Data sheet, when the run wrote no page.** Facts grid (`.report-facts`): a CSS grid of named areas whose cells are separated by `1px` hairlines, no boxes inside boxes: one row from `1050px` of centre or of the page of a session, two rows from `720` to `1049`, two columns under `720`. Each cell is a `12px` semibold faint label on one line over a `14px` value, `16px` padding on each side, the first cell of a row flush left and the last flush right. The cells, left to right: the order that led to the report (the widest cell, two lines at most), the scheduled task with its rhythm in words on a faint `12px` second line (else `Started`), the last run of that task (else `Last activity`), the duration of the last turn (a dash when unknown), the cost as the Context tab formats it, and the result: the state word in the colour of its state.
- **Duration band (`.report-band`):** a `16px` bar on the well tone with a `1px` neutral border and `8px` corners, one segment per tool call of the turn with a known duration (a second or more), widths proportional, three neutral tones in turn (`#3b3a35`, `#4a4943`, `#827f76`), `2px` between segments (see Shapes). When the calls are shorter than the last turn, a closing segment on the strip tone stands for the time spent outside the tool calls. Under it, an `11px` faint legend names the four longest calls in the order of the band, each behind an `8px` round swatch of the tone of its segment, then the closing segment with its swatch (`Hors appels d'outils` / `Outside tool calls`). The band is hidden when no call of the turn has a duration: nothing is invented.
- **Recap points:** a `16px` semibold opener (`Récap` / `Recap`), then each line of the recap in `16px` text at `1.6` line-height, numbered by a `28px` faint figure (Signal Grey) in a `48px` margin column (see Shapes). A pending approval adds a one-line notice on the warn tones (`#3f3208` background, `#f2d27a` text) under the points, then `See the detail` and `Copy` buttons.
- **Answer of the agent:** when the turn says more than its two blocks, a `16px` opener (`Réponse de l'agent` / `Answer of the agent`), then that text as Markdown in the reading column, its body stepped up to `16px`, its tables to `14px`, and none of its headings larger than the opener above it.
- **Signature (`.report-sign`):** a hairline, then one `12px` faint line naming the agent that wrote the report with the date and the time of its recap, followed by the duration of the last turn and the cost when they are known.
- **Closing note:** an order sent without the user is closed by a note that asks the agent for two fenced blocks: a `report` block holding an HTML page built for that order from the vocabulary of a report, then a `recap` block of three to five plain lines (what was done, the result, what needs attention, no tool names or paths). A typed order gets no note and keeps its direct answer. The note is not stored with the order.

### The Page of a Project: Rapport, Actions, Compétences et agents, Contexte
Under the Journal, the page of a project carries four more tabs, drawn in one frame (`project-tabs.css`) over the grammar of the Journal: `12px` semibold section heads closed on a hairline (`.journal-head`), faint counts at their right, its empty lines, one column. The tones follow the shell. A body of these tabs defines three tones, `--tab-page`, `--tab-card` and `--tab-well`: the Simple maps them to the ground, the surface and the well, the Expert panel to the surface, the strip and the ground. A card is then always one step lighter than the page, and a recessed block one step darker. The action of a whole section sits at the right of its head.
- **Section tabs (`.ptabs`, `.ptab`):** a tab that holds several sections of one rank opens on a second row of tabs under the tab bar of the page (`Compétences` / `Agents`; `Logique métier` / `Schéma` / `Instructions` / `Modèles` / `Aperçu d'un ordre`). The row is sticky at the top of the scroll container, opaque on `--tab-page` and closed by a `1px` hairline on its lower edge, so the content scrolls under it and comes out right under the line. A tab is a `28px` button in `12px` semibold faint text, `8px` radius, transparent at rest; the chosen one (`is-on`) takes the strip tone and the ink. Left and right arrows walk the tabs and open the one they reach (`role="group"`, `aria-pressed`, the focus follows). One section is drawn at a time, and the row never repeats the name of the tab of the page it stands in. In the Expert, the tab bar of the project and its two buttons share the head of the page and wrap under `900px` instead of widening it (`.project-head-actions`).
- **Local servers (`.psv`):** a strip of its own under the title of the page of a project, above its tabs in the Simple and in the head of the page in the Expert, on `--console-strip` with the neutral hairline and the `8px` radius, `8px 16px` of padding and the same `8px 16px` between its parts, in muted `12px`. It says what listens from the folder of the project and what ThinnyTT launched there, read when the page opens and again every `5s` (every `1.5s` while a launch is starting). The label `Serveurs locaux` / `Local servers` in `12px` semibold ink, then one state (`Aucun serveur local ne tourne.` with the idle dot; the running dot and `Démarrage de {label} en cours…`; the red dot and `Le serveur s'est arrêté (code {code}).`), then a server as its dot (green when ThinnyTT launched it, grey otherwise), the name of the process that listens (`22ch` at most, cut with an ellipsis, its whole name in a title), a `host:port` chip (`--console-well`, `6px` radius, monospace), a `24px` `Ouvrir` chip that opens it in the browser, and `Démarré hors de ThinnyTT` beside a server started elsewhere. A helper of a host application at work in the folder (an editor: `ZCode Helper`, `Code Helper (Plugin)`) is no server of the project: the daemon leaves its ports out and counts them by name, and while nothing of the project listens the strip says it in one note for every tool at work, `Écartés : 8 ports de ZCode Helper, un outil et non un serveur du projet.`, so that `Lancer` stays open. The name is read before any parentage: a server ThinnyTT launched whose only listener would sit in such a helper (an Electron project whose port is held by a helper) is said a tool too, and can still be stopped from the strip. A server of ThinnyTT up without a port of its own (a watch, Docker Compose, whose ports Docker itself holds) is said `ThinnyTT a lancé {label} : aucun port n'est lu.`: a launch is starting for its first minute only, then running. The actions stand at the right end of the line: `Lancer` (`btn-go`) with the command the daemon recognised (the script `dev`, else `start`, else `serve`; else the scripts `dev*` by their name in the select of the console, then `Lancer`; `python3 manage.py runserver`, then `docker compose up`, for a folder without package.json; `Aucune commande de lancement reconnue pour ce projet.` when nothing is recognised), or `Arrêter` for the server ThinnyTT launched. A launch that failed keeps its last lines behind `Voir la sortie`. A server started elsewhere is shown and never stopped; a reading that fails keeps what was known and says `Les ports locaux n'ont pas pu être lus.`, then why on the same line, in the language of the console (`serverCauseLine`): a tool absent is named as a chip of monospace, `Outil introuvable dans le PATH : lsof`, with no point after the chip; a tool that fails says its code (`L'outil lsof s'est terminé avec le code 2.`), one that stays silent is said so; a cause the console does not know stays as the daemon wrote it, in English and marked as such. Nothing of it hides behind a tooltip. The daemon reads the ports with one call of `lsof` (five seconds at most) and answers `GET`, `POST` and `DELETE /api/projects/:id/servers`; nothing reaches a command line but the name of a script declared in the project, and a server receives the environment of the daemon without anything ThinnyTT keeps in it.
- **First read (`Lecture en cours…` / `Reading…`):** what a section says while its data is still on its way, so a pane is never blank and never claims a failure: a `journal-empty` line in the place of the section (the branches, the changelog, the context files, the models by stage), and, for the report of the tab Rapport, whose first read takes seconds on a real folder, a `12px` label in its bar at the left of its two buttons, said once. A failure keeps the red sentence of the console.
- **Rapport (`.report-tab`):** the bar of the report (its state and its date in muted `12px`, the path of its file in faint monospace, its buttons at the right); the stack as rows of `112px`, the rest and `80px`, with a `4px` track and a faint count; the summary of the project (`.inspect-grid`: cells separated by `1px` hairlines with no box inside a box, an `11px` faint name over a `14px` value, monospace for the branch and the paths, the branch on two tracks above `760px` of the tab; created as a date and updated as a relative time, the full date and time in the `title` of each); the module graph (`.graph`: a recessed block on `--tab-well`, `520px` at most in height, nodes on the strip with the strong hairline, dashed for an implicit module, the yellow stroke on the node in focus, edges in faint at `1px` and at a quarter of their opacity when dimmed); the tree of the folder (`.rtree`: the chevron of the console in a `16px` box, a file `24px` in, `416px` at most in height, `et 1 autre` / `et {n} autres` under a closed folder); the changelog (`.clog`: one row by commit, its type in the first `112px`, grouped under a day, the detail of an entry aligned under its subject, its body in monospace in a well); the branches (`.brs`: the production branch and its reference on one row with a select of `240px`, a new branch on one row, then one row by branch with its marks at the left and its actions at the right, the remote branches closed under a summary).
- **Actions (`.kban`):** a line to create an action (its field `480px` at most, the switch board / list at the right); the buttons that commit are `btn-go`. The board is four columns (`.kcol`: `À faire`, `En cours`, `En revue`, `Fait`), two under `760px` of the tab and one under `460px`. A column has no box: a `14px` semibold head closed on a hairline with its faint count, `128px` at least in height. A card (`.kcard`) is a tonal fiche on `--tab-card`, `16px` padding, `12px` radius, no border: its title in `14px` semibold, its details on two lines at most in muted `12px` (a word joiner after each apostrophe, so a French elision never ends a cut), its marks as `11px` chips (stage, branch) and the dot and the relative time of its session, then its actions, always visible: `24px` chips (`Lancer`, `Ouvrir` when it has a session, `Modifier`, `Plus`), the last one opening a menu (`.kmenu-panel`: the surface, the strong hairline, `shadow-3`) that covers the board without moving it and opens toward the inside of the page on the right half of the board. A card whose session runs, waits for an agreement or is to resume wears the state of its session as a chip in its tone (`.kstate`) in the place of its dot. The board also stands the sessions of the project that no action carries (`.kcard-session`, the same fiche, never dragged), after the cards of actions: in `En cours` those at work, one that runs before one that waits and one that stopped last; in `En revue` those at rest that began and stayed open, six at most, then one faint line that counts the rest (`et 4 autres sessions`) and opens the section Sessions. A session card opens on its title (three lines at most, the whole of it in its `title`), then why it stopped, what it writes or its last summary on two lines, its marks (the chip of its state, its agent, the relative time); its actions are always visible: `Ouvrir`, `Reprendre` on a session to resume, `Fermer` on one at rest, `Supprimer` under the same two clicks as the section Sessions. The count of a column counts its actions and its sessions, and its empty line comes only when it holds neither. A finished card wears the `14px` check of the console in Signal Green and its title rests in regular muted text. An empty column says in one faint `12px` line what goes there (`Rien en cours. Glisse une action ici, ou lance-la.`), and `Fait` says what it holds beyond (`et 4 de plus en Fait`). A dragged card is at half opacity; the column under the pointer takes `--tab-well` and an inset strong hairline. The list is the table of the console. The editor of an action (`.kedit`, also the form of an agent) is a grid of the fields of the console from `280px` each, the long fields and the buttons on the whole width.
- **Sessions (`.ksess`, section of the tab Actions):** every session of the project by its state, in the Simple as in the Expert, each state in its tone. A legend of four chips comes first (`En cours` in Signal Yellow, `En attente d'accord` quiet on the well, `À reprendre` in Signal Red, `Terminées` in Signal Green); a state nothing holds rests at half opacity. Then one group per state that has a session, in that order, as sections of the Journal (`.journal-section`, the dot of the Journal, the count in the tone of its state). A row is a row of the Journal: the dot, a chip of its state in the same tone, the title, a muted `12px` line (agent, relative time, `fermée` when the owner closed it, `Supprimable quand son tour sera fini.` while its turn runs), then why a session to resume stopped, what a session at work writes, or its last summary. Its `24px` chips are always visible: `Ouvrir`; `Reprendre` on a session to resume, which runs its last order again; `Supprimer`, disabled while the turn runs. A first click on `Supprimer` asks: the row then shows a red `btn-danger` (`Confirmer la suppression`), `Annuler`, and one line told to assistive technology as it comes (`La session quitte ThinnyTT. Son historique dans {agent} n'est pas touché.`); the second click deletes. The finished group shows twelve rows and says how many more (`Afficher les 246 autres` / `Réduire`). The section tab wears its count in red while sessions are to resume (`Sessions 2`). Under `640px` of the tab the chips of a row pass under its text. The tab `Tableau des sessions` of the Expert alone stays the flat table of every session with its columns and its actions (close, reopen, archive): its name tells it apart from this section.
- **Compétences et agents (`.report-sections`):** two sections under their tabs. `Compétences` (`.skse`): the sources of the base as rows closed on hairlines (the name in `14px` monospace, the description in muted `12px`, a `14px` checkbox on the yellow accent), the note of the project in a well, the skills pinned and excluded as chips with an input to add one (an empty list says `Aucune compétence épinglée.` on one faint line), then the skills the project used, in two groups (`Proposées avec un ordre`, `Ouvertes par l'agent`): a row by skill with its count and `Lire`, which opens the skill as a document (`.skread-body` at `14px`). `Agents`: the agents of code as rows (name, installed or missing, its model) with one link at the right of their head, `Changer dans les réglages`, because the choice of the agents belongs to the settings; then the agents of the project as rows under a head that carries its count and `Nouvel agent` (`btn-go`), each with its mission, its model and `Modifier`.
- **Contexte (`.ctx`):** five sections under their tabs. In each section a sentence or a count is a child like the others, at the `8px` gap of its section (`.ctx p.skse-state`): the margin a browser gives a paragraph (`1em`, so `12px`) no longer comes on top of it. `Logique métier` and `Schéma` come first: two texts the owner keeps on the project, what it does and how its data is shaped, each `6000` characters at most. A text is the field of the note of a skill (`.skse-note`, ten rows) with its count of characters under it, saved when it loses focus; `Faire rédiger par l'assistant` asks the assistant for a first draft from the README, the schema sources of the folder (`.prisma`, `.sql`, migrations, models) and the report of the project. A draft is never stored as is: it is drawn as a document (`.skread`) under one sentence that says it waits for a reading, with `Garder et enregistrer` (`btn-go`) and `Rejeter`, and only the first saves it: the text goes into the field first, so a refusal of the daemon (a key left in a schema) leaves it there to be corrected. A model that is not there and a model that answered nothing (a limit of use, a cut of the network) are said apart. The guard of these two texts reads a key as its issuer writes it, a password in an address or a value given to a word of credential, never a long name of table: a schema names its columns. Both texts are read with every order of the project, between the memory and the instructions (`la logique métier du projet` and `le schéma du projet` in the list of the blocks of the preview), and nothing is written in the folder. `Instructions`: the instructions of the project in a well (`132px` at least), the order typed for each new session, then the context files of the folder: a row by file, its name at the left, its size and its date or `absent`, and `Lire` when it is there (read on demand, never written). `Modèles`: a plain table (`.ctx-table`: a faint `12px` head, hairline rows) with the model of each agent by stage, wrapped so it scrolls sideways rather than widening the page. `Aperçu d'un ordre`: the order to preview and `Voir l'ordre` (`btn-go`), then what the daemon would send, as it computed it: the stage, the model and where it comes from, the specialist, as a two-column list; the skills chosen with the reason of each; the blocks of the order with their size in characters, as rows closed on hairlines; and the whole prompt under a disclosure that opens with the chevron of the console, monospace `12px` in a well, `360px` at most in height.

### Scheduled Tasks View and Skills
- **Scheduled Tasks (`.sched`, centre view):** the list first, one article per task separated by hairlines: `16px` semibold title, the next run coloured by state (green when planned, faint when paused), the order the task sends, then a faint `12px` line naming the agent, the rhythm (words, not arithmetic: `Chaque jour` / `Every day`), the session target and the folder. A faint `12px` line reports the last run and, when that session wrote a recap or a report page, `Dernier rapport` / `Last report` with its summary and an `Open the report` chip (else `Dernier résultat` / `Last result` and `Open`). A row of `24px` chips (`Pause`, `Run now`, `History`, `Delete`) is always visible. The history is a bordered block on the ground tone (`12px` radius), one line per run with its time, outcome and reason; a line whose run has a session carries an `Open` chip that opens the page of that session. The creation form is a `#262522` bordered block (`12px` radius, shadow-1) using the standard fields, selects and segmented controls; it opens on the project picked in the rail and scrolls into view, without animation, and its order field is labelled `Ordre à envoyer` / `Order to send`. When the folder of a task is gone, its name follows `Folder missing` in the red signal tone, on the same line.
- **Skills (`.skills`, tab Compétences):** a list that follows the rows of the tab, no box: a hairline between two skills, the `16px` padding of a row, `480px` at most in height, scrolling inside the pane. A skill is its name in monospace `12px`, its meta in faint `11px` (source and tool needs for a skill of the base, origin and scope for an installed skill), its description in muted `12px`, and, for an installed skill, its folder truncated in faint `11px`. A select row picks the project whose skills are shown; the base shows its skills only once searched, and a faint note counts the matches not drawn.
- **Skill base (tab Compétences):** a group like any other, no head of its own anymore: the faint `12px` heading over a muted sentence that counts the skills and the sources, then rows, the switches of the automatic call and of the choice left to the model.
- **Skill sources (`.skill-sources`, tab Compétences):** rows separated by hairlines, no box and no height cap: the source name as an underlined semibold `14px` link that opens its repository in the default browser, a faint tabular `11px` line (version, count, license, commit) at the right of the name, its description in muted `12px`, then a `12px` state line, faint when the source is ready and in Signal Yellow when its tool is missing on the machine, and the install command or MCP server line in faint `12px` with the command in monospace. The search of the base is a row of the same group (a field on the wide track) that queries the daemon, so a French word finds an English skill; its matches are the `.skills` list under it.
- **Skill bar (`.skillbar`, above the order field):** one row closed by a hairline: a faint `11px` label (`Aucune épinglée` / `None pinned` when nothing is pinned), pill chips with a neutral hairline (the name in monospace `12px`, a `20px` round close icon always visible) and a `24px` secondary button at the right; the chips take the width they need, so a tight row folds cleanly with the button passing below instead of one word wrapping alone. A pinned chip wears the stronger neutral border; a skill set aside for the order is a dashed chip with a faint, struck-through name and a `+` that restores it. A chip whose skill lacks its tool on this machine carries a faint `11px` `tool missing` flag after its name. The picker opens below as an opaque bordered menu (`12px` radius, shadow-3): a standard field, then a list at most `200px` tall. Enter pins the first skill found, Escape closes. Nothing lifts, nothing waits for a hover.

### Activity and Budget (`.nod-page`: the chart and the journal)
- **Chart (`.nod-chart-svg`):** the money spent is a fact, so the cumulative spend is a solid line in the colour of the text (`2px`), the forecast dashed in faint ink (`1.5px`) and the monthly limit, when there is one, dashed in the mark yellow, over hairlines; green is kept for a state that is finished, never for a figure. A marker sits only where it says something: on the day that spent (`3px`, the colour of the text) and on the selected day (`4.5px` in the mark yellow, `is-sel`); a month without spending draws its line bare. Every day keeps an invisible target of `8px` (`nod-chart-hit`) so a day without a marker can still be read and picked.
- **Journal (`.nod-ledger`):** a row of the journal is a line, not a box: nothing at rest, the strip under the pointer, the strip past it under the pointer pressed, no edge. The open detail of a row keeps the well tone under a hairline. The chip, the figures in tabular numerals and the cost in semibold line up in one grid on every row. The time comes first, then the title from one fixed edge, then the chips of kind, agent and cost at the right; the name of a model is a chip of monospace. A turn that cost nothing says `0`, never a hyphen. A title and a summary are drawn as plain words (`plainExcerpt`), and the daemon cuts a summary it sends on a whole word, ended with `…` (`ledgerExcerpt`).

### The Simple Workspace: the thread, the lists and the page of a session
The Simple workspace is the whole console since 2026-12-19. The polish of 2026-12-20 holds its rules (`console.css`, `session-page.css`, `project-tabs.css`).
- **One measure for what is read (`760px`):** the thread and every tab of the page of a session (transcript, tasks, diff, context, the report sheet) read in the same centred column. A tab that holds nothing says so on one line centred in the page.
- **Thread (`Discuter`, `.nod-chat`):** the order of the owner in its bubble, kept clear of the left edge by `48px`, its time under it at the right. The answer of the assistant is plain Markdown with no card around it; under it, on one faint line, its time and `Copier`. The notes of the daemon (a turn cut, an order run again) stand centred in faint text. A card that waits for a decision (`.nod-action-card`: an accord, a proposal) is the only card of the thread, and its buttons always stand under its text. A code block carries its bar (the language, `Copier`).
- **No emoji anywhere:** not in a title, a label, a badge or a button, and not either in the words of the assistant, in the strings of the daemon, in a report or in the quick view of the Slime. A text that may carry one is cleaned before it is drawn (`withoutEmoji`, `withoutEmojiMarkdown`, `withoutEmojiEntities` and `withoutEmojiProse` in `packages/shared/src/emoji.ts`); a state is said by a dot, a word or an icon of the console.
- **Identifiers as chips (`code.is-code`):** what can be typed or copied is set apart in monospace on the well tone (`6px` radius, no border): the name of a tool or of a variable in lower snake case or in CONSTANT_CASE (`withIdentifiers` in the settings), the name of a model, a file, a command, a path, the tool a reading of the ports lacks. A word of the language stays in the text font, so a sentence keeps its rhythm.
- **Paths (`PathText`):** a path wraps after its slashes and never inside a word; the root and its first name stay together, so a line never ends in a lone slash. A list and the head of a project shorten the folder of the user to `~` (`tildePath`); the settings and the `Dossier` of a session state the folder exactly, since that is where it is copied from. A path inside a sentence of error breaks the same way (`withSlashBreaks`). The text is the same in the page and on the clipboard.
- **Excerpts (`plainExcerpt`, `packages/shared`):** a summary or a title drawn in one line is plain words: the Markdown stripped, the pictograms removed, two blocks separated by ` · `, the spaces folded. A cut falls on a word.
- **Plurals agreed:** a counted noun agrees with its number in both languages (`1 action`, `2 actions`), in the interface as in the summaries the daemon writes.
- **Lists:** `Projets` gives the path of each project under its name, in monospace with `~`. `Tâches` says in one sentence under its title what the view holds (what runs, what waits, the routines planned), each group carries its count, and a session in error carries its state word in red before its time. `Mémoire et règles` counts as its tabs count (`Tous (1)`) and agrees its plurals (`1 fait retenu`, `2 faits retenus`). The foot of the sidebar carries `Réglages` and one segmented control `FR | EN` at its right.
- **The Slime of the header (`--slime-ink`):** its eyes are ovals of ink, the tone of the floating Slime (`#1b1d21`), the same on every theme and every state. A hole cut in the ground of the page would turn them white on a light theme.
- **Page of a session:** its head (`Retour`, the title on two lines at most, the meta line, the actions always visible), its tabs, its composer with the strip of the pinned skills over the field (`Compétences`, `Aucune épinglée`, `Épingler`). The page is its own container (see Responsive Breakpoints): under `768px` the actions pass under the title, under `720px` an approval puts its buttons under its text and the report sheet falls to two columns. The composer carries no microphone: an order typed there is not spoken.

### Settings (`.settings`): a column of pages
The settings are a view of the centre, not a dialog: mounted as the centre view of the Expert console and as a section of the Simple workspace (the sidebar, the session list and the Jarvis band stay in view). Since 2026-12-19 they are drawn as T3 Code and Paseo draw theirs: a column of pages at the left with a search at its top, and the open page at its right. The words of the pages are theirs where both have the page. No Save button exists.
- **Column (`.settings-tabs`, a `nav` named `Pages des réglages` / `Settings pages`):** `208px` wide, closed on its right by a hairline, scrolling alone when the window is short. The search at its top (`Rechercher un réglage` / `Search settings`; Escape clears it, the arrows and Enter open the page they land on) narrows the column to the pages found, each with the words that answered under its name (each word once, four at the most), and says `Aucun réglage trouvé` / `No settings found` when nothing does. A word of the request is read by the beginning of a word of the page, without its accents, in both languages whatever the page says; every word of the request must be found; a page whose name answers comes first. Under the search, four groups each opened by a faint `12px` semibold heading: Préférences (`Général, Apparence, Voix, Notifications`), Agents (`Fournisseurs, Assistant, Agents, Compétences, Projets`), Connexions (`Plugins, Contrôle du Mac, Navigateur, Coffre-fort, Appareils`), Plus (`Usage`); in English Preferences (`General, Appearance, Voice, Notifications`), Agents (`Providers, Assistant, Agents, Skills, Projects`), Connections (`Plugins, Mac control, Browser, Secrets, Devices`), More (`Usage`). Under `879px` of the area of the view the column comes back above the pages, as a wrapping row without its headings.
- **Page (`.settings-tab`):** a button of the column: `14px` medium, its dot then its name at the left, `4px 8px` padding, `8px` radius, transparent at rest in faint ink, hover brightens the text, the open page fills `#2e2d29` and is the page in force (`aria-current="page"`). The room of the dot is kept on a page that wears none, so the names line up. One page alone is a stop of the keyboard; the arrows walk the pages shown and open the one they land on.
- **Page dot:** a page that holds a blocker wears the round `8px` state dot of the console: red (`dot-error`) when something is missing (the key of the assistant or the keys of the routing, the agent a new session starts with), yellow (`dot-running`) when a macOS permission is to grant (Computer Use). The reason rides in the accessibility tree alone.
- **Pane (`.settings-pane`, a `section`):** each page is a scroll area of its own, so the column never moves; it fades in once on entry (`view-in`, `150ms`), and a page that was opened stays mounted and hidden, keeping its fields and its scroll.
- **Column and groups:** the pane holds one centred column at most `880px` wide, groups `24px` apart; two blocks of one page (the model and the key of the assistant, then the keys of the providers) are two columns `32px` apart. A group is a faint `12px` semibold heading (`16px` side padding) over an optional `12px` muted sentence, then the rows: no box around them.
- **Row (`.set-row`):** a grid of text and control (`24px` apart), rows split by `1px #3a3934` hairlines: the label in `14px` over a `12px` muted description and a `12px` faint note (the state of a service, the outcome of a command; gone when empty), the control flush right on the track every control of the pane shares: `320px`, `440px` for a field that carries its buttons, `200px` under `639px` of view, where the field rows stack their field under the text, and a row whose control is a segmented control stacks it the same way. A label that names a control acts on it.
- **Switch (`.switch`):** a `40x24px` pill: off, the raised neutral track `#45443e` with the ivory `16px` knob at the left; on, Signal Yellow with the `#1b1d21` knob slid `16px` right. Hover steps the off track to `#504f48`; a disabled switch dims to `0.55` and its row text dims with it. Nothing lifts: the knob slides and the track changes colour.
- **Controls:** the standard fields, selects and segmented controls of the console; a value the reader cannot change here is right-aligned `14px` text (`.set-value`, the voice shortcut `Option+Espace` / `Option+Space`, registered by the native shell itself); a short number keeps a `96px` box on the track; a table keeps its columns and scrolls sideways (`480px` at least).
- **Guide (`.connector-guide`, pages Notifications and Plugins):** a disclosure row in a block under the rows: its title in ink, the chevron of the console (`12px`, faint) flush right, never the marker of the browser; open, the chevron turns down (`150ms`) and the numbered steps follow in muted `12px`.
- **Lists (`.set-facts`):** what a row keeps as a list (accepted chats, service accounts, remembered facts) is rows separated by hairlines without a box, each its label over its description with its commands flush right.
- **Refused save:** a change the daemon refused is said once above the panes in an error notice with a dismiss chip, and the setting goes back to its saved value.
- **Apparence (its own page):** a row with the segmented scheme (`Auto | Clair | Sombre`), then two gallery rows (`.set-row.is-gallery`: the text above, the gallery under it on the whole width), Thème en clair (four cards) and Thème en sombre (five). A card (`.theme-card`) is a radio: a `128x80` picture of the console at the scale of a stamp, drawn with the tokens of the theme it shows (`.theme-card-picture` carries the `data-theme` of its theme; the frame around it belongs to the page), its name under it in muted `12px`, and `En usage` (`In use`) under the card in use. The chosen card is ringed in the ink (`2px`), never in a signal colour; the arrows move the choice and the focus together; the page takes the theme at once. Under the scheme `Auto` each gallery says the theme in use, since the one in service follows the hour of the Mac.
- **Polish of 2026-12-20:** in the Simple workspace the settings take the room of the view and their heading takes it too, inset `16px` like the column of the pages and the rows: the title stands over the search, and the last word of a page ends over its last control. The sentence of a group reads at the measure of a sentence (`58ch` at most, `.set-group-hint`), never on the whole width of the page. A number field sits on the shared track like the other controls (a `96px` box, `.set-number`), and the fields of the page Usage show a short example where a long placeholder stood. The path of a folder is stated exactly and wraps after its slashes (`PathText`). A combination of keys is a chip of monospace (`.set-value.is-key`, the shortcut of the voice). A page that says how a tool stands gives the word of its state, then what runs it on a line of its own in monospace (the isolated browser). The command of the ACP agent says `Facultatif.` at the start of its description, before what it launches. In the page Projets, the skills of a project start `16px` inside the column like every title and label of the page, their hairlines keeping the whole width, and a list closes on its last row.
- **What each page holds:** Général, the language alone; Apparence, the scheme and the themes; Voix, the voice of the assistant; Notifications, Telegram and WhatsApp; Fournisseurs, the model and the key of the assistant, then one key per provider and the two lanes of the routing; Assistant, its name, its behaviour, its standing instructions and its writing style (`Consignes permanentes`, two text areas kept when the field is left), and its memory; Agents, the agent a new session starts with, the model of each agent, the program that launches each one (`Programmes`), what was detected, the specialists; Compétences and Projets, as before; Plugins, Outlook and its automatic preparation, then the services outside; Contrôle du Mac, Computer Use alone; Navigateur, the isolated browser; Coffre-fort, the passwords; Appareils, the phone; Usage, the monthly limit, the alert per task and the quiet hours. The pages Activité et budget and Mémoire et règles keep the same settings beside their journal: a second door, never another value.
- **Assistant and Voix:** the assistant name is a field row (`24` characters at most; emptying it brings the default back). The name fills every text that names the assistant in the interface, the rail button (its first two letters), the daemon prompts and the wake phrase. The page Voix holds the `Always-on microphone` switch, then `Wake with "hello {name}"`, disabled and dimmed until the always-on microphone is on. In that mode the assistant rests in `standby`, shown like idle (`#827f76` Slime, `Standing by`), until the phrase is heard.
- **Memory (page Assistant):** a group of the same grammar under the behaviour rows: its switch, a field that keeps a fact by hand, the facts as list rows (fifty drawn at most) with a `Forget` button each, and a block under the rows with the two forget commands (the conversation, everything, the second in danger style), each armed by a first click and run by a second; the outcome lands in the note under the buttons.

The rules of the page: **The Apply-At-Once Rule.** A change of setting is saved the moment it is made: no Save button closes the page, the row it came from says the outcome, and a refused save is said once above the panes.

**The Shared Track Rule.** Every control of a pane sits flush right on one shared track (`320px`, `440px` with buttons, `200px` narrow), so the eye finds the control where the last pane left it. **The Tab-Dot Rule.** A page that holds something that waits wears the round state dot of the console, and nothing else moves: the column never reorders when a dot appears. **The One-Page Rule.** A setting has one page of the settings, named with the words of T3 Code and Paseo; a view that shows the same setting again is a second door to it, never another value.

### Kept Raise: Persistent Session History
Closing or archiving a session removes it from the dashboards and the session list, but closed and archived sessions are never hidden from the workspace: they remain listed inside their project's `ProjectTable` with explicit `closed` or `archived` state words and an always-visible `Reopen` chip. The Jarvis band stays at the foot of every view, including the session page and the secondary views.

## Do's and Don'ts

These guardrails combine the built calm-desktop-client system with ThinnyTT's 16 binding UI commitments.

### Do:
- **Do** use custom minimal inline SVGs (`Icons.tsx`, 16x16 viewBox, 1.5px stroke) when an icon is needed.
- **Do** render all headings in solid flat colour (`#f3f1ea`).
- **Do** write headings, section labels, state words, and buttons in plain text (or minimal inline SVGs) without emojis, and draw an icon from the set of the console wherever a mark is needed.
- **Do** build every card, panel, bar, and modal backdrop (`#161514`) with 100% opaque surfaces.
- **Do** use only the two neutral border greys (`#3a3934`, `#4a4943`) for every divider and border, except the border of a focused text field (`#a3a096`).
- **Do** cap every CSS transition and every scripted movement at `200ms` or less (`150ms` for colour on `cubic-bezier(0.2, 0, 0, 1)`, `120` to `200ms` on the curve of arrival for what is carried to its new place) and cut all of it under `prefers-reduced-motion: reduce`.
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
- **Do** carry a thing that changes place or value to it (a row to its group, an active fill to the next choice, a figure to its new value), once, with an end, and cut the movement under Reduce Motion (The Motion Rule).
- **Do** carry the state of a task, a schedule or an objective with fills and text alone; their boxes keep neutral borders.
- **Do** show the focus of a text field as its border stepping to the faint tone (`#a3a096`), keeping the yellow ring for buttons, rows and rail entries.
- **Do** keep closed and archived sessions visible in the project overview table with explicit state words and a `Reopen` control.
- **Do** build the settings as rows on hairlines under faint group headings, controls flush right on the shared track, every change applied at once and its outcome said in the row it came from.
- **Do** wear the round state dot on a settings tab that holds a blocker (red when something is missing, yellow when a macOS permission is to grant), leaving the tab order alone.
- **Do** cut a text capped at a number of lines on a whole word followed by one ellipsis, dropping the punctuation before it.
- **Do** give the Slime one palette wherever it is drawn (the window and the desktop) and tell a session that waits for the owner as an open ring in Signal Yellow where no word sits beside its dot (the Slime and its quick view).

### Don't:
- **Don't** import `lucide-react` or paste Lucide SVGs anywhere in the codebase.
- **Don't** apply gradient text (`background-clip: text`) to any title or heading.
- **Don't** insert emojis in `h1`-`h6` headings, section headers, status labels, badges, or buttons, nor in any other text the console draws: an answer, a summary, a report, a string of the daemon, the quick view of the Slime. A state is said by a dot, a word or an icon of the console.
- **Don't** use glassmorphism (`backdrop-filter: blur()` or semi-transparent backgrounds) on cards, panels, bars, or modals.
- **Don't** use colored, glowing, or gradient borders (use neutral `#3a3934` or `#4a4943` only).
- **Don't** author transitions longer than `200ms` or looping decorative keyframe animations.
- **Don't** replace at its new place a thing that could have been carried there, and don't add movement to content that streams in (journal lines, messages, transcripts).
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
- **Don't** close the settings behind a Save button or a modal: they are a view of the centre, and a change is saved when it is made.
- **Don't** box a settings group, its rows or its lists: hairlines split the rows, and no box sits inside a box.
- **Don't** let a truncation double the punctuation before its ellipsis or end a cut inside a word.
