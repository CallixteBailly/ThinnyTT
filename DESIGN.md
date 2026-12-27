---
name: ThinnyTT
description: One of the Mac's own applications: a native window with a toolbar band and a source list, inset lists and checklists, supervising parallel local AI coding agents by glance, voice, and text.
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
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  page:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.2
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.2
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  small:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"Inter\", system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
  mono:
    fontFamily: "ui-monospace, \"SFMono-Regular\", Menlo, monospace"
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
  button-secondary:
    backgroundColor: "{colors.console-raise}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.default}"
    height: "24px"
    padding: "0 16px"
  button-secondary-hover:
    backgroundColor: "{colors.console-raise-hover}"
    textColor: "{colors.console-text}"
  button-primary:
    backgroundColor: "{colors.signal-yellow}"
    textColor: "{colors.on-yellow}"
    rounded: "{rounded.default}"
    height: "24px"
    padding: "0 16px"
  button-primary-hover:
    backgroundColor: "{colors.signal-yellow-hover}"
    textColor: "{colors.on-yellow}"
  button-danger:
    backgroundColor: "{colors.signal-red-dim}"
    textColor: "{colors.signal-red-text}"
    rounded: "{rounded.default}"
    height: "24px"
    padding: "0 16px"
  button-danger-hover:
    backgroundColor: "{colors.signal-red-hover}"
    textColor: "{colors.signal-red-text}"
  button-small:
    backgroundColor: "{colors.console-raise}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.default}"
    height: "20px"
    padding: "0 8px"
  action-chip:
    backgroundColor: "{colors.console-strip-hover}"
    textColor: "{colors.console-text-muted}"
    rounded: "{rounded.sm}"
    height: "20px"
    padding: "0 8px"
  action-chip-hover:
    backgroundColor: "{colors.console-strip-active}"
    textColor: "{colors.console-text}"
  action-chip-destructive:
    backgroundColor: "{colors.console-strip-hover}"
    textColor: "{colors.signal-red-text}"
  source-list-row:
    backgroundColor: "transparent"
    textColor: "{colors.console-text}"
    rounded: "{rounded.sm}"
    height: "28px"
    padding: "0 8px"
  source-list-row-active:
    backgroundColor: "{colors.console-raise}"
    textColor: "{colors.console-text}"
  segmented-option:
    backgroundColor: "transparent"
    textColor: "{colors.console-text-muted}"
    rounded: "{rounded.sm}"
    height: "20px"
    padding: "0 8px"
  segmented-option-active:
    backgroundColor: "{colors.console-raise}"
    textColor: "{colors.console-text}"
  input:
    backgroundColor: "{colors.console-well}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.sm}"
    height: "24px"
    padding: "0 8px"
  checklist-row:
    backgroundColor: "{colors.console-strip}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.lg}"
    padding: "8px 16px"
  inset-list:
    backgroundColor: "{colors.console-strip}"
    rounded: "{rounded.lg}"
  settings-group:
    backgroundColor: "{colors.console-strip}"
    rounded: "{rounded.lg}"
    padding: "0 16px"
  composer:
    backgroundColor: "{colors.console-well}"
    textColor: "{colors.console-text}"
    rounded: "{rounded.xl}"
    height: "32px"
    padding: "4px"
  composer-send:
    backgroundColor: "{colors.signal-yellow}"
    textColor: "{colors.on-yellow}"
    rounded: "{rounded.pill}"
    width: "24px"
    height: "24px"
  sheet:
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

**Creative North Star: "l'application du Mac" (the Mac's own application)**

ThinnyTT is a local macOS application, a WKWebView in an Objective-C window over a Bun daemon, that lets its owner supervise multiple parallel AI coding agents (Claude Code, ZCode, Hermes, ACP) by voice and keyboard. The console is drawn as one of the Mac's own applications, by the measures of the Mac it runs on (macOS 26, read by a probe on the owner's machine): one toolbar band of `66px` under the three buttons of the window, a source list of `248px` that runs the full height of the window, content as lists and inset grouped cards, controls of `24px` (and of `20px` when small), and the arrow cursor everywhere but on a link. It refuses the category rut it came from: a dark developer dashboard of cards with tags, read as a web page by its pointer cursor, its `32px` buttons, its `28px` titles and its own always-visible scrollbars.

The window is native and the page lives inside it like a view of the system: the shell draws no title bar of its own, the page paints the band under the buttons of the window, and a pointer that goes down in the band moves the window (a double click zooms it), through the script messages `windowDrag` and `windowZoom` (`macWindow.ts`, `MainWindowController.m`). The source list reads as in Mail and Notes: the name of the assistant and the chibi at its top, in a zone that keeps clear of the buttons, then the views with their counts, the month's spend as a row, and Réglages at its foot. The band covers the content alone and carries the title of the view, at the left edge of the content of the view; a search field and the actions of a view stay in the bar of the view, under the band, as each page of System Settings keeps its own controls.

The content is lists and grouped cards: one inset card for a list, its rows parted by a hairline, no box inside the box. The signature move is the checklist of the system: a circle of `16px` beside a row, open while the work waits, filled while it runs, filled and ticked once it is done, with the colour kept in the mark alone. Depth comes from three materials read from the warm ladder of each theme (content, window material, card), as the system builds its windows. The interface is bilingual (French and English), written in plain factual words with no emoji, and the assistant composer closes the thread as one hollow round field with a round yellow send.

Confirmed visual rejections: the web-page look (pointer cursor over buttons, custom scrollbar thumbs, `32px` buttons, `28px` titles), Lucide icons, gradient text, emojis in any drawn text, glassmorphism or translucent layers, colored or glowing borders, transitions over `200ms`, badges or pills posed above titles, hover-only hidden actions, hover lift or growing shadows, grain overlays, and em dashes anywhere.

**Key Characteristics:**
- A native window: full-size content view, transparent title bar, an empty toolbar that gives the band its `66pt`, the band drawn by the page over the content alone and closed by a hairline.
- Three materials per theme read from the warm ladder (`--mac-content`, `--mac-material`, `--mac-card`): on a dark theme the content is on the ground and the band and the source list one step lighter; on a light theme the band and the source list take the grey of the strip, the content one step lighter, and the card is the lightest tone of all.
- The measures of the system: `13px` body and rows, `11px` small, `15px` title, `20px` page title, `22px` display; controls of `24px` and `20px`; source-list rows of `28px`; corners of `8px` on a control, `12px` on a card, `16px` on a sheet; tabular figures everywhere.
- The checklist (signature move): a circle of `16px` that stands outside the row of the head, its state in its fill and its ring alone.
- Lists and settings groups as inset cards; a count is plain text, never a pill; a destructive action stands `16px` apart in red; the arrow cursor everywhere but on a link; the scrollbars of the system.
- Kept from the rounds before: the four signals for state alone, the nine themes with their marks, the press, the movement that explains (nothing moves on hover or with the scroll, everything in `200ms` or less), monospace for what is typed or copied, and the chibi with its two native overlays (the quick view and the floating avatar).
- Added since: fourteen chibis in place of the Slime alone (the Slime stays the default): five painted sprite packs of one style, four drawn in pixel art and five drawn in code, a gallery to choose from, and for each pack one animation for each of the eight states, drawn the same in the window and on the desktop (see The Chibis). A gesture is the one movement longer than `200ms`: it is told in moves, and each move lasts `200ms` at the most.

## Colors

A warm chassis stepped from near-black to a raised chip, paired with ivory ink and four functional signal hues that carry state without decorating containers. The same ladder serves three ways at once: as the tonal ground of the page, as the three materials of the window, and as the bezels and tracks of the controls.

### Primary
- **Signal Yellow** (`#f2b705`): Running state (the filled circle of the checklist, the state dot, the state word), the chibi at work, listening, speaking or waiting for the owner, primary action fills (the send circle, `Lancer`), the row of a menu under the pointer, keyboard focus ring at a third (`--focus-ring`, the mark at `34%`), text selection background, text caret, and the static block cursor of a streaming answer.
- **Signal Yellow Hover** (`#ffc61a`): Hover fill of a primary button and of the round send button; on a light theme the hover darkens to `#dda100` so the step stays visible.
- **Signal Yellow Text** (`#f2d27a`): Legible ink on Signal Yellow Dim surfaces: warn notices, search match marks, the reasoning glyph while it streams, and the fill of a chibi that thinks.
- **Signal Yellow Dim** (`#3f3208`): Opaque background for warn notices and the pending-approval notice under a recap.
- **On-Yellow Ink** (`#1b1d21`): Dark text and icons placed on Signal Yellow backgrounds; also the ink of the chibi's eyes and outline on every theme (`--slime-ink`). `--slime-ivory` (`#f3f1ea`) is its highlight, and what the white of the sprite pack becomes once recoloured.

### Secondary
- **Signal Green** (`#4cc38a`): Completed state (the filled and ticked circle, the dot, the word), success glyphs, and the sessions dots of the floating chibi. Never a chibi fill: a chibi at rest is Signal Grey.
- **Signal Green Text** (`#8fd9b6`): Legible light green text on Signal Green Dim backgrounds.
- **Signal Green Dim** (`#16352a`): Opaque background for success notices, git diff addition lines and done task boxes.

