---
version: 1
slug: "macos-thinnyshell-src-slimecanvasview-m"
primary_target: "macos/ThinnyShell/src/SlimeCanvasView.m"
related_targets: ["macos/ThinnyShell/src/ThinnySlime.m","macos/ThinnyShell/src/SlimePanelController.m","macos/ThinnyShell/src/ThinnyModels.m","packages/ui/src/slimeBlob.ts","packages/ui/src/console.css"]
---

# Surface brief: Floating Slime (macos/ThinnyShell/src/SlimeCanvasView.m)

<!-- impeccable:surface-brief 1 -->

## Scope and mode

Scope: the avatar that floats on the desktop: its body, its face, the session dots around it, the badge of its corner, the ring of the microphone, its motion, and what it answers to the pointer and to a screen reader. Drawn in Core Graphics in AppKit, in a 128 x 128 panel that takes no focus. Mode: **Polish**, a refinement of the incumbent character: the droplet body, the eyes, a face per mood, the dots and the count badge are kept. Out of scope: the quick view (its own brief) and the web console, which this pass touches only to give its Slime the same palette.

## Audience and job

The same solo macOS developer, between tasks. Job: from the corner of his eye, without opening the window, know whether the assistant is at rest, at work, listening, thinking, speaking, in standby, failed, or waiting for him; and, when something waits, which conversations are open and which one waits. Constraints: the binding UI rules and DESIGN.md; French and English; read on any desktop, light, dark or coloured; every motion at most 150 ms; Reduce Motion honoured; nothing lifts; opaque fills only; built without Xcode; at rest, no timer between two blinks.

## Direction contract: the character kept, told in the signals of the console

Refined on 2026-12-15 on the user's request quoted in FORM. The incumbent was rendered offscreen first, state by state (`.impeccable/review/slime/before-*.png`): the same green for idle and for working, orange for an approval, blue, teal and purple for the voice states; every session dot green whatever its state; the last session hidden under the count badge from two sessions on; a badge that showed the greater of the sessions and the approvals without saying which; a circular ring around a body that is not circular; a hard cut from one state to the next; no sign that a click does anything.

THESIS: the Slime is the console seen from the corner of the eye. It keeps its silhouette and its faces and takes the vocabulary of the console without adding one tone: a tone per state, each session told by the dot the window gives its state, yellow for what needs the owner, grey for rest. What it gains is legibility on any ground, not a new character.

OWN-WORLD: the console world outside the window. The droplet body in Bezier curves with a flat shade band under its edge and one ivory highlight, closed by a 2 pt ink outline: nothing glossy, nothing transparent. The tones of DESIGN.md and no other. One motion, 150 ms on the console curve: the tone crossfades, the eyes blink (0.13 s), the eyes turn 2 pt at most towards the pointer, the body yields 5 % wider and 7 % lower under the click. The moods that work breathe by under a point. The dots sit on an ink backing so that they read over a light wallpaper. The badge is a pill of ink, or of Signal Yellow when approvals wait.

STORY: nothing runs: a grey Slime smiles and blinks. A session starts: the body warms to yellow in 150 ms, the mouth flattens under three dots, a yellow dot takes the arc, the ink badge reads 1. An agent asks a permission: the brows rise, the mouth makes an O, the badge turns yellow and counts the approvals, and the dot of that session becomes an open ring: the one to click. He glances: the eyes follow his pointer a little; over the body, a dot or the badge the cursor is a hand; the tool tip of a dot names its session and its state. He presses: the body yields and comes back to the pixel. A session fails: the body turns red, the brows knit, its dot is red. He speaks: a thin ring echoes the outline of the body as the sound rises and stays inside the dots. He leaves the always-on microphone on: the Slime rests in standby, lids half closed, grey and still until a sound is loud enough.

