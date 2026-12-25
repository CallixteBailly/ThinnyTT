#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <ImageIO/ImageIO.h>
#import "ThinnyInkOverlay.h"

// The probe of the ink (D11, D12, D14): one command per line of stdin, one line of stdout per
// answer. The frames and the arrows are computed on a display of 800 x 600; the render command
// writes the marks into a PNG on a light ground and on a dark grey ground; the overlay cases
// apply one event, read the panels and clear at once, so no visible panel is ever left on a
// screen. The probe never moves the pointer, never clicks, never plays a sound.

// The value of a `key=value` word among the parts of a line.
static NSString *InkArgValue(NSArray<NSString *> *parts, NSString *key) {
    NSString *prefix = [key stringByAppendingString:@"="];
    for (NSString *part in parts) {
        if ([part hasPrefix:prefix]) {
            return [part substringFromIndex:prefix.length];
        }
    }
    return nil;
}

static CGFloat InkArgNumber(NSArray<NSString *> *parts, NSString *key) {
    NSString *value = InkArgValue(parts, key);
    return value ? value.doubleValue : 0.0;
}

static NSDictionary *InkPointValue(CGFloat x, CGFloat y) {
    return @{@"x": @(x), @"y": @(y)};
}

static NSDictionary *InkRectValue(CGFloat x, CGFloat y, CGFloat w, CGFloat h) {
    return @{@"x": @(x), @"y": @(y), @"width": @(w), @"height": @(h)};
}

static NSString *InkPair(NSString *name, CGFloat x, CGFloat y) {
    return [NSString stringWithFormat:@"%@=%lld,%lld", name, (long long)lround(x), (long long)lround(y)];
}

// The fixed accent of the probe: the blue of the system controls, so the picture does not depend
// on the accent colour the owner picked on this Mac.
static NSColor *InkProbeAccent(void) {
    return [NSColor colorWithSRGBRed:10.0 / 255.0 green:132.0 / 255.0 blue:255.0 / 255.0 alpha:1.0];
}

// A quiet backdrop that reads as a screen being annotated: a plain ground, one window with its
// title band, one row, one side panel and two buttons. Neutral greys only.
static void InkMockScreen(CGContextRef ctx, CGRect canvas, BOOL dark) {
    CGContextSetRGBFillColor(ctx, dark ? 0.20 : 0.955, dark ? 0.20 : 0.95, dark ? 0.21 : 0.945, 1.0);
    CGContextFillRect(ctx, canvas);

    CGRect window = CGRectMake(60.0, 60.0, 680.0, 480.0);
    CGContextSetRGBFillColor(ctx, dark ? 0.27 : 1.0, dark ? 0.27 : 1.0, dark ? 0.28 : 1.0, 1.0);
    CGContextFillRect(ctx, window);
    CGContextSetRGBStrokeColor(ctx, dark ? 0.40 : 0.78, dark ? 0.40 : 0.78, dark ? 0.41 : 0.78, 1.0);
    CGContextSetLineWidth(ctx, 1.0);
    CGContextStrokeRect(ctx, window);

    // The title band sits at the top of the window in these top-left coordinates.
    CGContextSetRGBFillColor(ctx, dark ? 0.31 : 0.93, dark ? 0.31 : 0.93, dark ? 0.32 : 0.93, 1.0);
    CGContextFillRect(ctx, CGRectMake(window.origin.x, window.origin.y, window.size.width, 36.0));

    // A row on the left (the highlight goes over it) and a panel on the right (the circle goes
    // around it), then two buttons at the foot.
    CGPathRef row = CGPathCreateWithRoundedRect(CGRectMake(90.0, 240.0, 280.0, 90.0), 8.0, 8.0, NULL);
    CGContextSetRGBFillColor(ctx, dark ? 0.33 : 0.90, dark ? 0.33 : 0.90, dark ? 0.34 : 0.90, 1.0);
    CGContextAddPath(ctx, row);
    CGContextFillPath(ctx);
    CGPathRelease(row);

    CGPathRef panel = CGPathCreateWithRoundedRect(CGRectMake(560.0, 230.0, 170.0, 110.0), 8.0, 8.0, NULL);
    CGContextAddPath(ctx, panel);
    CGContextFillPath(ctx);
    CGPathRelease(panel);

    CGPathRef left = CGPathCreateWithRoundedRect(CGRectMake(300.0, 480.0, 84.0, 28.0), 6.0, 6.0, NULL);
    CGContextAddPath(ctx, left);
    CGContextFillPath(ctx);
    CGPathRelease(left);

    CGPathRef right = CGPathCreateWithRoundedRect(CGRectMake(396.0, 480.0, 84.0, 28.0), 6.0, 6.0, NULL);
    CGContextAddPath(ctx, right);
    CGContextFillPath(ctx);
    CGPathRelease(right);
}