### Tertiary
- **Signal Red** (`#f06a6f`): Failed state (the filled circle, the dot, the chibi on failure) and error glyphs.
- **Signal Red Text** (`#f4a3a6`): High-contrast coral ink on Signal Red Dim surfaces: error blocks, danger buttons, failed state words, diff deletions, the destructive chip of a routine.
- **Signal Red Dim** (`#3c1a1d`): Opaque background for danger buttons, the composer Stop, error notices and failure blocks, the daemon disconnected banner, failed tool rows, and unified git diff deletion lines.
- **Signal Red Hover** (`#4a2024`): Hover fill of danger buttons and failed tool rows.

### Neutral
- **Modal Ground** (`#161514`): Opaque backdrop behind the sheet; the darkest step of the ladder.
- **Console Well** (`#1a1917`): The hollow tone of the Mac's controls: fields, the track of a segmented control, the composer shell, code blocks, diffs, tool input and output, inline code, file chips, and the agent and tool chips of a list row.
- **Console Ground** (`#1f1e1c`): The content material (`--mac-content`): the ground every view of the console stands on, and the darkest tone a recessed block reads on a light theme.
- **Console Surface** (`#262522`): The window material (`--mac-material`) on a dark theme: the band, the source list, the column of the settings, and the sheet; also the menu of a select and the command menu.
- **Console Strip** (`#2e2d29`): The card material (`--mac-card`) on a dark theme: inset lists, settings groups, idea cards, the task bar, the chart card; on a light theme this same token becomes the window material of the band and the source list.
- **Console Strip Hover** (`#35342f`): Hover of a row of the source list or of a list card (`--mac-row-hover`), hover of a segment, the resting tone of an action chip (`--console-chip`).
- **Console Strip Active** (`#3b3a35`): Pressed tone of rows and chips (`--console-chip-hover`), user chat bubbles of the session transcript, the highlighted command menu entry.
- **Console Raise** (`#45443e`): The bezel of a push button (`--mac-bezel`) and the selected row of the source list (`--mac-row-on`); the off track of a switch; the bubble of the owner in the Discuter thread.
- **Console Raise Hover** (`#504f48`): Hover of the bezel (`--mac-bezel-hover`) and of a raised chip.
- **Console Line** (`#3a3934`): The hairline: the lower edge of the band, the line between two rows of an inset card (drawn `16px` inside the card), the track border of a segmented control, borders of cards, code blocks and notices.
- **Console Line Strong** (`#4a4943`): The control border: the edge of a field, of the composer shell and of the sheet; the open ring of an idle checklist circle.
- **Console Text** (`#f3f1ea`): Primary warm ivory ink for titles, row labels, body copy, values and figures.
- **Console Text Muted** (`#b9b6ac`): Secondary ink for lead sentences, descriptions, row meta, unselected segment labels and action chips at rest.
- **Console Text Faint** (`#a3a096`): Tertiary ink for the group heads of the source list, counts, timestamps, placeholders, table headers and the small figures of a card.
- **Signal Grey** (`#827f76`): Neutral state fill for idle and archived dots, the session dots at rest around the floating chibi, and the chibi at rest or in standby.

### Named Rules
**The State-Only Signal Rule.** Signal yellow, green, red, and grey exist exclusively to communicate live session state, primary commitment actions, and keyboard focus. Never use them as decorative accents.

**The Neutral Border Rule.** Every divider and border in the interface uses only `#3a3934` or `#4a4943`. Never apply colored, luminous, or gradient borders to any element, and never say focus with a border: focus is drawn by the ring (`--focus-ring`, below).

**The Opaque Surface Rule.** Every background, card, band, sidebar, and modal backdrop (`#161514`) is 100% opaque. Never apply `backdrop-filter` or translucent surfaces.

**The Dot and the Word Rule.** A session's state is told by its round dot (in a list, the circle of the checklist) and by its state word in the signal colour of that state. Never paint the state as a stripe, a band, a filled edge, or a tinted card: a row keeps one surface tone whatever its state.

### Themes of the console
The values above are those of the theme **Sombre**, the `:root` of `console.css`: the default, and the one the native shell paints the window with until the page says otherwise. The console has nine themes, each a block of `themes.css` under `data-theme="<id>"` on the page element: five dark (Sombre, Nuit, Ardoise, Forêt, Prune) and four light (Clair, Sépia, Glacier, Menthe). A theme changes the tones and the inks alone; every measure, radius and rule of this page stays, and the hex values quoted in the Named Rules are read through the tokens on another theme.
- **Ladders:** generated in OKLCH on the profile of Sombre. A dark theme steps from the veil of a modal up to the raised chip. A light theme has its centre as the lightest surface and what comes forward takes more shade: the field is hollow (the well darker than the ground) and the veil of a sheet is the darkest. The eight blocks other than Sombre come from `scripts/gen-themes.ts`: `ASK=css bun scripts/gen-themes.ts` prints them after checking their contrasts and ladders (`--signal-yellow-pale` is set by hand on each block).
- **Materials (`--mac-content`, `--mac-material`, `--mac-card`):** the window is built from three of them, read from the ladder of each theme as the system builds its windows. On a dark theme the content is on the ground, the window material of the band and the source list is one step lighter (the surface), and the card of a group is on the strip. On a light theme the band and the source list take the grey of the strip, the content is one step lighter (the ground), and the card is the lightest tone of all (the surface). The controls read the same ladder: the bezel of a button on the raise, a field and the track of a segmented control hollow on the well, a row answering the pointer on the strip hover and the open row on the raise.
- **Marks (`--mark-yellow`, `--mark-green`, `--mark-red`, `--mark-grey`):** equal to the signal fills on a dark theme, darkened on a light one. **The Mark Rule.** A button fill, a bar and the chibi keep the signal fills; a state dot, a checklist circle that reads as a ring, a word, a glyph, a thin stroke or the focus ring that carries a state takes the mark: on a light ground the yellow fill would not read as a line, and a dot of it would fade on a card.
- **Signals:** the four fills keep their value on every theme. `--signal-yellow-pale` is the fill of a chibi that thinks: the yellow text tone on a dark theme, lighter on a light one.
- **Reach, verified for each theme by the test of the design system:** every ink at `4.5:1` or more on the surfaces it is painted on, every mark at `3:1` or more on the cards, no two tones of a ladder alike.
- **Choice:** Réglages > Apparence: the scheme (`Auto` follows the Mac, `Clair`, `Sombre`), one theme for each appearance (`colorScheme`, `themeLight`, `themeDark`), and the chibi (`avatar`) in a gallery that reads like the galleries of the themes, with a button a clip under it and a segmented control `États` of the eight states, a button a state, which shows the chibi as it is in that state. The page is painted before its first render; the shell paints the window, the quick view of the chibi and its button with the tokens the page sends it. The chibi of the desktop keeps its own colours.

## Typography

**UI & Body Font:** `-apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif` (the system sans)
**Monospace Font:** `ui-monospace, "SFMono-Regular", Menlo, monospace`

**Character:** The system sans of the Mac at the sizes of the system, paired with the system monospace for what is typed or copied. No display face, no serif accent, no novelty fonts; hierarchy relies on five restrained steps, semibold (600) headings, regular weight labels, and tabular numerals.

### Hierarchy
- **Display** (600, 22px, 1.2 line-height, `-0.02em` tracking): the welcome heading of the Discuter view and the six digits that pair the phone. Nothing else rises to it.
- **Page Title** (600, 20px, 1.2 line-height): the title of a view in the band (Tâches, Projets, Réglages) and the name of a project after its way back. One line.
- **Title** (600, 15px, 1.2 line-height): the title of a session in the band, the title of the sheet, the band title of Discuter, and the section headings of a page (`h2`). Every heading of the console leads at `1.2`: the `20px` title of a view, the `13px` sub-headings of a page and the headings of an answer (`20px` down to `11px`) alike.
- **Body** (400, 13px, 1.45 line-height): source-list rows, list rows, bubbles, fields, buttons, lead sentences, agent answers. Prose written by an agent reads at a `1.6` line-height. The pages of the settings lead at `1.5` (a group title `19.5px`, a description `16.5px`), and no text there is left on the leading of the browser.
- **Small** (400, 11px): the group heads of the source list (600), meta lines, counts, table headers, hints, notes, timestamps and chip flags (600 where a small item is a state or an outcome).
- **Monospace** (400, 1.5 line-height on code, at the size of the text it stands in): commands, paths, tool names, file chips, identifiers as chips, fenced code blocks, and unified git diffs.

### Named Rules
**The Tabular Figures Rule.** `font-variant-numeric: tabular-nums` is applied globally on `body` so counts, elapsed figures, timestamps, costs, and durations stay aligned as live data streams in.

**The Flat Solid Heading Rule.** Every heading renders in solid ink. Never apply gradient text, italic serif accent words, Space Grotesk, emojis, or adjacent pill badges.

**Bilingual punctuation.** The interface reads in French or English. A colon after a label is spaced in French (`Branche : main`) and tight in English (`Branch: main`); the page element carries the language of the interface (`lang`), which one header rule keys on (`:lang(fr)`).

