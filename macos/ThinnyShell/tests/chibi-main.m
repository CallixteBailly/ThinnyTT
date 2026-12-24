#import <Cocoa/Cocoa.h>
#import "ThinnyModels.h"
#import "ThinnySlime.h"
#import "ThinnyChibi.h"
#import "ThinnyChibiArt.h"
#include <math.h>

// Drives the chibis, line by line: one command per line of stdin, fields separated by a tab, one line
// of stdout per answer. The checks (on the keys of the gestures, on the sheets of the pack, on what
// each chibi really draws) are written here, on the geometry really used, so a test reads their
// verdict and not the constants. The same commands render images for eyes to see: the chibis by
// mood, a gesture frame by frame, a sheet of the pack.
//
// The probe takes no argument. The folder of the pack comes from the environment (THINNY_CHIBI_PACK)
// or from the command "pack".

static const CGFloat kSquare = 128.0;
// No move from one key of a gesture to the next lasts longer, unless the pose is held.
static const NSTimeInterval kMoveLimit = 0.2;
// The room taken by the strokes around a path: the outline of the bodies, and the wider tail of the cat.
static const CGFloat kOutlineRoom = 1.25;
static const CGFloat kTailRoom = 4.5;
// A chibi covers more pixels than this at rest, and two of them differ by more than this.
static const NSInteger kInkedLeast = 1500;
static const NSInteger kInkedApart = 80;

static NSArray<NSString *> *const kMoods = @[
    @"idle", @"working", @"thinking", @"speaking", @"needs_approval", @"error", @"standby", @"listening"
];
// The chibis drawn in code, the Slime first.
static NSArray<NSString *> *const kDrawn = @[ @"slime", @"cat", @"robot", @"ghost", @"bunny" ];

static ThinnyChibiPack *ThinnyPack;

static NSDictionary *ThinnyJSON(NSString *text) {
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    return [parsed isKindOfClass:[NSDictionary class]] ? parsed : @{};
}

static NSString *ThinnyRectText(CGRect rect) {
    return [NSString stringWithFormat:@"%.4f %.4f %.4f %.4f", rect.origin.x, rect.origin.y, rect.size.width, rect.size.height];
}

#pragma mark - The keys of the gestures

static ThinnyChibiKey ThinnyKeyOf(NSValue *value) {
    ThinnyChibiKey key;
    [value getValue:&key];
    return key;
}

static BOOL ThinnyNearly(CGFloat a, CGFloat b) {
    return fabs(a - b) < 0.0005;
}

// The eight values that move are the same.
static BOOL ThinnySamePose(ThinnyChibiPose a, ThinnyChibiPose b) {
    return ThinnyNearly(a.dx, b.dx) && ThinnyNearly(a.dy, b.dy) && ThinnyNearly(a.sx, b.sx) && ThinnyNearly(a.sy, b.sy) &&
           ThinnyNearly(a.rotate, b.rotate) && ThinnyNearly(a.sway, b.sway) && ThinnyNearly(a.lid, b.lid) && ThinnyNearly(a.look, b.look);
}

// The verdict on the keys of a gesture: it starts and ends at rest, its times increase from the
// first to the last (the length of the clip), no move from one key to the next lasts more than
// 200 ms unless the pose is held, the pose at each key is that of the key, and nothing moves
// before the start or after the end.
static NSString *ThinnyVerdict(NSString *clip) {
    NSArray<NSValue *> *values = ThinnyChibiGestureKeys(clip);
    if (values.count < 2) {
        return @"no keys";
    }
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    ThinnyChibiKey first = ThinnyKeyOf(values.firstObject);
    ThinnyChibiKey last = ThinnyKeyOf(values.lastObject);
    if (!ThinnySamePose(first.pose, ThinnyChibiRest())) {
        [faults addObject:@"start"];
    }
    if (!ThinnySamePose(last.pose, ThinnyChibiRest())) {
        [faults addObject:@"end"];
    }
    if (first.time > 0.000001) {
        [faults addObject:@"first time"];
    }
    if (fabs(last.time - ThinnyChibiClipDuration(@"slime", clip)) > 0.000001) {
        [faults addObject:@"last time"];
    }
    for (NSUInteger index = 1; index < values.count; index += 1) {
        ThinnyChibiKey before = ThinnyKeyOf(values[index - 1]);
        ThinnyChibiKey held = ThinnyKeyOf(values[index]);
        if (held.time <= before.time) {
            [faults addObject:@"times"];
        }
        if (held.time - before.time > kMoveLimit && !ThinnySamePose(before.pose, held.pose)) {
            [faults addObject:[NSString stringWithFormat:@"move %lu", (unsigned long)index]];
        }
    }
    for (NSValue *value in values) {
        ThinnyChibiKey key = ThinnyKeyOf(value);
        if (key.time <= 0 || key.time >= last.time) {
            continue;
        }
        ThinnyChibiPose pose = ThinnyChibiGesturePose(clip, key.time);
        if (!ThinnySamePose(pose, key.pose) || pose.face != key.pose.face) {
            [faults addObject:@"pose at key"];
        }
    }
    if (!ThinnySamePose(ThinnyChibiGesturePose(clip, -0.5), ThinnyChibiRest())) {
        [faults addObject:@"before"];
    }
    if (!ThinnySamePose(ThinnyChibiGesturePose(clip, last.time + 0.01), ThinnyChibiRest())) {
        [faults addObject:@"after"];
    }
    return faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "];
}

