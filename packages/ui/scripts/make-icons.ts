import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

/**
 * Writes the icons of the console as PNG files, with no image library: a rounded square in the
 * ground tone of the console, the blob of the Slime in Signal Yellow, its two eyes.
 *
 *   bun run packages/ui/scripts/make-icons.ts
 *
 * The files land in packages/ui/public and go with the console when it is built: a phone reads
 * them for its home screen.
 */

const GROUND = [0x1f, 0x1e, 0x1c];
const BLOB = [0xf2, 0xb7, 0x05];
const EYES = [0x1b, 0x1d, 0x21];

/** The corner of the square, as a share of its side. */
const CORNER = 0.22;

/** Samples a side of each pixel: the edges of the shapes come out smooth. */
const SAMPLES = 4;

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function png(size: number, colorAt: (x: number, y: number) => number[]): Buffer {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let py = 0; py < size; py += 1) {
    raw[py * stride] = 0;
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SAMPLES; sy += 1) {
        for (let sx = 0; sx < SAMPLES; sx += 1) {
          const rgba = colorAt((px + (sx + 0.5) / SAMPLES) / size, (py + (sy + 0.5) / SAMPLES) / size);
          r += rgba[0]!;
          g += rgba[1]!;
          b += rgba[2]!;
          a += rgba[3]!;
        }
      }
      const count = SAMPLES * SAMPLES;
      const at = py * stride + 1 + px * 4;
      raw[at] = Math.round(r / count);
      raw[at + 1] = Math.round(g / count);
      raw[at + 2] = Math.round(b / count);
      raw[at + 3] = Math.round(a / count);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** The colour at a point of the square, x and y from 0 to 1. */
function colorAt(x: number, y: number): number[] {
  // Outside the rounded square of the ground tone: nothing.
  const dx = Math.max(Math.abs(x - 0.5) - (0.5 - CORNER), 0);
  const dy = Math.max(Math.abs(y - 0.5) - (0.5 - CORNER), 0);
  if (dx * dx + dy * dy > CORNER * CORNER) return [0, 0, 0, 0];
  // The two eyes, over the blob.
  const eye = (centre: number) => ((x - centre) / 0.038) ** 2 + ((y - 0.53) / 0.05) ** 2 <= 1;
  if (eye(0.415) || eye(0.585)) return [...EYES, 255];
  // The blob of the Slime, a little flattened.
  if (((x - 0.5) / 0.3) ** 2 + ((y - 0.58) / 0.25) ** 2 <= 1) return [...BLOB, 255];
  return [...GROUND, 255];
}

const FILES: Array<[string, number]> = [
  ["icon-512.png", 512],
  ["icon-192.png", 192],
  ["apple-touch-icon.png", 180],
];

mkdirSync(OUT, { recursive: true });
for (const [name, size] of FILES) {
  const file = join(OUT, name);
  writeFileSync(file, png(size, colorAt));
  console.log(`wrote ${file} (${size} x ${size})`);
}
