import { describe, expect, test } from "bun:test";
import jsQR from "jsqr";
import { renderToStaticMarkup } from "react-dom/server";
import { QrCode } from "../src/components/settings/QrCode";

/** Reads the black cells of the SVG back into a bitmap, as a camera would see it. */
function bitmapOf(markup: string, size: number): { data: Uint8ClampedArray; width: number; height: number } {
  const scale = 4;
  const width = size * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const cell of markup.matchAll(/<rect x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)" height="([0-9.]+)" fill="#000000"/g)) {
    const x0 = Math.round(Number(cell[1]) * scale);
    const y0 = Math.round(Number(cell[2]) * scale);
    const x1 = Math.round((Number(cell[1]) + Number(cell[3])) * scale);
    const y1 = Math.round((Number(cell[2]) + Number(cell[4])) * scale);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const at = (y * width + x) * 4;
        data[at] = 0;
        data[at + 1] = 0;
        data[at + 2] = 0;
      }
    }
  }
  return { data, width, height: width };
}

describe("the QR code of the link of pairing", () => {
  const links = [
    "thinnytt://pair?base=http%3A%2F%2F192.168.1.10%3A47322&code=123456",
    `thinnytt://pair?base=${encodeURIComponent("https://mac-name.tail1234.ts.net:47322")}&code=000000`,
    `thinnytt://pair?base=${encodeURIComponent(`https://${"long-name.".repeat(8)}example.net:47322`)}&code=999999`,
  ];
  for (const link of links) {
    test(`a camera reads back a link of ${link.length} characters`, () => {
      const bitmap = bitmapOf(renderToStaticMarkup(<QrCode value={link} />), 168);
      const decoded = jsQR(bitmap.data, bitmap.width, bitmap.height);
      expect(decoded?.data).toBe(link);
    });
  }

  test("the code says what it is to a reader of the page", () => {
    const markup = renderToStaticMarkup(<QrCode value="thinnytt://pair?base=x&code=123456" label="QR code" />);
    expect(markup).toContain('role="img"');
    expect(markup).toContain('aria-label="QR code"');
    expect(markup).toContain('shape-rendering="crispEdges"');
  });
});