**The Whole-Word Cut Rule.** A text capped at a number of lines is cut by the interface itself: it ends on a whole word followed by one ellipsis, and the punctuation before the cut is dropped. Never let an automatic truncation double the mark it meets (`relancés....`).

**The Wrap Rule.** The wrapping of a text is set by `text-wrap-style` alone, never by the shorthand `text-wrap`, which would also put the wrapping mode back to wrap. Titles break into lines of even length (`balance`); descriptions, hints and summaries avoid a last line of one word (`pretty`). A title carried by the band keeps its single line and its ellipsis.

**The Typed Ink Rule.** What can be typed or copied stands apart in monospace: a tool or a variable in lower snake case or CONSTANT_CASE, the name of a model, a file, a command, a path, the tool a reading of the ports lacks. An identifier inside a sentence is a chip on the well tone (`code.is-code`, `6px` corners, no border); a word of the language stays in the text font, so a sentence keeps its rhythm. A path wraps after its slashes and never inside a word (`PathText`), and the projects list shortens the folder of the user to `~` while the settings state it exactly.

## Layout

The console fills the window (`100vh`, `overflow: hidden` on `body`) as one horizontal shell: the source list of `248px` at the left, the content at its right under the band. The window itself is native: a full-size content view (`NSWindowStyleMaskFullSizeContentView`) with a transparent title bar and a hidden title, an empty `NSToolbar` that gives the band its `66pt` and sets the three buttons on the line of a toolbar (their centre `26pt` from the top edge, inside the `88px` zone the page keeps clear at the left of the source list), a minimum size of `900 x 600`, and a reference frame of `1240 x 820`. The window takes the appearance the page sent (Dark Aqua or Aqua) and the ground of the theme before the first frame; the page follows the Mac, or the scheme chosen in Réglages (see Themes of the console).

**The Band Rule.** The band is the window's own toolbar, drawn by the page: a strip of `66px` (`--h-window`) of the window material over the first `66px` of the content alone, closed by a `1px` hairline (`.nod-main::before`). It carries the title of the view, at the left edge of the content of the view, and nothing else: a search field and the actions of a view stay in the bar of the view, under the band, as each page of System Settings keeps its own controls. Pressing the band moves the window, a double click zooms it; a control inside the band keeps its click (`macWindow.ts` asks the shell only when the pointer goes down outside a control and inside the height of the band).

### First Viewport (1240 x 820)
1. **Source List (`248px`, `.nod-sidebar`):** the full height of the window on the window material, closed from the content by nothing but the step of the material. Its top zone is the band of the sidebar: `66px` tall, `16px` of top inset, starting after the `88px` of the window buttons, holding the chibi (`44x42px`, the SVG of `Chibi.tsx`), the name of the assistant (`13px` semibold) over its count of routines (`11px` muted), and the fold button (`20px` chip) at the right. Below, the rows of the list (`28px` each, `.nod-nav-btn`): Discuter; the group **Travail** (Projets, Tâches with its count); the group **Suivi** (Activité et budget, Mémoire et règles); then the month's spend as a row (`Ce mois-ci` and its figure in the strong ink); at the foot, after a spacer, Réglages and the `FR | EN` segmented control. A group name is an `11px` semibold faint heading above its rows; a count is a plain figure in the ink of the list at the end of the row, never a pill (a count that asks for the owner reads in the red text tone); the selected row takes the raise and no edge.
2. **Band (66px, over the content):** the strip described by The Band Rule. Each view names itself in it: the title of a view at `20px` semibold, sticky at the top of its scroll so it stays in the band while the rest scrolls; Discuter names itself at `15px`, on the axis of its reading column, where its first line starts. A page one goes into keeps its way back in the band: the session page opens its row with the `Retour` button (transparent at rest, bezel under the pointer), then the title of the session at `15px` over its `11px` faint meta line, and its actions close the row at the right as `20px` bezel buttons; the page of a project floats its way back at the left of the band, on the edge of its content, and the name of the project follows it on the same row. With the source list folded, one bar stands over the band of every view (`.nod-collapsed-bar`) and holds the way to open the list again, right after the buttons of the window; the title of the view follows that way, and the row keeps clear of it by the width of the buttons plus the button plus the inset.
3. **Content (fluid, on the ground, `.nod-main`):** every view keeps one centred column of `880px` inset `16px` from the edges of the content; the thread of Discuter keeps its own reading column of `760px`, and so does every tab of the page of a session (the diff alone starts on the left edge of that column and takes the rest of the width). The lead sentence of a view (`13px` muted) stands under its title, on the same column. The title stands on the inner edge of the column, where its first card starts, and a view that scrolls lays the column where a view that does not (`.nod-section-scroll` keeps the room of a scrollbar that stays, on the side of the scrollbar alone, since its title is the band of the same container and follows its column); the thread of Discuter keeps that room on both its edges, so that it never stands beside the composer and the title of its band. The content is lists and grouped cards (see Components): the five views of the workspace (Discuter, Projets, Tâches, Activité et budget, Mémoire et règles), the pages of the settings, the page of a project, and the page of a session.

### Responsive Breakpoints
- **Native window:** never below `900 x 600` (`win.minSize`); there is no mobile viewport.
- **Settings container** (the settings view is its own `inline-size` container named `settings`): `879px` of view or less brings the column of the pages back above the panes, as a wrapping row without its group headings and without the room it keeps for a dot.
- **Session container** (the page of a session is its own `inline-size` container named `session`): `767px` of page or less wraps the head, its actions passing under the title, flush right; `719px` or less puts an approval on one column, its buttons under the text, and the facts of a report sheet on two columns (four tracks on two rows from `720` to `1049`, one row of seven tracks above).
- **The page of a project:** where the window is narrow, the content of the page (at most `880px`, centred) passes under the way back of the band; the way back then steps aside by the room the edge of the page lacks, computed from the width of the window (`mac.css`).

### Spacing Rhythm & Motion
All padding, gaps, and structural offsets adhere strictly to the 7-step spacing scale: `4px` (`sp-1`), `8px` (`sp-2`), `16px` (`sp-4`), `24px` (`sp-6`), `32px` (`sp-8`), `48px` (`sp-12`), and `64px` (`sp-16`); the scale has no other step (`sp-3` is not a token), and a test of the interface (`packages/ui/tests/style-tokens.test.ts`) refuses any token a style sheet reads that no sheet and no component declares. One duration and one curve govern the transitions of colour: `--speed: 150ms` on `cubic-bezier(0.2, 0, 0, 1)`, applied to `background`, `border-color`, `color`, `opacity`, and the chevron rotation; three durations and one curve of arrival govern what is carried from one place or value to another (The Motion Rule, below). No looping decorative animation exists; the stream cursor is a static block. Under `prefers-reduced-motion: reduce`, all transition and animation durations are forced to `0ms`, and every movement of the Motion Rule is cut.

**The Press Rule.** A control answers the press before it answers the click, and never the hover with movement. A standalone button (`.btn`, `.mini-btn`, `.icon-btn`, `.mic-btn`, the send buttons, `.jump-btn`, the buttons of the source list and the filter chips named at the end of `console.css`) gives two per cent for `120ms` (`--press: 0.98`, `--speed-press: 120ms`) and answers with one tone: a bezel recedes one step toward the ground while it is held (the key goes down), a chip, a row, a tab or a segment takes the step past its hover. Three answers are exempt from the tone, by design: the primary button, the danger button, Send and Stop keep their fill; a yellow toggle in use keeps the yellow of its hover; a button whose hover already sits on the top of the ladder answers by its two per cent alone. A row, a tab, a segment or a menu entry steps one tone and never moves. Space held on a focused control answers as the pointer does; Enter activates at once, without a visible press. The scale is declared under `prefers-reduced-motion: no-preference` alone: under Reduce Motion the tone answers, without movement. The rules of the press live in one block at the end of `console.css`, and the test of the design system holds that every rule that answers the pointer has a pressed state and that no rule moves on hover. On the light themes the hover of four controls (the rows of the source list, the rows of a search, the segments) already takes two steps; there they press one step past it (`themes.css`).

**The Motion Rule.** A thing that changes place or value is carried to its new place; it is not replaced there. Three durations and one curve of arrival govern it (`--motion-fast: 120ms`, `--motion: 160ms`, `--motion-slow: 200ms`, `--ease-arrive: cubic-bezier(0.16, 1, 0.3, 1)`, the same values in `motion.ts`), beside the `150ms` of colour. A segment, a page of the settings and a tab of a project carry their active fill from the old choice to the new one in `160ms`, stretched from the edge that leads, the label staying still above it; a choice its page follows only after a round trip is waited for up to `200ms`, the copy standing unseen on the active choice meanwhile. The four figures of the budget roll from the value they showed in `160ms`, on one shared clock; a hidden page shows the target at once. The marker of the chosen day in the chart of the usage is one element from the first choice on, which follows the curve in `120ms`; the day is chosen by a click alone, and the pointer passing over a day lights a faint disc by its fill alone, since nothing moves on hover. A card that asks for the reader arrives from four pixels above in `160ms` by `@starting-style`: a card of approval, a proposal, a mission to decide. A state circle announces its change once: a quarter wider at `70ms`, then back evenly, with a ring of its own colour widening to `200ms`. Nothing moves on hover, nothing follows the scroll, nothing loops; a journal line, a message and a transcript stay still. Under `prefers-reduced-motion: reduce` every one of these is cut and the state changes at once. Each movement asks `prefersReducedMotion()` before it starts, runs a loop only while it runs, can be stopped, and is told its end. The helpers live in `motion.ts` and `elementMotion.ts`, the styles in the block of the Motion Rule at the end of `console.css`. The Expert console, closed by a flag today, keeps these movements for the day it opens again.

