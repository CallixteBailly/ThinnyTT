import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSOLE_THEMES, consoleThemeMode } from "@thinnytt/shared";
import {
  assertPublicHost,
  browserPath,
  carriedImagesRead,
  decodePng,
  drawingWithinLimits,
  filesOfIndex,
  kindOfLogo,
  logoAddress,
  logoAddressOfPage,
  logoToneOfPixels,
  logoToneOfSvg,
  pngIsWhole,
  sanitizeSvg,
  tagsBalance,
  toneOfSeen,
  tonesAsDrawn,
} from "../../../scripts/gen-openconnector-logos";
import { logoInitial, OpenConnectorLogo } from "../src/components/settings/OpenConnectorLogo";
import { OPEN_CONNECTOR_INK_LOGOS, OPEN_CONNECTOR_LOGOS, OPEN_CONNECTOR_PAPER_LOGOS } from "../src/openConnectorLogos";

const ROOT = join(import.meta.dir, "..", "..", "..");
const FOLDER = join(ROOT, "packages", "ui", "public", "openconnector-logos");
const SERVICE = /^[a-z0-9_-]{1,100}$/;
const NOTHING = { seen: 0, dark: 0, faint: 0, clear: 0, light: 0, frame: 0 };
const bytes = (encoded: string): Uint8Array => new Uint8Array(Buffer.from(encoded, "base64"));
const pixel = (image: { rgba: Uint8Array }, x: number, y: number, width: number): number[] => Array.from(image.rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));

// Drawings written by an encoder of their own (zlib and struct of Python), as the bytes a file holds.
// A drawing of 9 by 7 written interlaced, each of its rows under another of the five filters.
const INTERLACED = "iVBORw0KGgoAAAANSUhEUgAAAAkAAAAHCAYAAAGtnFf2AAAAs0lEQVR4nHXNPQrCMBjG8acfIFSIINVBShcF34CLTg4ZxEkX6eYF6iC4ufQQPUTX7rlLDuEhXh/FTR1+8BCSfwBAOmw1qlBojGalVXPQrqklERitMe9TnlqgCICbqriFVm4jjdtp504awe+FVwOB7GvHOQbqMBG+1xZrTTI36/NyHAhkU7YYNPzfMG4Ccn9U589S+4u2/s5wOVR2QJbCrx0zYwnv3J+d4Lp8ZOXI0u3jaz8B7Yw7JkxjJzoAAAAASUVORK5CYII=";
// A drawing of 3 by 2 written with samples of 16 bits.
const SIXTEEN_BITS = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACEAIAAABChi0OAAAAL0lEQVR4nGNgYBAsUHrAqCM0R4WHKUL4hKoFg3CHyg+zDJEtairmU0QfqAdYHAAArgwKtxLu274AAAAASUVORK5CYII=";
const GRAY8 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAAAAABX3VL4AAAADklEQVR42mPgsmGoOAEAAuABhzwX8g4AAAAASUVORK5CYII=";
const GREY_ALPHA = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAQAAADYv8WvAAAAEklEQVR42mPgYrBpYKj4f0IDAAudAy6AeIm6AAAAAElFTkSuQmCC";
const GREY_ALPHA16 = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABEAQAAAAOu2tCAAAAEUlEQVR42mNgZGJm4eLm4QUAALMAORqDaYAAAAAASUVORK5CYII=";
const GREY_TRNS = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAAAAABX3VL4AAAAAXRSTlM8b4mk4QAAAA5JREFUeNpj4LJhsDkBAAJoAUtIyheHAAAAAElFTkSuQmCC";
const RGB_TRNS = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAA3RSTlMBAgNQi53RAAAAD0lEQVR42mNgZGJmYWUDAAA/ABaYwWgTAAAAAElFTkSuQmCC";
const INTERLACED_1_1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAFoEvQfAAAADUlEQVR42mNgYGDQAAAALQApWTanUgAAAABJRU5ErkJggg==";
const INTERLACED_3_1 = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAFs5yQiAAAAF0lEQVR42mNgYGDQYOBjYvvPwM7I/B8ACZ0CSLwyd+YAAAAASUVORK5CYII=";
const INTERLACED_1_5 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAFCAYAAAHzg7YJAAAAIUlEQVR42mNgYGDQYGAxEfnPwCTF9Z+BkZf1PwOzOr8GACzJBAw37w7FAAAAAElFTkSuQmCC";
const INTERLACED_5_3 = "iVBORw0KGgoAAAANSUhEUgAAAAUAAAADCAYAAAEsMfVuAAAARElEQVR42gXB0RKAEBAF0IsKFdY0aabwvP//g7dzAEDRl5PIdiPsu1O6cM6m8MbxdlERv6TPuAiTVoYcWMqhTTJHrfwBiXMNJvlJA7MAAAAASUVORK5CYII=";
const ONE_BIT = "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACAQAAAAC1D1u3AAAADElEQVR42mNYwOAAAAIkAOFNFuheAAAAAElFTkSuQmCC";
// A file of 43 bytes whose head is not its first chunk, and is cut inside it.
const CUT_HEAD = "iVBORw0KGgoAAAAMdEVYdAAAAAAAAAAAAAAAAAAAAAAAAAANSUhEUgAAAA==";

