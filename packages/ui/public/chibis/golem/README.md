# Golem sprite sheets

The Golem of the desktop, a mossy stone golem with an amber core, drawn from the sheets of this
folder. It is one of the five sprite packs of the console, with the Slime Pousse, the Champignon, the
Slime Roi and the Mécha.

- Source: the "Golem" pack of SpriteCanvas, free sprite sheets:
  https://spritecanvas.com/free-sprite-sheets/golem/
- Licence: CC0 1.0 Universal (Public Domain Dedication), see `LICENSE.txt`. The art was generated
  with AI in the SpriteCanvas workflow and cleaned by hand. Credit is welcome but not required:
  "Sprites by SpriteCanvas (spritecanvas.com)".
- The five PNG files are the sheets of the pack as published, unchanged. The JSON atlases of the pack
  are left out: the app reads a sheet as a grid, eight frames on a row, cells of 288 x 301 pixels, the
  foot of the character at 149, 271 in its cell.

| File | Frames | fps | Clip of the console | Played when |
| --- | --- | --- | --- | --- |
| `golem-idle.png` | 21 | 5 | `rest` (Rest) | at rest, looping, and while the chibi thinks, speaks, listens or waits for a decision; and on its own from time to time |
| `golem-walk.png` | 20 | 10 | `hop` (Walk) | a session starts working, a decision waits, and on its own from time to time |
| `golem-attack.png` | 28 | 15 | `leap` (Attack) | the last session at work ends without a failure |
| `golem-hurt.png` | 8 | 15 | `hurt` (Hurt) | a session fails, and again every 1.4 s while one stays in error |
| `golem-death.png` | 24 | 15 | `sleep` (Sleep) | the assistant goes to standby (its last frame is held) |

The sheets are painted in their own colours. The app recolours each frame as it draws it, in the tone
of its mood, so that the golem wears grey at rest, yellow at work and red on failure like the others.
Over the sprite, a mark drawn by the app says what it does: a bubble of thought, of speech or of
question, an exclamation mark, or three letters Z. The tables that read the sheets are in
`macos/ThinnyShell/src/ThinnyChibi.m` for the shell and in `packages/shared/src/index.ts`
(`AVATAR_SHEETS`) for the console. The bundle carries this folder once, under
`Contents/Resources/ui/chibis/golem`, for the two of them.