// The marks on one sheet, laid out like the marks the assistant leaves while it guides. The ring
// follows its rect with a margin of 6: it circles the right button of the row at the foot.
static NSArray<NSDictionary *> *InkDemoShapes(void) {
    return @[
        @{@"id": @"demo-point", @"kind": @"point", @"tip": InkPointValue(120.0, 380.0)},
        @{@"id": @"demo-target", @"kind": @"target", @"tip": InkPointValue(420.0, 150.0)},
        @{@"id": @"demo-circle", @"kind": @"circle", @"rect": InkRectValue(560.0, 230.0, 170.0, 110.0)},
        @{@"id": @"demo-highlight", @"kind": @"highlight", @"rect": InkRectValue(90.0, 240.0, 280.0, 90.0)},
        @{@"id": @"demo-arrow", @"kind": @"arrow",
          @"tip": InkPointValue(610.0, 480.0), @"tail": InkPointValue(450.0, 330.0)},
        @{@"id": @"demo-label", @"kind": @"label", @"rect": InkRectValue(90.0, 470.0, 0.0, 0.0),
          @"text": @"Cliquez ici"},
        @{@"id": @"demo-ring", @"kind": @"ring", @"rect": InkRectValue(396.0, 480.0, 84.0, 28.0)},
    ];
}

static BOOL InkWritePNG(CGImageRef image, NSString *path) {
    NSURL *url = [NSURL fileURLWithPath:path];
    CGImageDestinationRef destination =
        CGImageDestinationCreateWithURL((__bridge CFURLRef)url, CFSTR("public.png"), 1, NULL);
    if (!destination) {
        return NO;
    }
    CGImageDestinationAddImage(destination, image, NULL);
    BOOL ok = CGImageDestinationFinalize(destination);
    CFRelease(destination);
    return ok;
}

// One sheet: the mock screen under the ink, at two points per pixel, into a PNG.
static BOOL InkWriteSheet(NSString *path, BOOL dark, CGImageRef ink) {
    CGRect canvas = CGRectMake(0.0, 0.0, 800.0, 600.0);
    CGFloat scale = 2.0;
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(NULL, (size_t)canvas.size.width * scale,
                                             (size_t)canvas.size.height * scale, 8,
                                             (size_t)canvas.size.width * 4 * scale, space,
                                             kCGBitmapByteOrderDefault | kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    if (!ctx) {
        return NO;
    }
    CGContextScaleCTM(ctx, scale, scale);
    CGContextTranslateCTM(ctx, 0.0, canvas.size.height);
    CGContextScaleCTM(ctx, 1.0, -1.0); // top-left origin, points, like the ink events
    InkMockScreen(ctx, canvas, dark);
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, 0.0, canvas.size.height);
    CGContextScaleCTM(ctx, 1.0, -1.0); // an image draws bottom-up
    CGContextDrawImage(ctx, canvas, ink);
    CGContextRestoreGState(ctx);
    CGImageRef out = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    if (!out) {
        return NO;
    }
    BOOL ok = InkWritePNG(out, path);
    CGImageRelease(out);
    return ok;
}

static BOOL InkRenderShots(NSString *path) {
    CGColorRef accent = InkProbeAccent().CGColor;
    CGImageRef ink = ThinnyInkRender(InkDemoShapes(), CGRectMake(0.0, 0.0, 800.0, 600.0), accent);
    if (!ink) {
        return NO;
    }
    NSString *dark = [path stringByReplacingOccurrencesOfString:@"-light" withString:@"-dark"];
    if ([dark isEqualToString:path]) {
        dark = [NSString stringWithFormat:@"%@-dark.png", [path stringByDeletingPathExtension]];
    }
    BOOL ok = InkWriteSheet(path, NO, ink) && InkWriteSheet(dark, YES, ink);
    CGImageRelease(ink);
    return ok;
}

