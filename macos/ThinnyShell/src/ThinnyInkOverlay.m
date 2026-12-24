#import "ThinnyInkOverlay.h"

#import <QuartzCore/QuartzCore.h>
#import <CoreText/CoreText.h>

// The ink of the guide mode. The geometry at the top of this file holds to Foundation and
// CoreGraphics (CoreText for the words of a label), so a probe renders it into a bitmap without
// a window. The overlay under it owns the panels: one transparent NSPanel per display that has
// ink, layers for the marks, a fade of 160 ms in and out, and nothing else moves.

static const CGFloat kInkStroke = 3.0;          // the width of every stroke (D14)
static const CGFloat kInkHighlightBorder = 2.0; // the border of a highlight (D12)
static const CGFloat kInkHaloAlpha = 0.25;      // the halo of a dot, the fill of a highlight
static const CGFloat kInkFadeSeconds = 0.16;    // the fade in and out (D14)
static const CGFloat kInkPointDot = 10.0;       // the dot of a point mark (D12)
static const CGFloat kInkPointExtent = 32.0;    // the dot and its halo
static const CGFloat kInkRingDiameter = 28.0;   // the ring of a target (D11)
static const CGFloat kInkTargetExtent = 40.0;   // the ring and its cross
static const CGFloat kInkCrossReach = 20.0;     // the half length of the cross of a target
static const CGFloat kInkCircleMargin = 8.0;    // around the rect of a circle (D12)
static const CGFloat kInkRingMargin = 6.0;      // around the rect of a ring
static const CGFloat kInkArrowDx = 120.0;       // the default tail: 120 aside (D12)
static const CGFloat kInkArrowDy = 140.0;       // the default tail: 140 down (D12)
static const CGFloat kInkArrowHead = 12.0;      // the wings of the head
static const CGFloat kInkArrowSpread = 0.42;    // the half spread of the head, in radians
static const CGFloat kInkLabelHeight = 24.0;    // the pill of a label
static const CGFloat kInkLabelPad = 12.0;       // the words kept off the ends of the pill
static const CGFloat kInkLabelFont = 12.0;      // the size of the words of a label
static const double kInkDefaultTtlMs = 8000.0;  // when the event says nothing (D12)
static const NSTimeInterval kInkRetireDelay = 0.2; // after the fade out, the layers go away

#pragma mark - Small readers

static NSDictionary *InkDictValue(NSDictionary *shape, NSString *key) {
    id value = shape[key];
    return [value isKindOfClass:[NSDictionary class]] ? value : nil;
}

static BOOL InkGetPoint(NSDictionary *shape, NSString *key, CGPoint *out) {
    NSDictionary *dict = InkDictValue(shape, key);
    if (!dict || dict[@"x"] == nil || dict[@"y"] == nil) {
        return NO;
    }
    if (out) {
        *out = CGPointMake([dict[@"x"] doubleValue], [dict[@"y"] doubleValue]);
    }
    return YES;
}

static BOOL InkGetRect(NSDictionary *shape, CGRect *out) {
    NSDictionary *dict = InkDictValue(shape, @"rect");
    if (!dict || dict[@"x"] == nil || dict[@"y"] == nil) {
        return NO;
    }
    if (out) {
        *out = CGRectMake([dict[@"x"] doubleValue], [dict[@"y"] doubleValue],
                          [dict[@"width"] doubleValue], [dict[@"height"] doubleValue]);
    }
    return YES;
}

static NSString *InkKindOf(NSDictionary *shape) {
    id value = shape[@"kind"];
    return [value isKindOfClass:[NSString class]] ? value : @"";
}

// The words of a label: `text` on the wire, `caption` in the words of the tool (D12).
static NSString *InkTextOf(NSDictionary *shape) {
    id value = shape[@"text"];
    if (![value isKindOfClass:[NSString class]]) {
        value = shape[@"caption"];
    }
    return [value isKindOfClass:[NSString class]] ? value : @"";
}

// A shape stays inside its display: a frame that misses it is refused.
static CGRect InkClipToDisplay(CGRect frame, CGRect display) {
    if (CGRectIsNull(frame)) {
        return CGRectNull;
    }
    CGRect clipped = CGRectIntersection(frame, display);
    if (CGRectIsNull(clipped) || CGRectIsEmpty(clipped)) {
        return CGRectNull;
    }
    return clipped;
}

#pragma mark - Label measurement

static CTFontRef InkLabelFont(void) {
    return CTFontCreateUIFontForLanguage(kCTFontUIFontSystem, kInkLabelFont, NULL);
}

