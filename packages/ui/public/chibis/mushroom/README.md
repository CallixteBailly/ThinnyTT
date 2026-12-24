# Mushroom sprite sheets

The Champignon of the desktop ("Mushroom" in English), a grumpy red-capped mushroom, drawn from the
sheets of this folder. It is one of the five sprite packs of the console, with the Slime Pousse, the
Slime Roi, the Mécha and the Golem.

- Source: the "Mushroom" pack of SpriteCanvas, free sprite sheets:
  https://spritecanvas.com/free-sprite-sheets/mushroom/
- Licence: CC0 1.0 Universal (Public Domain Dedication), see `LICENSE.txt`. The art was generated
  with AI in the SpriteCanvas workflow and cleaned by hand. Credit is welcome but not required:
  "Sprites by SpriteCanvas (spritecanvas.com)".
- The five PNG files are the sheets of the pack as published, unchanged. The JSON atlases of the pack
  are left out: the app reads a sheet as a grid, eight frames on a row, cells of 221 x 156 pixels, the
  foot of the character at 102, 143 in its cell.

| File | Frames | fps | Clip of the console | Played when |
| --- | --- | --- | --- | --- |
| `mushroom-idle.png` | 21 | 5 | `rest` (Rest) | at rest, looping, and while the chibi thinks, speaks, listens or waits for a decision; and on its own from time to time |
| `mushroom-walk.png` | 12 | 12 | `hop` (Trot) | a session starts working, a decision waits, and on its own from time to time |
| `mushroom-attack.png` | 19 | 16 | `leap` (Attack) | the last session at work ends without a failure |
| `mushroom-hurt.png` | 11 | 18 | `hurt` (Hurt) | a session fails, and again every 1.4 s while one stays in error |
| `mushroom-death.png` | 17 | 16 | `sleep` (Sleep) | the assistant goes to standby (its last frame is held) |

The sheets are painted in their own colours. The app recolours each frame as it draws it, in the tone
of its mood, so that the mushroom wears grey at rest, yellow at work and red on failure like the
others. Over the sprite, a mark drawn by the app says what it does: a bubble of thought, of speech
or of question, an exclamation mark, or three letters Z. The tables that read the sheets are in
`macos/ThinnyShell/src/ThinnyChibi.m` for the shell and in `packages/shared/src/index.ts`
(`AVATAR_SHEETS`) for the console. The bundle carries this folder once, under
`Contents/Resources/ui/chibis/mushroom`, for the two of them.