int main(void) {
    @autoreleasepool {
        NSApplication *app = [NSApplication sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyAccessory];

        ThinnyInkOverlay *overlay = [[ThinnyInkOverlay alloc] initWithAccent:InkProbeAccent()];
        CGRect display = CGRectMake(0.0, 0.0, 800.0, 600.0);

        NSData *all = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        NSString *source = [[NSString alloc] initWithData:all encoding:NSUTF8StringEncoding] ?: @"";
        NSMutableArray<NSString *> *out = [NSMutableArray array];

        for (NSString *rawLine in [source componentsSeparatedByString:@"\n"]) {
            NSString *line = [rawLine stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
            if (line.length == 0) {
                continue;
            }
            NSArray<NSString *> *parts = [line componentsSeparatedByString:@" "];
            NSString *command = parts.firstObject ?: @"";

            if ([command isEqualToString:@"frame"] && parts.count >= 3) {
                NSString *kind = parts[1];
                CGFloat x = InkArgNumber(parts, @"x");
                CGFloat y = InkArgNumber(parts, @"y");
                CGFloat w = InkArgNumber(parts, @"w");
                CGFloat h = InkArgNumber(parts, @"h");
                NSDictionary *shape = nil;
                if ([kind isEqualToString:@"point"] || [kind isEqualToString:@"target"] ||
                    [kind isEqualToString:@"arrow"]) {
                    shape = @{@"id": @"p", @"kind": kind, @"tip": InkPointValue(x, y)};
                } else {
                    shape = @{@"id": @"p", @"kind": kind, @"rect": InkRectValue(x, y, w, h)};
                }
                CGRect frame = ThinnyInkFrame(shape, display);
                if (CGRectIsNull(frame)) {
                    [out addObject:@"frame=null"];
                } else {
                    [out addObject:[NSString stringWithFormat:@"frame=%lld,%lld,%lld,%lld",
                                                             (long long)lround(frame.origin.x),
                                                             (long long)lround(frame.origin.y),
                                                             (long long)lround(frame.size.width),
                                                             (long long)lround(frame.size.height)]];
                }
            } else if ([command isEqualToString:@"arrow"] && parts.count >= 2) {
                CGFloat x = InkArgNumber(parts, @"x");
                CGFloat y = InkArgNumber(parts, @"y");
                NSDictionary *shape = @{@"id": @"a", @"kind": @"arrow", @"tip": InkPointValue(x, y)};
                CGPoint tip = CGPointZero;
                CGPoint tail = CGPointZero;
                ThinnyInkArrow(shape, display, &tip, &tail);
                [out addObject:[NSString stringWithFormat:@"%@ %@",
                                                          InkPair(@"tip", tip.x, tip.y),
                                                          InkPair(@"tail", tail.x, tail.y)]];
            } else if ([command isEqualToString:@"render"] && parts.count >= 2) {
                [out addObject:InkRenderShots(parts[1]) ? @"render=ok" : @"render=failed"];
            } else if ([command isEqualToString:@"overlay"] && parts.count >= 2) {
                NSString *what = parts[1];
                if ([what isEqualToString:@"apply"]) {
                    NSDictionary *event = @{
                        @"shapes": @[@{@"id": @"probe", @"kind": @"point", @"tip": InkPointValue(400.0, 300.0)}],
                        @"ttlMs": @4000,
                        @"clearAll": @NO,
                    };
                    [overlay apply:event];
            } else if ([what isEqualToString:@"applyclear"]) {
                // ttlMs 0 with no shape and clearAll true is the order to clear.
                NSDictionary *event = @{@"shapes": @[], @"ttlMs": @0, @"clearAll": @YES};
                [overlay apply:event];
            } else if ([what isEqualToString:@"bad"]) {
                // Shapes whose required numbers hold a null or a container are skipped whole:
                // the shell answers, nothing is drawn.
                NSDictionary *event = @{
                    @"shapes": @[
                        @{@"id": @"bad-point", @"kind": @"point",
                          @"tip": @{@"x": [NSNull null], @"y": @10}},
                        @{@"id": @"bad-circle", @"kind": @"circle",
                          @"rect": @{@"x": [NSNull null], @"y": @10, @"width": @10, @"height": @10}},
                        @{@"id": @"bad-ring", @"kind": @"ring",
                          @"rect": @{@"x": @10, @"y": @10, @"width": [NSNull null], @"height": @10}},
                        @{@"id": @"bad-highlight", @"kind": @"highlight", @"rect": @"not a rect"},
                        @{@"id": @"bad-arrow", @"kind": @"arrow", @"tip": @42},
                        @{@"id": @"bad-label", @"kind": @"label",
                          @"rect": @{@"x": @10, @"y": @10, @"width": @50, @"height": [NSNull null]},
                          @"text": @[]},
                        @"not a shape",
                    ],
                    @"ttlMs": @1000,
                    @"clearAll": @NO,
                };
                [overlay apply:event];
                [out addObject:@"bad=ok"];
            } else if ([what isEqualToString:@"badtail"]) {
                // An arrow whose optional tail (fromX, fromY) holds a null falls on the default
                // tail instead of killing the shell.
                NSDictionary *event = @{
                    @"shapes": @[@{@"id": @"bad-tail", @"kind": @"arrow",
                                   @"tip": InkPointValue(400.0, 300.0),
                                   @"fromX": [NSNull null], @"fromY": @10}],
                    @"ttlMs": @1000,
                    @"clearAll": @NO,
                };
                [overlay apply:event];
                [out addObject:@"badtail=ok"];
            } else if ([what isEqualToString:@"badclear"]) {
                // A clearAll that holds a container reads as false, without killing the shell.
                NSDictionary *event = @{@"shapes": @[], @"ttlMs": @0, @"clearAll": @[@NO]};
                [overlay apply:event];
                [out addObject:@"badclear=ok"];
            } else if ([what isEqualToString:@"probe"]) {
                // One target on the first screen, then the frame of its panel and the count of
                // its marks: the placement on screen is read by the test, and the event is
                // cleared at once after the probe.
                NSScreen *screen = NSScreen.screens.firstObject;
                NSDictionary *info = nil;
                NSRect screenFrame = NSZeroRect;
                if (screen) {
                    screenFrame = screen.frame;
                    CGFloat primaryHeight = [NSScreen.screens.firstObject frame].size.height;
                    CGPoint tip = CGPointMake(CGRectGetMidX(screenFrame),
                                              primaryHeight - screenFrame.origin.y -
                                                  screenFrame.size.height / 2.0);
                    NSDictionary *event = @{
                        @"shapes": @[@{@"id": @"probe", @"kind": @"target",
                                       @"tip": InkPointValue(tip.x, tip.y)}],
                        @"ttlMs": @4000,
                        @"clearAll": @NO,
                    };
                    [overlay apply:event];
                    NSNumber *displayId = screen.deviceDescription[@"NSScreenNumber"];
                    info = displayId ? [overlay infoForPanelOfDisplay:displayId] : nil;
                }
                if (!info) {
                    [out addObject:@"panel=absent"];
                } else {
                    NSRect panelFrame = [info[@"frame"] rectValue];
                    [out addObject:[NSString stringWithFormat:
                        @"panel=%lld,%lld,%lld,%lld sublayers=%lu screen=%lld,%lld,%lld,%lld",
                        (long long)lround(panelFrame.origin.x),
                        (long long)lround(panelFrame.origin.y),
                        (long long)lround(panelFrame.size.width),
                        (long long)lround(panelFrame.size.height),
                        (unsigned long)[info[@"sublayers"] unsignedIntegerValue],
                        (long long)lround(screenFrame.origin.x),
                        (long long)lround(screenFrame.origin.y),
                        (long long)lround(screenFrame.size.width),
                        (long long)lround(screenFrame.size.height)]];
                }
            } else if ([what isEqualToString:@"clear"]) {
                    [overlay clear];
                } else if ([what isEqualToString:@"panels"]) {
                    [out addObject:[NSString stringWithFormat:@"panels=%lu",
                                                              (unsigned long)overlay.visiblePanels.count]];
                }
            }
        }

        // Whatever the input did, no panel of ink stays behind.
        [overlay clear];

        NSString *result = [[out componentsJoinedByString:@"\n"] stringByAppendingString:@"\n"];
        const char *utf8 = result.UTF8String;
        fwrite(utf8, 1, strlen(utf8), stdout);
    }
    return 0;
}