// The pill that holds the words: the width of the line, the height of the house style.
static CGSize InkLabelPillSize(NSString *text) {
    CGFloat width = 0.0;
    if (text.length > 0) {
        CTFontRef font = InkLabelFont();
        NSAttributedString *attributed = [[NSAttributedString alloc]
            initWithString:text
                attributes:@{(__bridge id)kCTFontAttributeName: (__bridge id)font}];
        CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)attributed);
        if (line) {
            width = CTLineGetTypographicBounds(line, NULL, NULL, NULL);
            CFRelease(line);
        }
        CFRelease(font);
    }
    return CGSizeMake(ceil(width) + 2 * kInkLabelPad, kInkLabelHeight);
}

#pragma mark - Geometry

CGRect ThinnyInkFrame(NSDictionary *shape, CGRect display) {
    if (!shape) {
        return CGRectNull;
    }
    NSString *kind = InkKindOf(shape);
    CGRect frame = CGRectNull;
    CGPoint tip = CGPointZero;

    if ([kind isEqualToString:@"point"] || [kind isEqualToString:@"target"]) {
        if (!InkGetPoint(shape, @"tip", &tip)) {
            return CGRectNull;
        }
        CGFloat extent = [kind isEqualToString:@"point"] ? kInkPointExtent : kInkTargetExtent;
        frame = CGRectMake(tip.x - extent / 2.0, tip.y - extent / 2.0, extent, extent);
    } else if ([kind isEqualToString:@"circle"]) {
        CGRect rect = CGRectNull;
        if (!InkGetRect(shape, &rect)) {
            return CGRectNull;
        }
        // An ellipse around the rect, 8 points of margin (D12).
        frame = CGRectInset(rect, -kInkCircleMargin, -kInkCircleMargin);
    } else if ([kind isEqualToString:@"ring"]) {
        CGRect rect = CGRectNull;
        if (!InkGetRect(shape, &rect)) {
            return CGRectNull;
        }
        // A ring around the rect: the circle that holds it, a few points of margin.
        CGFloat radius = 0.5 * hypot(rect.size.width, rect.size.height) + kInkRingMargin;
        frame = CGRectMake(CGRectGetMidX(rect) - radius, CGRectGetMidY(rect) - radius,
                           2.0 * radius, 2.0 * radius);
    } else if ([kind isEqualToString:@"highlight"]) {
        CGRect rect = CGRectNull;
        if (!InkGetRect(shape, &rect)) {
            return CGRectNull;
        }
        frame = rect;
    } else if ([kind isEqualToString:@"arrow"]) {
        if (!ThinnyInkArrow(shape, display, &tip, NULL)) {
            return CGRectNull;
        }
        CGPoint tail = CGPointZero;
        ThinnyInkArrow(shape, display, NULL, &tail);
        frame = CGRectMake(MIN(tip.x, tail.x), MIN(tip.y, tail.y),
                           fabs(tip.x - tail.x), fabs(tip.y - tail.y));
        frame = CGRectInset(frame, -(kInkArrowHead + kInkStroke), -(kInkArrowHead + kInkStroke));
    } else if ([kind isEqualToString:@"label"]) {
        CGRect rect = CGRectZero;
        if (!InkGetRect(shape, &rect) && !InkGetPoint(shape, @"tip", &tip)) {
            return CGRectNull;
        }
        CGPoint origin = InkGetRect(shape, &rect) ? rect.origin : tip;
        CGSize pill = InkLabelPillSize(InkTextOf(shape));
        frame = CGRectMake(origin.x, origin.y, pill.width, pill.height);
    } else {
        return CGRectNull;
    }
    return InkClipToDisplay(frame, display);
}

BOOL ThinnyInkArrow(NSDictionary *shape, CGRect display, CGPoint *tip, CGPoint *tail) {
    CGPoint tipPoint = CGPointZero;
    if (!InkGetPoint(shape, @"tip", &tipPoint)) {
        return NO;
    }
    CGPoint tailPoint = CGPointZero;
    if (InkGetPoint(shape, @"tail", &tailPoint)) {
        // The daemon chose the tail itself.
    } else if (shape[@"fromX"] != nil && shape[@"fromY"] != nil) {
        // The words of the tool: the tail under the names fromX, fromY (D12).
        tailPoint = CGPointMake([shape[@"fromX"] doubleValue], [shape[@"fromY"] doubleValue]);
    } else {
        // The default: 140 down and 120 aside, on the left first, on the right when the left
        // would leave the display, above then, and the centre of the display at last (D12).
        CGPoint candidates[3] = {
            CGPointMake(tipPoint.x - kInkArrowDx, tipPoint.y + kInkArrowDy),
            CGPointMake(tipPoint.x + kInkArrowDx, tipPoint.y + kInkArrowDy),
            CGPointMake(tipPoint.x - kInkArrowDx, tipPoint.y - kInkArrowDy),
        };
        BOOL found = NO;
        for (size_t i = 0; i < 3; i += 1) {
            if (CGRectContainsPoint(display, candidates[i])) {
                tailPoint = candidates[i];
                found = YES;
                break;
            }
        }
        if (!found) {
            tailPoint = CGPointMake(CGRectGetMidX(display), CGRectGetMidY(display));
        }
    }
    if (tip) {
        *tip = tipPoint;
    }
    if (tail) {
        *tail = tailPoint;
    }
    return YES;
}

