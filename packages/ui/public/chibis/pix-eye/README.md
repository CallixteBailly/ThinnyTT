# Flying eye pixel sheets

The "Œil volant (pixel)" of the desktop ("Flying eye (pixel)" in English), an eyeball with wings,
drawn from the sheets of this folder. It is one of the four pixel chibis of the console, a second
family beside the five painted packs of SpriteCanvas: the Gobelin (pixel), the Champignon (pixel),
the Œil volant and the Squelette (pixel).

- Source: the "Monsters Creatures Fantasy" pack of LuizMelo on itch.io, at the price of one's
  choice: https://luizmelo.itch.io/monsters-creatures-fantasy
- Licence: CC0 1.0 Universal (Public Domain Dedication), see `LICENSE.txt`. The page of the pack
  says that no generative AI was used, and that credits are not required but greatly appreciated.
- The four PNG files are the sheets of the pack as published, renamed only. The app reads a sheet
  as a grid, one row of frames, cells of 150 x 150 pixels, the foot of the character at 76.5, 101
  in its cell. The art is drawn to the pixel: the app draws these sheets without smoothing, at a
  rate where a pixel of the sheet covers three pixels of a Retina screen, so that their pixels stay
  square.

| File | Frames | fps | Scale | Clip of the console | Played when |
| --- | --- | --- | --- | --- | --- |
| `eye-flight.png` | 8 | 10 | 1.5 | `rest` (Rest) and `hop` (Flight) | at rest and at work, looping, and while the chibi thinks, speaks, listens or waits for a decision; and on its own from time to time |
| `eye-attack.png` | 8 | 12 | 1.5 | `leap` (Attack) | the last session at work ends without a failure |
| `eye-takehit.png` | 4 | 12 | 1.5 | `hurt` (Take hit) | a session fails, and again every 1.4 s while one stays in error |
| `eye-death.png` | 4 | 8 | 1.5 | `sleep` (Sleep) | the assistant goes to standby (its last frame is held) |

The scale is in points a pixel of the sheet. The eye has no walk: it flies at rest as at work, and
hovers eight pixels above the floor of its cell. Its four sheets are drawn at the same rate: it
never changes size.

The sheets are drawn in their own colours. The app recolours each frame as it draws it, in the tone
of its mood, so that the eye wears grey at rest, yellow at work and red on failure like the others.
Over the sprite, a mark drawn by the app says what it does: a bubble of thought, of speech or of
question, an exclamation mark, or three letters Z. The tables that read the sheets are in
`macos/ThinnyShell/src/ThinnyChibi.m` for the shell and in `packages/shared/src/index.ts`
(`avatarSheets`) for the console. The bundle carries this folder once, under
`Contents/Resources/ui/chibis/pix-eye`, for the two of them.
