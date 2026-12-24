import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The Computer Use helper is a one line of JSON command line tool, so it is compiled here with the
// same flags the app build uses and driven through its real argv. Without clang (no command line
// tools) the helper could not be built either: the suite says so and moves on.
const CUA_DIR = join(import.meta.dir, "..", "macos", "ThinnyCUA");
const MAIN_M = join(CUA_DIR, "main.m");
const HEADER_H = join(CUA_DIR, "ScreenSignature.h");

const HELPER_FLAGS = [
  "-fobjc-arc",
  "-O2",
  "-Wall",
  "-Wno-unused-parameter",
  "-mmacosx-version-min=13.0",
  "-framework",
  "Cocoa",
  "-framework",
  "ApplicationServices",
  "-framework",
  "CoreGraphics",
  "-framework",
  "Carbon",
  "-weak_framework",
  "ScreenCaptureKit",
];

// Only these two commands are ever spawned by this suite. type, click, key, scroll, move and
// screenshot act on the screen of the owner: the tripwire inside runHelper keeps them out.
const READ_ONLY_COMMANDS = ["activity", "screen-signature"] as const;

// Probe compiled from a source the suite writes itself: it includes ScreenSignature.h and builds
// its synthetic image with plain CoreGraphics, no window and no screen involved.
const PROBE_SOURCE = `// Harness probe for the read only helpers of thinny-cua: pure CoreGraphics in memory.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import "${HEADER_H}"

// The helper's translation unit itself, included with its entry point renamed so the probe can
// call the static rectangle builder of main.m without running any of its commands. The pragmas
// keep the nullability pedantry of the included file out of the build of the harness.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wnullability-completeness"
#pragma clang diagnostic ignored "-Wnullability-completeness-on-arrays"
#define main thinnyCuaUnusedMain
#import "${MAIN_M}"
#undef main
#pragma clang diagnostic pop

static void printLine(NSDictionary *payload) {
    NSError *err = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:&err];
    if (data) {
        NSString *str = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
        fprintf(stdout, "%s\\n", str.UTF8String);
    }
    fflush(stdout);
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        NSString *cmd = argc > 1 ? [NSString stringWithUTF8String:argv[1]] : @"";
        if ([cmd isEqualToString:@"grid"]) {
            size_t width = (size_t)THINNY_GRID_COLUMNS;
            size_t height = (size_t)THINNY_GRID_ROWS;
            CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
            CGContextRef ctx = CGBitmapContextCreate(NULL, width, height, 8, width * 4, space, kCGBitmapByteOrderDefault | kCGImageAlphaPremultipliedLast);
            CGColorSpaceRelease(space);
            if (!ctx) {
                printLine(@{@"ok": @NO, @"error": @"no bitmap context"});
                return 1;
            }
            // A 64 by 36 image, black on the left half and white on the right.
            CGContextSetRGBFillColor(ctx, 0, 0, 0, 1);
            CGContextFillRect(ctx, CGRectMake(0, 0, width / 2.0, height));
            CGContextSetRGBFillColor(ctx, 1, 1, 1, 1);
            CGContextFillRect(ctx, CGRectMake(width / 2.0, 0, width / 2.0, height));
            CGImageRef image = CGBitmapContextCreateImage(ctx);
            CGContextRelease(ctx);
            if (!image) {
                printLine(@{@"ok": @NO, @"error": @"no image"});
                return 1;
            }
            NSUInteger count = (NSUInteger)THINNY_GRID_COLUMNS * (NSUInteger)THINNY_GRID_ROWS;
            UInt8 *cells = (UInt8 *)malloc(count);
            BOOL ok = ThinnyGridFromImage(image, cells);
            CGImageRelease(image);
            NSInteger maxLeft = -1;
            NSInteger minRight = 256;
            for (NSInteger r = 0; r < THINNY_GRID_ROWS; r++) {
                for (NSInteger c = 0; c < THINNY_GRID_COLUMNS; c++) {
                    NSInteger v = cells[(NSUInteger)r * (NSUInteger)THINNY_GRID_COLUMNS + (NSUInteger)c];
                    if (c < THINNY_GRID_COLUMNS / 2) {
                        if (v > maxLeft) maxLeft = v;
                    } else if (v < minRight) {
                        minRight = v;
                    }
                }
            }
            free(cells);
            printLine(@{@"ok": @(ok), @"count": @(count), @"maxLeft": @(maxLeft), @"minRight": @(minRight)});
            return ok ? 0 : 1;
        }
        if ([cmd isEqualToString:@"nullgrid"]) {
            NSUInteger count = (NSUInteger)THINNY_GRID_COLUMNS * (NSUInteger)THINNY_GRID_ROWS;
            UInt8 *cells = (UInt8 *)malloc(count);
            BOOL ok = ThinnyGridFromImage(NULL, cells);
            free(cells);
            printLine(@{@"ok": @(ok)});
            return 0;
        }
        if ([cmd isEqualToString:@"pointer"]) {
            CGPoint origin = CGPointMake(100.0, 100.0);
            BOOL leftAt10 = ThinnyPointerLeft(origin, CGPointMake(110.0, 100.0), 10.0);
            BOOL leftAt11 = ThinnyPointerLeft(origin, CGPointMake(111.0, 100.0), 10.0);
            printLine(@{
                @"at10": [NSNumber numberWithBool:leftAt10],
                @"at11": [NSNumber numberWithBool:leftAt11],
            });
            return 0;
        }
        if ([cmd isEqualToString:@"bounds"]) {
            // Numbers only: the rectangle of the screens against the bounds of the main display.
            CGRect screensRect = ThinnyScreensBounds();
            CGRect mainRect = CGDisplayBounds(CGMainDisplayID());
            CGDisplayCount count = 0;
            CGGetActiveDisplayList(0, NULL, &count);
            printLine(@{
                @"count": @(count),
                @"screensWidth": @(screensRect.size.width),
                @"screensHeight": @(screensRect.size.height),
                @"mainWidth": @(mainRect.size.width),
                @"mainHeight": @(mainRect.size.height),
            });
            return 0;
        }
        if ([cmd isEqualToString:@"union"]) {
            // The pure union over synthetic rectangles: no display and no screen involved.
            CGRect pair[2] = {CGRectMake(0.0, 0.0, 100.0, 50.0), CGRectMake(200.0, 100.0, 80.0, 40.0)};
            CGRect pairUnion = ThinnyUnionOfRects(pair, 2);
            CGRect single[1] = {CGRectMake(12.0, 34.0, 56.0, 78.0)};
            CGRect singleUnion = ThinnyUnionOfRects(single, 1);
            CGRect emptyUnion = ThinnyUnionOfRects(NULL, 0);
            printLine(@{
                @"pairX": @(pairUnion.origin.x),
                @"pairY": @(pairUnion.origin.y),
                @"pairWidth": @(pairUnion.size.width),
                @"pairHeight": @(pairUnion.size.height),
                @"singleX": @(singleUnion.origin.x),
                @"singleY": @(singleUnion.origin.y),
                @"singleWidth": @(singleUnion.size.width),
                @"singleHeight": @(singleUnion.size.height),
                @"emptyIsNull": [NSNumber numberWithBool:CGRectIsNull(emptyUnion)],
            });
            return 0;
        }
        if ([cmd isEqualToString:@"colours"]) {
            // A 64 by 36 image, red on the top left quarter and blue on the rest, built with the
            // same plain CoreGraphics calls as the black and white fixture.
            size_t width = (size_t)THINNY_GRID_COLUMNS;
            size_t height = (size_t)THINNY_GRID_ROWS;
            CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
            CGContextRef ctx = CGBitmapContextCreate(NULL, width, height, 8, width * 4, space, kCGBitmapByteOrderDefault | kCGImageAlphaPremultipliedLast);
            CGColorSpaceRelease(space);
            if (!ctx) {
                printLine(@{@"ok": @NO, @"error": @"no bitmap context"});
                return 1;
            }
            CGContextSetRGBFillColor(ctx, 0, 0, 1, 1);
            CGContextFillRect(ctx, CGRectMake(0, 0, width, height));
            CGContextSetRGBFillColor(ctx, 1, 0, 0, 1);
            // The context is bottom up: its upper half is the top left quarter of the screen.
            CGContextFillRect(ctx, CGRectMake(0, height / 2.0, width / 2.0, height / 2.0));
            CGImageRef image = CGBitmapContextCreateImage(ctx);
            CGContextRelease(ctx);
            if (!image) {
                printLine(@{@"ok": @NO, @"error": @"no image"});
                return 1;
            }
            NSUInteger count = (NSUInteger)THINNY_GRID_COLUMNS * (NSUInteger)THINNY_GRID_ROWS;
            UInt8 *cells = (UInt8 *)malloc(count);
            BOOL ok = ThinnyGridFromImage(image, cells);
            CGImageRelease(image);
            if (!ok) {
                free(cells);
                printLine(@{@"ok": @NO, @"error": @"no grid"});
                return 1;
            }
            NSInteger minRed = 256;
            NSInteger maxRed = -1;
            NSInteger minBlue = 256;
            NSInteger maxBlue = -1;
            for (NSInteger r = 0; r < THINNY_GRID_ROWS; r++) {
                for (NSInteger c = 0; c < THINNY_GRID_COLUMNS; c++) {
                    NSInteger v = cells[(NSUInteger)r * (NSUInteger)THINNY_GRID_COLUMNS + (NSUInteger)c];
                    BOOL isRed = r < THINNY_GRID_ROWS / 2 && c < THINNY_GRID_COLUMNS / 2;
                    if (isRed) {
                        if (v < minRed) minRed = v;
                        if (v > maxRed) maxRed = v;
                    } else {
                        if (v < minBlue) minBlue = v;
                        if (v > maxBlue) maxBlue = v;
                    }
                }
            }
            NSInteger topLeft = cells[0];
            free(cells);
            printLine(@{
                @"minRed": @(minRed),
                @"maxRed": @(maxRed),
                @"minBlue": @(minBlue),
                @"maxBlue": @(maxBlue),
                @"topLeft": @(topLeft),
            });
            return 0;
        }
        printLine(@{@"ok": @NO, @"error": @"Unknown command"});
        return 1;
    }
}
`;

