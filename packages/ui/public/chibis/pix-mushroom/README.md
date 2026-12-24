# Mushroom pixel sheets

The "Champignon (pixel)" of the desktop ("Mushroom (pixel)" in English), a mushroom creature,
drawn from the sheets of this folder. It is one of the four pixel chibis of the console, a second
family beside the five painted packs of SpriteCanvas: the Gobelin (pixel), the Champignon, the Œil
volant (pixel) and the Squelette (pixel).

- Source: the "Monsters Creatures Fantasy" pack of LuizMelo on itch.io, at the price of one's
  choice: https://luizmelo.itch.io/monsters-creatures-fantasy
- Licence: CC0 1.0 Universal (Public Domain Dedication), see `LICENSE.txt`. The page of the pack
  says that no generative AI was used, and that credits are not required but greatly appreciated.
- The five PNG files are the sheets of the pack as published, renamed only. The app reads a sheet
  as a grid, one row of frames, cells of 150 x 150 pixels, the foot of the character at 76, 101 in
  its cell. The art is drawn to the pixel: the app draws these sheets without smoothing, at rates
  where a pixel of the sheet covers a whole number of pixels of the screen (three on a Retina
  screen at 1.5, two at 1), so that their pixels stay square.

| File | Frames | fps | Scale | Clip of the console | Played when |
| --- | --- | --- | --- | --- | --- |
| `mushroom-idle.png` | 4 | 6 | 1.5 | `rest` (Rest) | at rest, looping, and while the chibi thinks, speaks, listens or waits for a decision; and on its own from time to time |
| `mushroom-run.png` | 8 | 12 | 1.5 | `hop` (Run) | a session starts working, a decision waits, and on its own from time to time |
| `mushroom-attack.png` | 8 | 12 | 1.5 | `leap` (Attack) | the last session at work ends without a failure |
| `mushroom-takehit.png` | 4 | 12 | 1 | `hurt` (Take hit) | a session fails, and again every 1.4 s while one stays in error |
| `mushroom-death.png` | 4 | 8 | 1.5 | `sleep` (Sleep) | the assistant goes to standby (its last frame is held) |

The scale is in points a pixel of the sheet. Its sparks of attack pass the frame of the console, as
the sheet of an attack may. It is knocked down to the left when it is hit: that sheet is drawn at
1, or it would pass the frame, and it is reached through a zoom.

The sheets are drawn in their own colours. The app recolours each frame as it draws it, in the tone
of its mood, so that the mushroom wears grey at rest, yellow at work and red on failure like the
others. Over the sprite, a mark drawn by the app says what it does: a bubble of thought, of speech
or of question, an exclamation mark, or three letters Z. The tables that read the sheets are in
`macos/ThinnyShell/src/ThinnyChibi.m` for the shell and in `packages/shared/src/index.ts`
(`avatarSheets`) for the console. The bundle carries this folder once, under
`Contents/Resources/ui/chibis/pix-mushroom`, for the two of them.
