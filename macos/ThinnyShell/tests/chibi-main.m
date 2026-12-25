#import <Cocoa/Cocoa.h>
#import "ThinnyModels.h"
#import "ThinnySlime.h"
#import "ThinnyChibi.h"
#import "ThinnyChibiArt.h"
#import "ThinnyChibiSpeech.h"
#include <errno.h>
#include <math.h>
#include <poll.h>
#include <unistd.h>

// Drives the chibis, line by line: one command per line of stdin, fields separated by a tab, one line
// of stdout per answer. The checks (on the keys of the gestures, on the sheets of the packs, on what
// each chibi and each mark really draws) are written here, on the geometry really used, so a test
// reads their verdict and not the constants. The same commands render images for eyes to see: the
// chibis by mood, a gesture frame by frame, a sheet of a pack, the eight states of a pack moment by
// moment.
//
// The probe takes no argument. The folder of the packs comes from the environment (THINNY_CHIBI_PACK):
// a folder a chibi in it, named by its identifier (packages/ui/public/chibis), or from the command
// "packs".

static const CGFloat kSquare = 128.0;
// No move from one key of a gesture to the next lasts longer, unless the pose is held.
static const NSTimeInterval kMoveLimit = 0.2;
// The room taken by the strokes around a path: the outline of the bodies, and the wider tail of the cat.
static const CGFloat kOutlineRoom = 1.25;
static const CGFloat kTailRoom = 4.5;
// A chibi covers more pixels than this in a mood, and two of them differ by more than this. The least
// is under the puddle of the smallest pack, mid-melt (the King Slime in standby covers 1479).
static const NSInteger kInkedLeast = 1000;
// A pack in pixel art covers fewer points: its figures are small and lie flat when they end (the
// Goblin in standby covers 489).
static const NSInteger kInkedLeastPixel = 400;
static const NSInteger kInkedApart = 80;
// What a state shows in the images and the checks of ink: this many seconds into the mood.
static const NSTimeInterval kInto = 0.9;

static NSArray<NSString *> *const kMoods = @[
    @"idle", @"working", @"thinking", @"speaking", @"needs_approval", @"error", @"standby", @"listening"
];
// The chibis drawn in code, the Slime first.
static NSArray<NSString *> *const kDrawn = @[ @"slime", @"cat", @"robot", @"ghost", @"bunny" ];

// The packs loaded, by the identifier of their chibi.
static NSMutableDictionary<NSString *, ThinnyChibiPack *> *ThinnyPacks;

static NSDictionary *ThinnyJSON(NSString *text) {
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    return [parsed isKindOfClass:[NSDictionary class]] ? parsed : @{};
}

static NSString *ThinnyRectText(CGRect rect) {
    return [NSString stringWithFormat:@"%.4f %.4f %.4f %.4f", rect.origin.x, rect.origin.y, rect.size.width, rect.size.height];
}

// Numbers on one line, four decimals each, separated by a space.
static NSString *ThinnyNumbers(NSArray<NSNumber *> *numbers) {
    NSMutableArray<NSString *> *words = [NSMutableArray array];
    for (NSNumber *number in numbers) {
        [words addObject:[NSString stringWithFormat:@"%.4f", number.doubleValue]];
    }
    return [words componentsJoinedByString:@" "];
}

static NSString *ThinnyMarkWord(ThinnyChibiMark mark) {
    switch (mark) {
        case ThinnyChibiMarkThink:
            return @"think";
        case ThinnyChibiMarkSpeak:
            return @"speak";
        case ThinnyChibiMarkAsk:
            return @"ask";
        case ThinnyChibiMarkError:
            return @"error";
        case ThinnyChibiMarkSleep:
            return @"sleep";
        default:
            return @"none";
    }
}

static ThinnyChibiMark ThinnyMarkOf(NSString *word) {
    for (NSInteger mark = ThinnyChibiMarkNone; mark <= ThinnyChibiMarkSleep; mark += 1) {
        if ([ThinnyMarkWord((ThinnyChibiMark)mark) isEqualToString:word ?: @""]) {
            return (ThinnyChibiMark)mark;
        }
    }
    return ThinnyChibiMarkNone;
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

// What a chibi shows in a mood, this many seconds into it, as the view draws it: a chibi of the packs
// on the frame of the sheet of its mood with its mark over it; one drawn in code at rest, its face
// saying the mood, and the letters of sleep in standby.
static void ThinnyDrawState(CGContextRef ctx, NSString *chibi, NSString *mood, NSTimeInterval into, CGFloat audio) {
    ThinnySlimeTone tone = ThinnySlimeLookForMood(mood).body;
    ThinnyChibiMark mark = ThinnyChibiMarkFor(chibi, mood);
    ThinnyChibiPack *pack = ThinnyPacks[chibi];
    if (pack) {
        ThinnyChibiStateFrame state = ThinnyChibiStateFrameAt(chibi, mood, 0.0, into, ThinnyChibiRestScale(chibi));
        [pack drawSheet:ThinnyChibiSheetOfRole(chibi, state.role) frame:state.frame scale:state.scale inContext:ctx tone:tone];
    } else {
        ThinnyChibiShape *shape = [[ThinnyChibiShape alloc] initWithChibi:chibi centre:ThinnyChibiCentre breathe:0.0 sway:0.0];
        BOOL hears = [mood isEqualToString:@"listening"] || audio > 0.0;
        ThinnyChibiArtDrawStood(ctx, shape, ThinnyChibiRest(), mood, tone, 0.0, CGPointZero, 0.9, (float)audio, hears);
    }
    ThinnyChibiArtDrawMark(ctx, mark, ThinnyChibiMarkFrameAt(mark, into), ThinnyChibiMarkSeat(chibi, mark));
}

// The chibis the checks and the images cover: all of them when their sheets are there, the drawn ones otherwise.
static NSArray<NSString *> *ThinnyShown(void) {
    NSMutableArray<NSString *> *chibis = [NSMutableArray array];
    for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
        if (info.sheets && !ThinnyPacks[info.identifier]) {
            continue;
        }
        [chibis addObject:info.identifier];
    }
    return chibis;
}