// The keys as numbers, for a comparison with the table of the shared package.
static NSString *ThinnyKeysText(NSString *clip) {
    NSMutableArray<NSString *> *keys = [NSMutableArray array];
    for (NSValue *value in ThinnyChibiGestureKeys(clip)) {
        ThinnyChibiKey key = ThinnyKeyOf(value);
        [keys addObject:[NSString stringWithFormat:@"%.4f %.4f %.4f %.4f %.4f %.4f %.4f %.4f %.4f %d",
                         key.time, key.pose.dx, key.pose.dy, key.pose.sx, key.pose.sy, key.pose.rotate,
                         key.pose.sway, key.pose.lid, key.pose.look, (int)key.pose.face]];
    }
    return [keys componentsJoinedByString:@";"];
}

#pragma mark - What the chibis draw

// What a chibi drawn in code covers at a pose, strokes included, in the square of 128 points.
static CGRect ThinnyCovered(NSString *chibi, ThinnyChibiPose pose, CGFloat breathe) {
    ThinnyChibiShape *shape = [[ThinnyChibiShape alloc] initWithChibi:chibi centre:ThinnyChibiCentre breathe:breathe sway:pose.sway];
    CGAffineTransform stand = ThinnyChibiArtTransform(shape, pose);
    __block CGRect covered = CGRectNull;
    void (^cover)(ThinnyChibiPath *, CGFloat) = ^(ThinnyChibiPath *path, CGFloat room) {
        CGPathRef stood = CGPathCreateCopyByTransformingPath(path.ref, &stand);
        covered = CGRectUnion(covered, CGRectInset(CGPathGetPathBoundingBox(stood), -room, -room));
        CGPathRelease(stood);
    };
    for (ThinnyChibiPath *held in shape.ring) {
        cover(held, kOutlineRoom);
    }
    for (ThinnyChibiPath *held in shape.insets) {
        cover(held, kOutlineRoom);
    }
    for (ThinnyChibiPath *held in shape.over) {
        cover(held, kOutlineRoom);
    }
    // The tail of the cat is a line closed by ink, wider than the outline of a body.
    if (shape.behind) {
        cover(shape.behind, [chibi isEqualToString:@"cat"] ? kTailRoom : kOutlineRoom);
    }
    if (shape.lines) {
        cover(shape.lines, kOutlineRoom);
    }
    return covered;
}

// Whether everything the chibis draw stays inside their square of 128 points, through every gesture,
// breathing and held.
static NSString *ThinnyDrawnFits(void) {
    CGRect square = CGRectMake(0.0, 0.0, kSquare, kSquare);
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    for (NSString *chibi in kDrawn) {
        for (NSString *clip in ThinnyChibiInfoFor(chibi).clips) {
            NSTimeInterval seconds = ThinnyChibiClipDuration(chibi, clip);
            for (NSInteger step = 0; step <= 40; step += 1) {
                ThinnyChibiPose pose = ThinnyChibiGesturePose(clip, seconds * step / 40.0);
                for (NSNumber *press in @[ @0.0, @1.0 ]) {
                    ThinnyChibiPose held = pose;
                    held.sx *= 1.0 + 0.05 * press.doubleValue;
                    held.sy *= 1.0 - 0.07 * press.doubleValue;
                    for (NSNumber *breathe in @[ @-1.6, @1.6 ]) {
                        CGRect covered = ThinnyCovered(chibi, held, breathe.doubleValue);
                        if (CGRectContainsRect(square, covered)) {
                            continue;
                        }
                        [faults addObject:[NSString stringWithFormat:@"%@ %@ %ld %.1f", chibi, clip, (long)step,
                                          MAX(-CGRectGetMinY(covered), CGRectGetMaxY(covered) - kSquare)]];
                    }
                }
            }
        }
    }
    if (faults.count > 6) {
        return [[[faults subarrayWithRange:NSMakeRange(0, 6)] componentsJoinedByString:@" "] stringByAppendingString:@" ..."];
    }
    return faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "];
}

