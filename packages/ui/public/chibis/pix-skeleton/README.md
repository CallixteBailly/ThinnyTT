# Skeleton pixel sheets

The "Squelette (pixel)" of the desktop ("Skeleton (pixel)" in English), a skeleton with a sword and
a shield, drawn from the sheets of this folder. It is one of the four pixel chibis of the console, a
second family beside the five painted packs of SpriteCanvas: the Gobelin (pixel), the Champignon
(pixel), the Œil volant (pixel) and the Squelette.

- Source: the "Monsters Creatures Fantasy" pack of LuizMelo on itch.io, at the price of one's
  choice: https://luizmelo.itch.io/monsters-creatures-fantasy
- Licence: CC0 1.0 Universal (Public Domain Dedication), see `LICENSE.txt`. The page of the pack
  says that no generative AI was used, and that credits are not required but greatly appreciated.
- The five PNG files are the sheets of the pack as published, renamed only. Its sheet "Shield" is
  left out: the app has no state for it. The app reads a sheet as a grid, one row of frames, cells
  of 150 x 150 pixels, the foot of the character at 84, 101 in its cell. The art is drawn to the
  pixel: the app draws these sheets without smoothing, at rates where a pixel of the sheet covers a
  whole number of pixels of the screen (three on a Retina screen at 1.5, two at 1), so that their
  pixels stay square.

| File | Frames | fps | Scale | Clip of the console | Played when |
| --- | --- | --- | --- | --- | --- |
| `skeleton-idle.png` | 4 | 6 | 1.5 | `rest` (Rest) | at rest, looping, and while the chibi thinks, speaks, listens or waits for a decision; and on its own from time to time |
| `skeleton-walk.png` | 4 | 8 | 1.5 | `hop` (Walk) | a session starts working, a decision waits, and on its own from time to time |
| `skeleton-attack.png` | 8 | 12 | 1 | `leap` (Attack) | the last session at work ends without a failure |
| `skeleton-takehit.png` | 4 | 12 | 1 | `hurt` (Take hit) | a session fails, and again every 1.4 s while one stays in error |
| `skeleton-death.png` | 4 | 8 | 1 | `sleep` (Sleep) | the assistant goes to standby (its last frame is held) |

The scale is in points a pixel of the sheet. The skeleton is the tallest of the four: at 1.5, its
raised sword reaches the top of the frame of the console. Its foot stands two pixels right of the
middle of its figure, so that the whole of it, the sword included, sits at the centre. Its slash is
long, and it is knocked down and falls wide: those three sheets are drawn at 1, or the window would
cut them. They are reached through a zoom.

The sheets are drawn in their own colours. The app recolours each frame as it draws it, in the tone
of its mood, so that the skeleton wears grey at rest, yellow at work and red on failure like the
others. Over the sprite, a mark drawn by the app says what it does: a bubble of thought, of speech
or of question, an exclamation mark, or three letters Z. The tables that read the sheets are in
`macos/ThinnyShell/src/ThinnyChibi.m` for the shell and in `packages/shared/src/index.ts`
(`avatarSheets`) for the console. The bundle carries this folder once, under
`Contents/Resources/ui/chibis/pix-skeleton`, for the two of them.