## Elevation & Depth

Depth is tonal first: the window is built from three materials of the ladder (content, window material, card), and what comes forward takes the next step, as the system draws its windows. Shadows exist only for what floats over the page, and they never grow.

### Shadow Vocabulary
- **Shadow 1, resting card** (`box-shadow: 0 1px 2px rgba(0, 0, 0, 0.24)`): a card that sits on a surface of its own: the approval card and the mission card of a thread, the Computer Use feed.
- **Shadow 2, raised shell** (`box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3)`): what opens over a view: the popover of the task bar, the command menu, the composer of a session page, the Jump-to-latest pill.
- **Shadow 3, overlay** (`box-shadow: 0 12px 32px rgba(0, 0, 0, 0.44), 0 2px 8px rgba(0, 0, 0, 0.28)`): the sheet, select menus, and the skill picker.

On a light theme the same three shadows lighten to the warm ink of the paper (`rgba(40, 36, 24, ...)`), read from the theme block.

### Named Rules
**The Still Shadow Rule.** A shadow belongs to a surface at rest. It never grows on hover, and no control ever lifts: hover changes background, border, or text colour only.

**The Material Rule.** A card is one step of the ladder, not a bordered box: an inset list, a settings group, an idea card take the card material with no border and no shadow of their own. A border is spent only where the system spends one: on a control, on the band, on the sheet.

## Shapes

Corners are round, on the scale of the system. Four steps plus the pill, and every surface and control takes one:

- **16px** (`--radius-xl`): the sheet and the composer shell, the two biggest rounded surfaces.
- **12px** (`--radius-lg`): the card of a list, of a settings group, of an idea, of the chart, of an approval or mission card, of a select menu and of the command menu.
- **8px** (`--radius`, the default): every control: buttons, the track of a segmented control, the task bar, the servers strip of a project, notices, error blocks, tool input and output blocks, the composer of a session page.
- **6px** (`--radius-sm`): the rows and the segments inside a control (a row of the source list, a segment, an option of a menu, a field), chips, keyboard keys, inline code, and search match marks.
- **Pill** (`999px`): the round send button of the composer, the round microphone button, the Jump-to-latest pill, and the settings switch and its knob.

Borders are neutral and quiet: the hairline `#3a3934` separates (the lower edge of the band, the line between two rows of a card, drawn `16px` inside the card), the stronger `#4a4943` bounds a control (a field, the composer shell, the sheet). The circle of the checklist is `16px`; its ring is drawn inside the circle (`inset box-shadow`), never as the edge of a control. State dots outside the lists (the servers strip, the settings pages, the Journal) stay `8px` round marks.

One intentional organic silhouette family exists in the entire interface: the **chibis** (`Chibi.tsx`), the characters the owner chooses, drawn in SVG at `44x42px` by default from the numbers of the desktop (`chibiArt.ts`): the Slime by default, then the Cat, the Robot, the Ghost and the Bunny, each a drop closed by a `2pt` ink outline and wearing its own crown (ears, a case with its antenna and its screen, a hem of waves). The Slime Pousse, the Champignon, the Slime Roi, the Mécha and the Golem are five CC0 sprite packs of one painted style (`packages/ui/public/chibis/<id>`, by SpriteCanvas), recoloured at draw time by an SVG filter, so that they wear the tones of the console like the others. No raw radius remains outside the scale: the exception once recorded for the eye of the CSS blob is gone with it. On the desktop the same figures are the floating chibi, drawn in Core Graphics in a `128x128` panel (see The Chibis).

Icons (`Icons.tsx`, `NodIcons.tsx`) are minimal custom inline SVGs on a `16x16` viewBox with `1.5px` stroke width, round linecaps and linejoins, and `currentColor` inheritance, drawn at `12`, `14` or `16px`. No icon library is imported.

**The System Cursor Rule.** The arrow is the cursor of the whole page (`cursor: default` on `body` and on every control); only a link keeps the hand. The scrollers are those of the system: drawn over the content while it scrolls and gone at rest, following the setting of the owner; no custom thumb is drawn anywhere.

## Components

Calm, opaque, and always visible at rest; every interactive control answers with a flat colour shift within `150ms`, and a press adds two per cent (The Press Rule). Keyboard focus is one ring everywhere: `3px` of the mark yellow at `34%` around whatever control the keyboard reaches (`--focus-ring`, offset `0`), as the system draws it.

### Buttons
- **Shape:** rounded rectangle (`8px` radius), `1px` neutral border (`#4a4943`).
- **Bezel (`.btn`):** the push button of the system: `24px` tall (`--h-control`), `0 16px` padding, `13px` regular label, on the bezel tone (`--mac-bezel`, the raise). Hover comes forward one step (`--mac-bezel-hover`) and keeps its hairline; pressed it gives two per cent. This is the default action of a bar. A button on the line of a field shares the height of its field, `24px`, whatever class it carries (`.nod-add-row`, `.nod-edit-inline-row`, `.nod-limit-actions`, `.set-control`, `.mk-actions`); the arrows of the months (Activité et budget) are bezels of one sign, `24px` square.
- **Small (`.btn-sm`):** the same bezel at `20px` (`--h-control-sm`), `0 8px` padding, `11px` label; the actions of a session head and of a sheet.
- **Primary (`.btn-go`):** Signal Yellow fill, On-Yellow Ink, `600` weight, no border. Hover shifts to `#ffc61a`. Disabled keeps the yellow fill at `0.55` opacity so primary actions stay legible.
- **Danger (`.btn-danger`):** Signal Red Dim fill, `#f4a3a6` text, no border; hover shifts to `#4a2024`.
- **Action chip (`.mini-btn`):** the small written action (`Ouvrir`, `Fermer`, `Archiver`, `Configurer`): `20px` tall, `0 8px` padding, `11px` label, `6px` radius, one step of shade and muted ink at rest, the next step and the ivory ink under the pointer. Always visible; never hover-only. The actions of a routine (`.sched-actions`) are chips like the others.
- **Destructive (`.mini-btn.is-destructive`):** the action that destroys (delete a routine, delete a session) stands `16px` apart from its neighbours (`margin-left: 16px`) in the red text tone, as the system sets a destructive action apart. It keeps the chip tone; the red lives in the word alone.
- **Way back (`.session-back .btn`, `.nod-project-back`):** a toolbar button with no bezel at rest: its name alone, transparent on the band, the bezel appearing under the pointer. In the band of a session and of a project it carries the chevron and its word.
- **Send (`.nod-composer-send`):** the round `24px` send of the composer: a circle on Signal Yellow carrying its arrow alone, the word kept for assistive technology. While a session runs, its composer shows Stop (`32px`, Signal Red Dim, a red square glyph).
- **Focus:** the ring of the system (`--focus-ring`) on every control. No translate, scale, or shadow change on hover.

### Segmented Controls
- **Style:** the segmented control of the system: a hollow track (`--mac-track`, the well) with a `1px` hairline, `8px` radius, `2px` padding and `2px` gap; each segment `20px` tall, `0 8px` padding, `6px` radius, `500` weight, muted ink. Hover fills the strip hover and brightens the ink; the open segment comes forward without an edge (`--mac-row-on`, the raise) and keeps the ink.
- **Where:** the tabs of a session page (`.session-tabs`, a `32px` row under the band), the tabs of a project page (`.seg` as wide as their names, never as the page), the sections of a tab of a project (`.ptabs`, the smaller row, scrolling with the content and closed by no hairline, `16px` of air under it whatever the tab adds between its parts), the language of the sidebar foot (`FR | EN`), the scheme of the appearance page, and the two-value switches of the settings. A segment never moves: the active fill is carried from the old choice to the new one (The Motion Rule).

### Fields and Menus
- **Field (`.field`):** hollow, `24px` tall, `6px` radius, `0 8px` padding, on the well tone, bounded by the strong hairline; `13px` ink, faint placeholder, yellow caret; `auto` height with `8px` padding and vertical resize for a text area. Focus draws the ring of the system around the field and changes no border; the outline of the browser is replaced, never doubled. The two searches of the tabs of a project (`.report-search`, `.brs-input`) and the forms of the Marketplace are fields of the console.
- **Menu of a select (`.cselect-menu`):** an opaque sheet of the window material, `12px` radius, shadow-3, `4px` padding; its options are rows of `24px` with `6px` radius, and the row under the pointer takes the yellow (Signal Yellow fill, On-Yellow ink, its hint following at `0.72` opacity); the chosen row stays hollow and carries a tick drawn in CSS in the room every row keeps at its left. The keyboard walks the options and Enter chooses.
- **Checkbox (`.check`):** a native checkbox styled via `accent-color: #f2b705`.

