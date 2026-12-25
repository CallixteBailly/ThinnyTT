---
version: 1
slug: "packages-ui-src-components-settingspanel-tsx"
primary_target: "packages/ui/src/components/SettingsPanel.tsx"
related_targets: ["packages/ui/src/App.tsx","packages/ui/src/components/ConsoleShell.tsx","packages/ui/src/components/SimpleWorkspace.tsx","packages/ui/src/components/settings/AppearanceGroup.tsx","packages/ui/src/themes.css","packages/ui/src/theme.ts"]
---

# Surface brief: Settings (packages/ui/src/components/SettingsPanel.tsx)

<!-- impeccable:surface-brief 1 -->

## Scope and mode

Scope: the settings of the console: every preference of the assistant, the voice, the agents, the skills, the control of the Mac, the messages and the outside services. It is one view mounted in two shells: a centre view of the Expert console (`ConsoleShell`), and a section of the Simple workspace (`SimpleWorkspace`). Mode: **Operate**. The reader came to change one setting and leave.

## Audience and job

A solo macOS developer, voice-first, who glances at the screen between tasks. Job: find one setting fast, see without opening anything whether something is missing (a key, a macOS permission, an agent), change it, and be sure it took effect. Content: the real settings kept by the daemon, the real status of the key, the permissions, the connectors and the services. Constraints: the binding UI rules and DESIGN.md; French and English; the words of the interface say "tu" with the straight apostrophe; nothing lifts on hover; no Save button at the foot of a long page.

## Direction contract: Les Réglages en onglets (the tabbed settings page)

Added on 2026-12-14 on the user's request quoted in FORM. It replaces the settings modal of 2026-12-02 (a 560 px column of eleven stacked groups closed by a Save button).

THESIS: the settings are a page of the console with one tab per job, not a form in a box. Ten tabs ordered by what the reader came to change (Général, Assistant, Clés API, Voix, Agents, Compétences, Projets, Contrôle du Mac, Messages, Services externes), each pane one screen of rows, and every change applies at once. It refuses the category default of one scrolling column of grouped controls closed by a Save button, and the opaque modal that hides the session list and the assistant band.

OWN-WORLD: the console world unchanged. The tab row is the one of the session page (12 px semibold tabs, the open one on the strip tone, closed by a hairline). A group is a faint 12 px semibold heading over rows separated by hairlines, with no box. A row is a 14 px label over a 12 px muted description, its control flush right on one shared track: a switch (40 x 24 pill, neutral off, Signal Yellow on with the on-yellow knob), a 320 px field or select, a segmented control for two or three choices. The signature move: a tab that holds a blocker wears the round state dot of the console (yellow: to configure, red: missing).

STORY: the reader opens Réglages from the rail or from the sidebar; the tab row says at once where something is missing; he opens the tab, reads one screen, flips a switch or types a value, and it is saved; the assistant band and the session list stay in view.

FIRST VIEWPORT (1440 x 900, Expert): the 64 px rail, the 280 px session list, the centre header reading Réglages over one faint sentence (each change applies at once); a 40 px tab row with ten tabs on one line (Général, Assistant, Clés API, Voix, Agents, Compétences, Projets, Contrôle du Mac, Messages, Services externes), a dot on the tabs that hold a blocker; under it a centred 820 px column of group headings and rows, Général showing the rows of Apparence (since 2026-12-18), then Langue (FR | EN | Auto) and Agent par défaut (a select); the 96 px assistant band at the foot. In Simple, the sidebar stays and the main area carries the same tab row and column under the section title.

FORM: tabs, position 3 on the ordered list of seven grounded structures (category column, wide dialog, tabs, long page with an index, status board, search first, settings dispersed where they are used), the dealt lead; the roll assigned it. seed:f89e70f051e103b6. No decision page was served and no sketch was drawn: under the standing instruction of full autonomy the designer weighed the three dealt structures and locked the lead, because the Expert centre already has two columns on its left and the session page had fixed the tab-row anatomy.

Raises kept from the weighed challengers: a value's consequence is written beside it and follows it, the wake phrase and the status of the key (type specimen); an outcome lands in the row it belongs to and stays readable, and the tab order never reorders when a dot appears (gate board); every control of a pane sits in one fixed cell on the right (timetable rack); hairlines split the rows and no box sits inside a box (design annual); one pane owns the height and scrolls alone while the tab row never moves (video feed); every control snaps to one column edge across the panes (Crouwel grid).

Since 2026-12-18 the tab Général opens on the rows of Apparence, before Langue and Agent par défaut (see the contract below).

## Direction contract: Une structure, plusieurs fonds (the themes of the console)

Added on 2026-12-18 on the user's request quoted in FORM. It withdraws the "dark only" of the brief of the console: the page keeps one structure and takes nine grounds.

THESIS: a theme is a set of tokens on the same structure, never a second design. Nine themes, five dark (Sombre, Nuit, Ardoise, Forêt, Prune) and four light (Clair, Sépia, Glacier, Menthe), each a block of themes.css under `data-theme` on the page element; the scheme follows the Mac by default (Auto), and one theme is kept for each appearance. It refuses a light mode bolted on (a grey inversion of the dark palette) and a wall of named themes without a preview.

OWN-WORLD: the ladders are generated in OKLCH on the profile of the incumbent dark palette. On a light ground the window is the lightest tone and the steps go into shade, and the field is hollow. The signals keep their fills where they are fills of a control (the yellow of the go button, of Send and of the switch, the body of the Slime); the state dots, the words, the glyphs and the thin strokes that carry a state take the marks (`--mark-*`: equal to the fills on a dark theme, darkened on a light one), so every text stays at 4.5:1, every dot and mark at 3:1 on the cards, on each of the nine. Under the narrow step of the settings (639 px and under) a row whose control is a segmented control stacks it under its text, as the field rows do, since 2026-12-18. The settings show each theme by a picture of the console at the scale of a stamp, drawn with the tokens of the theme itself. The page is painted before its first render (the shell injects the appearance kept, a browser reads its storage), and the shell paints the window, the quick view of the Slime and its button with the tokens the page sends.

STORY: the reader opens Réglages > Général; the first row says Apparence with Auto | Clair | Sombre; under it two galleries, Thème en clair and Thème en sombre; he picks a card and the page, the window behind it and the quick view take the theme at once; the card in use says En usage; the arrows of the keyboard move the choice and the focus together.

FIRST VIEWPORT (1440 x 900): Général opens on the row Apparence, then Thème en clair (four 128 x 80 pictures, framed in the line of the page, the chosen one ringed in the ink, the name under each, En usage under the one in use), then Thème en sombre (five), then Langue and Agent par défaut.

FORM: user's words quoted; model of the theme picker of DeepSeek Harness (Appearance: follow the system, light or dark, in Settings > General) and of the list of themes of VS Code and GitHub Copilot (several named themes with a preview); seed: none (unavailable). A structured question on the scope (which themes, where the selector lives, a live preview on hover) got no answer: the recommended options were taken (scheme Auto by default, nine themes, the selector in the settings alone, no live preview on hover in this version).

## Unresolved decisions

- The memory of the assistant (its switch, its facts and the two commands that forget) stays in the tab Assistant, beside the richer view Mémoire et règles, which shows the same facts with their areas; the two could merge later.
- `slimeVisible` is read by the native shell and has no control anywhere; none was added.
- The field Raccourci vocal was wired to nothing (the native shell registers Option+Space by itself); it is replaced by a line that states the shortcut.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