#pragma mark - Drawing primitives (CoreGraphics, top-left coordinates)

static void InkSetStroke(CGContextRef ctx, CGColorRef accent, CGFloat alpha, CGFloat width) {
    CGColorRef color = CGColorCreateCopyWithAlpha(accent, alpha);
    CGContextSetStrokeColorWithColor(ctx, color);
    CFRelease(color);
    CGContextSetLineWidth(ctx, width);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
}

// One stroke over several segments given as pairs of points.
static void InkStrokeSegments(CGContextRef ctx, const CGPoint *points, size_t count) {
    if (count < 2) {
        return;
    }
    CGMutablePathRef path = CGPathCreateMutable();
    for (size_t i = 0; i + 1 < count; i += 2) {
        CGPathMoveToPoint(path, NULL, points[i].x, points[i].y);
        CGPathAddLineToPoint(path, NULL, points[i + 1].x, points[i + 1].y);
    }
    CGContextAddPath(ctx, path);
    CGContextStrokePath(ctx);
    CGPathRelease(path);
}

static void InkFillEllipse(CGContextRef ctx, CGPoint center, CGFloat diameter, CGColorRef accent,
                           CGFloat alpha) {
    CGColorRef color = CGColorCreateCopyWithAlpha(accent, alpha);
    CGContextSetFillColorWithColor(ctx, color);
    CFRelease(color);
    CGContextFillEllipseInRect(ctx, CGRectMake(center.x - diameter / 2.0, center.y - diameter / 2.0,
                                               diameter, diameter));
}

static void InkStrokeEllipse(CGContextRef ctx, CGRect rect, CGColorRef accent) {
    CGContextSetStrokeColorWithColor(ctx, accent);
    CGContextSetLineWidth(ctx, kInkStroke);
    CGContextStrokeEllipseInRect(ctx, rect);
}

// The head of an arrow: two wings at the tip, spread 0.42 rad aside of the way back.
static void InkArrowPath(CGContextRef ctx, CGPoint tip, CGPoint tail, CGColorRef accent) {
    CGFloat dx = tip.x - tail.x;
    CGFloat dy = tip.y - tail.y;
    CGFloat length = hypot(dx, dy);
    if (length < 1.0) {
        return;
    }
    dx /= length;
    dy /= length;
    const CGFloat cosSpread = cosf(kInkArrowSpread);
    const CGFloat sinSpread = sinf(kInkArrowSpread);
    CGPoint wings[5] = {
        tail,
        tip,
        CGPointMake(tip.x - kInkArrowHead * (dx * cosSpread - dy * sinSpread),
                    tip.y - kInkArrowHead * (dy * cosSpread + dx * sinSpread)),
        tip,
        CGPointMake(tip.x - kInkArrowHead * (dx * cosSpread + dy * sinSpread),
                    tip.y - kInkArrowHead * (dy * cosSpread - dx * sinSpread)),
    };
    InkStrokeSegments(ctx, wings, 5);
}