// The chibis whose sheets are there.
static NSArray<NSString *> *ThinnyLoaded(void) {
    NSMutableArray<NSString *> *chibis = [NSMutableArray array];
    for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
        if (ThinnyPacks[info.identifier]) {
            [chibis addObject:info.identifier];
        }
    }
    return chibis;
}

// A context of `side` points on each side, clear, its origin at the bottom left corner.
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

// The pixels drawn in a context, and how many lie outside the square of 128 points at its centre.
static void ThinnyInkOf(CGContextRef ctx, NSInteger *inked, NSInteger *outside) {
    NSInteger width = (NSInteger)CGBitmapContextGetWidth(ctx);
    NSInteger height = (NSInteger)CGBitmapContextGetHeight(ctx);
    const uint8_t *bytes = CGBitmapContextGetData(ctx);
    NSInteger count = 0;
    NSInteger escaped = 0;
    NSInteger margin = (width - (NSInteger)kSquare) / 2;
    for (NSInteger row = 0; row < height; row += 1) {
        for (NSInteger column = 0; column < width; column += 1) {
            if (bytes[(row * width + column) * 4 + 3] == 0) {
                continue;
            }
            count += 1;
            // The rows of a bitmap are counted from its top, the square from its bottom: the
            // margin is the same on both sides, so the square is found either way.
            if (column < margin || column >= width - margin || row < margin || row >= height - margin) {
                escaped += 1;
            }
        }
    }
    if (inked) {
        *inked = count;
    }
    if (outside) {
        *outside = escaped;
    }
}