describe("a logo made harmless", () => {
  const PLAIN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8H0z"/></svg>';

  test("stays as it was when it draws and nothing else", () => {
    expect(sanitizeSvg(PLAIN)).toBe(PLAIN);
    expect(tagsBalance(PLAIN)).toBe(true);
    expect(drawingWithinLimits(PLAIN)).toBe(true);
  });

  test("loses what runs, what loads from elsewhere, and the handlers of events", () => {
    const clean = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><path d="M0 0" fill="#000" onclick="alert(1)"/><a href="https://example.com/">x</a><image href="https://example.com/a.png"/></svg>',
    );
    expect(clean).not.toContain("script");
    expect(clean).not.toContain("onload");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("example.com");
    expect(clean).toContain('<path d="M0 0" fill="#000"/>');
    // An image that points elsewhere is not carried: the tag goes.
    expect(clean).not.toContain("<image");
    expect(clean).toContain("<a>x</a>");
  });

  test("takes a handler written right after the name of a tag, behind a solidus, and leaves what is written between quotes", () => {
    const clean = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><path/onmouseover="alert(1)" d="M0 0" data-x=" onload=alert(1)" fill="#000"/><use/onload="alert(1)" href="#a"/></svg>',
    );
    expect(clean).toBe('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" data-x=" onload=alert(1)" fill="#000"/><use href="#a"/></svg>');
  });

  test("keeps a gradient and what points at the drawing itself, and nothing that points out", () => {
    const clean = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"><stop stop-color="#000"/></linearGradient></defs><path fill="url(#g)" style="fill:url(#g);stroke:url(https://example.com/)"/></svg>',
    );
    expect(clean).toContain('<linearGradient id="g"><stop stop-color="#000"/></linearGradient>');
    expect(clean).toContain('fill="url(#g)"');
    expect(clean).toContain('style="fill:url(#g)"');
    expect(clean).not.toContain("example.com");
  });

  test("writes a style sheet again from what paints: no rule of the screen, no animation, no address in any shape", () => {
    const clean = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg"><style>@media (min-width:10px){path{fill:#fff}}@font-face{src:"//host/x.ttf"}@keyframes spin{to{fill:#0ff}}path{fill:#000;animation:spin 1s;background:url(//host/x.png)}path{fill:url(#g);mask-type:luminance}</style><g mask="url(#m)"><path style="mask-type:alpha;clip-rule:evenodd;fill:image-set(\'//host/a.png\' 1x);background:\\75 rl(//host/b.png)" d="M0 0"/></g></svg>',
    );
    // A rule keeps what paints in it: the rest of its declarations goes.
    expect(clean).toContain("<style>path{fill:#000}path{fill:url(#g);mask-type:luminance}</style>");
    expect(clean).toContain('<path style="mask-type:alpha;clip-rule:evenodd" d="M0 0"/>');
    expect(clean).not.toContain("host");
    expect(clean).not.toMatch(/@|animation|background|image-set/);
    // A style that says nothing left goes as an attribute.
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><path style="enable-background:new 0 0 8 8" d="M0 0"/></svg>')).toBe('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>');
  });

  test("keeps the image a vector carries, folded over lines or not, and reads an image carried by nothing else", () => {
    const clean = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,iVBORw0KGgoAAANSUhEUg////"/></svg>');
    expect(clean).toContain('href="data:image/png;base64,iVBORw0KGgoAAANSUhEUg////"');
    const folded = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><image xlink:href="data:image/png;base64,&#10;iVBORw0KGgo&#10;"/></svg>');
    expect(folded).toContain('<image xlink:href="data:image/png;base64,\niVBORw0KGgo\n"/>');
    const padded = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><use href="data:image/png;base64,iVBORw0KGgoAAANSUhEUg////" xlink:href="#a"/><image href="data:image/png;base64,&#x000A;iVBORw0KGgo&#x000A;"/></svg>');
    expect(padded).toContain('<use xlink:href="#a"/>');
    expect(padded).toContain('href="data:image/png;base64,\niVBORw0KGgo\n"');
  });

  test("keeps the two namespaces of a drawing, says the one a drawing uses without saying it, and takes the rest of a drawing software away", () => {
    const clean = sanitizeSvg(
      '<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" inkscape:version="1.0"><metadata><rdf:RDF><dc:title>Logo</dc:title></rdf:RDF></metadata><title>A title</title><sodipodi:namedview id="base"/><inkscape:grid type="xygrid"><rect id="grid"/></inkscape:grid><path id="a" d="M0 0" fill="#000"/><use xlink:href="#a"/></svg>',
    );
    expect(clean).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(clean).toContain('<use xlink:href="#a"/>');
    expect(clean).not.toMatch(/inkscape|sodipodi|metadata|rdf:|dc:|grid|<title>|DOCTYPE|<\?xml/);
    expect(tagsBalance(clean!)).toBe(true);
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><path id="a" d="M0 0"/><use xlink:href="#a"/></svg>')).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
  });

  test("takes the rules by color scheme away, written with a space or without: a logo follows the theme of the interface", () => {
    for (const rule of ["@media(prefers-color-scheme:dark){svg{color:#f5f5f5}}", "@media (prefers-color-scheme: dark) { svg { color: #f5f5f5 } }"]) {
      const clean = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg"><style>svg{color:#1a1a1a}${rule}</style><path fill="currentColor"/></svg>`);
      expect(clean).toContain("svg{color:#1a1a1a}");
      expect(clean).not.toContain("prefers-color-scheme");
      expect(clean).not.toContain("#f5f5f5");
    }
    // What an at-rule of import introduces is not read as a rule: the sheet starts over after it.
    const imported = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://example.com/a.css);path{fill:#000}</style><path/></svg>');
    expect(imported).toContain("<style></style>");
    expect(imported).not.toContain("example.com");
  });

  test("is refused when it is not a drawing, when what runs could not be taken out whole, or when what is left does not close as it opens", () => {
    expect(sanitizeSvg("<html><body></body></html>")).toBeNull();
    expect(sanitizeSvg('<?xml version="1.0"?><rss version="2.0"/>')).toBeNull();
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</svg>')).toBeNull();
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><path d="M0 0"/><script/></svg>')).not.toBeNull();
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><g><path d="M0 0"/></svg>')).toBeNull();
    expect(tagsBalance('<svg><g><path/></g></svg>')).toBe(true);
    expect(tagsBalance("<svg><g></svg>")).toBe(false);
    expect(tagsBalance("<svg><g/></svg>")).toBe(true);
  });

  test("is refused when an element stays under a prefix, when a value is written without quotes, or when an address hides in a paint", () => {
    // An element of a namespace of a drawing software that the patterns could not take whole.
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><x:foo data="a>b"/><path d="M0 0"/></svg>')).toBeNull();
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><xlink:script>alert(1)</xlink:script><path d="M0 0"/></svg>')).not.toBeNull();
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><path d=M0 fill=#000/></svg>')).toBeNull();
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><use href=//host/x.svg#a/></svg>')).toBeNull();
    expect(sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(\\2f\\2fhost/x.svg)" d="M0 0"/></svg>')).toBeNull();
  });

  test("is refused when it holds more than a logo holds: in tags, in depth, or in what it repeats", () => {
    const paths = (count: number): string => `<svg xmlns="http://www.w3.org/2000/svg">${'<path d="M0 0"/>'.repeat(count)}</svg>`;
    expect(sanitizeSvg(paths(1_999))).not.toBeNull();
    expect(sanitizeSvg(paths(2_000))).toBeNull();
    // The root counts: fifty tags held one inside another, the root being the first.
    const nested = (depth: number): string => `<svg xmlns="http://www.w3.org/2000/svg">${"<g>".repeat(depth)}<path d="M0 0"/>${"</g>".repeat(depth)}</svg>`;
    expect(sanitizeSvg(nested(49))).not.toBeNull();
    expect(sanitizeSvg(nested(50))).toBeNull();
    const uses = (count: number): string => `<svg xmlns="http://www.w3.org/2000/svg"><defs><path id="a" d="M0 0"/></defs>${'<use href="#a"/>'.repeat(count)}</svg>`;
    expect(sanitizeSvg(uses(32))).not.toBeNull();
    expect(sanitizeSvg(uses(33))).toBeNull();
  });
});

