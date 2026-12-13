#import <Cocoa/Cocoa.h>
#import <CoreGraphics/CoreGraphics.h>
#import <math.h>

static BOOL renderIconPNG(NSInteger pixelSize, NSString *destPath) {
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
                                                                    pixelsWide:pixelSize
                                                                    pixelsHigh:pixelSize
                                                                 bitsPerSample:8
                                                               samplesPerPixel:4
                                                                      hasAlpha:YES
                                                                      isPlanar:NO
                                                                colorSpaceName:NSCalibratedRGBColorSpace
                                                                   bytesPerRow:0
                                                                  bitsPerPixel:0];
    if (!rep) {
        return NO;
    }
    rep.size = NSMakeSize(pixelSize, pixelSize);

    NSGraphicsContext *nsCtx = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
    if (!nsCtx) {
        return NO;
    }

    [NSGraphicsContext saveGraphicsState];
    [NSGraphicsContext setCurrentContext:nsCtx];

    CGContextRef ctx = nsCtx.CGContext;
    CGFloat s = (CGFloat)pixelSize;

    // Clear transparent canvas
    CGContextClearRect(ctx, CGRectMake(0, 0, s, s));

    // macOS app icon rounded tile (inset ~8% for dock harmony)
    CGFloat pad = s * 0.085;
    CGRect tileRect = CGRectMake(pad, pad, s - pad * 2.0, s - pad * 2.0);
    CGFloat tileRadius = tileRect.size.width * 0.225;
    CGPathRef tilePath = CGPathCreateWithRoundedRect(tileRect, tileRadius, tileRadius, NULL);

    // Opaque flat dark background (#13161b)
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, tilePath);
    CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:0.075 green:0.086 blue:0.106 alpha:1.0].CGColor);
    CGContextFillPath(ctx);

    // Neutral gray border (#2a303b)
    CGContextAddPath(ctx, tilePath);
    CGContextSetStrokeColorWithColor(ctx, [NSColor colorWithSRGBRed:0.165 green:0.188 blue:0.231 alpha:1.0].CGColor);
    CGContextSetLineWidth(ctx, MAX(1.0, s * 0.014));
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
    CGPathRelease(tilePath);

    // Centered Slime body
    CGFloat cx = s * 0.5;
    CGFloat cy = s * 0.47;
    CGFloat rx = s * 0.27;
    CGFloat ry = s * 0.225;
    CGFloat baseY = cy - ry;
    CGFloat topY = cy + ry * 1.12;

    CGMutablePathRef slime = CGPathCreateMutable();
    CGPathMoveToPoint(slime, NULL, cx - rx * 0.72, baseY);
    CGPathAddCurveToPoint(slime, NULL,
                          cx - rx * 1.06, baseY + ry * 0.24,
                          cx - rx * 0.94, topY - ry * 0.12,
                          cx, topY);
    CGPathAddCurveToPoint(slime, NULL,
                          cx + rx * 0.94, topY - ry * 0.12,
                          cx + rx * 1.06, baseY + ry * 0.24,
                          cx + rx * 0.72, baseY);
    CGPathAddCurveToPoint(slime, NULL,
                          cx + rx * 0.34, baseY - ry * 0.18,
                          cx - rx * 0.34, baseY - ry * 0.18,
                          cx - rx * 0.72, baseY);
    CGPathCloseSubpath(slime);

    // Flat teal body fill
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, slime);
    CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:0.18 green:0.53 blue:0.51 alpha:1.0].CGColor);
    CGContextFillPath(ctx);

    // Flat lower shadow band clipped to slime body
    CGContextAddPath(ctx, slime);
    CGContextClip(ctx);
    CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:0.12 green:0.42 blue:0.41 alpha:1.0].CGColor);
    CGContextFillRect(ctx, CGRectMake(cx - rx * 1.2, baseY - ry * 0.3, rx * 2.4, ry * 0.72));

    // Crisp upper-left highlight pill
    CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.22].CGColor);
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, cx - rx * 0.38, cy + ry * 0.48);
    CGContextRotateCTM(ctx, 0.35);
    CGContextFillEllipseInRect(ctx, CGRectMake(-rx * 0.22, -ry * 0.10, rx * 0.44, ry * 0.20));
    CGContextRestoreGState(ctx);
    CGContextRestoreGState(ctx);

    CGPathRelease(slime);

    // Eyes and smile
    CGFloat eyeOffsetX = rx * 0.33;
    CGFloat eyeY = cy + ry * 0.14;
    CGFloat eyeW = rx * 0.20;
    CGFloat eyeH = rx * 0.25;
    NSColor *ink = [NSColor colorWithSRGBRed:0.07 green:0.09 blue:0.12 alpha:1.0];

    CGContextSaveGState(ctx);
    CGContextSetFillColorWithColor(ctx, ink.CGColor);
    CGContextFillEllipseInRect(ctx, CGRectMake(cx - eyeOffsetX - eyeW * 0.5, eyeY - eyeH * 0.5, eyeW, eyeH));
    CGContextFillEllipseInRect(ctx, CGRectMake(cx + eyeOffsetX - eyeW * 0.5, eyeY - eyeH * 0.5, eyeW, eyeH));

    // Catchlights
    if (pixelSize >= 32) {
        CGFloat dotS = rx * 0.07;
        CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:0.96 green:0.97 blue:0.99 alpha:1.0].CGColor);
        CGContextFillEllipseInRect(ctx, CGRectMake(cx - eyeOffsetX - dotS * 0.9, eyeY + dotS * 0.4, dotS, dotS));
        CGContextFillEllipseInRect(ctx, CGRectMake(cx + eyeOffsetX - dotS * 0.9, eyeY + dotS * 0.4, dotS, dotS));
    }

    // Calm smile
    CGFloat mouthY = cy - ry * 0.28;
    CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextSetLineWidth(ctx, MAX(1.2, s * 0.022));
    CGContextMoveToPoint(ctx, cx - rx * 0.20, mouthY + ry * 0.05);
    CGContextAddQuadCurveToPoint(ctx, cx, mouthY - ry * 0.16, cx + rx * 0.20, mouthY + ry * 0.05);
    CGContextStrokePath(ctx);

    // Three subtle orbiting session nodes (green, amber, slate) for sizes >= 64
    if (pixelSize >= 64) {
        CGFloat orbitR = s * 0.34;
        CGFloat nodeR = s * 0.036;
        CGFloat angles[3] = { (CGFloat)(M_PI * 0.78), (CGFloat)(M_PI * 0.24), (CGFloat)(M_PI * 0.50) };
        NSArray<NSColor *> *colors = @[
            [NSColor colorWithSRGBRed:0.22 green:0.76 blue:0.49 alpha:1.0],
            [NSColor colorWithSRGBRed:0.90 green:0.62 blue:0.18 alpha:1.0],
            [NSColor colorWithSRGBRed:0.46 green:0.62 blue:0.74 alpha:1.0]
        ];
        for (int i = 0; i < 3; i++) {
            CGFloat nx = cx + cos(angles[i]) * orbitR;
            CGFloat ny = cy + sin(angles[i]) * orbitR;
            CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:0.075 green:0.086 blue:0.106 alpha:1.0].CGColor);
            CGContextFillEllipseInRect(ctx, CGRectMake(nx - nodeR * 1.35, ny - nodeR * 1.35, nodeR * 2.7, nodeR * 2.7));
            CGContextSetFillColorWithColor(ctx, colors[i].CGColor);
            CGContextFillEllipseInRect(ctx, CGRectMake(nx - nodeR, ny - nodeR, nodeR * 2.0, nodeR * 2.0));
        }
    }
    CGContextRestoreGState(ctx);

    [NSGraphicsContext restoreGraphicsState];

    NSData *pngData = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    if (!pngData) {
        return NO;
    }
    return [pngData writeToFile:destPath atomically:YES];
}