static void InkDrawLabel(CGContextRef ctx, CGRect pill, NSString *text, CGColorRef accent) {
    CGPathRef rounded = CGPathCreateWithRoundedRect(pill, pill.size.height / 2.0,
                                                    pill.size.height / 2.0, NULL);
    CGContextSetFillColorWithColor(ctx, accent); // the pill is opaque (D14)
    CGContextAddPath(ctx, rounded);
    CGContextFillPath(ctx);
    CGPathRelease(rounded);
    if (text.length == 0) {
        return;
    }
    CTFontRef font = InkLabelFont();
    NSDictionary *attributes = @{
        (__bridge id)kCTFontAttributeName: (__bridge id)font,
        (__bridge id)kCTForegroundColorAttributeName: (__bridge id)CGColorGetConstantColor(kCGColorWhite),
    };
    NSAttributedString *attributed =
        [[NSAttributedString alloc] initWithString:text attributes:attributes];
    CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)attributed);
    if (!line) {
        CFRelease(font);
        return;
    }
    CGFloat ascent = 0.0;
    CGFloat descent = 0.0;
    CGFloat width = CTLineGetTypographicBounds(line, &ascent, &descent, NULL);
    CGFloat x = CGRectGetMidX(pill) - width / 2.0;
    // The glyphs span from the baseline minus the ascent to the baseline plus the descent in this
    // flipped context: the baseline that centres them is below the middle of the pill.
    CGFloat y = CGRectGetMidY(pill) + (ascent - descent) / 2.0;
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, x, y);
    CGContextScaleCTM(ctx, 1.0, -1.0); // the line is drawn upright in the flipped context
    CGContextSetTextPosition(ctx, 0.0, 0.0);
    CTLineDraw(line, ctx);
    CGContextRestoreGState(ctx);
    CFRelease(line);
    CFRelease(font);
}

