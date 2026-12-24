# Sprout slime sprite sheets

The second slime of the desktop ("Slime Pousse" in French, "Sprout Slime" in English), drawn from
the sheets of this folder.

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
| `slime-idle.png` | 35 | 8 | rest | at rest (the first frame), looping while the chibi works, and on its own from time to time |
| `slime-walk.png` | 12 | 12 | hop | a session starts, an approval waits, and on its own from time to time |
| `slime-attack.png` | 21 | 16 | leap | the last session at work ends without a failure |
| `slime-hurt.png` | 8 | 16 | hurt | a session fails |
| `slime-death.png` | 21 | 14 | sleep | the assistant goes to standby (the last frame, a puddle, is held) |

The sheets are green. The app recolours each frame as it draws it, in the tone of its mood, so that
this slime wears grey at rest, yellow at work and red on failure as the others do. The tables that
read the sheets are in `macos/ThinnyShell/src/ThinnyChibi.m` for the shell and in
`packages/shared/src/index.ts` (`AVATAR_SHEETS`) for the console. The bundle carries this folder once,
under `Contents/Resources/ui/chibis/sprout`, for the two of them.