// A figure in the square, as the menus and the view draw it at rest: the frame of a sheet for the
// pack, a body and its face for the others.
static void ThinnyDrawFigure(CGContextRef ctx, NSString *chibi, NSString *mood, CGFloat audio) {
    ThinnySlimeTone tone = ThinnySlimeLookForMood(mood).body;
    ThinnyChibiInfo *info = ThinnyChibiInfoFor(chibi);
    if (info.sheets) {
        NSString *sheet = @"idle";
        NSInteger frame = [mood isEqualToString:@"working"] ? 4 : 0;
        if ([mood isEqualToString:@"standby"]) {
            sheet = @"death";
            frame = MAX(0, [ThinnyPack frameCountOfSheet:sheet] - 1);
        }
        [ThinnyPack drawSheet:sheet frame:frame inContext:ctx tone:tone];
        return;
    }
    ThinnyChibiShape *shape = [[ThinnyChibiShape alloc] initWithChibi:info.identifier centre:ThinnyChibiCentre breathe:0.0 sway:0.0];
    BOOL hears = [mood isEqualToString:@"listening"] || audio > 0.0;
    ThinnyChibiArtDrawStood(ctx, shape, ThinnyChibiRest(), mood, tone, 0.0, CGPointZero, 0.9, (float)audio, hears);
}

// The chibis the checks and the images cover: all of them when the pack is loaded, the drawn ones otherwise.
static NSArray<NSString *> *ThinnyShown(void) {
    NSMutableArray<NSString *> *chibis = [NSMutableArray array];
    for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
        if (info.sheets && [ThinnyPack frameCountOfSheet:@"idle"] == 0) {
            continue;
        }
        [chibis addObject:info.identifier];
    }
    return chibis;
}