const compiled = spawnSync("clang", ["--version"], { encoding: "utf8" });
const available = compiled.error === undefined && compiled.status === 0;

const suite = available ? describe : describe.skip;

suite("native cua helper", () => {
  let binary: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-cua-"));
    const out = join(workDir, "cua-main");
    const build = spawnSync("clang", [...HELPER_FLAGS, "-o", out, MAIN_M], { encoding: "utf8" });
    if (build.status !== 0) {
      throw new Error(`clang failed:\n${build.stderr}`);
    }
    binary = out;
  });

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  const runHelper = (cmd: (typeof READ_ONLY_COMMANDS)[number]) => {
    if (!binary) throw new Error("helper not compiled");
    expect(READ_ONLY_COMMANDS).toContain(cmd);
    return spawnSync(binary, [cmd], {
      encoding: "utf8",
      env: { HOME: workDir, CFFIXED_USER_HOME: workDir },
    });
  };

  test("activity answers the pointer and the four timers without asking any permission", () => {
    const res = runHelper("activity");
    expect(res.status).toBe(0);
    const json = JSON.parse(res.stdout) as {
      ok: boolean;
      pointer?: { x: number; y: number };
      sinceKeyDown?: number;
      sinceLeftMouseDown?: number;
      sinceRightMouseDown?: number;
      sinceScrollWheel?: number;
    };
    expect(json.ok).toBe(true);
    expect(Number.isFinite(json.pointer?.x)).toBe(true);
    expect(Number.isFinite(json.pointer?.y)).toBe(true);
    for (const key of ["sinceKeyDown", "sinceLeftMouseDown", "sinceRightMouseDown", "sinceScrollWheel"] as const) {
      expect(Number.isFinite(json[key])).toBe(true);
    }
  });

  test("screen-signature answers a 64 by 36 grid held in memory, or one clean refusal", () => {
    const res = runHelper("screen-signature");
    const json = JSON.parse(res.stdout) as {
      ok: boolean;
      columns?: number;
      rows?: number;
      cells?: string;
      error?: string;
    };
    if (json.ok) {
      expect(res.status).toBe(0);
      expect(json.columns).toBe(64);
      expect(json.rows).toBe(36);
      const cells = Buffer.from(json.cells ?? "", "base64");
      expect(cells.length).toBe(64 * 36);
      for (const byte of cells) {
        expect(byte).toBeLessThanOrEqual(255);
      }
    } else {
      // The shell that runs the suite may lack Screen Recording: the refusal stays one JSON line.
      expect(res.status).toBe(1);
      expect(typeof json.error).toBe("string");
      expect((json.error ?? "").length).toBeGreaterThan(0);
    }
  });
});