FIRST VIEWPORT (128 x 128, bottom right of the screen by default): the body within 35 pt of the centre; up to ten dots of 11 pt on an arc at 52 pt from 117 to 366 degrees (above the left shoulder, under the body, up the right side, ending below the badge); the badge at the top right, 22 pt high and 22 or 28 wide, its figure in 11 pt semibold tabular digits. No other text. No dot under the badge, under another dot or at the edge, from one session to ten: tests hold it on the real geometry.

FORM: the incumbent refined, position 1 of three weighed (keep and refine; restyle it with a palette of its own; replace it by a flat glyph). Shaped directly, without a roll: a settled character inside a settled world. A palette of its own would give the desktop a second vocabulary to learn; a flat glyph would lose the face that tells standby from idle and an approval from work. The structured question (the palette: aligned on the console, aligned with a standby apart, or kept; and the priority of the pass) was asked once and stayed unanswered: taken on recommendation, the palette aligned on the console and the full pass, and listed below.

## Unresolved decisions

- Taken in his place, each one reversible: the palette aligned on the console. Grey at rest and in standby; yellow at work, listening and speaking; Yellow Text while thinking; yellow with an alert face for an approval; red on failure. To change a tone: `ThinnySlimeLookForMood` in ThinnySlime.m; a face: `drawFaceInContext:` in SlimeCanvasView.m.
- Taken in his place: standby shares the grey of idle and is told by sleepy lids only (it lasts for hours and asks nothing). A tone of its own is one line in `ThinnySlimeLookForMood`.
- Taken in his place: the badge counts the approvals that wait, in yellow, when there are some; else the open sessions, in ink. Before, it showed the greater of the two without saying which. `ThinnySlimeBadgeForState`.
- Taken in his place: a session that waits for the owner is an open ring in Signal Yellow, on the Slime and, since this pass, on the rows of its quick view, where no word sits beside the dot on the Slime. In the window the waiting dot stays grey beside its word and its approval card. To align the window: `.dot-waiting` in console.css.
- Taken in his place: the Slime of the window takes the same palette from one shared rule (`packages/ui/src/slimeBlob.ts`, held by a test that reads the stylesheet). Before, three private copies disagreed: green at rest in the assistant thread, grey in the Simple workspace and in the assistant band. Green is no longer a Slime fill anywhere; it stays the state of a finished session.
- Found by rendering, and fixed: the arc of the dots moved from 49 to 52 pt and ends at 366 degrees, so that no dot sits under the badge; the ring of the microphone thinned from 4 pt to 2.6 pt and its echo is capped at 7 pt, so that it stays inside the dots from zero to ten sessions (a test holds it).
- Left to him: ten dots at the most, the least urgent left out; the help of the Slime promises that a double-click talks to the assistant, as the host does today.
- Not verified with a live pointer or a live reader: the hand cursor, the tool tips and the label read by VoiceOver are checked by a probe that calls the decisions of the view (`isOverSlimeAtPoint:`, `view:stringForToolTip:point:userData:`, the accessibility label), not with a real pointer or a real screen reader.

FINISH: the finish review ran on 2026-12-15 with a stand-in reviewer (no impeccable agent type on this machine: a general-purpose subagent given the degraded finish-reviewer role file, a fresh context in place of the inline run). Verdict `disposition: ship`: persistence passes (PRODUCT.md, DESIGN.md matching every tone and number of the code, thirteen valid captures); the element matrix holds no contradicted or missing row (body, shade and highlight, tone per mood, face per mood, motion, hearing ring, session dots, badge, quick view row dot, web Slime, pointer, tool tips, clicks, reader); two adaptations, both cited: a standby that hears a sound shows the open mouth and the ring rather than the sleeping smile (the ring rule of DESIGN.md and the STORY), and a single session sits at the middle of the arc, low on the left under the body (FIRST VIEWPORT); the ceiling is reached; no material fix. Rasters: none shipped (the Slime is drawn in code); the captures are offscreen renders of that code with synthetic states.