describe("what a file of a logo holds", () => {
  test("is read from its first bytes, past the declaration, the comments and the doctype of a vector", () => {
    expect(kindOfLogo(new TextEncoder().encode('\uFEFF<?xml version="1.0"?>\n<!-- made by a tool -->\n<!DOCTYPE svg>\n<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe("svg");
    expect(kindOfLogo(bytes(INTERLACED))).toBe("png");
    expect(kindOfLogo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("jpg");
    expect(kindOfLogo(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0]))).toBe("gif");
    expect(kindOfLogo(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]))).toBe("webp");
    expect(kindOfLogo(new TextEncoder().encode("<html/>"))).toBeNull();
    expect(kindOfLogo(new Uint8Array(4))).toBeNull();
  });

  test("gives the address of the logo only from the page of the service, and only on the host that keeps the logos", () => {
    const page = (canonical: string, fallback: string): string => `<html><head><link rel="canonical" href="${canonical}"></head><body data-app-icon-fallback="${fallback}"></body></html>`;
    expect(logoAddressOfPage(page("https://oomol.com/integrations/github/", "https://static.oomol.com/logo/third-party/GitHub.svg"), "github")).toBe("https://static.oomol.com/logo/third-party/GitHub.svg");
    expect(logoAddressOfPage(page("https://oomol.com/integrations/gitlab/", "https://static.oomol.com/logo/third-party/GitHub.svg"), "github")).toBeNull();
    expect(logoAddressOfPage(page("https://oomol.com/integrations/github/", "https://example.com/logo/third-party/GitHub.svg"), "github")).toBeNull();
    expect(logoAddressOfPage(page("https://oomol.com/integrations/github/", "http://static.oomol.com/logo/third-party/GitHub.svg"), "github")).toBeNull();
    expect(logoAddressOfPage(page("https://oomol.com/integrations/github/", "https://user:pass@static.oomol.com/logo/third-party/GitHub.svg"), "github")).toBeNull();
    expect(logoAddressOfPage(page("https://oomol.com/integrations/github/", "https://static.oomol.com/elsewhere/GitHub.svg"), "github")).toBeNull();
    expect(logoAddressOfPage('<html><body data-app-icon-fallback="https://static.oomol.com/logo/third-party/GitHub.svg"></body></html>', "github")).toBeNull();
  });

  test("reads the address of a logo again from what the cache holds, and refuses anything but the one host", () => {
    expect(logoAddress("https://static.oomol.com/logo/third-party/GitHub.svg")).toBe("https://static.oomol.com/logo/third-party/GitHub.svg");
    // What a cache of another machine, or of another hand, could hold.
    for (const kept of ["file:///tmp/hidden.png", "http://127.0.0.1:48931/hidden.png", "https://static.oomol.com.evil.example/logo/x.svg", "https://static.oomol.com:8443/logo/x.svg", "https://static.oomol.com/logo/../x", "//static.oomol.com/logo/x.svg", "x", ""]) {
      expect(logoAddress(kept)).toBeNull();
    }
  });

  test("names the files the index of a former run names, and nothing else", () => {
    const index = [
      "/* Generated by scripts/gen-openconnector-logos.ts: do not edit by hand. */",
      "export const OPEN_CONNECTOR_LOGOS_SOURCE = {",
      '  directory: "https://oomol.com/integrations",',
      '  notice: "icon-192.png stays",',
      "} as const;",
      "export const OPEN_CONNECTOR_LOGOS: Readonly<Record<string, string>> = {",
      '  "github": "github.svg",',
      '  "17track": "17track.png",',
      '  "sftp": "../icon-192.png",',
      "};",
      "export const OPEN_CONNECTOR_INK_LOGOS: ReadonlySet<string> = new Set([",
      '  "github",',
      "]);",
    ].join("\n");
    expect(filesOfIndex(index)).toEqual(["github.svg", "17track.png"]);
    expect(filesOfIndex("")).toEqual([]);
  });

  test("says whether the bytes hold a PNG whole, and whether every image a vector carries can be drawn", () => {
    expect(pngIsWhole(bytes(INTERLACED))).toBe(true);
    expect(pngIsWhole(bytes(ONE_BIT))).toBe(true);
    expect(pngIsWhole(bytes(CUT_HEAD))).toBe(false);
    expect(pngIsWhole(bytes(INTERLACED).slice(0, 60))).toBe(false);
    const carries = (encoded: string): boolean => carriedImagesRead(`<image href="data:image/png;base64,${encoded}"/>`);
    // A depth this script does not read itself is left to the browser: the logo is not refused for it.
    expect(carries(ONE_BIT)).toBe(true);
    expect(carries(CUT_HEAD)).toBe(false);
    expect(carriedImagesRead("<path/>")).toBe(true);
    // An image in any other shape, a vector above all, is not carried: the sanitizer leaves no address to read.
    const dropped = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,PHN2Zy8+"/><image href="data:image/gif;base64,R0lGODlhAQABAAAAACw="/></svg>');
    expect(dropped).not.toContain("data:");
    expect(dropped).not.toContain("<image");
  });

  test("refuses a host that resolves to anything but public addresses, and trusts an answer for a minute", async () => {
    const public_ = async (): Promise<{ address: string }[]> => [{ address: "93.184.216.34" }];
    await expect(assertPublicHost("one.example", async () => [{ address: "127.0.0.1" }])).rejects.toThrow("public addresses");
    await expect(assertPublicHost("two.example", async () => [{ address: "10.0.0.1" }])).rejects.toThrow("public addresses");
    await expect(assertPublicHost("three.example", async () => [{ address: "169.254.169.254" }])).rejects.toThrow("public addresses");
    await expect(assertPublicHost("four.example", async () => [])).rejects.toThrow("public addresses");
    await expect(assertPublicHost("five.example", async () => { throw new Error("no name"); })).rejects.toThrow();
    let asked = 0;
    const counting = async (): Promise<{ address: string }[]> => {
      asked += 1;
      return [{ address: "93.184.216.34" }];
    };
    await assertPublicHost("six.example", counting, () => 1_000);
    await assertPublicHost("six.example", counting, () => 30_000);
    expect(asked).toBe(1);
    await assertPublicHost("six.example", counting, () => 70_000);
    expect(asked).toBe(2);
    await expect(assertPublicHost("seven.example", public_)).resolves.toBeUndefined();
  });
});