### Source List (`.nod-sidebar`)
The navigation of the window, as Mail and Notes draw theirs. Rows of `28px` (`--h-row`), `6px` radius, `13px` regular ink, a `16px` icon in the muted ink at the left; hover fills `--mac-row-hover`; the open row fills `--mac-row-on` with no edge. A group name is an `11px` semibold faint heading (`8px 8px 4px` padding) above its rows. A count is a plain tabular figure at the end of the row in the faint ink (ivory on the open row, red text when it asks for the owner), never a pill. The month's spend is a row of the list too: its name in the muted ink, its figure in the strong ink, hover like a row, red text when the budget is passed. The foot carries Réglages and the `FR | EN` segmented control, closed from the list by nothing but the spacer above them.

### Lists as Inset Cards
**The Inset List Rule.** A list is one inset card (`.nod-card-list`): the card material (`--mac-card`), `12px` corners, no border, and its rows parted by a hairline that starts and ends `16px` inside the card; no box sits inside the box. A row (`.nod-item-card`) is transparent on the card, `8px 16px` padding, its text at `13px` over an `11px` muted line; a standalone card of the same grammar (an idea, a starter, a summary, the task bar) is the same material with the same corners. The settings groups are the same card: a group is its `13px` semibold heading over its rows (see Settings).

### The Checklist (signature move)
**The Checklist Rule.** A state that a list tells is a circle of `16px` (`.nod-item-head > .dot`), drawn as the checkbox of the system: open while the work waits (a hollow ring in the strong hairline), an open ring in the mark yellow while it waits for the owner, filled with Signal Yellow while it runs, filled with Signal Green and ticked (a `2px` tick in On-Yellow ink, drawn in CSS) once it is done, filled with Signal Red on a failure. The colour stays in the mark alone: the ring is drawn inside the circle, never as the edge of a control. The mark stands outside the row of the head, in a column of its own (`20px`), so a long title wraps under itself, never under the mark. The rows that wear it: the sessions of the Tâches view, the projects of the Projets view, the missions of the thread. Elsewhere the state stays on the `8px` round dot and its word.

### Cards / Containers
- **Inset list and group cards:** the card material, `12px` corners, no border, no shadow (The Material Rule).
- **Approval card (`.approval`):** the decision the agent waits for, in the thread of a session page: card material on the strip, `1px` hairline, `12px` radius, `16px` padding, shadow-1, two columns (the tool in monospace with its state, the text under it; the buttons spanning at the right, `Refuser` then `Autoriser`), buttons under the text under `719px` of page. The compact card of the Discuter thread (`.nod-action-card`) always stands its buttons under its text.
- **Idea cards (`.nod-item-card` of an idea):** the source of an idea is a caption, never a pill above a name: the caption line (`.nod-idea-meta`) reads in the muted ink, the source as one word of it separated by a middle dot.
- **Notices (`.notice`):** `8px` radius, `8px 16px` padding, `11px` text with opaque dim backgrounds and matching tinted ink (warn `#3f3208` / `#f2d27a`, ok `#16352a` / `#8fd9b6`, error `#3c1a1d` / `#f4a3a6`); on a light theme the dim tones lighten and the inks darken, read from the theme block. The connection banner spans the top of the window at `48px` minimum on the error dim with a strong hairline under it.
- **Sheet (`.modal`):** what asks for a name or a confirmation is a sheet of the window: `560px` wide, `88vh` at most, the window material, no border, `16px` corners, `24px` padding, shadow-3, its title at `15px`, centred over the opaque modal ground. Dismissible via Escape, backdrop click, close icon, or Cancel.
- **Switch (`.switch`):** a `40x24px` pill: off, the raised neutral track with the ivory `16px` knob at the left; on, Signal Yellow with the On-Yellow knob slid `16px` right. Hover steps the off track; nothing lifts, the knob slides and the track changes colour.

### The Composer (Discuter and the page of a session)
- **Composer of the thread (`.nod-composer`):** one hollow field, round as the fields of Messages: the well tone, the strong hairline, `16px` corners, `4px` padding, holding the `24px` round microphone (transparent, bezel on hover, yellow while listening), the fluid input (`24px`), and the `24px` round yellow send. Focus-within draws the ring of the system around the shell. The commands typed after a slash open the command menu: an opaque sheet (`12px` radius, shadow-2) whose entries are rows of `32px`, the command in monospace, the highlighted one on the strip active tone. The strip of the pinned skills (`.skillbar`) stands above the field: pill chips with a neutral hairline, a `20px` round close icon always visible, and the picker as an opaque bordered menu below.
- **Composer of a session page (`.composer`):** the same field as the thread, and nothing around it. The form is a bare column (`8px` gap): the strip of the pinned skills and the line of the stage stand above it, as in Discuter, then `.nod-composer` itself: the round shell, the microphone at its left, the text, the `24px` round send that becomes the round Stop on the danger tones while the agent runs. The field grows with its text up to `144px`, its buttons staying at its foot. Enter sends, Shift+Enter breaks the line. The microphone is drawn when the page is given a language of voice (the Mac gives the language of the settings): the spoken text fills the field, and a finished sentence is sent when the agent is free or when it is a command. The console of the phone draws none.

### The Thread of Discuter (`.nod-chat`)
The answer of the assistant is text, not cards: plain Markdown on the page, its time and `Copier` on one faint `24px` line under it. The order of the owner is a bubble that comes forward one step (the raise, `12px` corners with a `6px` bottom-right corner), kept clear of the left edge by `48px`, its time under it. The notes of the daemon stand centred in faint text. A card that waits for a decision is the only card of the thread: an approval, a proposal, a mission to decide (`.nod-action-card`, the card material, `12px` corners), arriving from four pixels above. The task bar of the running work (`.nod-task-bar`) is one quiet card above the composer, opening a popover (shadow-2) that lists the tasks with their circles. Markdown answers keep the grammar of the console: headings stepped from the title down, inline code on the well tone, code blocks with a header bar (language, `Copier`), tables with hairlines, no emoji anywhere (a text that may carry one is cleaned before it is drawn, `withoutEmoji*` in `packages/shared`). The transcript of a session page wears the same classes, so one rule draws both: the order of the owner is the bubble (`.nod-msg.is-user`) and a reply ends with the foot of Discuter (`.nod-msg-foot`: its time, then the copy icon alone).

### The Page of a Session (`.session-page`)
A session is a page of the window with its own row in the band: the way back, the title at `15px` (one line, ellipsis, the whole of it in its `title`), the `11px` faint meta line (`project · agent · created time · state word in its colour`, the facts cut first, the state never cut), and the actions at the right as `20px` bezel buttons (`Cancel turn` in danger when it runs, `Retry` on its error, `Close` or `Reopen`, `Archive`). Under the band, the tabs are a segmented control (Rapport first when there is a report, then Transcript, Tâches, Diff, Contexte), then the reading column of `760px`. The transcript keeps the grammar of the turns: reasoning rows, tool groups closed on hairlines with their glyphs, the recap block, failure blocks in the red dim with the error in monospace, and the deliverables above the diff. The Tâches tab reads the task boxes of the console (a `16px` state box whose fill alone carries the state); the Contexte tab is a plain two-column table of figures. An empty tab says so on one line centred in the page. The reading column and the dock of the composer stand on the axis of Discuter (the gutter of the scrollbar kept on both edges, the dock padded as the dock of Discuter). The composer stands at the foot for every session that is not archived, and it is the composer of Discuter (see above).

### The Report of a Task (Rapport tab)
When a task launched without the reader finishes, the Rapport tab shows the page the agent wrote for its order: an HTML page built for what was asked, drawn first in a frame of its own (`.report.is-page`, an `880px` column), then the data sheet when the run wrote no page: the facts of the task in a grid separated by hairlines (one row from `1050px` of page, two rows from `720` to `1049`, two columns under `720`), the duration band under it (one segment per tool call, `2px` between segments), the recap points numbered by faint figures in a `48px` margin column, then the answer as a document. The frame (`ReportDocument`) is an `iframe` with `sandbox="allow-same-origin"`, no script and no load, rebuilt from an allowlist before it gets there; the vocabulary of a page (`r-lead`, `r-kpis`, `r-todo`, `r-steps`, `r-grid`, `r-note`) keeps the state colours on a word or a figure only. Two closed annexes under hairlines (the recap, the duration band) and the signature close the page.

### The Page of a Project (`.nod-project`)
The way back floats at the left of the band on the edge of the content and the name of the project follows it on the same row (`20px`, one line, ellipsis); the lead sentence stands under the band on the column of the page (`880px`). The strip of the local servers (`.psv`) stands under the title: the card tone, the hairline, `8px` corners, saying what listens from the folder of the project and what ThinnyTT launched there, with its `Lancer` or `Arrêter` at the right and the cause of a failed reading on the same line, never behind a tooltip. The tabs are a segmented control (Journal, Rapport, Actions, Compétences et agents, Contexte), as wide as their names; the sections of a tab are the smaller segmented control, scrolling with the content and closed by no hairline (the old sticky row is gone). The Journal is plain lists under `13px` semibold heads closed on a hairline, counts as figures; the Actions tab keeps the board: four columns of cards (`À faire`, `En cours`, `En revue`, `Fait`), each card the tonal fiche of the card material with its actions always visible, and the sessions of the project that no action carries drawn after them; the delete of a session is armed by two clicks with a red confirming button. The Compétences and Contexte tabs keep their rows, their wells and their tables as the polish round drew them, now on the materials of the Mac.