int main(int argc, const char * argv[]) {
    @autoreleasepool {
        NSString *outputIcns = (argc >= 2)
            ? [NSString stringWithUTF8String:argv[1]]
            : @"AppIcon.icns";

        NSString *tempRoot = [NSTemporaryDirectory() stringByAppendingPathComponent:
                              [NSString stringWithFormat:@"ThinnyIcon-%@", [[NSUUID UUID] UUIDString]]];
        NSString *iconsetDir = [tempRoot stringByAppendingPathComponent:@"AppIcon.iconset"];

        NSFileManager *fm = [NSFileManager defaultManager];
        NSError *err = nil;
        if (![fm createDirectoryAtPath:iconsetDir withIntermediateDirectories:YES attributes:nil error:&err]) {
            fprintf(stderr, "Failed to create iconset dir: %s\n", err.localizedDescription.UTF8String);
            return 1;
        }

        typedef struct {
            const char *filename;
            NSInteger size;
        } IconSpec;

        IconSpec specs[] = {
            { "icon_16x16.png",      16 },
            { "icon_16x16@2x.png",   32 },
            { "icon_32x32.png",      32 },
            { "icon_32x32@2x.png",   64 },
            { "icon_128x128.png",    128 },
            { "icon_128x128@2x.png", 256 },
            { "icon_256x256.png",    256 },
            { "icon_256x256@2x.png", 512 },
            { "icon_512x512.png",    512 },
            { "icon_512x512@2x.png", 1024 }
        };

        size_t count = sizeof(specs) / sizeof(specs[0]);
        for (size_t i = 0; i < count; i++) {
            NSString *filePath = [iconsetDir stringByAppendingPathComponent:[NSString stringWithUTF8String:specs[i].filename]];
            if (!renderIconPNG(specs[i].size, filePath)) {
                fprintf(stderr, "Failed to render %s\n", specs[i].filename);
                [fm removeItemAtPath:tempRoot error:nil];
                return 1;
            }
        }

        NSString *parentDir = [outputIcns stringByDeletingLastPathComponent];
        if (parentDir.length > 0 && ![fm fileExistsAtPath:parentDir]) {
            [fm createDirectoryAtPath:parentDir withIntermediateDirectories:YES attributes:nil error:nil];
        }

        NSTask *task = [[NSTask alloc] init];
        task.executableURL = [NSURL fileURLWithPath:@"/usr/bin/iconutil"];
        task.arguments = @[ @"-c", @"icns", iconsetDir, @"-o", outputIcns ];
        if (![task launchAndReturnError:&err]) {
            fprintf(stderr, "Failed to invoke iconutil: %s\n", err.localizedDescription.UTF8String);
            [fm removeItemAtPath:tempRoot error:nil];
            return 1;
        }
        [task waitUntilExit];
        int status = task.terminationStatus;
        [fm removeItemAtPath:tempRoot error:nil];

        if (status != 0) {
            fprintf(stderr, "iconutil exited with status %d\n", status);
            return status;
        }
        printf("Generated %s\n", outputIcns.UTF8String);
        return 0;
    }
}