// What each chibi covers in each mood: its pixels, whether each draws enough to be seen, and
// whether two of them could be told apart.
static NSArray<NSString *> *ThinnyInked(void) {
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSMutableDictionary<NSString *, NSData *> *masks = [NSMutableDictionary dictionary];
    NSInteger side = (NSInteger)kSquare;
    for (NSString *chibi in ThinnyShown()) {
        for (NSString *mood in kMoods) {
            CGContextRef ctx = ThinnyBitmap(side, side, nil);
            ThinnyDrawState(ctx, chibi, mood, kInto, 0.0);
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
            if (count < (ThinnyChibiPackIsCrisp(chibi) ? kInkedLeastPixel : kInkedLeast)) {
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

#pragma mark - The packs

// Reads a pack a chibi from the folder: a folder a chibi in it, named by its identifier.
static NSString *ThinnyLoadPacks(NSString *folder) {
    ThinnyPacks = [NSMutableDictionary dictionary];
    NSMutableArray<NSString *> *loaded = [NSMutableArray array];
    NSMutableArray<NSString *> *missing = [NSMutableArray array];
    for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
        if (!info.sheets) {
            continue;
        }
        ThinnyChibiPack *pack = [[ThinnyChibiPack alloc] initWithIdentifier:info.identifier
                                                                      folder:[folder stringByAppendingPathComponent:info.identifier]];
        if (pack) {
            [ThinnyChibiPack registerPack:pack];
            ThinnyPacks[info.identifier] = pack;
            [loaded addObject:info.identifier];
        } else {
            [missing addObject:info.identifier];
        }
    }
    return [NSString stringWithFormat:@"loaded %@ missing %@", [loaded componentsJoinedByString:@" "], [missing componentsJoinedByString:@" "]];
}

// The drawn pixels of a frame, in the square of 128 points, at a scale.
static CGRect ThinnyFrameInView(NSString *chibi, NSString *sheet, CGRect bounds, CGFloat scale) {
    CGRect cell = ThinnyChibiSheetCellRectInViewAt(chibi, sheet, scale);
    // The rows of a cell are counted from its top; the view from its bottom.
    return CGRectMake(CGRectGetMinX(cell) + CGRectGetMinX(bounds) * scale,
                      CGRectGetMaxY(cell) - CGRectGetMaxY(bounds) * scale,
                      CGRectGetWidth(bounds) * scale,
                      CGRectGetHeight(bounds) * scale);
}

// Whether every drawn pixel of every frame of every sheet of every pack stands inside the square of
// 128 points, and how many frames were read.
static NSString *ThinnyPackFits(void) {
    CGRect square = CGRectMake(0.0, 0.0, kSquare, kSquare);
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSInteger drawn = 0;
    for (NSString *chibi in ThinnyLoaded()) {
        ThinnyChibiPack *pack = ThinnyPacks[chibi];
        for (NSString *sheet in ThinnyChibiSheets(chibi)) {
            NSInteger frames = [pack frameCountOfSheet:sheet];
            CGFloat scale = ThinnyChibiSheetInfoFor(chibi, sheet).scale;
            if (frames == 0) {
                [faults addObject:[NSString stringWithFormat:@"%@ %@ missing", chibi, sheet]];
                continue;
            }
            for (NSInteger index = 0; index < frames; index += 1) {
                CGRect bounds = [pack drawnBoundsOfSheet:sheet frame:index];
                if (CGRectIsNull(bounds)) {
                    [faults addObject:[NSString stringWithFormat:@"%@ %@ %ld empty", chibi, sheet, (long)index]];
                    continue;
                }
                drawn += 1;
                if (!CGRectContainsRect(square, ThinnyFrameInView(chibi, sheet, bounds, scale))) {
                    [faults addObject:[NSString stringWithFormat:@"%@ %@ %ld", chibi, sheet, (long)index]];
                }
            }
        }
    }
    if (drawn == 0) {
        [faults addObject:@"nothing drawn"];
    }
    if (faults.count > 6) {
        faults = [[faults subarrayWithRange:NSMakeRange(0, 6)] mutableCopy];
        [faults addObject:@"..."];
    }
    return [NSString stringWithFormat:@"%@ %ld", faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "], (long)drawn];
}

// The runs of one colour along the lines of a bitmap (its rows, or its columns when `down` is set),
// where a pixel of a sheet covers `art` pixels of the screen: the runs that touch neither end of
// their line and are not a whole number of them. A sheet drawn with smoothing, or at a rate that
// cuts a pixel in two, has some; one drawn without, none.
static NSArray<NSString *> *ThinnyRunFaults(CGContextRef ctx, NSInteger side, NSInteger art, BOOL down) {
    const uint8_t *bytes = CGBitmapContextGetData(ctx);
    size_t stride = CGBitmapContextGetBytesPerRow(ctx);
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    for (NSInteger line = 0; line < side && faults.count < 6; line += 1) {
        // A line of pixels: the row `line` read across, or the column `line` read down.
        #define THINNY_PIXEL(at) (bytes + (down ? (size_t)line * stride + (size_t)(at) * 4 : (size_t)(at) * stride + (size_t)line * 4))
        NSInteger start = 0;
        for (NSInteger at = 1; at <= side; at += 1) {
            BOOL same = at < side && memcmp(THINNY_PIXEL(at), THINNY_PIXEL(start), 4) == 0;
            if (same) {
                continue;
            }
            NSInteger run = at - start;
            // A run cut by an end of the bitmap (the window) may be any length.
            if (start > 0 && at < side && run % art != 0) {
                [faults addObject:[NSString stringWithFormat:@"%@ %ld at %ld: %ld", down ? @"column" : @"row", (long)line, (long)start, (long)run]];
            }
            start = at;
        }
        #undef THINNY_PIXEL
    }
    return faults;
}

// Whether a frame of a sheet is drawn in square pixels on a Retina screen: the frame is drawn in a
// bitmap of two pixels a point, and every run of one colour is a whole number of pixels of the
// sheet. It answers "ok <pixel of the sheet, in pixels of the screen>", or the first runs that are
// not.
static NSString *ThinnyCrispRuns(NSString *chibi, NSString *sheet, NSInteger index) {
    ThinnyChibiPack *pack = ThinnyPacks[chibi];
    if (!pack) {
        return @"nopack";
    }
    if ([pack frameCountOfSheet:sheet] <= 0) {
        return @"missing";
    }
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(chibi, sheet);
    NSInteger side = (NSInteger)(kSquare * 2);
    CGContextRef ctx = ThinnyBitmap(side, side, nil);
    CGContextScaleCTM(ctx, 2.0, 2.0);
    [pack drawSheet:sheet frame:index inContext:ctx tone:ThinnySlimeLookForMood(@"working").body];
    // A pixel of the sheet at the scale of the sheet, on two pixels a point: a whole number for the
    // packs in pixel art, which take no other rates than 1.5 and 1.
    NSInteger art = (NSInteger)lround(info.scale * 2.0);
    NSMutableArray<NSString *> *faults = [ThinnyRunFaults(ctx, side, art, NO) mutableCopy];
    [faults addObjectsFromArray:ThinnyRunFaults(ctx, side, art, YES)];
    CGContextRelease(ctx);
    if (faults.count > 6) {
        faults = [[faults subarrayWithRange:NSMakeRange(0, 6)] mutableCopy];
        [faults addObject:@"..."];
    }
    return [NSString stringWithFormat:@"%@ %ld", faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "], (long)art];
}

// Whether every frame stands inside the square through each clip of each pack, the sheet joining its
// size from the size of rest.
static NSString *ThinnyClipFits(void) {
    CGRect square = CGRectMake(0.0, 0.0, kSquare, kSquare);
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSInteger checked = 0;
    for (NSString *chibi in ThinnyLoaded()) {
        ThinnyChibiPack *pack = ThinnyPacks[chibi];
        CGFloat rest = ThinnyChibiRestScale(chibi);
        for (NSString *clip in ThinnyChibiInfoFor(chibi).clips) {
            NSString *sheet = ThinnyChibiSheetForClip(chibi, clip);
            if (!sheet) {
                continue;
            }
            NSTimeInterval duration = ThinnyChibiClipDuration(chibi, clip);
            for (NSTimeInterval elapsed = 0.0; elapsed < duration; elapsed += 1.0 / 60.0) {
                CGRect bounds = [pack drawnBoundsOfSheet:sheet frame:ThinnyChibiSheetFrame(chibi, sheet, elapsed, NO)];
                if (CGRectIsNull(bounds)) {
                    continue;
                }
                checked += 1;
                CGRect inView = ThinnyFrameInView(chibi, sheet, bounds, ThinnyChibiSheetScaleAt(chibi, sheet, elapsed, rest));
                if (!CGRectContainsRect(square, inView)) {
                    [faults addObject:[NSString stringWithFormat:@"%@ %@ %.2f", chibi, clip, elapsed]];
                }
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

// Whether every chibi stands inside the frame of the console: the five drawn in code, breathing,
// and every frame of every sheet of every pack at its scale, the sheet of the attack alone excepted
// (the one gesture of a pack that splashes: it may pass the frame).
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
    for (NSString *chibi in ThinnyLoaded()) {
        ThinnyChibiPack *pack = ThinnyPacks[chibi];
        NSString *attack = ThinnyChibiSheetOfRole(chibi, ThinnyChibiSheetRoleAct);
        for (NSString *sheet in ThinnyChibiSheets(chibi)) {
            NSInteger frames = [pack frameCountOfSheet:sheet];
            for (NSInteger index = 0; index < frames; index += 1) {
                CGRect bounds = [pack drawnBoundsOfSheet:sheet frame:index];
                if (CGRectIsNull(bounds)) {
                    [faults addObject:[NSString stringWithFormat:@"%@ %@ %ld empty", chibi, sheet, (long)index]];
                    continue;
                }
                checked += 1;
                CGRect inView = ThinnyFrameInView(chibi, sheet, bounds, ThinnyChibiSheetInfoFor(chibi, sheet).scale);
                if ([sheet isEqualToString:attack]) {
                    continue;
                }
                if (!CGRectContainsRect(frame, inView)) {
                    [faults addObject:[NSString stringWithFormat:@"%@ %@ %ld", chibi, sheet, (long)index]];
                }
            }
        }
    }
    if (faults.count > 6) {
        faults = [[faults subarrayWithRange:NSMakeRange(0, 6)] mutableCopy];
        [faults addObject:@"..."];
    }
    return [NSString stringWithFormat:@"%@ %ld", faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "], (long)checked];
}

// How many pixels the mark of a mood draws on its own, this many seconds into the mood, and whether
// every move of every mark stays inside the square: every mark of every pack is drawn alone in a
// square with room around it, at eighty moments of its first four seconds.
static NSArray<NSString *> *ThinnyMarks(void) {
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSInteger side = 3 * (NSInteger)kSquare;
    for (NSString *chibi in ThinnyLoaded()) {
        for (NSString *mood in kMoods) {
            ThinnyChibiMark mark = ThinnyChibiMarkFor(chibi, mood);
            CGPoint anchor = ThinnyChibiMarkSeat(chibi, mark);
            NSInteger shown = 0;
            for (NSInteger step = 0; step <= 80; step += 1) {
                NSTimeInterval into = step * 0.05;
                CGContextRef ctx = ThinnyBitmap(side, side, nil);
                CGContextTranslateCTM(ctx, kSquare, kSquare);
                ThinnyChibiArtDrawMark(ctx, mark, ThinnyChibiMarkFrameAt(mark, into), anchor);
                NSInteger inked = 0, outside = 0;
                ThinnyInkOf(ctx, &inked, &outside);
                CGContextRelease(ctx);
                if (outside > 0) {
                    [faults addObject:[NSString stringWithFormat:@"%@ %@ %.2f outside", chibi, mood, into]];
                }
                if (inked > 0) {
                    shown += 1;
                }
            }
            // A mark is shown at some moments and not at others (the exclamation blinks); a mark that
            // is never shown is not drawn at all.
            BOOL moving = mark != ThinnyChibiMarkNone;
            if (moving && shown == 0) {
                [faults addObject:[NSString stringWithFormat:@"%@ %@ never", chibi, mood]];
            }
            if (!moving && shown != 0) {
                [faults addObject:[NSString stringWithFormat:@"%@ %@ always", chibi, mood]];
            }
            [lines addObject:[NSString stringWithFormat:@"markshown\t%@\t%@\t%ld", chibi, mood, (long)shown]];
        }
    }
    [lines addObject:[NSString stringWithFormat:@"markverdict\t%@", faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "]]];
    return lines;
}

// The pixels the mark of a mood draws on its own, this many seconds into the mood.
static NSInteger ThinnyMarkInk(NSString *chibi, NSString *mood, NSTimeInterval into) {
    ThinnyChibiMark mark = ThinnyChibiMarkFor(chibi, mood);
    CGContextRef ctx = ThinnyBitmap((NSInteger)kSquare, (NSInteger)kSquare, nil);
    ThinnyChibiArtDrawMark(ctx, mark, ThinnyChibiMarkFrameAt(mark, into), ThinnyChibiMarkSeat(chibi, mark));
    NSInteger inked = 0;
    ThinnyInkOf(ctx, &inked, NULL);
    CGContextRelease(ctx);
    return inked;
}

#pragma mark - Images for eyes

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

// Every chibi by every mood, this many seconds into it, on a light wallpaper and on a dark one: two
// images, the second one named with "-dark".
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
                    ThinnyDrawState(inside, chibi, mood, kInto, 0.0);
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

// Every frame of a sheet of a pack, recoloured as it is at work, eight on a row.
static NSString *ThinnyStripOfSheet(NSString *chibi, NSString *sheet, NSString *path) {
    ThinnyChibiPack *pack = ThinnyPacks[chibi];
    if (!pack) {
        return @"nopack";
    }
    NSInteger frames = [pack frameCountOfSheet:sheet];
    if (frames == 0) {
        return @"missing";
    }
    NSInteger perRow = (NSInteger)ThinnyChibiSheetInfoFor(chibi, sheet).perRow;
    NSInteger rows = (NSInteger)ceil((CGFloat)frames / (CGFloat)perRow);
    CGContextRef ctx = ThinnyBitmap(perRow * (NSInteger)kSquare, rows * (NSInteger)kSquare, ThinnyShade(0x5b6470));
    for (NSInteger index = 0; index < frames; index += 1) {
        NSInteger column = index % perRow;
        NSInteger row = index / perRow;
        CGRect tile = CGRectMake(kSquare * column, kSquare * (rows - row - 1), kSquare, kSquare);
        ThinnyTile(ctx, tile, ^(CGContextRef inside) {
            [pack drawSheet:sheet frame:index inContext:inside tone:ThinnySlimeLookForMood(@"working").body];
        });
    }
    BOOL written = ThinnyWritePNG(ctx, path);
    CGContextRelease(ctx);
    return [NSString stringWithFormat:@"%@ %d", path, written];
}

// The eight states of a pack moment by moment: a row a state, twelve moments from its start to its
// third second, on the wallpaper of the desktop. What the floating chibi draws, read as a film.
static NSString *ThinnyStateStrip(NSString *chibi, NSString *path) {
    NSArray<NSNumber *> *moments = @[ @0.0, @0.15, @0.3, @0.5, @0.75, @1.0, @1.25, @1.5, @1.75, @2.0, @2.5, @3.0 ];
    CGFloat label = 112.0;
    CGFloat head = 20.0;
    NSInteger width = (NSInteger)(label + kSquare * moments.count);
    NSInteger height = (NSInteger)(head + kSquare * kMoods.count);
    CGContextRef ctx = ThinnyBitmap(width, height, ThinnyShade(0x5b6470));
    [moments enumerateObjectsUsingBlock:^(NSNumber *moment, NSUInteger column, BOOL *stop) {
        ThinnyLabel(ctx, [NSString stringWithFormat:@"%@ s", moment], CGPointMake(label + kSquare * column + 4.0, (CGFloat)height - 15.0), ThinnyShade(0xf3f1ea));
    }];
    [kMoods enumerateObjectsUsingBlock:^(NSString *mood, NSUInteger row, BOOL *stop) {
        CGFloat top = kSquare * (kMoods.count - row - 1);
        ThinnyChibiMark mark = ThinnyChibiMarkFor(chibi, mood);
        ThinnyLabel(ctx, mark == ThinnyChibiMarkNone ? mood : [NSString stringWithFormat:@"%@ (%@)", mood, ThinnyMarkWord(mark)],
                    CGPointMake(4.0, top + kSquare - 6.0 - 14.0), ThinnyShade(0xf3f1ea));
        [moments enumerateObjectsUsingBlock:^(NSNumber *moment, NSUInteger column, BOOL *stop) {
            ThinnyTile(ctx, CGRectMake(label + kSquare * column, top, kSquare, kSquare), ^(CGContextRef inside) {
                ThinnyDrawState(inside, chibi, mood, moment.doubleValue, 0.0);
            });
        }];
    }];
    BOOL written = ThinnyWritePNG(ctx, path);
    CGContextRelease(ctx);
    return [NSString stringWithFormat:@"%@ %d", path, written];
}

// A frame of a sheet of a pack in pixel art, drawn as on a Retina screen (two pixels a point) in an
// image of the square of 128 points, on the wallpaper of the desktop: for eyes to see.
static NSString *ThinnyCrispImage(NSString *chibi, NSString *sheet, NSInteger index, NSString *path) {
    ThinnyChibiPack *pack = ThinnyPacks[chibi];
    if (!pack) {
        return @"nopack";
    }
    if ([pack frameCountOfSheet:sheet] <= 0) {
        return @"missing";
    }
    NSInteger side = (NSInteger)(kSquare * 2);
    CGContextRef ctx = ThinnyBitmap(side, side, ThinnyShade(0x5b6470));
    CGContextScaleCTM(ctx, 2.0, 2.0);
    [pack drawSheet:sheet frame:index inContext:ctx tone:ThinnySlimeLookForMood(@"working").body];
    BOOL written = ThinnyWritePNG(ctx, path);
    CGContextRelease(ctx);
    return [NSString stringWithFormat:@"%@ %d", path, written];
}

#pragma mark - main

// Everything written to the standard input, up to its end. Read through poll rather than through
// NSFileHandle: a pipe that nothing was written to yet, or that a runner hands over non-blocking,
// is waited for and not an error.
#pragma mark - The life of a chibi

// The five gestures of the body of a pack: clips without a sheet, played over the sheet of the mood.
static NSArray<NSString *> *ThinnyBodyGestures(void) {
    return @[ @"wiggle", @"peek", @"stretch", @"turn", @"bounce" ];
}

// The drawn pixels of every frame of a sheet, in the square of 128 points, at the scale of the
// sheet (a null rectangle for a frame without pixels). Read once: the pixels of a frame are not
// decoded again for every moment of a gesture.
static NSArray<NSValue *> *ThinnyFramesInView(NSString *chibi, NSString *sheet) {
    ThinnyChibiPack *pack = ThinnyPacks[chibi];
    CGFloat scale = ThinnyChibiSheetInfoFor(chibi, sheet).scale;
    NSMutableArray<NSValue *> *frames = [NSMutableArray array];
    for (NSInteger index = 0; index < [pack frameCountOfSheet:sheet]; index += 1) {
        CGRect drawn = [pack drawnBoundsOfSheet:sheet frame:index];
        [frames addObject:[NSValue valueWithRect:CGRectIsNull(drawn) ? drawn : ThinnyFrameInView(chibi, sheet, drawn, scale)]];
    }
    return frames;
}

// Whether every gesture of the body of every pack keeps every frame of the sheets of the three moods
// where it plays inside the square of 128 points, stood as the view stands it, and how many poses
// were read.
static NSString *ThinnyFidgetFits(void) {
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    NSInteger read = 0;
    for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
        if (!info.sheets || !ThinnyPacks[info.identifier]) {
            continue;
        }
        for (NSString *mood in @[ @"idle", @"working", @"thinking" ]) {
            NSString *sheet = ThinnyChibiSheetOfRole(info.identifier, ThinnyChibiStateFor(mood).role);
            NSArray<NSValue *> *frames = ThinnyFramesInView(info.identifier, sheet);
            for (NSString *gesture in ThinnyBodyGestures()) {
                NSTimeInterval seconds = ThinnyChibiClipDuration(info.identifier, gesture);
                for (NSInteger step = 0; step * 0.02 <= seconds + 0.0001; step += 1) {
                    CGAffineTransform stand = ThinnyChibiSheetStand(ThinnyChibiGesturePose(gesture, step * 0.02));
                    for (NSInteger frame = 0; frame < (NSInteger)frames.count; frame += 1) {
                        CGRect rest = frames[(NSUInteger)frame].rectValue;
                        if (CGRectIsNull(rest)) {
                            continue;
                        }
                        CGRect stood = CGRectApplyAffineTransform(rest, stand);
                        read += 1;
                        if (CGRectGetMinX(stood) < -0.01 || CGRectGetMaxX(stood) > kSquare + 0.01 ||
                            CGRectGetMinY(stood) < -0.01 || CGRectGetMaxY(stood) > kSquare + 0.01) {
                            NSString *fault = [NSString stringWithFormat:@"%@ %@ %@ %.2f frame %ld", info.identifier, mood, gesture, step * 0.02, (long)frame];
                            if (![faults containsObject:fault]) {
                                [faults addObject:fault];
                            }
                        }
                    }
                }
            }
        }
    }
    NSString *head = [NSString stringWithFormat:@"%@ %ld", faults.count > 0 ? @"faults" : @"ok", (long)read];
    return faults.count > 0 ? [[head stringByAppendingString:@" | "] stringByAppendingString:[faults componentsJoinedByString:@"; "]] : head;
}

// How far the gestures of the body carry the frames of the three moods of every pack beyond each
// side of the square, at the worst of their moments, once their turn, their scaling and their rise
// are damped by the three factors given (1 keeps the gesture as keyed for the Slime): what tells
// which side gives way when the fit above fails, and how much to damp. One line a pack and a
// gesture: left, right, bottom, top.
static NSArray<NSString *> *ThinnyFidgetRoom(CGFloat turn, CGFloat scaling, CGFloat rise) {
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
        if (!info.sheets || !ThinnyPacks[info.identifier]) {
            continue;
        }
        for (NSString *gesture in ThinnyBodyGestures()) {
            CGFloat beyond[4] = { 0.0, 0.0, 0.0, 0.0 };
            NSTimeInterval seconds = ThinnyChibiClipDuration(info.identifier, gesture);
            for (NSString *mood in @[ @"idle", @"working", @"thinking" ]) {
                NSString *sheet = ThinnyChibiSheetOfRole(info.identifier, ThinnyChibiStateFor(mood).role);
                NSArray<NSValue *> *frames = ThinnyFramesInView(info.identifier, sheet);
                for (NSInteger step = 0; step * 0.02 <= seconds + 0.0001; step += 1) {
                    ThinnyChibiPose pose = ThinnyChibiGesturePose(gesture, step * 0.02);
                    pose.rotate *= turn;
                    pose.sx = 1.0 + (pose.sx - 1.0) * scaling;
                    pose.sy = 1.0 + (pose.sy - 1.0) * scaling;
                    pose.dy *= rise;
                    CGAffineTransform stand = ThinnyChibiSheetStand(pose);
                    for (NSValue *frame in frames) {
                        CGRect rest = frame.rectValue;
                        if (CGRectIsNull(rest)) {
                            continue;
                        }
                        CGRect stood = CGRectApplyAffineTransform(rest, stand);
                        beyond[0] = MAX(beyond[0], -CGRectGetMinX(stood));
                        beyond[1] = MAX(beyond[1], CGRectGetMaxX(stood) - kSquare);
                        beyond[2] = MAX(beyond[2], -CGRectGetMinY(stood));
                        beyond[3] = MAX(beyond[3], CGRectGetMaxY(stood) - kSquare);
                    }
                }
            }
            [lines addObject:[NSString stringWithFormat:@"%@\t%@\t%.2f\t%.2f\t%.2f\t%.2f", info.identifier, gesture, beyond[0], beyond[1], beyond[2], beyond[3]]];
        }
    }
    return lines;
}

static NSData *ThinnyReadInput(void) {
    NSMutableData *input = [NSMutableData data];
    struct pollfd descriptor = { STDIN_FILENO, POLLIN, 0 };
    char buffer[65536];
    for (;;) {
        int ready = poll(&descriptor, 1, -1);
        if (ready < 0) {
            if (errno == EINTR) {
                continue;
            }
            break;
        }
        ssize_t count = read(STDIN_FILENO, buffer, sizeof(buffer));
        if (count > 0) {
            [input appendBytes:buffer length:(NSUInteger)count];
        } else if (!(count < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK))) {
            // The end of the input (nothing left to read), or an error that waiting will not fix.
            break;
        }
    }
    return input;
}

int main(void) {
    @autoreleasepool {
        ThinnySetInterfaceLanguage(@"fr");
        ThinnySetAssistantName(@"Thinny");
        NSString *fromEnvironment = [[NSProcessInfo processInfo] environment][@"THINNY_CHIBI_PACK"];
        ThinnyPacks = [NSMutableDictionary dictionary];
        if (fromEnvironment.length > 0) {
            ThinnyLoadPacks(fromEnvironment);
        }

        NSData *all = ThinnyReadInput();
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
            NSString *fifth = parts.count > 4 ? parts[4] : @"";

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
                [out addObject:ThinnyChibiClipName(second, third)];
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
            } else if ([command isEqualToString:@"keysverdict"]) {
                for (NSString *clip in ThinnyChibiInfoFor(@"slime").clips) {
                    [out addObject:[NSString stringWithFormat:@"%@ %@", clip, ThinnyVerdict(clip)]];
                }
            } else if ([command isEqualToString:@"covered"]) {
                ThinnyChibiPose pose = ThinnyChibiGesturePose(third, fourth.doubleValue);
                CGRect covered = ThinnyCovered(second, pose, parts.count > 5 ? parts[5].doubleValue : 0.0);
                [out addObject:[NSString stringWithFormat:@"%.2f %.2f %.2f %.2f %.2f %.2f | %@ | top %.2f left %.2f", pose.dx, pose.dy, pose.sx, pose.sy,
                                pose.rotate, pose.sway, ThinnyRectText(covered), CGRectGetMaxY(covered), CGRectGetMinX(covered)]];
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
            } else if ([command isEqualToString:@"packs"]) {
                [out addObject:ThinnyLoadPacks(second)];
            } else if ([command isEqualToString:@"sheets"]) {
                for (NSString *sheet in ThinnyChibiSheets(second)) {
                    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(second, sheet);
                    [out addObject:[NSString stringWithFormat:@"%@\t%ld\t%.4f\t%.0f %.0f\t%ld\t%.0f %.0f\t%g %g\t%.4f", sheet, (long)info.frames,
                                    info.fps, info.cell.width, info.cell.height, (long)info.perRow, info.sheet.width, info.sheet.height,
                                    info.pivot.x, info.pivot.y, info.scale]];
                }
            } else if ([command isEqualToString:@"sheetfor"]) {
                [out addObject:ThinnyChibiSheetForClip(second, third) ?: @"-"];
            } else if ([command isEqualToString:@"framerect"]) {
                [out addObject:ThinnyRectText(ThinnyChibiSheetFrameRect(second, third, fourth.integerValue))];
            } else if ([command isEqualToString:@"cellinview"]) {
                [out addObject:ThinnyRectText(ThinnyChibiSheetCellRectInView(second, third))];
            } else if ([command isEqualToString:@"frame"]) {
                [out addObject:[NSString stringWithFormat:@"%ld", (long)ThinnyChibiSheetFrame(second, third, fourth.doubleValue, [fifth isEqualToString:@"1"])]];
            } else if ([command isEqualToString:@"scale"]) {
                [out addObject:[NSString stringWithFormat:@"%.4f", ThinnyChibiSheetScaleAt(second, third, fourth.doubleValue, fifth.doubleValue)]];
            } else if ([command isEqualToString:@"restscale"]) {
                [out addObject:[NSString stringWithFormat:@"%.4f", ThinnyChibiRestScale(second)]];
            } else if ([command isEqualToString:@"states"]) {
                for (NSString *mood in kMoods) {
                    ThinnyChibiState state = ThinnyChibiStateFor(mood);
                    [out addObject:[NSString stringWithFormat:@"%@\t%ld\t%.4f\t%.4f\t%@", mood, (long)state.role, state.rate, state.replay, ThinnyMarkWord(state.mark)]];
                }
            } else if ([command isEqualToString:@"stateframe"]) {
                ThinnyChibiStateFrame state = ThinnyChibiStateFrameAt(second, third, fourth.doubleValue, fifth.doubleValue, parts.count > 5 ? parts[5].doubleValue : ThinnyChibiRestScale(second));
                [out addObject:[NSString stringWithFormat:@"%@\t%ld\t%.4f", ThinnyChibiSheetOfRole(second, state.role), (long)state.frame, state.scale]];
            } else if ([command isEqualToString:@"mark"]) {
                [out addObject:ThinnyMarkWord(ThinnyChibiMarkFor(second, third))];
            } else if ([command isEqualToString:@"anchor"]) {
                CGPoint anchor = ThinnyChibiMarkAnchor(second);
                [out addObject:[NSString stringWithFormat:@"%.4f %.4f", anchor.x, anchor.y]];
            } else if ([command isEqualToString:@"seat"]) {
                CGPoint seat = ThinnyChibiMarkSeat(second, ThinnyMarkOf(third));
                [out addObject:[NSString stringWithFormat:@"%.4f %.4f", seat.x, seat.y]];
            } else if ([command isEqualToString:@"markframe"]) {
                ThinnyChibiMark mark = ThinnyMarkOf(second);
                ThinnyChibiMarkFrame frame = ThinnyChibiMarkFrameAt(mark, third.doubleValue);
                NSMutableArray<NSString *> *letters = [NSMutableArray array];
                for (NSInteger index = 0; index < frame.letterCount; index += 1) {
                    [letters addObject:[NSString stringWithFormat:@"%.4f %.4f %.4f %.4f", frame.letters[index].x, frame.letters[index].y,
                                        frame.letters[index].size, frame.letters[index].alpha]];
                }
                [out addObject:[NSString stringWithFormat:@"%d\t%.4f\t%.4f %.4f %.4f\t%ld\t%.4f %.4f %.4f\t%ld\t%@", frame.shown, frame.lift,
                                frame.dots[0], frame.dots[1], frame.dots[2], (long)frame.barCount, frame.bars[0], frame.bars[1], frame.bars[2],
                                (long)frame.letterCount, [letters componentsJoinedByString:@";"]]];
            } else if ([command isEqualToString:@"markgeometry"]) {
                // Every number of the geometry of the marks, in the order of AVATAR_MARK of the shared package.
                [out addObject:ThinnyNumbers(@[
                    @(ThinnyChibiMarkBubble.width), @(ThinnyChibiMarkBubble.height), @(ThinnyChibiMarkBubbleStroke),
                    @(ThinnyChibiMarkTailFrom), @(ThinnyChibiMarkTailTo), @(ThinnyChibiMarkTailTip.x), @(ThinnyChibiMarkTailTip.y),
                    @(ThinnyChibiMarkTrail[0].x), @(ThinnyChibiMarkTrail[0].y), @(ThinnyChibiMarkTrailRadius[0]),
                    @(ThinnyChibiMarkTrail[1].x), @(ThinnyChibiMarkTrail[1].y), @(ThinnyChibiMarkTrailRadius[1]), @(ThinnyChibiMarkTrailStroke),
                    @(ThinnyChibiMarkDotSpan), @(ThinnyChibiMarkDotRadius), @(ThinnyChibiMarkBarSpan), @(ThinnyChibiMarkBarWidth),
                    @(ThinnyChibiMarkBarLeast), @(ThinnyChibiMarkBarMost), @(ThinnyChibiMarkAskArc.x), @(ThinnyChibiMarkAskArc.y),
                    @(ThinnyChibiMarkAskRadius), @(ThinnyChibiMarkAskFrom), @(ThinnyChibiMarkAskTo), @(ThinnyChibiMarkAskStem.x),
                    @(ThinnyChibiMarkAskStem.y), @(ThinnyChibiMarkAskDot.x), @(ThinnyChibiMarkAskDot.y), @(ThinnyChibiMarkSignRadius),
                    @(ThinnyChibiMarkSignStroke), @(ThinnyChibiMarkErrorStem[0].x), @(ThinnyChibiMarkErrorStem[0].y),
                    @(ThinnyChibiMarkErrorStem[1].x), @(ThinnyChibiMarkErrorStem[1].y), @(ThinnyChibiMarkErrorDot.x), @(ThinnyChibiMarkErrorDot.y),
                    @(ThinnyChibiMarkSleepSeats[0].x), @(ThinnyChibiMarkSleepSeats[0].y), @(ThinnyChibiMarkSleepSeats[1].x),
                    @(ThinnyChibiMarkSleepSeats[1].y), @(ThinnyChibiMarkSleepSeats[2].x), @(ThinnyChibiMarkSleepSeats[2].y),
                    @(ThinnyChibiMarkSleepSize), @(ThinnyChibiMarkSleepGrow), @(ThinnyChibiMarkSleepWidth), @(ThinnyChibiMarkSleepStroke),
                    @(ThinnyChibiMarkMove),
                ])];
            } else if ([command isEqualToString:@"markink"]) {
                [out addObject:[NSString stringWithFormat:@"%ld", (long)ThinnyMarkInk(second, third, fourth.doubleValue)]];
            } else if ([command isEqualToString:@"packfits"]) {
                [out addObject:ThinnyPackFits()];
            } else if ([command isEqualToString:@"crisp"]) {
                [out addObject:ThinnyChibiPackIsCrisp(second) ? @"1" : @"0"];
            } else if ([command isEqualToString:@"crispruns"]) {
                [out addObject:ThinnyCrispRuns(second, third, fourth.integerValue)];
            } else if ([command isEqualToString:@"crispimage"]) {
                [out addObject:ThinnyCrispImage(second, third, fourth.integerValue, parts[4])];
            } else if ([command isEqualToString:@"clipfits"]) {
                [out addObject:ThinnyClipFits()];
            } else if ([command isEqualToString:@"framefits"]) {
                [out addObject:ThinnyFrameFits()];
            } else if ([command isEqualToString:@"marks"]) {
                [out addObjectsFromArray:ThinnyMarks()];
            } else if ([command isEqualToString:@"drawnfits"]) {
                [out addObject:ThinnyDrawnFits()];
            } else if ([command isEqualToString:@"inked"]) {
                [out addObjectsFromArray:ThinnyInked()];
            } else if ([command isEqualToString:@"grid"]) {
                [out addObjectsFromArray:ThinnyGrid(second)];
            } else if ([command isEqualToString:@"strips"]) {
                [out addObjectsFromArray:ThinnyStrips(second)];
            } else if ([command isEqualToString:@"packstrip"]) {
                [out addObject:ThinnyStripOfSheet(second, third, fourth)];
            } else if ([command isEqualToString:@"statestrip"]) {
                [out addObject:ThinnyStateStrip(second, third)];
            } else if ([command isEqualToString:@"fidgetsin"]) {
                [out addObject:ThinnyChibiFidgetsIn(second) ? @"1" : @"0"];
            } else if ([command isEqualToString:@"fidgets"]) {
                [out addObject:[ThinnyChibiFidgetClips(second, third) componentsJoinedByString:@" "]];
            } else if ([command isEqualToString:@"fidgetfits"]) {
                [out addObject:ThinnyFidgetFits()];
            } else if ([command isEqualToString:@"fidgetroom"]) {
                [out addObjectsFromArray:ThinnyFidgetRoom(second.doubleValue, third.doubleValue, fourth.doubleValue)];
            } else if ([command isEqualToString:@"stand"]) {
                // The matrix of the pose of a gesture, read at a moment: a, b, c, d, tx, ty.
                CGAffineTransform stand = ThinnyChibiSheetStand(ThinnyChibiGesturePose(second, third.doubleValue));
                [out addObject:ThinnyNumbers(@[ @(stand.a), @(stand.b), @(stand.c), @(stand.d), @(stand.tx), @(stand.ty) ])];
            } else if ([command isEqualToString:@"occasions"]) {
                [out addObject:[ThinnyChibiOccasions() componentsJoinedByString:@" "]];
            } else if ([command isEqualToString:@"phrases"]) {
                for (ThinnyChibiOccasion occasion in ThinnyChibiOccasions()) {
                    [out addObject:[NSString stringWithFormat:@"%@\t%ld\t%ld", occasion, (long)ThinnyChibiPhrases(occasion, @"fr").count,
                                    (long)ThinnyChibiPhrases(occasion, @"en").count]];
                }
            } else if ([command isEqualToString:@"phrase"]) {
                // phrase, an occasion, an index: the language of the interface (the command "lang") chooses the words.
                [out addObject:ThinnyChibiPhraseAt(second, third.integerValue)];
            } else if ([command isEqualToString:@"occasionof"]) {
                [out addObject:ThinnyChibiOccasionOfMood(second) ?: @"-"];
            } else if ([command isEqualToString:@"occasionofevent"]) {
                [out addObject:ThinnyChibiOccasionOfEvent(second)];
            } else if ([command isEqualToString:@"sayseconds"]) {
                [out addObject:[NSString stringWithFormat:@"%.4f", ThinnyChibiSaySeconds(second)]];
            } else if ([command isEqualToString:@"sayevery"]) {
                [out addObject:ThinnyNumbers(@[ @(ThinnyChibiSaySoonest), @(ThinnyChibiSaySpread), @(ThinnyChibiSaySleepEvery), @(ThinnyChibiSayEventLeast),
                                                @(ThinnyChibiSayLeast), @(ThinnyChibiSayMost) ])];
            } else if ([command isEqualToString:@"saysize"]) {
                CGSize size = [ThinnyChibiSpeechPanel sizeForPhrase:second];
                [out addObject:[NSString stringWithFormat:@"%.4f %.4f", size.width, size.height]];
            } else if ([command isEqualToString:@"sayimage"]) {
                // A phrase, whether the tail points down, and where to write the bubble.
                BOOL written = [ThinnyChibiSpeechPanel writePhrase:second tailDown:[third isEqualToString:@"1"] toURL:[NSURL fileURLWithPath:fourth]];
                [out addObject:written ? @"ok" : @"missing"];
            }
        }

        NSString *result = [[out componentsJoinedByString:@"\n"] stringByAppendingString:@"\n"];
        const char *utf8 = result.UTF8String;
        fwrite(utf8, 1, strlen(utf8), stdout);
    }
    return 0;
}