### The Configuration of a Project by Its Folder (`.skfc`)
The first section of the editor of the scope, on the tab Compétences et agents of a project and on the page Projets of the settings, under its `13px` semibold head (`Configuration du projet`): two facts in the two columns of the facts of a context (`.skfc-facts`, `max-content` then the rest, `8px` between rows and `16px` between columns); under the second, the skills the folder holds as a wrapped line of names with a muted state beside the ones not linked (`à lier`) or held by something else (`nom occupé`), then the two folders as identifiers in the mono chip (`.agents/skills`, `.claude/skills`); then the action `Relire le dossier` (`btn btn-sm`, visible at rest). The first fact says where the scope comes from in plain words (`Déduit du dossier : Next.js, Prisma 7.`, `Réglé à la main.`, `Toute la base.`), naming the frameworks that choose a source and never the other tools of the folder (`Node.js`, `Vite`): the daemon hands the names, the console writes them; the second says what the folder holds. The same facts come from what the daemon answered: the console never reads a folder itself.

**The Plain-Origin Rule.** A scope the folder set and one the owner set by hand are told apart by their sentence alone: no colour, no weight and no badge marks the difference, and the facts keep the ink of a fact. **The Warned-Press Rule.** A reading of the folder asked from the console goes over a scope set by hand: when the scope is the owner's, the sentence that says so stands above the press, in the faint ink of a note, before it and never after it. **The No-Folder Rule.** A folder that is being read, that is gone or that could not be read says it in the first fact; the second is left out and the press is disabled, and no empty state is drawn. **The Outcome Rule.** After a reading asked there, what it wrote stands beside the press as one line (`2 compétences liées, 1 lien retiré.`), in the muted ink of a state, and nothing moves.

The switch that governs the links lives on one page of the settings, Compétences, under the base: on by default, its description names the two folders as identifiers.

### Settings (`.settings`): a column of pages
The settings are a view of the content, not a dialog: the column of the pages at the left (a source list on the window material, `208px`, the search at its top, four groups under faint `11px` headings), and the open page scrolling at the right, `8px` under the sentence of the view, on the line where the search of the column opens. A page of the column is a row of `28px`, `13px` regular ink, the room of its dot kept so the names line up; the open page fills one step forward (`aria-current="page"`). A page that holds a blocker wears the round `8px` state dot (red when something is missing, yellow when a macOS permission is to grant). The pane is a scroll area of its own: a centred column at most `880px` wide, and a group is an inset card (`.set-rows`, the card material, `12px` corners) under its `13px` semibold heading and its `11px` muted sentence (`58ch` at most): rows of `8px 0` padding parted by hairlines, the label at `13px` over an `11px` muted description and a faint note, the control flush right on the shared track every control of the pane shares (`320px`, `440px` with buttons, `200px` narrow, where a field row stacks its field under the text). No Save button exists.

The rules of the page: **The Apply-At-Once Rule.** A change of setting is saved the moment it is made: no Save button closes the page, the row it came from says the outcome, and a refused save is said once above the panes. **The Shared Track Rule.** Every control of a pane sits flush right on one shared track, so the eye finds the control where the last pane left it. **The Tab-Dot Rule.** A page that holds something that waits wears the round state dot of the console, and nothing else moves: the column never reorders when a dot appears. **The One-Page Rule.** A setting has one page of the settings, named with the words of T3 Code and Paseo; a view that shows the same setting again is a second door to it, never another value.

### The Quick View of the Chibi (native overlay)
The first surface of the world drawn in AppKit rather than in the web view: the panel that opens on a click on the floating chibi. It is a glance and a word, built only from the tokens of the console, and it holds what runs, the automatic tasks with the report of their last run, and the composer. What it lists is decided in its own surface brief; what follows is its visual grammar.
- **Panel:** `400px` wide, `#262522` surface, `12px` corners, `1px solid #4a4943`, the shadow of a system panel. Its height follows its content up to `640px`; beyond that the reading column scrolls. Three bands: the identity, the reading column, the composer on a `#1f1e1c` foot band (`88px`).
- **Header (`66px`):** `16px` above; a band of `24px` where the name of the assistant (`13px` semibold) shares the line with the action chips `FR`, `Tableau de bord` and `Fermer`; a `14px` line of state in faint `11px` that counts what waits and what runs; `12px` to the hairline. A reply of the assistant adds its line (`12px` muted, two lines at most) under the state line, and the header grows by it.
- **Rows:** the rows of the workspace without their time column: `12px` radius, `8px 16px` padding, inset `8px` from the edges, the `8px` round state dot centred on a `24px` first line (an open ring of Signal Yellow, `2px` wide, for a row that waits for the owner, as on the chibi; a filled dot in the colour of its state otherwise), a `14px` semibold title, a faint `11px` line of state with the state word in its colour and its time after it, and the excerpt in muted `12px` over two lines. The next run of a task sits at the right of its title in faint tabular `12px` semibold words.
- **Actions on a row:** always visible at rest. A row with somewhere to go carries its action chip (`Ouvrir`, `Rapport`: `24px`, `6px` radius, `#35342f` in muted `12px`, `#45443e` in ivory under the pointer). A permission carries `Autoriser` (primary) and `Refuser` (secondary) right-aligned on their own line: `28px` high, `6px` radius, `16px` side padding. Hover fills a row with `#35342f`, and only a row that has an action.
- **Composer:** the assistant composer shell (`56px`, `16px` radius, `#4a4943` border, shadow-2, the `40px` Send on its `12px` radius), with a labelled pill in place of the round microphone: `36px` high, pill radius, a yellow microphone glyph and its word, transparent at rest; `Arrêter` on the danger tones (`#3c1a1d`, `#f4a3a6`) while the dictation runs, `Interrompre` on the secondary tones (`#2e2d29`) while the assistant speaks.

