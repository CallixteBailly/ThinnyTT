# Mech bot sprite sheets

The Mécha of the desktop ("Mech" in English), a weathered bipedal scout mech with a wrist-mounted
cannon, drawn from the sheets of this folder. It is one of the five sprite packs of the console, with
the Slime Pousse, the Champignon, the Slime Roi and the Golem.

- Source: the "Rustwalker MechBot" pack of SpriteCanvas, free sprite sheets:
  https://spritecanvas.com/free-sprite-sheets/mech-bot/
- Licence: CC0 1.0 Universal (Public Domain Dedication), see `LICENSE.txt`. The art was generated
  with AI in the SpriteCanvas workflow and cleaned by hand. Credit is welcome but not required:
  "Sprites by SpriteCanvas (spritecanvas.com)".
- The five PNG files are the sheets of the pack as published, unchanged. The JSON atlases of the pack
  are left out: the app reads a sheet as a grid, eight frames on a row, cells of 256 x 256 pixels, the
  foot of the character at 128, 224 in its cell.

| File | Frames | fps | Clip of the console | Played when |
| --- | --- | --- | --- | --- |
| `mech-bot-idle.png` | 10 | 8 | `rest` (Rest) | at rest, looping, and while the chibi thinks, speaks, listens or waits for a decision; and on its own from time to time |
| `mech-bot-march.png` | 8 | 10 | `hop` (March) | a session starts working, a decision waits, and on its own from time to time |
| `mech-bot-laser.png` | 10 | 14 | `leap` (Shot) | the last session at work ends without a failure |
| `mech-bot-overheat.png` | 8 | 12 | `hurt` (Overheat) | a session fails, and again every 1.4 s while one stays in error |
| `mech-bot-shutdown.png` | 10 | 12 | `sleep` (Shutdown) | the assistant goes to standby (its last frame is held) |

The sheets are painted in their own colours. The app recolours each frame as it draws it, in the tone
of its mood, so that the mech wears grey at rest, yellow at work and red on failure like the others.
Over the sprite, a mark drawn by the app says what it does: a bubble of thought, of speech or of
question, an exclamation mark, or three letters Z. The tables that read the sheets are in
`macos/ThinnyShell/src/ThinnyChibi.m` for the shell and in `packages/shared/src/index.ts`
(`AVATAR_SHEETS`) for the console. The bundle carries this folder once, under
`Contents/Resources/ui/chibis/mech`, for the two of them.
