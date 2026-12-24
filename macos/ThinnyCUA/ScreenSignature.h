// ScreenSignature.h
// Read only helpers of thinny-cua shared with the test harness: the grid of the screen miniature,
// the pointer check that guards typing, and the pointer location. No state, no screen writes.
#import <CoreGraphics/CoreGraphics.h>

static const NSInteger THINNY_GRID_COLUMNS = 64;
static const NSInteger THINNY_GRID_ROWS = 36;

/// Mean luminance (0 to 255) of each cell of `image` drawn into the grid. `out` holds
/// columns * rows bytes. False when the image or its context is missing.
static BOOL ThinnyGridFromImage(CGImageRef image, UInt8 *out) {
    if (!image || !out) return NO;
    size_t width = (size_t)THINNY_GRID_COLUMNS;
    size_t height = (size_t)THINNY_GRID_ROWS;
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    if (!space) return NO;
    // 8 bits per component, premultiplied last, RGB: one opaque in memory miniature.
    CGContextRef ctx = CGBitmapContextCreate(NULL, width, height, 8, width * 4, space,
                                             kCGBitmapByteOrderDefault | kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    if (!ctx) return NO;
    CGContextSetRGBFillColor(ctx, 0, 0, 0, 1);
    CGContextFillRect(ctx, CGRectMake(0, 0, width, height));
    CGContextSetInterpolationQuality(ctx, kCGInterpolationMedium);
    CGContextDrawImage(ctx, CGRectMake(0, 0, width, height), image);
    const UInt8 *buf = (const UInt8 *)CGBitmapContextGetData(ctx);
    if (!buf) {
        CGContextRelease(ctx);
        return NO;
    }
    size_t bytesPerRow = CGBitmapContextGetBytesPerRow(ctx);
    for (NSInteger r = 0; r < THINNY_GRID_ROWS; r++) {
        // The buffer of the context stores its rows top down: row 0 of the grid is the top of the
        // image, and of the screen it comes from.
        const UInt8 *row = buf + (size_t)r * bytesPerRow;
        for (NSInteger c = 0; c < THINNY_GRID_COLUMNS; c++) {
            const UInt8 *px = row + (size_t)c * 4;
            double lum = 0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2] + 0.5;
            NSInteger v = (NSInteger)lum;
            if (v < 0) v = 0;
            if (v > 255) v = 255;
            out[r * THINNY_GRID_COLUMNS + c] = (UInt8)v;
        }
    }
    CGContextRelease(ctx);
    return YES;
}

/// True when `point` is further than `tolerance` points from `origin`.
static BOOL ThinnyPointerLeft(CGPoint origin, CGPoint point, CGFloat tolerance) {
    CGFloat dx = point.x - origin.x;
    CGFloat dy = point.y - origin.y;
    return (dx * dx + dy * dy) > tolerance * tolerance;
}

/// The pointer in global coordinates (origin at the top left), or CGPointZero.
static CGPoint ThinnyPointerLocation(void) {
    CGEventRef ev = CGEventCreate(NULL);
    if (!ev) return CGPointZero;
    CGPoint pt = CGEventGetLocation(ev);
    CFRelease(ev);
    return pt;
}