### The Chibis (native avatar and its twin in the window)
The same characters on the desktop: a `128x128` borderless panel that never takes the focus from the app in front, with no background and no shadow, drawn in Core Graphics (`SlimeCanvasView`). What it shows is decided without drawing (`ThinnySlime.m`, `ThinnyChibi.m`), so that tests read it without a window. It is the one part of the world that leaves the window, so it wears the signals of the console and nothing else. The window draws the same figures in SVG (`Chibi.tsx`, `chibiArt.ts`), number for number: the geometry is y-up in a square of `128`, the page turns it over once (`translate(0 128) scale(1 -1)`), and a transform written last is applied first in Quartz as in SVG. The rule holds for a figure drawn in code alone: a sprite sheet is read with its origin at the top left corner, so the page draws it outside the group it turns over (a sheet drawn inside it stands upside down).
- **The registry:** fourteen chibis in one table held by `@thinnytt/shared` (`AVATARS`), read by the shell and by the page: Slime (the default), Slime Pousse, Champignon, Slime Roi, Mécha, Golem (five CC0 sprite packs of SpriteCanvas, painted and with five sheets each), Gobelin (pixel), Champignon (pixel), Œil volant (pixel), Squelette (pixel) (four monsters in pixel art by LuizMelo, CC0 too, cells of `150x150` drawn to the pixel), Cat, Robot, Ghost, Bunny (drawn in code). The owner chooses one in Réglages > Apparence, in the menu of the icon of the menu bar (`Chibi`, a line a chibi with its figure) or in the menu that opens under the pointer on the floating chibi; a plain click on it opens the quick view. The choice is the setting `avatar`: the daemon keeps it, the shell follows it and the window at once. The pack is recoloured in the tone of its mood through a table of `256` steps (`ThinnyChibiTintFor` in the shell, `tritoneTables` in the page): black goes to ink, white to ivory, the luminance of the tone to the tone itself. A pack tells standby with the sheet of its end, played once and held: the Slime Pousse melts into a puddle, the Mécha shuts down.
- **The frame of the window:** the page draws each figure in a frame of `88x84` cut from the square (`CHIBI_VIEW`: 24 to 112 across, 30 to 114 up). Every chibi stands inside it at rest, so that none overflows its place: each sheet of a pack is drawn at the largest rate at which every one of its frames stands inside the square, read on its own frames (`0.65` point a pixel for the rest of the Slime Pousse, `0.52` when it jumps, `0.32` for the Slime Roi, `0.25` for the attack of the Golem), the same rates in the shell (`PACKS` in the shared module, `ThinnyChibi.m` in the shell), and the probe of the shell measures them on the real pixels (`packfits`, `clipfits`, `framefits`). The packs in pixel art take no other rates than `1.5` and `1`: a pixel of their sheets then covers exactly three and two pixels of a Retina screen, and stays square. They are drawn without smoothing (`crisp` of the pack: `kCGInterpolationNone` in the shell while their pixels are enlarged, the cell set on whole pixels of the screen; `image-rendering: pixelated` on the page), and the probe reads that every run of one colour of their frames is a whole number of pixels of the sheet (`crispruns`). A small image, the menu, keeps the smoothing. A gesture may rise a few points above the frame, ten at the most (the ears of the Bunny in a startle): the page lets the figure pass, and the padding of its place holds it, since no container of a live chibi clips. The sheet of an act alone (the splat of an attack, the laser of the Mécha) may pass the frame on its left.
- **Animations:** a chibi drawn in code has ten gestures (`hop`, `cheer`, `shake`, `startle`, `nod`, `wiggle`, `peek`, `stretch`, `turn`, `bounce`), each a list of keys read with the curve of the console (`GESTURE_KEYS`, `ThinnyChibiGesturePose`), `0.56s` to `1.04s` long, every move between two keys at most `200ms`: the one movement of the console longer than its rule, because it is a story told in moves. A pack has the five clips of its sheets (`rest`, `hop`, `leap`, `hurt`, `sleep`), named after its own sheets in the menus (the Mécha marches, fires, overheats and shuts down), and the five gestures of the body of a chibi drawn in code (`wiggle`, `peek`, `stretch`, `turn`, `bounce`): clips without a sheet, as long as the gesture drawn in code. A clip plays from the menu `Animation` (the icon of the menu bar, the menu under the pointer on the floating chibi), from the buttons of Réglages > Apparence (the preview of the page alone: the page sends no clip to the shell), and on its own: a work that starts (`hop`), the end of the last work (`cheer`), a failure (`shake`), a decision asked of the owner (`startle`), a microphone that opens (`nod`); the pack answers with its sheets (`hop`, `leap`, `hurt`, `hop`, `rest`). Left alone (shown, the pointer elsewhere, no clip playing), a chibi plays one of its gestures every `14` to `30s`, never the same twice: at rest for all (`hop` and `leap` too for a pack), and at work or in thought, the two other moods that last, where a chibi drawn in code plays its five gestures and a pack its five gestures of the body (`AVATAR_FIDGET_MOODS`, `ThinnyChibiFidgetsIn`). A sheet takes its size from the one shown just before it, over `150ms` (`AVATAR_ZOOM_SECONDS`, `kSheetZoom`), then holds: a chibi never passes from one size to another at once. And a clip of the sheet of the state that follows it is the first run of that sheet: the state continues it when the clip ends, with no restart (a work that begins with a hop goes on walking; standby melts once). The clocks of the gestures and of the phrases never stop while the chibi is shown: a call refused (the pointer on it, a clip playing) goes on to the next one.
- **One clock in the window:** every chibi of the window that lives (`live`) blinks and stirs on one shared timer (`chibiLife.ts`), paused when the page is hidden and off under Reduce Motion; the clock of the phrases is the one that runs under Reduce Motion too, since a phrase still comes. A still chibi joins nothing, and the loop of drawing runs only while something moves, at thirty frames a second.
- **The bubble of a phrase:** ivory closed by ink, `12px` words, a tail that points at the head, gone in `150ms`. Over the head of the figure its lines are cut at `150px` and a phrase holds on two; beside it (a chibi set under the top of the window), at `86px` and three at the most, for the bubble starts `134px` from the left edge of the source list (`248px`) and keeps `8px` from its other edge: until 2026-12-26 the lines beside were cut at `150px` too, and the column cut the bubble.
- **The life of a chibi left alone:** a gesture of the body stands the sheet of a pack in a pose (`avatarSheetStand`, `ThinnyChibiSheetStand`: one reading in a square where y goes up, the body brought to its foot `[64, 36]`, scaled there, turned, then set back with its offset; the page turns the angle the other way, since it counts y downwards) while the sheet of the mood goes on playing under it. In Quartz the first transform of a concatenation is applied first, as in SVG the last written: the pose is composed from the foot up. The pixels of a pack in pixel art leave their whole number of pixels of the screen under a pose that scales it, so it is smoothed for the moment of the gesture alone (`stoodScaled`), and the probe holds that every frame of the nine packs stays inside the square under the five gestures (`fidgetfits`, `fidgetroom`). The chibi speaks too. Left alone it says a phrase every `26` to `56s` (`AVATAR_SAY_SOONEST`, `AVATAR_SAY_SPREAD`), in standby on every fourth call of its clock (`AVATAR_SAY_SLEEP_EVERY`), and a phrase answers each event (`avatarOccasionOfEvent`, `ThinnyChibiOccasionOfEvent`), two of them never nearer than `10s` (`AVATAR_SAY_EVENT_LEAST`). A phrase is short, true of its occasion alone (no figure, no name), five to eight an occasion and a language (`AVATAR_PHRASES` in the shared module, the same table in `ThinnyChibiSpeech.m`; a test of the shell reads that they agree, phrase by phrase), said in the language of the interface for `2.2s` to `5s` (`avatarSaySeconds`). The bubble is ivory closed by a line of ink of `1pt`, `12pt` of text folded at `150pt` (two lines at the most), a tail rooted across the outline of its body, which is drawn first so that nothing crosses its root. On the desktop it is a borderless panel over the chibi that takes no click, above its line of status when one is shown and under the figure where the screen has no room above (`ThinnyChibiSpeech.m`); in the window a group drawn outside the frame of the figure (`Speech` in `Chibi.tsx`), over its head, or beside it (`sayWhere="beside"`) for a chibi set under the top of the window, where nothing holds above: the brand of the source list and the brand of the closed list. A phrase of its own comes only shown, the pointer elsewhere and the quick view closed; a phrase of an event comes whatever the pointer. The bubble comes and goes in `150ms` by opacity, at once under Reduce Motion.
- **Body:** the figure of the chibi, in Bezier curves: the drop (no point further than `35pt` from its centre) and what stands on it, the ears of the Cat or of the Bunny, the case, the antenna with its ball and the screen of the Robot, the hem of waves of the Ghost. Filled with the tone of its mood and closed by a `2pt` ink outline (`#1b1d21`, round joins). Under the lower edge a flat shade band (the fill darkened `14%`, feathered over `12pt`) gives its weight; one ivory highlight pill at `0.26` alpha sits on the left shoulder, or at the upper left corner of the screen of the Robot. Nothing is glossy. A new mood crossfades the tone in `150ms` on the console curve; the face changes at once.
- **Tone and face per mood (a chibi drawn in code):** idle is Signal Grey, eyes open, a smile. Standby is the same grey with sleepy lids and its smile. Working is Signal Yellow, a flat mouth and three dots of thought. Listening is Signal Yellow with the mouth open and the ring of the microphone. Speaking is Signal Yellow with three bars for a mouth. Thinking is Yellow Text (`#f2d27a`) with three dots. `needs_approval` is Signal Yellow with raised brows and an `O` mouth. Error is Signal Red with knit brows and an arc. A mood the shell does not know rests like idle.
- **States and marks (a chibi drawn from images):** a pack has one animation for each of the eight states, the same on the page and on the desktop (`AVATAR_STATES` in the shared module, `kChibiStates` in the shell). Idle: its sheet of rest, looping. Working: its sheet of a move (the Slime Pousse, the Champignon and the Golem walk, the Slime Roi hops, the Mécha marches, the Gobelin and the Champignon (pixel) run, the Squelette walks, the Œil volant flies), looping. Thinking: its sheet of rest at half its rate, under a bubble of thought (three dots in turn, a lap of `1.4s`, two circles trailing towards the head). Speaking: its sheet of rest under a bubble with a tail and three bars that change every `0.3s`. Needs approval: its sheet of rest under a bubble with a question mark that hops `1.6pt` once every `1.4s`. Error: its sheet of pain, played again after `1.4s` (the Slime Pousse and the Champignon are hurt, the Slime Roi slams, the Mécha overheats, the monsters in pixel art take a hit), under a bubble with an exclamation mark that blinks twice a second. Standby: its sheet of end, played once, its last frame held, with three letters Z that rise and fade in a lap of `1.9s`, each on a halo of ivory. Listening: its sheet of rest, looping, with the ring of the microphone. A bubble is ivory closed by ink (`24x14pt`, a stroke of `1.5pt`), and what it holds is ink. Every move of a mark lasts `150ms` at the most (`ThinnyChibiMarkMove`), with a rest between two. Under Reduce Motion a mark is drawn at rest and a sheet on its first frame (the last of its sheet of end in standby). A chibi drawn in code says its state with its face and wears the letters Z alone.
- **Seats of the marks:** on the page a mark sits on the upper right of the head of the chibi (`mark` of its pack: `[88, 104]` in the square for the Slime Pousse). On the desktop the badge of the corner and the dots of the sessions hold that place, so a bubble sits above the head, centred at `[66, 117]`, clear of the badge and of the dots whatever their number; the letters Z keep the upper right (`ThinnyChibiMarkSeat`). A test of the shell holds that each mark stays inside the square and that the page and the shell show the same marks at the same moments.
- **Motion, each under `150ms`:** the moods that work breathe (the body `0.7pt` wider at most, then back); the eyes blink for `0.13s` every `3.5` to `6s`; the eyes turn `2pt` at most towards the pointer; the body yields under the click (`5%` wider, `7%` lower, about its base). At rest no timer runs between two blinks, nor between two idle gestures. Under Reduce Motion the breathing, the gaze, the press, the gestures and the clips are off: the chibi changes tone and face only.
- **Session dots:** the open sessions sit on an arc from `117` to `366` degrees, `52pt` from the centre of the body, ten at the most: what waits for the owner first, then what runs, what failed, the rest. A dot is a `5.5pt` circle on an ink backing `1.5pt` wider, in the colour of its state dot in the window: yellow running, red failed, green done, grey otherwise. A session that waits for the owner is an open ring (`2pt` stroke in Signal Yellow), the waiting glyph of the window, because no word sits beside it. A click opens the session; its tool tip reads `title · state word`.
- **Badge:** at the top right, a pill `22pt` high with an `11pt` semibold tabular figure over a `2pt` ring of ink. In ink (`#1b1d21`, a `1pt` `#4a4943` rim, an ivory figure) it counts the open sessions. In Signal Yellow (On-Yellow Ink) it counts the approvals that wait, which outrank the sessions. It hides at zero and writes `99+` beyond ninety nine. From one session to ten, on both widths, no dot sits under it, under another dot or at the edge: a test holds it.
- **Ring of the microphone:** while the assistant listens, and in standby when a sound is loud enough, the outline of the body is echoed `4` to `7pt` further out as the sound rises: a `1.6pt` Signal Yellow line between two ink hairlines of `0.5pt`. At its widest it stays inside the session dots, whatever their number. For a chibi drawn from images the ring is an oval around its sheet of rest (`88%` of its width, `78%` of its height), standing on the foot of the character.
- **Pointer and reader:** the hand cursor over the body, a dot or the badge; the arrow elsewhere. To a screen reader the chibi is a button labelled `name · status line of the quick view`, with the help `Opens the quick view. A double-click talks to {name}.`