// What each chibi covers at rest, mood by mood: its pixels, whether each draws enough to be seen,
// and whether two of them could be told apart.
static NSArray<NSString *> *ThinnyInked(void) {
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSMutableDictionary<NSString *, NSData *> *masks = [NSMutableDictionary dictionary];
    NSInteger side = (NSInteger)kSquare;
    for (NSString *chibi in ThinnyShown()) {
        for (NSString *mood in kMoods) {
            CGContextRef ctx = CGBitmapContextCreate(NULL, (size_t)side, (size_t)side, 8, 0,
                                                     [NSColorSpace sRGBColorSpace].CGColorSpace,
                                                     kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
            ThinnyDrawFigure(ctx, chibi, mood, 0.0);
            const uint8_t *bytes = CGBitmapContextGetData(ctx);
            NSInteger count = 0;
            NSMutableData *mask = [NSMutableData dataWithCapacity:(NSUInteger)(side * side)];
            for (NSInteger index = 0; index < side * side; index += 1) {
                uint8_t on = bytes[index * 4 + 3] > 0 ? 1 : 0;
                count += on;
                [mask appendBytes:&on length:1];
            }
            CGContextRelease(ctx);
            [lines addObject:[NSString stringWithFormat:@"inked\t%@\t%@\t%ld", chibi, mood, (long)count]];
            if (count < kInkedLeast) {
                [faults addObject:[NSString stringWithFormat:@"%@ %@ %ld", chibi, mood, (long)count]];
            }
            if ([mood isEqualToString:@"idle"]) {
                masks[chibi] = mask;
            }
        }
    }
    NSArray<NSString *> *names = [masks.allKeys sortedArrayUsingSelector:@selector(compare:)];
    for (NSUInteger first = 0; first < names.count; first += 1) {
        for (NSUInteger second = first + 1; second < names.count; second += 1) {
            const uint8_t *a = masks[names[first]].bytes;
            const uint8_t *b = masks[names[second]].bytes;
            NSInteger apart = 0;
            for (NSInteger index = 0; index < side * side; index += 1) {
                apart += (a[index] != b[index]) ? 1 : 0;
            }
            if (apart < kInkedApart) {
                [faults addObject:[NSString stringWithFormat:@"%@ %@ alike", names[first], names[second]]];
            }
        }
    }
    [lines addObject:[NSString stringWithFormat:@"inkedverdict\t%@", faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "]]];
    return lines;
}

#pragma mark - The pack

static NSString *ThinnyLoadPack(NSString *folder) {
    ThinnyPack = [[ThinnyChibiPack alloc] initWithFolder:folder];
    if (!ThinnyPack) {
        return @"missing";
    }
    NSMutableArray<NSString *> *counts = [NSMutableArray array];
    for (NSString *sheet in ThinnyChibiSheets()) {
        [counts addObject:[NSString stringWithFormat:@"%@=%ld", sheet, (long)[ThinnyPack frameCountOfSheet:sheet]]];
    }
    return [@"loaded " stringByAppendingString:[counts componentsJoinedByString:@" "]];
}

// The drawn pixels of a frame, in the square of 128 points, at a scale.
static CGRect ThinnyFrameInView(NSString *sheet, CGRect bounds, CGFloat scale) {
    CGRect cell = ThinnyChibiSheetCellRectInViewAt(sheet, scale);
    // The rows of a cell are counted from its top; the view from its bottom.
    return CGRectMake(CGRectGetMinX(cell) + CGRectGetMinX(bounds) * scale,
                      CGRectGetMaxY(cell) - CGRectGetMaxY(bounds) * scale,
                      CGRectGetWidth(bounds) * scale,
                      CGRectGetHeight(bounds) * scale);
}

// Whether every drawn pixel of every frame of every sheet stands inside the square of 128 points,
// and how many frames were read.
static NSString *ThinnyPackFits(void) {
    if (!ThinnyPack) {
        return @"nopack 0";
    }
    CGRect square = CGRectMake(0.0, 0.0, kSquare, kSquare);
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSInteger drawn = 0;
    for (NSString *sheet in ThinnyChibiSheets()) {
        NSInteger frames = [ThinnyPack frameCountOfSheet:sheet];
        CGFloat scale = ThinnyChibiSheetInfoFor(sheet).scale;
        if (frames == 0) {
            [faults addObject:[NSString stringWithFormat:@"%@ missing", sheet]];
            continue;
        }
        for (NSInteger index = 0; index < frames; index += 1) {
            CGRect bounds = [ThinnyPack drawnBoundsOfSheet:sheet frame:index];
            if (CGRectIsNull(bounds)) {
                [faults addObject:[NSString stringWithFormat:@"%@ %ld empty", sheet, (long)index]];
                continue;
            }
            drawn += 1;
            if (!CGRectContainsRect(square, ThinnyFrameInView(sheet, bounds, scale))) {
                [faults addObject:[NSString stringWithFormat:@"%@ %ld", sheet, (long)index]];
            }
        }
    }
    if (drawn == 0) {
        [faults addObject:@"nothing drawn"];
    }
    return [NSString stringWithFormat:@"%@ %ld", faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "], (long)drawn];
}

// Whether every frame stands inside the square through each clip of the pack, the zoom included.
static NSString *ThinnyZoomFits(void) {
    if (!ThinnyPack) {
        return @"nopack 0";
    }
    CGRect square = CGRectMake(0.0, 0.0, kSquare, kSquare);
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSInteger checked = 0;
    for (NSString *clip in ThinnyChibiInfoFor(@"sprout").clips) {
        NSString *sheet = ThinnyChibiSheetForClip(clip);
        NSTimeInterval duration = ThinnyChibiClipDuration(@"sprout", clip);
        for (NSTimeInterval elapsed = 0.0; elapsed < duration; elapsed += 1.0 / 60.0) {
            CGRect bounds = [ThinnyPack drawnBoundsOfSheet:sheet frame:ThinnyChibiSheetFrame(sheet, elapsed, NO)];
            if (CGRectIsNull(bounds)) {
                continue;
            }
            checked += 1;
            CGRect inView = ThinnyFrameInView(sheet, bounds, ThinnyChibiSheetScaleAt(sheet, elapsed, duration));
            if (!CGRectContainsRect(square, inView)) {
                [faults addObject:[NSString stringWithFormat:@"%@ %.2f", clip, elapsed]];
            }
        }
    }
    if (faults.count > 6) {
        faults = [[faults subarrayWithRange:NSMakeRange(0, 6)] mutableCopy];
        [faults addObject:@"..."];
    }
    return [NSString stringWithFormat:@"%@ %ld", faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "], (long)checked];
}

// The frame the console draws around a figure, in the square of 128 points: 24 to 112 across,
// 30 to 114 up (CHIBI_VIEW of the page, in chibiArt.ts). The window is smaller than the desktop:
// a chibi must stand inside that frame at rest, so that it never overflows its place there.
static CGRect ThinnyConsoleFrame(void) {
    return CGRectMake(24.0, 30.0, 88.0, 84.0);
}

// Whether every chibi stands inside the frame of the console at rest: the five drawn in code,
// breathing, and every frame of every sheet of the pack at its scale. The splat of the attack
// passes the frame on the left, and on that side alone.
static NSString *ThinnyFrameFits(void) {
    CGRect frame = ThinnyConsoleFrame();
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSInteger checked = 0;
    for (NSString *chibi in kDrawn) {
        for (NSNumber *breathe in @[ @-1.6, @0.0, @1.6 ]) {
            checked += 1;
            if (!CGRectContainsRect(frame, ThinnyCovered(chibi, ThinnyChibiRest(), breathe.doubleValue))) {
                [faults addObject:[NSString stringWithFormat:@"%@ rest", chibi]];
            }
        }
    }
    if (!ThinnyPack) {
        return [NSString stringWithFormat:@"nopack %ld", (long)checked];
    }
    for (NSString *sheet in ThinnyChibiSheets()) {
        NSInteger frames = [ThinnyPack frameCountOfSheet:sheet];
        for (NSInteger index = 0; index < frames; index += 1) {
            CGRect bounds = [ThinnyPack drawnBoundsOfSheet:sheet frame:index];
            if (CGRectIsNull(bounds)) {
                [faults addObject:[NSString stringWithFormat:@"%@ %ld empty", sheet, (long)index]];
                continue;
            }
            checked += 1;
            CGRect inView = ThinnyFrameInView(sheet, bounds, ThinnyChibiSheetInfoFor(sheet).scale);
            // The left of the attack is let pass: the room is widened there, not the figure.
            CGRect room = [sheet isEqualToString:@"attack"]
                ? CGRectMake(CGRectGetMinX(frame) - kSquare, CGRectGetMinY(frame), CGRectGetWidth(frame) + kSquare, CGRectGetHeight(frame))
                : frame;
            if (!CGRectContainsRect(room, inView)) {
                [faults addObject:[NSString stringWithFormat:@"%@ %ld", sheet, (long)index]];
            }
        }
    }
    if (faults.count > 6) {
        faults = [[faults subarrayWithRange:NSMakeRange(0, 6)] mutableCopy];
        [faults addObject:@"..."];
    }
    return [NSString stringWithFormat:@"%@ %ld", faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "], (long)checked];
}

#pragma mark - Images for eyes

static CGContextRef ThinnyBitmap(NSInteger width, NSInteger height, NSColor *background) {
    CGContextRef ctx = CGBitmapContextCreate(NULL, (size_t)width, (size_t)height, 8, 0,
                                             [NSColorSpace sRGBColorSpace].CGColorSpace,
                                             kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    if (ctx && background) {
        CGContextSetFillColorWithColor(ctx, background.CGColor);
        CGContextFillRect(ctx, CGRectMake(0.0, 0.0, (CGFloat)width, (CGFloat)height));
    }
    return ctx;
}

static BOOL ThinnyWritePNG(CGContextRef ctx, NSString *path) {
    CGImageRef image = CGBitmapContextCreateImage(ctx);
    CGImageDestinationRef destination = CGImageDestinationCreateWithURL(
        (__bridge CFURLRef)[NSURL fileURLWithPath:path], CFSTR("public.png"), 1, NULL);
    BOOL written = NO;
    if (destination) {
        CGImageDestinationAddImage(destination, image, NULL);
        written = CGImageDestinationFinalize(destination);
        CFRelease(destination);
    }
    CGImageRelease(image);
    return written;
}

// A word on the image, drawn from the top left corner the point gives.
static void ThinnyLabel(CGContextRef ctx, NSString *text, CGPoint corner, NSColor *color) {
    [NSGraphicsContext saveGraphicsState];
    [NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithCGContext:ctx flipped:NO]];
    [text drawAtPoint:corner withAttributes:@{
        NSFontAttributeName: [NSFont systemFontOfSize:11.0],
        NSForegroundColorAttributeName: color,
    }];
    [NSGraphicsContext restoreGraphicsState];
}

// A tile of the square of 128 points: what the view would show, cut at its edges as the view cuts it,
// closed by a hairline so that the edge of the square can be seen.
static void ThinnyTile(CGContextRef ctx, CGRect tile, void (^figure)(CGContextRef ctx)) {
    CGContextSaveGState(ctx);
    CGContextClipToRect(ctx, tile);
    CGContextTranslateCTM(ctx, CGRectGetMinX(tile), CGRectGetMinY(tile));
    figure(ctx);
    CGContextRestoreGState(ctx);
    CGContextSaveGState(ctx);
    CGContextAddRect(ctx, CGRectInset(tile, 0.5, 0.5));
    CGContextSetStrokeColorWithColor(ctx, ThinnyChibiArtColor(ThinnySlimeToneLine, 1.0).CGColor);
    CGContextSetLineWidth(ctx, 1.0);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
}

static NSColor *ThinnyShade(uint32_t tone) {
    return ThinnyChibiArtColor((ThinnySlimeTone)tone, 1.0);
}

// Every chibi by every mood, on a light wallpaper and on a dark one: two images, the second one
// named with "-dark".
static NSArray<NSString *> *ThinnyGrid(NSString *path) {
    NSArray<NSString *> *chibis = ThinnyShown();
    CGFloat label = 96.0;
    CGFloat head = 20.0;
    NSInteger width = (NSInteger)(label + kSquare * chibis.count);
    NSInteger height = (NSInteger)(head + kSquare * kMoods.count);
    NSString *dark = [[path stringByDeletingPathExtension] stringByAppendingString:@"-dark.png"];
    NSArray<NSArray *> *grounds = @[
        @[ ThinnyShade(0xf3f1ea), ThinnyShade(0x1b1d21), path ],
        @[ ThinnyShade(0x1b1d21), ThinnyShade(0xf3f1ea), dark ],
    ];
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    for (NSArray *ground in grounds) {
        CGContextRef ctx = ThinnyBitmap(width, height, ground[0]);
        [chibis enumerateObjectsUsingBlock:^(NSString *chibi, NSUInteger column, BOOL *stop) {
            ThinnyLabel(ctx, ThinnyChibiName(chibi), CGPointMake(label + kSquare * column + 4.0, (CGFloat)height - 15.0), ground[1]);
        }];
        [kMoods enumerateObjectsUsingBlock:^(NSString *mood, NSUInteger row, BOOL *stop) {
            // The first row of moods is the highest: the band of the names of the chibis is at the top.
            CGFloat top = kSquare * (kMoods.count - row - 1);
            ThinnyLabel(ctx, mood, CGPointMake(4.0, top + kSquare - 6.0 - 14.0), ground[1]);
            [chibis enumerateObjectsUsingBlock:^(NSString *chibi, NSUInteger column, BOOL *stop) {
                ThinnyTile(ctx, CGRectMake(label + kSquare * column, top, kSquare, kSquare), ^(CGContextRef inside) {
                    ThinnyDrawFigure(inside, chibi, mood, 0.0);
                });
            }];
        }];
        BOOL written = ThinnyWritePNG(ctx, ground[2]);
        CGContextRelease(ctx);
        [lines addObject:[NSString stringWithFormat:@"rendered\t%@\t%d", ground[2], written]];
    }
    return lines;
}

// Each gesture frame by frame, thirteen moments from its start to its end, a row a chibi drawn in
// code, wearing the tone of work: one image a gesture, written in the folder.
static NSArray<NSString *> *ThinnyStrips(NSString *folder) {
    [[NSFileManager defaultManager] createDirectoryAtPath:folder withIntermediateDirectories:YES attributes:nil error:NULL];
    NSInteger moments = 13;
    CGFloat label = 64.0;
    NSInteger width = (NSInteger)(label + kSquare * moments);
    NSInteger height = (NSInteger)(kSquare * kDrawn.count);
    NSColor *wall = ThinnyShade(0x5b6470);
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    ThinnySlimeTone tone = ThinnySlimeLookForMood(@"working").body;
    for (NSString *clip in ThinnyChibiInfoFor(@"slime").clips) {
        NSTimeInterval seconds = ThinnyChibiClipDuration(@"slime", clip);
        CGContextRef ctx = ThinnyBitmap(width, height, wall);
        [kDrawn enumerateObjectsUsingBlock:^(NSString *chibi, NSUInteger row, BOOL *stop) {
            CGFloat top = kSquare * (kDrawn.count - row - 1);
            ThinnyLabel(ctx, ThinnyChibiName(chibi), CGPointMake(4.0, top + kSquare - 6.0 - 14.0), ThinnyShade(0xf3f1ea));
            for (NSInteger moment = 0; moment < moments; moment += 1) {
                ThinnyChibiPose pose = ThinnyChibiGesturePose(clip, seconds * moment / (moments - 1));
                ThinnyTile(ctx, CGRectMake(label + kSquare * moment, top, kSquare, kSquare), ^(CGContextRef inside) {
                    ThinnyChibiShape *shape = [[ThinnyChibiShape alloc] initWithChibi:chibi centre:ThinnyChibiCentre breathe:0.0 sway:pose.sway];
                    ThinnyChibiArtDrawStood(inside, shape, pose, @"working", tone, 0.0, CGPointZero, 0.0, 0.0, NO);
                });
            }
        }];
        NSString *file = [folder stringByAppendingPathComponent:[NSString stringWithFormat:@"%@.png", clip]];
        BOOL written = ThinnyWritePNG(ctx, file);
        CGContextRelease(ctx);
        [lines addObject:[NSString stringWithFormat:@"rendered\t%@\t%d", file, written]];
    }
    return lines;
}

// Every frame of a sheet of the pack, recoloured as it is at work, eight on a row.
static NSString *ThinnyStripOfSheet(NSString *sheet, NSString *path) {
    if (!ThinnyPack) {
        return @"nopack";
    }
    NSInteger frames = [ThinnyPack frameCountOfSheet:sheet];
    if (frames == 0) {
        return @"missing";
    }
    NSInteger perRow = (NSInteger)ThinnyChibiSheetInfoFor(sheet).perRow;
    NSInteger rows = (NSInteger)ceil((CGFloat)frames / (CGFloat)perRow);
    CGContextRef ctx = ThinnyBitmap(perRow * (NSInteger)kSquare, rows * (NSInteger)kSquare, ThinnyShade(0x5b6470));
    for (NSInteger index = 0; index < frames; index += 1) {
        NSInteger column = index % perRow;
        NSInteger row = index / perRow;
        CGRect tile = CGRectMake(kSquare * column, kSquare * (rows - row - 1), kSquare, kSquare);
        ThinnyTile(ctx, tile, ^(CGContextRef inside) {
            [ThinnyPack drawSheet:sheet frame:index inContext:inside tone:ThinnySlimeLookForMood(@"working").body];
        });
    }
    BOOL written = ThinnyWritePNG(ctx, path);
    CGContextRelease(ctx);
    return [NSString stringWithFormat:@"%@ %d", path, written];
}

#pragma mark - main

int main(void) {
    @autoreleasepool {
        ThinnySetInterfaceLanguage(@"fr");
        ThinnySetAssistantName(@"Jarvis");
        NSString *fromEnvironment = [[NSProcessInfo processInfo] environment][@"THINNY_CHIBI_PACK"];
        if (fromEnvironment.length > 0) {
            ThinnyLoadPack(fromEnvironment);
        }

        NSData *all = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        NSString *source = [[NSString alloc] initWithData:all encoding:NSUTF8StringEncoding] ?: @"";
        NSMutableArray<NSString *> *out = [NSMutableArray array];

        for (NSString *line in [source componentsSeparatedByString:@"\n"]) {
            if (line.length == 0) {
                continue;
            }
            NSArray<NSString *> *parts = [line componentsSeparatedByString:@"\t"];
            NSString *command = parts[0];
            NSString *second = parts.count > 1 ? parts[1] : @"";
            NSString *third = parts.count > 2 ? parts[2] : @"";
            NSString *fourth = parts.count > 3 ? parts[3] : @"";

            if ([command isEqualToString:@"lang"]) {
                ThinnySetInterfaceLanguage(second);
            } else if ([command isEqualToString:@"registry"]) {
                for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
                    [out addObject:[NSString stringWithFormat:@"%@\t%d\t%@\t%@\t%@ %@ %@ %@ %@", info.identifier, info.sheets,
                                    [info.clips componentsJoinedByString:@" "], [info.idleClips componentsJoinedByString:@" "],
                                    info.eventClips[ThinnyChibiEventWork], info.eventClips[ThinnyChibiEventDone],
                                    info.eventClips[ThinnyChibiEventFailed], info.eventClips[ThinnyChibiEventApproval],
                                    info.eventClips[ThinnyChibiEventListening]]];
                }
            } else if ([command isEqualToString:@"name"]) {
                [out addObject:ThinnyChibiName(second)];
            } else if ([command isEqualToString:@"clipname"]) {
                [out addObject:ThinnyChibiClipName(second)];
            } else if ([command isEqualToString:@"word"]) {
                [out addObject:[NSString stringWithFormat:@"%@\t%@", ThinnyChibiWord(), ThinnyChibiAnimationWord()]];
            } else if ([command isEqualToString:@"id"]) {
                [out addObject:ThinnyChibiIdentifier([second isEqualToString:@"-"] ? nil : second)];
            } else if ([command isEqualToString:@"settings"]) {
                [out addObject:[ThinnySettingsState fromDictionary:ThinnyJSON(second)].avatar];
            } else if ([command isEqualToString:@"settingsdefault"]) {
                [out addObject:[ThinnySettingsState defaultSettings].avatar];
            } else if ([command isEqualToString:@"duration"]) {
                [out addObject:[NSString stringWithFormat:@"%.4f", ThinnyChibiClipDuration(second, third)]];
            } else if ([command isEqualToString:@"keys"]) {
                [out addObject:ThinnyVerdict(second)];
            } else if ([command isEqualToString:@"keyslist"]) {
                [out addObject:ThinnyKeysText(second)];
            } else if ([command isEqualToString:@"pose"]) {
                ThinnyChibiPose pose = ThinnyChibiGesturePose(second, third.doubleValue);
                [out addObject:[NSString stringWithFormat:@"%.4f %.4f %.4f %.4f %.4f %.4f %.4f %.4f %d", pose.dx, pose.dy, pose.sx, pose.sy,
                                pose.rotate, pose.sway, pose.lid, pose.look, (int)pose.face]];
            } else if ([command isEqualToString:@"event"]) {
                ThinnySlimeState *before = [ThinnySlimeState fromDictionary:ThinnyJSON(second)];
                ThinnySlimeState *after = [ThinnySlimeState fromDictionary:ThinnyJSON(third)];
                [out addObject:ThinnyChibiEventBetween(before, after) ?: @"-"];
            } else if ([command isEqualToString:@"sheets"]) {
                for (NSString *sheet in ThinnyChibiSheets()) {
                    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(sheet);
                    [out addObject:[NSString stringWithFormat:@"%@\t%ld\t%.4f\t%.0f %.0f\t%ld\t%.0f %.0f\t%.0f %.0f\t%.4f", sheet, (long)info.frames,
                                    info.fps, info.cell.width, info.cell.height, (long)info.perRow, info.sheet.width, info.sheet.height,
                                    info.pivot.x, info.pivot.y, info.scale]];
                }
            } else if ([command isEqualToString:@"sheetfor"]) {
                [out addObject:ThinnyChibiSheetForClip(second) ?: @"-"];
            } else if ([command isEqualToString:@"framerect"]) {
                [out addObject:ThinnyRectText(ThinnyChibiSheetFrameRect(second, third.integerValue))];
            } else if ([command isEqualToString:@"cellinview"]) {
                [out addObject:ThinnyRectText(ThinnyChibiSheetCellRectInView(second))];
            } else if ([command isEqualToString:@"keysverdict"]) {
                for (NSString *clip in ThinnyChibiInfoFor(@"slime").clips) {
                    [out addObject:[NSString stringWithFormat:@"%@ %@", clip, ThinnyVerdict(clip)]];
                }
            } else if ([command isEqualToString:@"covered"]) {
                ThinnyChibiPose pose = ThinnyChibiGesturePose(third, fourth.doubleValue);
                CGRect covered = ThinnyCovered(second, pose, parts.count > 5 ? parts[5].doubleValue : 0.0);
                [out addObject:[NSString stringWithFormat:@"%.2f %.2f %.2f %.2f %.2f %.2f | %@ | top %.2f left %.2f", pose.dx, pose.dy, pose.sx, pose.sy,
                                pose.rotate, pose.sway, ThinnyRectText(covered), CGRectGetMaxY(covered), CGRectGetMinX(covered)]];
            } else if ([command isEqualToString:@"frame"]) {
                [out addObject:[NSString stringWithFormat:@"%ld", (long)ThinnyChibiSheetFrame(second, third.doubleValue, [fourth isEqualToString:@"1"])]];
            } else if ([command isEqualToString:@"tint"]) {
                ThinnySlimeTone tone = (ThinnySlimeTone)strtoul(second.UTF8String, NULL, 16);
                ThinnyChibiTint tint = ThinnyChibiTintFor(tone);
                CGFloat luminance = 0.2126 * (((tone >> 16) & 0xFF) / 255.0) + 0.7152 * (((tone >> 8) & 0xFF) / 255.0) +
                                    0.0722 * ((tone & 0xFF) / 255.0);
                NSInteger middle = (NSInteger)lrint(MIN(1.0, MAX(0.0, luminance)) * 255.0);
                NSMutableArray<NSString *> *entries = [NSMutableArray array];
                for (NSNumber *level in @[ @0, @(middle), @255 ]) {
                    NSInteger value = level.integerValue;
                    [entries addObject:[NSString stringWithFormat:@"%ld:%02x%02x%02x", (long)value,
                                        tint.rgb[value][0], tint.rgb[value][1], tint.rgb[value][2]]];
                }
                [out addObject:[entries componentsJoinedByString:@" "]];
            } else if ([command isEqualToString:@"pack"]) {
                [out addObject:ThinnyLoadPack(second)];
            } else if ([command isEqualToString:@"packbounds"]) {
                CGRect bounds = [ThinnyPack drawnBoundsOfSheet:second frame:third.integerValue];
                [out addObject:CGRectIsNull(bounds) ? @"null" : ThinnyRectText(bounds)];
            } else if ([command isEqualToString:@"packfits"]) {
                [out addObject:ThinnyPackFits()];
            } else if ([command isEqualToString:@"zoomfits"]) {
                [out addObject:ThinnyZoomFits()];
            } else if ([command isEqualToString:@"framefits"]) {
                [out addObject:ThinnyFrameFits()];
            } else if ([command isEqualToString:@"scale"]) {
                [out addObject:[NSString stringWithFormat:@"%.4f", ThinnyChibiSheetScaleAt(second, third.doubleValue, fourth.doubleValue)]];
            } else if ([command isEqualToString:@"drawnfits"]) {
                [out addObject:ThinnyDrawnFits()];
            } else if ([command isEqualToString:@"inked"]) {
                [out addObjectsFromArray:ThinnyInked()];
            } else if ([command isEqualToString:@"grid"]) {
                [out addObjectsFromArray:ThinnyGrid(second)];
            } else if ([command isEqualToString:@"strips"]) {
                [out addObjectsFromArray:ThinnyStrips(second)];
            } else if ([command isEqualToString:@"packstrip"]) {
                [out addObject:ThinnyStripOfSheet(second, third)];
            }
        }

        NSString *result = [[out componentsJoinedByString:@"\n"] stringByAppendingString:@"\n"];
        const char *utf8 = result.UTF8String;
        fwrite(utf8, 1, strlen(utf8), stdout);
    }
    return 0;
}