suite("native screen signature header", () => {
  let probe: string | null = null;
  let workDir = "";

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "thinny-cua-header-"));
    const src = join(workDir, "signature-probe.m");
    writeFileSync(src, PROBE_SOURCE);
    const out = join(workDir, "signature-probe");
    const build = spawnSync(
      "clang",
      [...HELPER_FLAGS, "-framework", "CoreGraphics", "-o", out, src],
      { encoding: "utf8" },
    );
    if (build.status !== 0) {
      throw new Error(`clang probe failed:\n${build.stderr}`);
    }
    probe = out;
  });

  afterAll(() => {
    if (workDir) rmSync(workDir, { recursive: true, force: true });
  });

  const runProbe = (cmd: string) => {
    if (!probe) throw new Error("probe not compiled");
    return spawnSync(probe, [cmd], {
      encoding: "utf8",
      env: { HOME: workDir, CFFIXED_USER_HOME: workDir },
    });
  };

  test("the grid keeps the black half dark and the white half bright over all 2304 cells", () => {
    const res = runProbe("grid");
    expect(res.status).toBe(0);
    const json = JSON.parse(res.stdout) as { ok: boolean; count: number; maxLeft: number; minRight: number };
    expect(json.ok).toBe(true);
    expect(json.count).toBe(64 * 36);
    expect(json.maxLeft).toBeLessThan(32);
    expect(json.minRight).toBeGreaterThan(223);
  });

  test("ThinnyPointerLeft draws the line at the tolerance itself", () => {
    const res = runProbe("pointer");
    expect(res.status).toBe(0);
    const json = JSON.parse(res.stdout) as { at10: boolean; at11: boolean };
    expect(json.at10).toBe(false);
    expect(json.at11).toBe(true);
  });

  test("ThinnyGridFromImage refuses a missing image", () => {
    const res = runProbe("nullgrid");
    expect(res.status).toBe(0);
    const json = JSON.parse(res.stdout) as { ok: boolean };
    expect(json.ok).toBe(false);
  });

  test("the capture rectangle covers every active display, the main display alone on this Mac", () => {
    const res = runProbe("bounds");
    expect(res.status).toBe(0);
    const json = JSON.parse(res.stdout) as {
      count: number;
      screensWidth: number;
      screensHeight: number;
      mainWidth: number;
      mainHeight: number;
    };
    expect(json.count).toBeGreaterThanOrEqual(1);
    if (json.count === 1) {
      // One active display: the union of the bounds is exactly the bounds of the main display.
      expect(json.screensWidth).toBe(json.mainWidth);
      expect(json.screensHeight).toBe(json.mainHeight);
    }
  });

  test("ThinnyUnionOfRects unites rectangles and answers the empty one for an empty list", () => {
    const res = runProbe("union");
    expect(res.status).toBe(0);
    const json = JSON.parse(res.stdout) as {
      pairX: number;
      pairY: number;
      pairWidth: number;
      pairHeight: number;
      singleX: number;
      singleY: number;
      singleWidth: number;
      singleHeight: number;
      emptyIsNull: boolean;
    };
    // Two rectangles that do not touch: (0,0,100,50) and (200,100,80,40) give (0,0,280,140).
    expect(json.pairX).toBe(0);
    expect(json.pairY).toBe(0);
    expect(json.pairWidth).toBe(280);
    expect(json.pairHeight).toBe(140);
    // A list of one gives that rectangle unchanged.
    expect(json.singleX).toBe(12);
    expect(json.singleY).toBe(34);
    expect(json.singleWidth).toBe(56);
    expect(json.singleHeight).toBe(78);
    // An empty list gives the empty answer that makes the builder fall back to the main display.
    expect(json.emptyIsNull).toBe(true);
  });

  test("the grid separates the red quarter from the blue field, the top left cell red", () => {
    const res = runProbe("colours");
    expect(res.status).toBe(0);
    const json = JSON.parse(res.stdout) as {
      minRed: number;
      maxRed: number;
      minBlue: number;
      maxBlue: number;
      topLeft: number;
    };
    // Pure red shines about 47 points brighter than pure blue in luminance: a swapped channel
    // pair or a flipped reading inverts the order, so this one assertion catches both.
    expect(json.minRed).toBeGreaterThan(json.maxBlue + 20);
    expect(json.topLeft).toBeGreaterThanOrEqual(json.minRed);
    expect(json.topLeft).toBeLessThanOrEqual(json.maxRed);
  });
});