describe("the pixels of an image", () => {
  test("are read from a drawing written interlaced, under the five filters, as from one that is not", async () => {
    const image = (await decodePng(bytes(INTERLACED)))!;
    expect([image.width, image.height]).toEqual([9, 7]);
    // One pixel of each pass, with the value it was written with: see-through where the sum of its place is a multiple of three.
    expect(pixel(image, 0, 0, 9)).toEqual([0, 0, 0, 40]);
    expect(pixel(image, 4, 0, 9)).toEqual([80, 0, 28, 255]);
    expect(pixel(image, 2, 0, 9)).toEqual([40, 0, 14, 255]);
    expect(pixel(image, 4, 2, 9)).toEqual([80, 60, 50, 40]);
    expect(pixel(image, 3, 3, 9)).toEqual([60, 90, 54, 40]);
    expect(pixel(image, 8, 6, 9)).toEqual([160, 180, 122, 255]);
  });

  test("are read from a drawing of 16 bits by the high byte of each sample", async () => {
    const image = (await decodePng(bytes(SIXTEEN_BITS)))!;
    expect([image.width, image.height]).toEqual([3, 2]);
    expect(pixel(image, 0, 0, 3)).toEqual([0, 17, 34, 255]);
    expect(pixel(image, 1, 0, 3)).toEqual([1, 18, 36, 255]);
    expect(pixel(image, 2, 1, 3)).toEqual([21, 39, 56, 255]);
  });

  test("are read from a drawing in grey, in grey and alpha, and from what the file names as transparent", async () => {
    const grey = (await decodePng(bytes(GRAY8)))!;
    expect(pixel(grey, 1, 1, 2)).toEqual([200, 200, 200, 255]);
    const alpha = (await decodePng(bytes(GREY_ALPHA)))!;
    expect(pixel(alpha, 0, 0, 2)).toEqual([10, 10, 10, 0]);
    expect(pixel(alpha, 1, 1, 2)).toEqual([200, 200, 200, 40]);
    const sixteen = (await decodePng(bytes(GREY_ALPHA16)))!;
    expect(pixel(sixteen, 0, 0, 2)).toEqual([1, 1, 1, 3]);
    expect(pixel(sixteen, 1, 0, 2)).toEqual([10, 10, 10, 12]);
    const greyTransparent = (await decodePng(bytes(GREY_TRNS)))!;
    expect(pixel(greyTransparent, 1, 0, 2)).toEqual([60, 60, 60, 0]);
    expect(pixel(greyTransparent, 0, 0, 2)).toEqual([10, 10, 10, 255]);
    const truecolor = (await decodePng(bytes(RGB_TRNS)))!;
    expect(pixel(truecolor, 0, 0, 2)).toEqual([1, 2, 3, 0]);
    expect(pixel(truecolor, 1, 0, 2)).toEqual([4, 5, 6, 255]);
  });

  test("are read from drawings of one row or one column written interlaced, and from bytes seen from inside a larger file", async () => {
    const expected = (x: number, y: number): number[] => [x * 7 + y, x + y * 13, x * 3 + y * 5, (x + y) % 3 ? 255 : 40];
    for (const [encoded, width, height] of [[INTERLACED_1_1, 1, 1], [INTERLACED_3_1, 3, 1], [INTERLACED_1_5, 1, 5], [INTERLACED_5_3, 5, 3]] as const) {
      const image = (await decodePng(bytes(encoded)))!;
      expect([image.width, image.height]).toEqual([width, height]);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) expect(pixel(image, x, y, width)).toEqual(expected(x, y));
      const inside = new Uint8Array(11 + bytes(encoded).length);
      inside.set(bytes(encoded), 11);
      expect((await decodePng(inside.subarray(11)))!.rgba).toEqual(image.rgba);
    }
  });

  test("are not read from what is not an image, from a stream that does not inflate, or from a head cut inside it", async () => {
    expect(await decodePng(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(await decodePng(bytes(INTERLACED).slice(0, 40))).toBeNull();
    // The data of the drawing, with a byte turned inside it: nothing is read, and nothing is thrown.
    const broken = bytes(INTERLACED).slice();
    broken[60] ^= 0x5a;
    expect(await decodePng(broken)).toBeNull();
    expect(await decodePng(bytes(CUT_HEAD))).toBeNull();
    expect(await decodePng(bytes(ONE_BIT))).toBeNull();
  });

  test("give the tone of an image: one tone alone, whatever its hue, or none; and never the tone of a mark on a tile of its own", () => {
    const solid = (red: number, green: number, blue: number, alpha = 255): { rgba: Uint8Array; width: number; height: number } => {
      const rgba = new Uint8Array(16 * 16 * 4);
      for (let at = 0; at < rgba.length; at += 4) rgba.set([red, green, blue, alpha], at);
      return { rgba, width: 16, height: 16 };
    };
    expect(logoToneOfPixels(solid(10, 10, 10))).toBe("ink");
    expect(logoToneOfPixels(solid(248, 248, 248))).toBe("paper");
    // A dark teal vanishes on a dark theme as surely as black, a pale yellow on a light one as surely as white.
    expect(logoToneOfPixels(solid(3, 54, 61))).toBe("ink");
    expect(logoToneOfPixels(solid(248, 255, 44))).toBe("paper");
    expect(logoToneOfPixels(solid(255, 51, 0))).toBeNull();
    expect(logoToneOfPixels(solid(0, 0, 0, 20))).toBeNull();
    const mixed = solid(10, 10, 10);
    mixed.rgba.set([255, 255, 255, 255], 0);
    mixed.rgba.set([255, 255, 255, 255], 400);
    expect(logoToneOfPixels(mixed)).toBe("ink");
    for (let at = 800; at < 800 + 40 * 4; at += 4) mixed.rgba.set([255, 255, 255, 255], at);
    expect(logoToneOfPixels(mixed)).toBeNull();

    // A tile of 20 by 20 with a mark of 2 by 2 painted on it: the tile fades with the theme, and the mark stays.
    const tiled = (ground: number[], mark: number[], marks: number) => {
      const rgba = new Uint8Array(20 * 20 * 4);
      for (let at = 0; at < rgba.length; at += 4) rgba.set([...ground, 255], at);
      for (let index = 0; index < marks; index += 1) rgba.set([...mark, 255], ((1 + Math.floor(index / 2)) * 20 + 1 + (index % 2)) * 4);
      return logoToneOfPixels({ rgba, width: 20, height: 20 });
    };
    expect(tiled([250, 250, 250], [200, 30, 30], 4)).toBeNull();
    expect(tiled([250, 250, 250], [200, 30, 30], 1)).toBe("paper");
    expect(tiled([20, 20, 20], [255, 255, 255], 4)).toBeNull();
    expect(tiled([20, 20, 20], [150, 150, 150], 4)).toBeNull();
    // Dots a shade off the ground of a dark tile are not a drawing.
    expect(tiled([20, 20, 20], [110, 110, 110], 4)).toBe("ink");
    expect(toneOfSeen(NOTHING)).toBeNull();
  });
});

describe("the tone of a vector", () => {
  const tone = (body: string): Promise<string | null> => logoToneOfSvg(sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`)!);
  const drawing = '<path d="M0 0h8v8H0z"/>';

  test("is ink when nothing names a color, and follows what fills the drawing, whatever its hue", async () => {
    expect(await tone(drawing)).toBe("ink");
    expect(await tone('<g fill="#fff"><path d="M0 0"/></g>')).toBe("paper");
    expect(await tone('<rect fill="#000"/><path fill="#fff" d="M0 0"/>')).toBeNull();
    expect(await tone('<path fill="#FF3621" d="M0 0"/>')).toBeNull();
    expect(await tone('<path fill="#03363D" d="M0 0"/>')).toBe("ink");
    expect(await tone('<path fill="#F8FF2C" d="M0 0"/>')).toBe("paper");
    expect(await tone('<g fill="none" stroke="black"><path d="M0 0"/></g>')).toBe("ink");
    expect(await tone('<line x1="0" y1="0" x2="1" y2="1"/>')).toBeNull();
  });

  test("follows what was said of an id, of a class and of a tag, and what is current", async () => {
    expect(await tone('<style>.mark{fill:#1a1a1a}</style><path class="mark" d="M0 0"/>')).toBe("ink");
    expect(await tone('<style>.mark{fill:#134b6c}</style><path class="mark" d="M0 0"/>')).toBe("ink");
    expect(await tone('<style>.mark { fill: #f8f8f8; }</style><path class="mark" d="M0 0"/>')).toBe("paper");
    expect(await tone('<style>#logo{fill:#142d6f}</style><path id="logo" d="M0 0"/>')).toBe("ink");
    expect(await tone('<style>path{fill:#fff}</style><path d="M0 0"/>')).toBe("paper");
    expect(await tone('<style>svg{color:#1a1a1a}</style><path fill="currentColor" d="M0 0"/>')).toBe("ink");
    expect(await tone('<style>svg{color:#f5f5f5}</style><path fill="currentColor" d="M0 0"/>')).toBe("paper");
    expect(await tone('<path fill="currentColor" style="fill: rgb(0, 0, 0) !important" d="M0 0"/>')).toBe("ink");
    expect(await tone('<path style="fill:rgb(100%,100%,100%)" d="M0 0"/>')).toBe("paper");
  });

  test("does not turn on a color that names the current color, as every tool writes it", async () => {
    expect(await tone('<g color="currentColor"><path fill="currentColor" d="M0 0"/></g>')).toBe("ink");
    expect(await tone('<g color=" CurrentColor " fill="currentColor"><path d="M0 0"/></g>')).toBe("ink");
    expect(await tone('<style>svg{color:currentColor;color:#f5f5f5}</style><path fill="currentColor" d="M0 0"/>')).toBe("paper");
  });

  test("follows a custom property and the stops of a gradient", async () => {
    expect(await tone('<style>svg{--mark:#202124}</style><path style="fill:var(--mark)" d="M0 0"/>')).toBe("ink");
    expect(await tone('<path style="fill:var(--nowhere)" d="M0 0"/>')).toBeNull();
    expect(await tone('<defs><linearGradient id="g"><stop stop-color="#000"/><stop stop-color="#111"/></linearGradient></defs><path fill="url(#g)" d="M0 0"/>')).toBe("ink");
    expect(await tone('<defs><linearGradient id="g"><stop stop-color="#000"/><stop stop-color="#fff"/></linearGradient></defs><path fill="url(#g)" d="M0 0"/>')).toBeNull();
    expect(await tone('<defs><linearGradient id="g"/></defs><path fill="url(#g)" d="M0 0"/>')).toBeNull();
    // A stop that says nothing of its color takes it from what holds the gradient, which is not read here.
    expect(await tone('<defs><linearGradient id="g" stop-color="#fff"><stop offset="0"/></linearGradient></defs><path fill="url(#g)" d="M0 0"/>')).toBeNull();
    expect(await tone('<path fill="url(#elsewhere)" d="M0 0"/>')).toBeNull();
  });

  test("does not count what is hidden or held in a definition, and counts a shape used again with what it says of itself", async () => {
    expect(await tone('<rect fill="#fff" display="none"/><path d="M0 0"/>')).toBe("ink");
    expect(await tone('<g style="display:none"><rect fill="#fff"/></g><path d="M0 0"/>')).toBe("ink");
    expect(await tone('<g style="display:none !important"><rect fill="#fff"/></g><path d="M0 0"/>')).toBe("ink");
    expect(await tone('<g opacity="0"><rect fill="#fff"/></g><path d="M0 0"/>')).toBe("ink");
    expect(await tone('<g opacity="0.0"><rect fill="#fff"/></g><path d="M0 0"/>')).toBe("ink");
    expect(await tone('<defs><path id="a" fill="#fff"/></defs><use href="#a" fill="#000"/>')).toBe("paper");
    expect(await tone('<defs><path id="a" fill="#FF3621"/></defs><use href="#a" fill="#000"/>')).toBeNull();
    expect(await tone('<defs><path id="a" d="M0 0"/></defs><use href="#a" fill="#000"/>')).toBe("ink");
    expect(await tone('<defs><path id="a" d="M0 0"/></defs><g fill="#fff"><use href="#a"/></g>')).toBe("paper");
    // What the shape was said by its class, by its id or in its own style outweighs what the use says of it.
    expect(await tone('<style>.mark{fill:#fff}</style><defs><path id="a" class="mark" d="M0 0"/></defs><use href="#a" fill="#000"/>')).toBe("paper");
    expect(await tone('<style>#a{fill:#fff}</style><defs><path id="a" d="M0 0"/></defs><use href="#a" fill="#000"/>')).toBe("paper");
    expect(await tone('<defs><path id="a" style="fill:#fff" d="M0 0"/></defs><use href="#a" fill="#000"/>')).toBe("paper");
    // A group used again paints with what it holds, which is not read here; a shape that is nowhere paints nothing.
    expect(await tone('<defs><g id="a"><rect fill="#fff"/></g></defs><use href="#a" fill="#000"/>')).toBeNull();
    expect(await tone('<use href="#nowhere" fill="#000"/>')).toBeNull();
    expect(await tone('<mask id="m"><rect fill="#fff"/></mask><path d="M0 0" mask="url(#m)"/>')).toBe("ink");
  });

  test("is the tone of the pixels of the image a vector carries", async () => {
    expect(await tone(`<image href="data:image/png;base64,${SIXTEEN_BITS}"/>`)).toBe("ink");
    expect(await tone(`<rect fill="#F7F1E8"/><image href="data:image/png;base64,${SIXTEEN_BITS}"/>`)).toBeNull();
  });
});

describe("the tone a browser reads from the drawing of a vector", () => {
  test.skipIf(browserPath() === null)("is read from what can be seen of the drawing, for every vector at once", async () => {
    const work = mkdtempSync(join(tmpdir(), "thinny-logos-"));
    try {
      const square = (fill: string): string => `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h8v8H0z" fill="${fill}"/></svg>`;
      const drawn = await tonesAsDrawn(
        [
          { service: "dark", svg: square("#03363D") },
          { service: "pale", svg: square("#f8ff2c") },
          { service: "tile", svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8" fill="#141414"/><rect x="3" y="3" width="2" height="2" fill="#fff"/></svg>' },
          { service: "outline", svg: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h8v8H0z" fill="#000"/><path d="M0 0h8v8H0z" fill="none" stroke="#505050" stroke-width="0.2"/></svg>' },
        ],
        work,
      );
      expect([...drawn.keys()].sort()).toEqual(["dark", "outline", "pale", "tile"]);
      expect(toneOfSeen(drawn.get("dark")!)).toBe("ink");
      expect(toneOfSeen(drawn.get("pale")!)).toBe("paper");
      expect(toneOfSeen(drawn.get("tile")!)).toBeNull();
      expect(toneOfSeen(drawn.get("outline")!)).toBe("ink");
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

describe("the logos the interface carries", () => {
  // The files of the folder: a tool of the machine may leave a hidden folder of its own beside them, which git keeps out.
  const files = readdirSync(FOLDER, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
  const entries = Object.entries(OPEN_CONNECTOR_LOGOS);
  const catalog = new Set((JSON.parse(readFileSync(join(ROOT, "packages/daemon/src/data/openconnector-catalog.json"), "utf8")) as { services: Array<[string, string]> }).services.map((row) => row[0]));
  const named = new Set(entries.map(([, file]) => file));
  const toneOf = (service: string): string | null => (OPEN_CONNECTOR_INK_LOGOS.has(service) ? "ink" : OPEN_CONNECTOR_PAPER_LOGOS.has(service) ? "paper" : null);

  test("one file by service of the catalog, each named as the index says, and no other", () => {
    expect(entries.length).toBeGreaterThan(1500);
    expect(entries.length).toBeLessThan(catalog.size);
    expect(files).toEqual([...named].sort());
    const faults: string[] = [];
    for (const [service, file] of entries) {
      if (!SERVICE.test(service) || (file !== `${service}.svg` && file !== `${service}.png`) || !catalog.has(service)) faults.push(`${service}: ${file}`);
    }
    expect(faults).toEqual([]);
  });

  test("every vector is a drawing that runs nothing and loads nothing from elsewhere, and every image is a PNG of 64 px at most", async () => {
    const faults: string[] = [];
    let vectors = 0;
    let images = 0;
    let total = 0;
    for (const file of files) {
      const path = join(FOLDER, file);
      const size = statSync(path).size;
      total += size;
      const content = new Uint8Array(readFileSync(path));
      if (file.endsWith(".svg")) {
        vectors += 1;
        const text = new TextDecoder().decode(content);
        if (
          size > 200_000 ||
          !/^<svg[\s>]/.test(text) ||
          !/<\/svg\s*>$/.test(text) ||
          !tagsBalance(text) ||
          !drawingWithinLimits(text) ||
          /<script|[\s/]on[a-z]+\s*=|javascript\s*:|vbscript\s*:|<foreignObject|<iframe|<embed|<object\b|<animate|<set\b|<metadata|@import|@media|@font-face|@keyframes|<!|<\?|expression\s*\(|light-dark\(/i.test(text) ||
          /<[A-Za-z_][\w.-]*:[\w:.-]*[\s>/]/.test(text) ||
          /https?:\/\/(?!(?:www\.w3\.org\/(?:2000\/svg|1999\/xlink))["'])/i.test(text) ||
          /url\(\s*["']?(?!#)/i.test(text) ||
          /<image\b(?![^>]*\bhref\s*=\s*["']data:image\/(?:png|jpeg|jpg|webp);base64,)[^>]*>/i.test(text)
        ) {
          faults.push(file);
        }
      } else {
        images += 1;
        const image = await decodePng(content);
        if (size > 600_000 || !image || Math.max(image.width, image.height) > 64) faults.push(file);
      }
    }
    expect(faults).toEqual([]);
    expect(vectors).toBeGreaterThan(1000);
    expect(images).toBeGreaterThan(400);
    expect(total).toBeLessThan(8_000_000);
  });

  test("names among them the logos drawn in one tone alone, each on one side only", () => {
    const services = new Set(entries.map(([service]) => service));
    expect([...OPEN_CONNECTOR_INK_LOGOS, ...OPEN_CONNECTOR_PAPER_LOGOS].filter((service) => !services.has(service))).toEqual([]);
    expect([...OPEN_CONNECTOR_INK_LOGOS].filter((service) => OPEN_CONNECTOR_PAPER_LOGOS.has(service))).toEqual([]);
    expect(OPEN_CONNECTOR_INK_LOGOS.size).toBeGreaterThan(20);
    expect(OPEN_CONNECTOR_PAPER_LOGOS.size).toBeGreaterThan(0);
    // The GitHub mark is drawn in dark alone, the 1Password mark in light alone, and the Vercel mark in both.
    expect(toneOf("github")).toBe("ink");
    expect(toneOf("zendesk")).toBe("ink");
    expect(toneOf("apollo")).toBe("paper");
    expect(toneOf("one_password")).toBe("paper");
    expect(toneOf("vercel")).toBeNull();
    // A tile with a mark painted on it is never turned.
    for (const service of ["chargebee", "coupang", "lever", "mailwizz", "hub_planner", "devto", "data247"]) expect(toneOf(service)).toBeNull();
  });

  test("names for each image the tone read from its pixels today, and for each vector a tone its colors do not contradict", async () => {
    const faults: string[] = [];
    for (const [service, file] of entries) {
      const content = new Uint8Array(readFileSync(join(FOLDER, file)));
      if (file.endsWith(".png")) {
        const read = logoToneOfPixels((await decodePng(content))!);
        if (read !== toneOf(service)) faults.push(`${service}: the index says ${toneOf(service)}, its pixels ${read}`);
      } else {
        const read = await logoToneOfSvg(new TextDecoder().decode(content));
        if (read && read !== toneOf(service)) faults.push(`${service}: the index says ${toneOf(service)}, its colors ${read}`);
      }
    }
    expect(faults).toEqual([]);
  });

  test.skipIf(browserPath() === null)("names, for a few vectors, the tone a browser reads from their drawing", async () => {
    const work = mkdtempSync(join(tmpdir(), "thinny-logos-"));
    try {
      const picked = ["github", "zendesk", "docker_hub", "apollo", "one_password", "hyperliquid", "vercel", "hub_planner", "forem", "chargebee", "mailwizz", "slack"].filter((service) => entries.some(([name, file]) => name === service && file.endsWith(".svg")));
      const drawn = await tonesAsDrawn(picked.map((service) => ({ service, svg: readFileSync(join(FOLDER, `${service}.svg`), "utf8") })), work);
      expect(picked.map((service) => toneOfSeen(drawn.get(service) ?? NOTHING))).toEqual(picked.map((service) => toneOf(service)));
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

describe("the logo of a service in a row", () => {
  const logo = (service: string, name: string): string => renderToStaticMarkup(createElement(OpenConnectorLogo, { service, name }));

  test("is the file of the service, marked with its tone for the style to invert it where it would vanish", () => {
    // React asks the page to load the file ahead, as it does for every image it draws.
    const preloaded = (file: string): string => `<link rel="preload" as="image" href="openconnector-logos/${file}"/>`;
    expect(logo("github", "GitHub")).toBe(`${preloaded("github.svg")}<img class="oc-logo is-ink" src="openconnector-logos/github.svg" alt="" width="20" height="20"/>`);
    expect(logo("one_password", "1Password")).toBe(`${preloaded("one_password.svg")}<img class="oc-logo is-paper" src="openconnector-logos/one_password.svg" alt="" width="20" height="20"/>`);
    expect(logo("vercel", "Vercel")).toBe(`${preloaded("vercel.svg")}<img class="oc-logo" src="openconnector-logos/vercel.svg" alt="" width="20" height="20"/>`);
    expect(logo("7_shifts", "7shifts")).toBe(`${preloaded("7_shifts.png")}<img class="oc-logo" src="openconnector-logos/7_shifts.png" alt="" width="20" height="20"/>`);
  });

  test("is the first letter of the name of a service the interface carries no logo for", () => {
    expect(logo("brandnew", "Brand New")).toBe('<span class="oc-logo oc-logo-initial" aria-hidden="true">B</span>');
    // A service named like a property of any object gets no file of its own, and is never read as one.
    for (const service of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      expect(logo(service, "Constructor Ltd")).not.toContain("<img");
      expect(logo(service, "Constructor Ltd")).toContain(">C</span>");
    }
    expect(logoInitial("7shifts")).toBe("7");
    expect(logoInitial("  Équipe")).toBe("É");
    expect(logoInitial("--")).toBe("?");
  });
});

describe("the first paint of the page", () => {
  test("knows the ground of the theme from its name, as the settings do, so that what depends on it waits for nothing", () => {
    const html = readFileSync(join(ROOT, "packages/ui/index.html"), "utf8");
    const light = html.match(/var light = (\[[^\]]*\]);/)?.[1];
    expect(light).toBeDefined();
    expect(JSON.parse(light!).sort()).toEqual(CONSOLE_THEMES.filter((theme) => consoleThemeMode(theme) === "light").sort());
    expect(html).toContain('setAttribute("data-theme-mode"');
  });
});