CGImageRef ThinnyInkRender(NSArray<NSDictionary *> *shapes, CGRect canvas, CGColorRef accent) {
    if (!accent || !shapes || CGRectIsEmpty(canvas)) {
        return NULL;
    }
    const CGFloat scale = 2.0;
    CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(NULL, (size_t)canvas.size.width * scale,
                                             (size_t)canvas.size.height * scale, 8,
                                             (size_t)canvas.size.width * 4 * scale, space,
                                             kCGBitmapByteOrderDefault | kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(space);
    if (!ctx) {
        return NULL;
    }
    CGContextScaleCTM(ctx, scale, scale);
    CGContextTranslateCTM(ctx, 0.0, canvas.size.height);
    CGContextScaleCTM(ctx, 1.0, -1.0); // top-left origin, points, like the ink events
    CGContextSetAllowsAntialiasing(ctx, YES);
    CGContextClipToRect(ctx, canvas);

    for (NSDictionary *shape in shapes) {
        if (![shape isKindOfClass:[NSDictionary class]]) {
            continue;
        }
        NSString *kind = InkKindOf(shape);
        CGRect frame = ThinnyInkFrame(shape, canvas);
        if (CGRectIsNull(frame)) {
            continue;
        }
        CGContextSaveGState(ctx);
        if ([kind isEqualToString:@"point"] || [kind isEqualToString:@"target"]) {
            CGPoint tip = CGPointZero;
            InkGetPoint(shape, @"tip", &tip);
            if ([kind isEqualToString:@"point"]) {
                // A dot of 10 with its halo (D12).
                InkFillEllipse(ctx, tip, kInkPointExtent, accent, kInkHaloAlpha);
                InkFillEllipse(ctx, tip, kInkPointDot, accent, 1.0);
            } else {
                // A ring 28 wide and its cross (D11).
                InkFillEllipse(ctx, tip, kInkRingDiameter, accent, kInkHaloAlpha * 0.6);
                InkStrokeEllipse(ctx, CGRectMake(tip.x - kInkRingDiameter / 2.0,
                                                 tip.y - kInkRingDiameter / 2.0,
                                                 kInkRingDiameter, kInkRingDiameter),
                                 accent);
                CGPoint cross[4] = {
                    CGPointMake(tip.x - kInkCrossReach, tip.y),
                    CGPointMake(tip.x + kInkCrossReach, tip.y),
                    CGPointMake(tip.x, tip.y - kInkCrossReach),
                    CGPointMake(tip.x, tip.y + kInkCrossReach),
                };
                InkSetStroke(ctx, accent, 1.0, kInkStroke);
                InkStrokeSegments(ctx, cross, 4);
            }
        } else if ([kind isEqualToString:@"circle"] || [kind isEqualToString:@"ring"]) {
            InkStrokeEllipse(ctx, frame, accent);
        } else if ([kind isEqualToString:@"highlight"]) {
            // A translucent fill with a border of 2 points (D12).
            CGColorRef fill = CGColorCreateCopyWithAlpha(accent, kInkHaloAlpha);
            CGContextSetFillColorWithColor(ctx, fill);
            CFRelease(fill);
            CGContextSetStrokeColorWithColor(ctx, accent);
            CGContextSetLineWidth(ctx, kInkHighlightBorder);
            CGPathRef rounded =
                CGPathCreateWithRoundedRect(frame, 4.0, 4.0, NULL);
            CGContextAddPath(ctx, rounded);
            CGContextDrawPath(ctx, kCGPathFillStroke);
            CGPathRelease(rounded);
        } else if ([kind isEqualToString:@"arrow"]) {
            CGPoint tip = CGPointZero;
            CGPoint tail = CGPointZero;
            ThinnyInkArrow(shape, canvas, &tip, &tail);
            InkSetStroke(ctx, accent, 1.0, kInkStroke);
            InkArrowPath(ctx, tip, tail, accent);
        } else if ([kind isEqualToString:@"label"]) {
            InkDrawLabel(ctx, frame, InkTextOf(shape), accent);
        }
        CGContextRestoreGState(ctx);
    }

    CGImageRef image = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    return image;
}

#pragma mark - The panels (D14)

// The canvas of a panel reads top-left origin, points, exactly like the events of the daemon.
@interface ThinnyInkCanvasView : NSView
@end

@implementation ThinnyInkCanvasView

- (BOOL)isFlipped {
    return YES;
}

- (BOOL)acceptsFirstResponder {
    return NO;
}

@end

// One display that has ink: its panel, its canvas and the batches it holds.
@interface ThinnyInkPanelBox : NSObject
@property (nonatomic, strong) NSPanel *panel;
@property (nonatomic, strong) ThinnyInkCanvasView *canvas;
@property (nonatomic, strong) NSMutableArray<NSString *> *batchIds;
@end

@implementation ThinnyInkPanelBox

- (instancetype)init {
    self = [super init];
    if (self) {
        _batchIds = [NSMutableArray array];
    }
    return self;
}

@end

@interface ThinnyInkOverlay ()
@property (nonatomic, strong) NSMutableDictionary<NSNumber *, ThinnyInkPanelBox *> *panels;
@property (nonatomic, strong) NSColor *accent;
@property (nonatomic, assign) NSUInteger batchCounter;
@end

@implementation ThinnyInkOverlay

- (instancetype)initWithAccent:(NSColor *)accent {
    self = [super init];
    if (self) {
        _panels = [NSMutableDictionary dictionary];
        NSColor *color = accent ?: [NSColor controlAccentColor];
        NSColor *srgb = [color colorUsingColorSpace:[NSColorSpace sRGBColorSpace]] ?: color;
        _accent = srgb;
    }
    return self;
}

- (void)dealloc {
    _panels = nil;
}

// The frame of a screen in the top-left space of the events: AppKit counts from the bottom left
// of the primary screen, the daemon counts from its top left.
static CGRect InkScreenFrameTopLeft(NSScreen *screen) {
    CGFloat primaryHeight = [NSScreen.screens.firstObject frame].size.height;
    NSRect frame = screen.frame;
    return CGRectMake(frame.origin.x, primaryHeight - frame.origin.y - frame.size.height,
                      frame.size.width, frame.size.height);
}

- (ThinnyInkPanelBox *)panelBoxForScreen:(NSScreen *)screen {
    NSNumber *displayId = screen.deviceDescription[@"NSScreenNumber"];
    if (![displayId isKindOfClass:[NSNumber class]]) {
        return nil;
    }
    ThinnyInkPanelBox *existing = self.panels[displayId];
    if (existing) {
        return existing;
    }
    NSRect frame = screen.frame;
    NSPanel *panel = [[NSPanel alloc] initWithContentRect:frame
                                                styleMask:(NSWindowStyleMaskBorderless |
                                                           NSWindowStyleMaskNonactivatingPanel)
                                                  backing:NSBackingStoreBuffered
                                                    defer:NO];
    // The ink floats one step under the Slime, above the applications, on every Space and over
    // the full-screen applications, and never takes the mouse or the focus (D14).
    panel.level = NSFloatingWindowLevel - 1;
    panel.collectionBehavior = (NSWindowCollectionBehaviorCanJoinAllSpaces |
                                NSWindowCollectionBehaviorFullScreenAuxiliary);
    panel.ignoresMouseEvents = YES;
    panel.opaque = NO;
    panel.backgroundColor = [NSColor clearColor];
    panel.hasShadow = NO;
    panel.hidesOnDeactivate = NO;
    panel.animationBehavior = NSWindowAnimationBehaviorNone;
    panel.releasedWhenClosed = NO;
    ThinnyInkCanvasView *canvas = [[ThinnyInkCanvasView alloc]
        initWithFrame:NSMakeRect(0.0, 0.0, frame.size.width, frame.size.height)];
    canvas.wantsLayer = YES;
    canvas.layer.backgroundColor = [NSColor clearColor].CGColor;
    panel.contentView = canvas;

    ThinnyInkPanelBox *box = [[ThinnyInkPanelBox alloc] init];
    box.panel = panel;
    box.canvas = canvas;
    self.panels[displayId] = box;
    [panel orderFrontRegardless];
    return box;
}

#pragma mark Layer building

// One CAShapeLayer that strokes (and optionally fills) over a path.
- (CAShapeLayer *)strokeLayerAtPath:(CGPathRef)path
                          fillColor:(CGColorRef)fill
                         strokeWidth:(CGFloat)width {
    CAShapeLayer *layer = [CAShapeLayer layer];
    layer.strokeColor = self.accent.CGColor;
    layer.fillColor = fill;
    layer.lineWidth = width;
    layer.lineCap = kCALineCapRound;
    layer.lineJoin = kCALineJoinRound;
    layer.path = path;
    return layer;
}

- (CALayer *)layerForShape:(NSDictionary *)shape
                     frame:(CGRect)frame
                   display:(CGRect)display
                     batch:(NSString *)batch {
    NSString *kind = InkKindOf(shape);
    CALayer *container = [CALayer layer];
    container.name = batch;
    container.frame = CGRectMake(frame.origin.x - display.origin.x, frame.origin.y - display.origin.y,
                                 frame.size.width, frame.size.height);
    container.bounds = CGRectMake(0.0, 0.0, frame.size.width, frame.size.height);
    CGColorRef accent = self.accent.CGColor; // the property retains it, no ownership here

    if ([kind isEqualToString:@"point"] || [kind isEqualToString:@"target"]) {
        CGPoint tip = CGPointZero;
        InkGetPoint(shape, @"tip", &tip);
        CGPoint center = CGPointMake(tip.x - frame.origin.x, tip.y - frame.origin.y);
        if ([kind isEqualToString:@"point"]) {
            // A dot of 10 with its halo (D12).
            CGPathRef halo = CGPathCreateWithEllipseInRect(
                CGRectMake(center.x - kInkPointExtent / 2.0, center.y - kInkPointExtent / 2.0,
                           kInkPointExtent, kInkPointExtent),
                NULL);
            CGColorRef haloColor = CGColorCreateCopyWithAlpha(accent, kInkHaloAlpha);
            CAShapeLayer *haloLayer = [CAShapeLayer layer];
            haloLayer.fillColor = haloColor;
            CFRelease(haloColor);
            haloLayer.path = halo;
            [container addSublayer:haloLayer];
            CGPathRelease(halo);
            CGPathRef dot = CGPathCreateWithEllipseInRect(
                CGRectMake(center.x - kInkPointDot / 2.0, center.y - kInkPointDot / 2.0,
                           kInkPointDot, kInkPointDot),
                NULL);
            CAShapeLayer *dotLayer = [CAShapeLayer layer];
            dotLayer.fillColor = accent;
            dotLayer.path = dot;
            [container addSublayer:dotLayer];
            CGPathRelease(dot);
        } else {
            // A ring 28 wide and its cross (D11).
            CGPathRef ring = CGPathCreateWithEllipseInRect(
                CGRectMake(center.x - kInkRingDiameter / 2.0, center.y - kInkRingDiameter / 2.0,
                           kInkRingDiameter, kInkRingDiameter),
                NULL);
            CGColorRef ringFill = CGColorCreateCopyWithAlpha(accent, kInkHaloAlpha * 0.6);
            CAShapeLayer *ringLayer = [CAShapeLayer layer];
            ringLayer.fillColor = ringFill;
            CFRelease(ringFill);
            ringLayer.strokeColor = accent;
            ringLayer.lineWidth = kInkStroke;
            ringLayer.path = ring;
            [container addSublayer:ringLayer];
            CGPathRelease(ring);
            CGMutablePathRef cross = CGPathCreateMutable();
            CGPathMoveToPoint(cross, NULL, center.x - kInkCrossReach, center.y);
            CGPathAddLineToPoint(cross, NULL, center.x + kInkCrossReach, center.y);
            CGPathMoveToPoint(cross, NULL, center.x, center.y - kInkCrossReach);
            CGPathAddLineToPoint(cross, NULL, center.x, center.y + kInkCrossReach);
            [container addSublayer:[self strokeLayerAtPath:cross fillColor:NULL strokeWidth:kInkStroke]];
            CGPathRelease(cross);
        }
    } else if ([kind isEqualToString:@"circle"] || [kind isEqualToString:@"ring"]) {
        CGPathRef ellipse = CGPathCreateWithEllipseInRect(container.bounds, NULL);
        [container addSublayer:[self strokeLayerAtPath:ellipse fillColor:NULL strokeWidth:kInkStroke]];
        CGPathRelease(ellipse);
    } else if ([kind isEqualToString:@"highlight"]) {
        // A translucent fill with a border of 2 points (D12).
        CGPathRef rect = CGPathCreateWithRoundedRect(container.bounds, 4.0, 4.0, NULL);
        CGColorRef fill = CGColorCreateCopyWithAlpha(accent, kInkHaloAlpha);
        CAShapeLayer *layer = [CAShapeLayer layer];
        layer.fillColor = fill;
        CFRelease(fill);
        layer.strokeColor = accent;
        layer.lineWidth = kInkHighlightBorder;
        layer.path = rect;
        [container addSublayer:layer];
        CGPathRelease(rect);
    } else if ([kind isEqualToString:@"arrow"]) {
        CGPoint tip = CGPointZero;
        CGPoint tail = CGPointZero;
        ThinnyInkArrow(shape, display, &tip, &tail);
        CGPoint localTip = CGPointMake(tip.x - frame.origin.x, tip.y - frame.origin.y);
        CGPoint localTail = CGPointMake(tail.x - frame.origin.x, tail.y - frame.origin.y);
        CGFloat dx = localTip.x - localTail.x;
        CGFloat dy = localTip.y - localTail.y;
        CGFloat length = hypot(dx, dy);
        if (length >= 1.0) {
            dx /= length;
            dy /= length;
            const CGFloat cosSpread = cosf(kInkArrowSpread);
            const CGFloat sinSpread = sinf(kInkArrowSpread);
            CGMutablePathRef path = CGPathCreateMutable();
            CGPathMoveToPoint(path, NULL, localTail.x, localTail.y);
            CGPathAddLineToPoint(path, NULL, localTip.x, localTip.y);
            CGPathMoveToPoint(path, NULL, localTip.x, localTip.y);
            CGPathAddLineToPoint(path, NULL,
                                 localTip.x - kInkArrowHead * (dx * cosSpread - dy * sinSpread),
                                 localTip.y - kInkArrowHead * (dy * cosSpread + dx * sinSpread));
            CGPathMoveToPoint(path, NULL, localTip.x, localTip.y);
            CGPathAddLineToPoint(path, NULL,
                                 localTip.x - kInkArrowHead * (dx * cosSpread + dy * sinSpread),
                                 localTip.y - kInkArrowHead * (dy * cosSpread - dx * sinSpread));
            [container addSublayer:[self strokeLayerAtPath:path fillColor:NULL strokeWidth:kInkStroke]];
            CGPathRelease(path);
        }
    } else if ([kind isEqualToString:@"label"]) {
        // The words on an opaque pill (D14).
        CGPathRef pill = CGPathCreateWithRoundedRect(
            container.bounds, container.bounds.size.height / 2.0,
            container.bounds.size.height / 2.0, NULL);
        CAShapeLayer *pillLayer = [CAShapeLayer layer];
        pillLayer.fillColor = accent;
        pillLayer.path = pill;
        [container addSublayer:pillLayer];
        CGPathRelease(pill);

        NSString *text = InkTextOf(shape);
        if (text.length > 0) {
            CATextLayer *textLayer = [CATextLayer layer];
            CTFontRef font = InkLabelFont();
            textLayer.font = font; // the layer takes a CTFont as a CFTypeRef
            textLayer.fontSize = kInkLabelFont;
            textLayer.string = text;
            textLayer.foregroundColor = CGColorGetConstantColor(kCGColorWhite);
            textLayer.alignmentMode = kCAAlignmentCenter;
            textLayer.contentsScale = [NSScreen mainScreen].backingScaleFactor ?: 2.0;
            CGFloat textHeight = ceil(kInkLabelFont * 4.0 / 3.0);
            textLayer.frame = CGRectMake(0.0, (container.bounds.size.height - textHeight) / 2.0,
                                         container.bounds.size.width, textHeight);
            [container addSublayer:textLayer];
            CFRelease(font);
        }
    }
    return container;
}

- (void)fadeInLayer:(CALayer *)layer {
    CABasicAnimation *fade = [CABasicAnimation animationWithKeyPath:@"opacity"];
    fade.fromValue = @0.0;
    fade.toValue = @1.0;
    fade.duration = kInkFadeSeconds;
    fade.fillMode = kCAFillModeBoth;
    [layer addAnimation:fade forKey:@"thinny-ink-in"];
}

- (void)startFadeOutForBatch:(NSString *)batch {
    for (ThinnyInkPanelBox *box in [self.panels.allValues copy]) {
        for (CALayer *layer in [box.canvas.layer.sublayers copy]) {
            if (![layer.name isEqualToString:batch]) {
                continue;
            }
            CABasicAnimation *fade = [CABasicAnimation animationWithKeyPath:@"opacity"];
            fade.fromValue = @(layer.opacity);
            fade.toValue = @0.0;
            fade.duration = kInkFadeSeconds;
            fade.fillMode = kCAFillModeBoth;
            layer.opacity = 0.0;
            [layer addAnimation:fade forKey:@"thinny-ink-out"];
        }
    }
}

#pragma mark Batches

// The layers of one batch leave, and the panel retires when its last mark is gone.
- (void)finalizeBatch:(NSString *)batch {
    for (ThinnyInkPanelBox *box in [self.panels.allValues copy]) {
        for (CALayer *layer in [box.canvas.layer.sublayers copy]) {
            if ([layer.name isEqualToString:batch]) {
                [layer removeFromSuperlayer];
            }
        }
        [box.batchIds removeObject:batch];
    }
    [self retireEmptyPanels];
}

- (void)retireEmptyPanels {
    for (NSNumber *key in [self.panels.allKeys copy]) {
        ThinnyInkPanelBox *box = self.panels[key];
        if (!box) {
            continue;
        }
        if (box.batchIds.count == 0 && box.canvas.layer.sublayers.count == 0) {
            [box.panel orderOut:nil];
            [self.panels removeObjectForKey:key];
        }
    }
}

- (void)expireBatch:(NSString *)batch {
    [self startFadeOutForBatch:batch];
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kInkRetireDelay * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
        [weakSelf finalizeBatch:batch];
    });
}