### Kept Raise: Persistent Session History
Closing or archiving a session removes it from the active lists, but closed and archived sessions are never hidden from the workspace: they remain listed in the section Sessions of the page of their project with explicit `closed` or `archived` state words and an always-visible `Reopen` control, and in the finished group of that section under a count that opens the rest.

## Do's and Don'ts

These guardrails combine the built system with the owner's binding UI rules.

### Do:
- **Do** draw the console as one of the Mac's own applications: the band of `66px` under the buttons of the window, the source list of `248px` full height, the content on the ground, controls of `24px` and `20px`, type at `13`, `11`, `15`, `20` and `22px`.
- **Do** build the window from the three materials of the theme (`--mac-content`, `--mac-material`, `--mac-card`), and let a light theme turn them over as the system draws its light windows.
- **Do** close the band with a hairline, carry the title of the view in it at the left edge of the content, and keep a search field and the actions of a view in the bar of the view, under the band.
- **Do** move the window from the band (a double click zooms it) and keep the clicks of the controls that stand in it.
- **Do** draw lists and settings groups as inset cards: one card, rows parted by a hairline inset `16px` from the edges, no box inside the box.
- **Do** tell a state with the circle of the checklist in a list (`16px`: open, ring, filled, filled and ticked, red), with the `8px` round dot and its word elsewhere, and keep the colour in the mark alone.
- **Do** write counts as plain tabular figures in the ink of the row, and the month's spend as a row of the source list.
- **Do** set a destructive action `16px` apart from its neighbours, in the red text tone.
- **Do** use the bezel grammar of the system for buttons: one step forward at rest, one more under the pointer, two per cent pressed, the yellow and the red fills for the primary and the danger actions alone.
- **Do** use the segmented control of the system (a hollow track of `2px`, segments of `20px`) for the tabs of a session, the tabs and the sections of a project, the language, the scheme and the two-value settings.
- **Do** draw fields hollow with the ring of focus at a third (`--focus-ring`), menus whose row under the pointer takes the yellow, and the tick of the chosen row inside the room every row keeps for it.
- **Do** keep the arrow cursor everywhere but on a link, and the scrollbars of the system.
- **Do** use custom minimal inline SVGs (`Icons.tsx`, `16x16` viewBox, `1.5px` stroke) when an icon is needed.
- **Do** render all headings in solid flat colour.
- **Do** write headings, section labels, state words, and buttons in plain text without emojis, and clean a text that may carry one before it is drawn (`withoutEmoji*`).
- **Do** build every surface, card, band, and modal backdrop (`#161514`) with 100% opaque surfaces.
- **Do** use only the two neutral border greys (`#3a3934`, `#4a4943`) for every divider and border.
- **Do** cap every CSS transition and every scripted movement at `200ms` or less (`150ms` for colour, `120` to `200ms` on the curve of arrival) and cut all of it under `prefers-reduced-motion: reduce`.
- **Do** use simple, factual product terminology (`session`, `project`, `running`, `waiting`, `failed`, `archive`, `reopen`) in French and English.
- **Do** restrict all padding, gaps, and margins to the 7-step spacing scale (`4, 8, 16, 24, 32, 48, 64 px`).
- **Do** render all views and content immediately visible on load with no scroll-triggered reveals.
- **Do** style any future chart or data visualization to match the tonal tokens, neutral grids, and tabular typography (preferring purpose-built graphics like the duration band).
- **Do** use the system sans and system monospace with `tabular-nums`, and set what is typed or copied apart in monospace chips.
- **Do** take corners from the radius scale (`6, 8, 12, 16 px`, pills for the round controls).
- **Do** keep all action buttons visible and legible at rest (including a disabled primary action at `0.55` opacity on yellow).
- **Do** restrict hover feedback to flat background, border, or text colour changes.
- **Do** keep closed and archived sessions listed in the section Sessions of their project with explicit state words and a `Reopen` control.
- **Do** build the settings as inset groups in a column of pages, controls flush right on the shared track, every change applied at once and its outcome said in the row it came from.
- **Do** wear the round state dot on a settings page that holds a blocker, leaving the order of the pages alone.
- **Do** give the chibi one palette and one drawing wherever it is drawn (the window and the desktop), and tell a session that waits for the owner as an open ring in Signal Yellow where no word sits beside its dot.
- **Do** use simple hyphens (`-`) or clear punctuation in all code, labels, and documentation.

### Don't:
- **Don't** import `lucide-react` or paste Lucide SVGs anywhere in the codebase.
- **Don't** apply gradient text (`background-clip: text`) to any title or heading.
- **Don't** insert emojis in `h1`-`h6` headings, section headers, status labels, badges, or buttons, nor in any other text the console draws: an answer, a summary, a report, a string of the daemon, the quick view of the chibi. A state is said by a circle, a dot, a word or an icon of the console.
- **Don't** use glassmorphism (`backdrop-filter: blur()` or semi-transparent backgrounds) on cards, panels, bars, or modals.
- **Don't** use colored, glowing, or gradient borders (use neutral `#3a3934` or `#4a4943` only), and don't say focus with a border: the ring says it.
- **Don't** author transitions longer than `200ms` or looping decorative keyframe animations.
- **Don't** replace at its new place a thing that could have been carried there, and don't add movement to content that streams in (journal lines, messages, transcripts).
- **Don't** place small badges or pills (e.g., "New", "v2") above or next to titles, and don't draw a count as a pill: a count is a plain figure.
- **Don't** use hype or marketing buzzwords ("revolutionary", "powerful", "ultimate", "magic", "reinvent", "new era", or French equivalents).
- **Don't** use arbitrary off-scale spacing values outside `4, 8, 16, 24, 32, 48, 64 px`.
- **Don't** add scroll-driven fade-in animations (`IntersectionObserver`, `whileInView`, `data-animate`).
- **Don't** drop unstyled default shadcn/Recharts charts into the interface.
- **Don't** load Space Grotesk or use italic serif accent words inside titles.
- **Don't** overlay grain, noise filters, or SVG turbulence textures on any background.
- **Don't** use em dash characters (`U+2014`) anywhere in code, UI copy, or documentation.
- **Don't** draw the console as a web page: no pointer cursor over controls, no custom scrollbar thumb, no `32px` buttons, no `28px` titles, no search field or actions carried by the band.
- **Don't** hide action buttons until hover or style an action as invisible at rest.
- **Don't** lift, scale, or grow a `box-shadow` on hover (`translateY`, `scale`, and shadow growth are banned).
- **Don't** paint a state as a coloured stripe, band, filled edge, or tinted card: a row keeps one surface tone whatever its state, and the colour of a checklist lives in the mark alone.
- **Don't** put a box inside the box of an inset card, or border every card: the material step groups, the hairline parts.
- **Don't** hide closed or archived sessions from the project's section Sessions.
- **Don't** close the settings behind a Save button or a modal: they are a view of the content, and a change is saved when it is made.
- **Don't** make the source of an idea a pill above its name: it is one word of the caption line.
- **Don't** let a truncation double the punctuation before its ellipsis or end a cut inside a word.
- **Don't** paint a theme as a second design or with a raw colour: a theme is a block of tokens of `themes.css` on the one structure, and on a light theme a mark that carries a state takes `--mark-*`, never a signal fill.
