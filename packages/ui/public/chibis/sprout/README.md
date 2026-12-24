# Sprout slime sprite sheets

The Slime Pousse of the desktop ("Sprout Slime" in English), drawn from the sheets of this folder.
It is the first of the five sprite packs of the console, with the Champignon, the Slime Roi, the
Mécha and the Golem: one painted style, and for each an animation for each of the eight states.

- Source: the "Slime" pack of SpriteCanvas, free sprite sheets:
  https://spritecanvas.com/free-sprite-sheets/
- Licence: CC0 1.0 Universal (Public Domain Dedication), see `LICENSE.txt`. The art was generated
  with AI in the SpriteCanvas workflow and cleaned by hand. Credit is welcome but not required:
  "Sprites by SpriteCanvas (spritecanvas.com)".
- The five PNG files are the sheets of the pack as published, unchanged. The JSON atlases of the pack
  are left out: the app reads a sheet as a grid, eight frames on a row, cells of 178 x 164 pixels, the
  foot of the character at 104, 153 in its cell.

| File | Frames | fps | Clip of the console | Played when |
| --- | --- | --- | --- | --- |
| `slime-idle.png` | 35 | 8 | `rest` (Rest) | at rest, looping, and while the chibi thinks, speaks, listens or waits for a decision; and on its own from time to time |
| `slime-walk.png` | 12 | 12 | `hop` (Hop) | a session starts working, a decision waits, and on its own from time to time |
| `slime-attack.png` | 21 | 16 | `leap` (Leap) | the last session at work ends without a failure |
| `slime-hurt.png` | 8 | 16 | `hurt` (Hurt) | a session fails, and again every 1.4 s while one stays in error |
| `slime-death.png` | 21 | 14 | `sleep` (Sleep) | the assistant goes to standby (its last frame, a puddle, is held) |

## The eight states

Over its sprite the app draws a mark that says what the chibi does, and plays one sheet for each state:

| State | Sheet | Mark |
| --- | --- | --- |
| Idle | rest | none |
| Working | walk | none |
| Thinking | rest, at half its rate | a bubble of thought |
| Speaking | rest | a bubble with three bars |
| Needs approval | rest | a bubble with a question mark |
| Error | hurt, played again every 1.4 s | a bubble with an exclamation mark |
| Standby | death, its last frame held | three letters Z |
| Listening | rest | none, with the ring of the microphone |

The tables of the states are `AVATAR_STATES` in `packages/shared/src/index.ts` and `kChibiStates` in
`macos/ThinnyShell/src/ThinnyChibi.m`.

The sheets are green. The app recolours each frame as it draws it, in the tone of its mood, so that
this slime wears grey at rest, yellow at work and red on failure as the others do. The tables that
read the sheets are in `macos/ThinnyShell/src/ThinnyChibi.m` for the shell and in
`packages/shared/src/index.ts` (`AVATAR_SHEETS`) for the console. The bundle carries this folder once,
under `Contents/Resources/ui/chibis/sprout`, for the two of them.