#pragma mark API

- (void)apply:(NSDictionary *)event {
    if (![event isKindOfClass:[NSDictionary class]]) {
        return;
    }
    NSArray *shapes = [event[@"shapes"] isKindOfClass:[NSArray class]] ? event[@"shapes"] : @[];
    if ([event[@"clearAll"] boolValue]) {
        [self clear];
    }
    if (shapes.count == 0) {
        // ttlMs 0 with no shape and clearAll true is the order to clear.
        return;
    }
    double ttlMs = kInkDefaultTtlMs;
    id ttlValue = event[@"ttlMs"];
    if ([ttlValue respondsToSelector:@selector(doubleValue)] && [ttlValue doubleValue] > 0.0) {
        ttlMs = [ttlValue doubleValue];
    }
    NSString *batch = [NSString stringWithFormat:@"ink-%lu", (unsigned long)++self.batchCounter];
    for (NSDictionary *shape in shapes) {
        if (![shape isKindOfClass:[NSDictionary class]]) {
            continue;
        }
        // A mark is drawn on the display that holds it, clipped to that display (D12).
        for (NSScreen *screen in [NSScreen screens]) {
            CGRect display = InkScreenFrameTopLeft(screen);
            CGRect frame = ThinnyInkFrame(shape, display);
            if (CGRectIsNull(frame)) {
                continue;
            }
            ThinnyInkPanelBox *box = [self panelBoxForScreen:screen];
            if (!box) {
                continue;
            }
            CALayer *layer = [self layerForShape:shape frame:frame display:display batch:batch];
            if (!layer) {
                continue;
            }
            [box.canvas.layer addSublayer:layer];
            [self fadeInLayer:layer];
            if (![box.batchIds containsObject:batch]) {
                [box.batchIds addObject:batch];
            }
            break;
        }
    }
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(ttlMs / 1000.0 * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
        [weakSelf expireBatch:batch];
    });
}

- (void)clear {
    NSMutableArray<NSString *> *batches = [NSMutableArray array];
    for (ThinnyInkPanelBox *box in [self.panels.allValues copy]) {
        for (NSString *batch in box.batchIds) {
            if (![batches containsObject:batch]) {
                [batches addObject:batch];
            }
        }
    }
    for (NSString *batch in batches) {
        // The fade runs; the panels read as empty at once, and the retirement that follows takes
        // the layers and the panels away for good.
        [self startFadeOutForBatch:batch];
        for (ThinnyInkPanelBox *box in [self.panels.allValues copy]) {
            [box.batchIds removeObject:batch];
        }
        __weak typeof(self) weakSelf = self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kInkRetireDelay * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            [weakSelf finalizeBatch:batch];
        });
    }
}

- (NSArray<NSNumber *> *)visiblePanels {
    NSMutableArray<NSNumber *> *result = [NSMutableArray array];
    for (NSNumber *key in self.panels) {
        ThinnyInkPanelBox *box = self.panels[key];
        if (box && box.batchIds.count > 0) {
            [result addObject:key];
        }
    }
    return result;
}

@end
