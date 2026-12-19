#import "SlimeCanvasView.h"
#import "ThinnySlime.h"
#import "ThinnyQuickView.h"
#include <math.h>

// The motion of the console (150 ms on its curve), the frame rate of the Slime, the length of a blink.
static const NSTimeInterval kSlimeMotion = 0.15;
static const NSTimeInterval kSlimeFrame = 1.0 / 30.0;
static const NSTimeInterval kSlimeBlink = 0.13;
// The geometry of ThinnySlime is written for a square of this size, moved to the centre of the view.
static const CGFloat kSlimeSquare = 128.0;

static NSColor *SlimeColor(ThinnySlimeTone tone, CGFloat alpha) {
    return [NSColor colorWithSRGBRed:((tone >> 16) & 0xFF) / 255.0
                                green:((tone >> 8) & 0xFF) / 255.0
                                 blue:(tone & 0xFF) / 255.0
                                alpha:alpha];
}

static void SlimeComponents(ThinnySlimeTone tone, CGFloat alpha, CGFloat components[4]) {
    components[0] = ((tone >> 16) & 0xFF) / 255.0;
    components[1] = ((tone >> 8) & 0xFF) / 255.0;
    components[2] = (tone & 0xFF) / 255.0;
    components[3] = alpha;
}

// The lower part of the body rests in a deeper tone of its colour.
static ThinnySlimeTone SlimeShade(ThinnySlimeTone tone) {
    uint32_t shade = 0;
    for (NSInteger shift = 0; shift <= 16; shift += 8) {
        uint32_t channel = (uint32_t)lround((CGFloat)((tone >> shift) & 0xFF) * 0.86);
        shade |= MIN(channel, 255u) << shift;
    }
    return shade;
}

// Each channel moves straight from one tone to the other.
static ThinnySlimeTone SlimeMix(ThinnySlimeTone from, ThinnySlimeTone to, CGFloat t) {
    uint32_t mixed = 0;
    for (NSInteger shift = 0; shift <= 16; shift += 8) {
        CGFloat start = (CGFloat)((from >> shift) & 0xFF);
        CGFloat end = (CGFloat)((to >> shift) & 0xFF);
        mixed |= ((uint32_t)lrint(start + (end - start) * t) & 0xFF) << shift;
    }
    return mixed;
}

// The curve of the console, cubic-bezier(0.2, 0, 0, 1): the time of the point whose x is t, read on y.
static CGFloat SlimeEase(CGFloat t) {
    t = MIN(1.0, MAX(0.0, t));
    CGFloat low = 0.0;
    CGFloat high = 1.0;
    for (NSInteger step = 0; step < 18; step += 1) {
        CGFloat u = (low + high) / 2.0;
        CGFloat x = 0.6 * u * (1.0 - u) * (1.0 - u) + u * u * u;
        if (x < t) {
            low = u;
        } else {
            high = u;
        }
    }
    CGFloat u = (low + high) / 2.0;
    return 3.0 * (1.0 - u) * u * u + u * u * u;
}

// A value on its way to another over the motion of the console. An interrupted move restarts from
// where the value is, never from where it started.
typedef struct {
    CGFloat from;
    CGFloat target;
    NSTimeInterval start;
    BOOL moving;
} SlimeMove;

static CGFloat SlimeMoveValue(SlimeMove move, NSTimeInterval now) {
    if (!move.moving) {
        return move.target;
    }
    return move.from + (move.target - move.from) * SlimeEase((CGFloat)((now - move.start) / kSlimeMotion));
}

static void SlimeMoveTo(SlimeMove *move, CGFloat target, NSTimeInterval now) {
    move->from = SlimeMoveValue(*move, now);
    move->target = target;
    move->start = now;
    move->moving = (fabs(move->target - move->from) > 0.0005);
}

static void SlimeMoveSettle(SlimeMove *move) {
    move->from = move->target;
    move->moving = NO;
}

typedef struct {
    ThinnySlimeTone from;
    ThinnySlimeTone target;
    NSTimeInterval start;
    BOOL moving;
} SlimeToneMove;

static ThinnySlimeTone SlimeToneMoveValue(SlimeToneMove move, NSTimeInterval now) {
    if (!move.moving) {
        return move.target;
    }
    return SlimeMix(move.from, move.target, SlimeEase((CGFloat)((now - move.start) / kSlimeMotion)));
}

static void SlimeToneMoveTo(SlimeToneMove *move, ThinnySlimeTone target, NSTimeInterval now) {
    move->from = SlimeToneMoveValue(*move, now);
    move->target = target;
    move->start = now;
    move->moving = (move->target != move->from);
}

static void SlimeToneMoveSettle(SlimeToneMove *move) {
    move->from = move->target;
    move->moving = NO;
}

// The body: a drop that rests on a slightly hollow foot.
static CGPathRef SlimeBodyPath(CGPoint center, CGFloat rx, CGFloat ry, CGFloat baseY, CGFloat topY) {
    CGMutablePathRef path = CGPathCreateMutable();
    CGFloat cx = center.x;
    CGPathMoveToPoint(path, NULL, cx - rx * 0.72, baseY);
    CGPathAddCurveToPoint(path, NULL,
                          cx - rx * 1.06, baseY + ry * 0.22,
                          cx - rx * 0.96, topY - ry * 0.12,
                          cx, topY);
    CGPathAddCurveToPoint(path, NULL,
                          cx + rx * 0.96, topY - ry * 0.12,
                          cx + rx * 1.06, baseY + ry * 0.22,
                          cx + rx * 0.72, baseY);
    CGPathAddCurveToPoint(path, NULL,
                          cx + rx * 0.34, baseY - 5.5,
                          cx - rx * 0.34, baseY - 5.5,
                          cx - rx * 0.72, baseY);
    CGPathCloseSubpath(path);
    return path;
}

// Held: the body flattens where it stands.
static CGAffineTransform SlimeHold(CGPoint center, CGFloat baseY, CGFloat press) {
    CGAffineTransform hold = CGAffineTransformMakeTranslation(center.x, baseY);
    hold = CGAffineTransformScale(hold, 1.0 + 0.05 * press, 1.0 - 0.07 * press);
    return CGAffineTransformTranslate(hold, -center.x, -baseY);
}

// The title of a session, short enough for a tool tip: whole words, then one ellipsis.
static NSString *SlimeShortTitle(NSString *title) {
    NSString *text = [title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (text.length <= 60) {
        return text;
    }
    NSString *head = [text substringToIndex:60];
    NSRange cut = [head rangeOfCharacterFromSet:[NSCharacterSet whitespaceAndNewlineCharacterSet] options:NSBackwardsSearch];
    if (cut.location > 24) {
        head = [head substringToIndex:cut.location];
    }
    return [[head stringByTrimmingCharactersInSet:[NSCharacterSet punctuationCharacterSet]] stringByAppendingString:@"…"];
}

@interface SlimeCanvasView () <NSViewToolTipOwner>
{
    SlimeToneMove _tone;
    // The eyes follow the pointer while it rests on the Slime.
    SlimeMove _gazeX;
    SlimeMove _gazeY;
    // The body squashes while it is held.
    SlimeMove _press;
    // The area of tool tip of the dots, once the view has a window.
    NSToolTipTag _toolTipTag;
}
@property (nonatomic, strong, nullable) NSTimer *animTimer;
@property (nonatomic, strong, nullable) NSTimer *blinkTimer;
@property (nonatomic, assign) CGFloat phase;
@property (nonatomic, assign) NSTimeInterval nextBlinkTime;
@property (nonatomic, assign) NSTimeInterval blinkStartTime;
@property (nonatomic, assign) BOOL isBlinking;
// The mood whose tone the body wears or is on its way to wear.
@property (nonatomic, copy) NSString *shownMood;
@property (nonatomic, assign) BOOL reduceMotion;
@property (nonatomic, strong, nullable) NSTrackingArea *trackingArea;

@property (nonatomic, assign) NSPoint dragStartScreenPoint;
@property (nonatomic, assign) NSPoint dragStartWindowOrigin;
@property (nonatomic, assign) BOOL isDraggingWindow;
@property (nonatomic, copy) NSArray<NSValue *> *orbitNodeCenters;
@property (nonatomic, copy) NSArray<ThinnySessionItem *> *orbitNodeSessions;
@end

@implementation SlimeCanvasView

- (instancetype)initWithFrame:(NSRect)frameRect {
    self = [super initWithFrame:frameRect];
    if (self) {
        _slimeState = [ThinnySlimeState defaultState];
        _nextBlinkTime = [NSDate timeIntervalSinceReferenceDate] + 3.2;
        _shownMood = @"idle";
        _tone = (SlimeToneMove){ThinnySlimeToneGrey, ThinnySlimeToneGrey, 0.0, NO};
        _orbitNodeCenters = @[];
        _orbitNodeSessions = @[];
        _reduceMotion = [[NSWorkspace sharedWorkspace] accessibilityDisplayShouldReduceMotion];
        self.wantsLayer = YES;
        self.layer.backgroundColor = [NSColor clearColor].CGColor;
        [self reloadNodes];
        [self refreshAccessibility];
        [[[NSWorkspace sharedWorkspace] notificationCenter] addObserver:self
                                                              selector:@selector(reduceMotionChanged)
                                                                  name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification
                                                                object:nil];
    }
    return self;
}

- (void)dealloc {
    [self stopAnimating];
    [[[NSWorkspace sharedWorkspace] notificationCenter] removeObserver:self];
}

- (BOOL)isOpaque {
    return NO;
}

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}

- (void)reduceMotionChanged {
    self.reduceMotion = [[NSWorkspace sharedWorkspace] accessibilityDisplayShouldReduceMotion];
    [self setNeedsDisplay:YES];
}

- (NSString *)effectiveMood {
    if (self.moodOverride.length > 0) {
        return self.moodOverride;
    }
    return self.slimeState.mood ?: @"idle";
}

- (void)setSlimeState:(ThinnySlimeState *)slimeState {
    _slimeState = slimeState ?: [ThinnySlimeState defaultState];
    [self reloadNodes];
    [self refreshAccessibility];
    [self moodChanged];
    [self setNeedsDisplay:YES];
}

- (void)setMoodOverride:(NSString *)moodOverride {
    if ((_moodOverride == nil && moodOverride == nil) || [_moodOverride isEqualToString:moodOverride]) {
        return;
    }
    _moodOverride = [moodOverride copy];
    // A new state starts from silence: the level heard in the one before is not carried over.
    _audioLevel = 0;
    [self refreshAccessibility];
    [self moodChanged];
    [self setNeedsDisplay:YES];
}

- (void)setAudioLevel:(float)audioLevel {
    float clamped = fmaxf(0.0f, fminf(1.0f, audioLevel));
    float smoothed = _audioLevel * 0.45f + clamped * 0.55f;
    // At rest the slime stays a still drawing: nothing is redrawn while the level stays near
    // silence, which is what the standby sends for hours.
    BOOL still = smoothed < 0.01f && _audioLevel < 0.01f;
    _audioLevel = smoothed;
    if (!still) {
        [self setNeedsDisplay:YES];
    }
}

// The words of the Slime follow the language of the interface: its label and the tool tips of its dots.
- (void)refreshLocalization {
    [self refreshAccessibility];
}

#pragma mark - Animation

- (void)startAnimating {
    [self updateTimerCadence];
}

- (void)stopAnimating {
    if (self.animTimer) {
        [self.animTimer invalidate];
        self.animTimer = nil;
    }
    if (self.blinkTimer) {
        [self.blinkTimer invalidate];
        self.blinkTimer = nil;
    }
    // What was under way ends where it was going: a hidden Slime has no frame to finish it.
    SlimeToneMoveSettle(&_tone);
    SlimeMoveSettle(&_gazeX);
    SlimeMoveSettle(&_gazeY);
    SlimeMoveSettle(&_press);
    self.isBlinking = NO;
}

- (BOOL)isIdleMood {
    NSString *mood = [self effectiveMood];
    // Standby rests like idle: it lasts for hours, so only its face tells it apart.
    return [mood isEqualToString:@"idle"] || [mood isEqualToString:@"error"] || [mood isEqualToString:@"standby"];
}

- (BOOL)isSettling {
    return _tone.moving || _gazeX.moving || _gazeY.moving || _press.moving;
}

// Idle costs nothing: the slime is a static drawing, so no timer runs between eye blinks.
// A single one-shot timer wakes the view for the next blink, the blink itself runs at 30 fps for
// ~0.13s. A mood that breathes or talks, a blink, or a short move (a tone, the gaze, the press)
// runs the frame loop, and only until nothing moves any more.
- (void)updateTimerCadence {
    if (![self isIdleMood] || self.isBlinking || [self isSettling]) {
        [self cancelBlinkTimer];
        if (self.animTimer) {
            return;
        }
        self.animTimer = [NSTimer timerWithTimeInterval:kSlimeFrame
                                                 target:self
                                               selector:@selector(onAnimTick)
                                               userInfo:nil
                                                repeats:YES];
        self.animTimer.tolerance = 0.01;
        [[NSRunLoop mainRunLoop] addTimer:self.animTimer forMode:NSRunLoopCommonModes];
        return;
    }

    [self.animTimer invalidate];
    self.animTimer = nil;
    [self scheduleNextBlink];
}

- (void)scheduleNextBlink {
    if (self.blinkTimer) {
        return;
    }
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if (self.nextBlinkTime < now) {
        self.nextBlinkTime = now + 3.5 + ((double)(arc4random_uniform(25)) / 10.0);
    }
    self.blinkTimer = [NSTimer timerWithTimeInterval:MAX(0.05, self.nextBlinkTime - now)
                                               target:self
                                             selector:@selector(onBlinkTimer)
                                             userInfo:nil
                                              repeats:NO];
    [[NSRunLoop mainRunLoop] addTimer:self.blinkTimer forMode:NSRunLoopCommonModes];
}

- (void)cancelBlinkTimer {
    if (self.blinkTimer) {
        [self.blinkTimer invalidate];
        self.blinkTimer = nil;
    }
}

- (void)onBlinkTimer {
    self.blinkTimer = nil;
    if ([self isIdleMood] && !self.isBlinking) {
        self.isBlinking = YES;
        self.blinkStartTime = [NSDate timeIntervalSinceReferenceDate];
        [self updateTimerCadence];
    }
}

- (void)onAnimTick {
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    self.phase += 0.14;
    if (self.phase > (CGFloat)(M_PI * 200.0)) {
        self.phase = 0.0;
    }

    if (now - _tone.start >= kSlimeMotion) {
        SlimeToneMoveSettle(&_tone);
    }
    if (now - _gazeX.start >= kSlimeMotion) {
        SlimeMoveSettle(&_gazeX);
    }
    if (now - _gazeY.start >= kSlimeMotion) {
        SlimeMoveSettle(&_gazeY);
    }
    if (now - _press.start >= kSlimeMotion) {
        SlimeMoveSettle(&_press);
    }

    if (!self.isBlinking && now >= self.nextBlinkTime) {
        self.isBlinking = YES;
        self.blinkStartTime = now;
    } else if (self.isBlinking && (now - self.blinkStartTime) >= kSlimeBlink) {
        self.isBlinking = NO;
        self.nextBlinkTime = now + 3.5 + ((double)(arc4random_uniform(25)) / 10.0);
    }

    [self setNeedsDisplay:YES];

    // Nothing left to show: the loop stops here and the next blink is scheduled.
    if ([self isIdleMood] && !self.isBlinking && ![self isSettling]) {
        [self updateTimerCadence];
    }
}

// The body takes the tone of its new mood over the motion of the console.
- (void)moodChanged {
    NSString *mood = [self effectiveMood];
    if ([mood isEqualToString:self.shownMood]) {
        return;
    }
    self.shownMood = mood;
    SlimeToneMoveTo(&_tone, ThinnySlimeLookForMood(mood).body, [NSDate timeIntervalSinceReferenceDate]);
    [self updateTimerCadence];
}

- (ThinnySlimeTone)toneNow {
    return SlimeToneMoveValue(_tone, [NSDate timeIntervalSinceReferenceDate]);
}

- (CGPoint)gazeNow {
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    return CGPointMake(SlimeMoveValue(_gazeX, now), SlimeMoveValue(_gazeY, now));
}

// The eyes turn a little towards a point, two points at the most, unless motion is reduced.
- (void)lookAtPoint:(NSPoint)local {
    if (self.reduceMotion) {
        return;
    }
    NSRect bounds = self.bounds;
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    CGFloat dx = MIN(1.0, MAX(-1.0, (local.x - NSMidX(bounds)) / 48.0)) * 1.8;
    CGFloat dy = MIN(1.0, MAX(-1.0, (local.y - (NSMidY(bounds) + 4.0)) / 48.0)) * 1.2;
    SlimeMoveTo(&_gazeX, dx, now);
    SlimeMoveTo(&_gazeY, dy, now);
    [self updateTimerCadence];
}

- (void)setPressTarget:(CGFloat)target {
    SlimeMoveTo(&_press, target, [NSDate timeIntervalSinceReferenceDate]);
    [self updateTimerCadence];
}

// While the microphone hears something: during an order, and in the standby whenever a sound is
// loud enough. A standby at rest keeps the still face of the idle.
- (BOOL)hearsInMood:(NSString *)mood {
    return [mood isEqualToString:@"listening"] || ([mood isEqualToString:@"standby"] && self.audioLevel > 0.02);
}

#pragma mark - Drawing

- (void)drawRect:(NSRect)dirtyRect {
    [super drawRect:dirtyRect];

    CGContextRef ctx = [[NSGraphicsContext currentContext] CGContext];
    if (!ctx) {
        return;
    }

    NSRect bounds = self.bounds;
    // The geometry of ThinnySlime is written for a 128 x 128 square: move it to the centre of the view.
    CGPoint origin = CGPointMake(NSMidX(bounds) - kSlimeSquare / 2.0, NSMidY(bounds) - kSlimeSquare / 2.0);
    CGPoint center = CGPointMake(origin.x + kSlimeSquare / 2.0, origin.y + kSlimeSquare / 2.0);
    NSString *mood = [self effectiveMood];
    BOOL hears = [self hearsInMood:mood];
    ThinnySlimeTone tone = [self toneNow];

    CGFloat breathe = 0.0;
    BOOL busy = [mood isEqualToString:@"working"] || [mood isEqualToString:@"thinking"] || [mood isEqualToString:@"speaking"];
    if (busy && !self.reduceMotion) {
        breathe = (CGFloat)sin(self.phase) * 1.6;
    } else if (hears) {
        breathe = self.audioLevel * 3.8;
    }

    CGFloat rx = 35.0 + breathe * 0.45;
    CGFloat ry = 30.0 - breathe * 0.25;
    CGFloat baseY = center.y - ry + 2.0;
    CGFloat topY = center.y + ry + 3.0;
    CGPathRef body = SlimeBodyPath(center, rx, ry, baseY, topY);
    CGAffineTransform hold = SlimeHold(center, baseY, SlimeMoveValue(_press, [NSDate timeIntervalSinceReferenceDate]));

    if (hears) {
        CGPathRef heard = CGPathCreateCopyByTransformingPath(body, &hold);
        [self drawHearingRingInContext:ctx body:heard center:center];
        CGPathRelease(heard);
    }

    // The body and its face are one: held, they squash together.
    CGContextSaveGState(ctx);
    CGContextConcatCTM(ctx, hold);
    [self drawBodyInContext:ctx body:body tone:tone center:center baseY:baseY];
    [self drawFaceInContext:ctx center:center mood:mood];
    CGContextRestoreGState(ctx);
    CGPathRelease(body);

    [self drawNodesInContext:ctx];
    [self drawBadgeInContext:ctx origin:origin];
}

// While the microphone hears something: the contour of the body echoed further out as the sound is
// louder, a thin line of Signal Yellow under a hairline of ink so that it reads on any wallpaper.
- (void)drawHearingRingInContext:(CGContextRef)ctx body:(CGPathRef)body center:(CGPoint)center {
    CGFloat spread = ThinnySlimeHearingSpread(self.audioLevel);
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, center.x, center.y);
    CGContextScaleCTM(ctx, spread, spread);
    CGContextTranslateCTM(ctx, -center.x, -center.y);
    CGContextAddPath(ctx, body);
    CGContextSetStrokeColorWithColor(ctx, SlimeColor(ThinnySlimeToneInk, 0.45).CGColor);
    CGContextSetLineWidth(ctx, ThinnySlimeHearingStroke / spread);
    CGContextStrokePath(ctx);
    CGContextAddPath(ctx, body);
    CGContextSetStrokeColorWithColor(ctx, SlimeColor(ThinnySlimeToneYellow, 0.7 + 0.3 * self.audioLevel).CGColor);
    CGContextSetLineWidth(ctx, (ThinnySlimeHearingStroke - 1.0) / spread);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
}

- (void)drawBodyInContext:(CGContextRef)ctx body:(CGPathRef)body tone:(ThinnySlimeTone)tone center:(CGPoint)center baseY:(CGFloat)baseY {
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, body);
    CGContextSetFillColorWithColor(ctx, SlimeColor(tone, 1.0).CGColor);
    CGContextFillPath(ctx);

    // The lower part of the body rests in a deeper tone of its colour, over a soft edge.
    CGContextAddPath(ctx, body);
    CGContextClip(ctx);
    ThinnySlimeTone shade = SlimeShade(tone);
    CGFloat edge = baseY + 9.0;
    CGContextSetFillColorWithColor(ctx, SlimeColor(shade, 1.0).CGColor);
    CGContextFillRect(ctx, CGRectMake(center.x - kSlimeSquare, baseY - kSlimeSquare, 2.0 * kSlimeSquare, kSlimeSquare + 3.0));
    CGFloat components[8];
    SlimeComponents(shade, 1.0, components);
    SlimeComponents(shade, 0.0, components + 4);
    CGFloat stops[2] = { 0.0, 1.0 };
    CGGradientRef fade = CGGradientCreateWithColorComponents([NSColorSpace sRGBColorSpace].CGColorSpace, components, stops, 2);
    CGContextDrawLinearGradient(ctx, fade, CGPointMake(0.0, edge - 6.0), CGPointMake(0.0, edge + 6.0), 0);
    CGGradientRelease(fade);

    // The highlight of the left shoulder.
    CGContextSetFillColorWithColor(ctx, SlimeColor(ThinnySlimeToneIvory, 0.26).CGColor);
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, center.x - 13.0, center.y + 15.0);
    CGContextRotateCTM(ctx, 0.35);
    CGContextFillEllipseInRect(ctx, CGRectMake(-7.5, -3.0, 15.0, 6.0));
    CGContextRestoreGState(ctx);
    CGContextRestoreGState(ctx);

    // The outline keeps the body off any wallpaper.
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, body);
    CGContextSetStrokeColorWithColor(ctx, SlimeColor(ThinnySlimeToneInk, 1.0).CGColor);
    CGContextSetLineWidth(ctx, 2.0);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
}

- (void)drawFaceInContext:(CGContextRef)ctx center:(CGPoint)center mood:(NSString *)mood {
    // The lids close and open again over one blink.
    CGFloat lid = 1.0;
    if (self.isBlinking) {
        NSTimeInterval elapsed = [NSDate timeIntervalSinceReferenceDate] - self.blinkStartTime;
        lid = 1.0 - (CGFloat)sin(MIN(1.0, MAX(0.0, elapsed / kSlimeBlink)) * M_PI);
    }
    BOOL sleepy = [mood isEqualToString:@"standby"];
    NSColor *ink = SlimeColor(ThinnySlimeToneInk, 1.0);
    CGFloat eyeW = 6.8;
    CGFloat eyeH = [mood isEqualToString:@"working"] ? 6.4 : 8.2;
    CGPoint gaze = [self gazeNow];
    CGFloat eyeY = center.y + 4.0 + gaze.y;
    CGFloat eyes[2] = { center.x - 11.5 + gaze.x, center.x + 11.5 + gaze.x };

    CGContextSaveGState(ctx);
    CGContextSetFillColorWithColor(ctx, ink.CGColor);
    CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
    CGContextSetLineCap(ctx, kCGLineCapRound);

    for (NSUInteger index = 0; index < 2; index += 1) {
        if (lid <= 0.16) {
            CGContextSetLineWidth(ctx, 2.2);
            CGContextMoveToPoint(ctx, eyes[index] - 4.0, eyeY);
            CGContextAddLineToPoint(ctx, eyes[index] + 4.0, eyeY);
            CGContextStrokePath(ctx);
            continue;
        }
        CGRect eye = CGRectMake(eyes[index] - eyeW / 2.0, eyeY - eyeH * lid / 2.0, eyeW, eyeH * lid);
        if (sleepy) {
            // The upper half of the eye alone: the lid is down, the ear stays open.
            CGContextSaveGState(ctx);
            CGContextAddEllipseInRect(ctx, eye);
            CGContextClip(ctx);
            CGContextFillRect(ctx, CGRectMake(CGRectGetMinX(eye) - 1.0, CGRectGetMidY(eye), eyeW + 2.0, eyeH));
            CGContextRestoreGState(ctx);
            continue;
        }
        CGContextFillEllipseInRect(ctx, eye);
        if (lid > 0.5) {
            CGContextSetFillColorWithColor(ctx, SlimeColor(ThinnySlimeToneIvory, 1.0).CGColor);
            CGContextFillEllipseInRect(ctx, CGRectMake(eyes[index] - 1.6, eyeY + 1.0, 2.2, 2.2));
            CGContextSetFillColorWithColor(ctx, ink.CGColor);
        }
    }

    // Eyebrows for alert / error states
    CGContextSetLineWidth(ctx, 2.0);
    if ([mood isEqualToString:@"needs_approval"]) {
        // Raised alert brows
        CGContextMoveToPoint(ctx, eyes[0] - 4.5, eyeY + 7.5);
        CGContextAddLineToPoint(ctx, eyes[0] + 3.5, eyeY + 9.0);
        CGContextMoveToPoint(ctx, eyes[1] - 3.5, eyeY + 9.0);
        CGContextAddLineToPoint(ctx, eyes[1] + 4.5, eyeY + 7.5);
        CGContextStrokePath(ctx);
    } else if ([mood isEqualToString:@"error"]) {
        // Worried angled brows
        CGContextMoveToPoint(ctx, eyes[0] - 4.5, eyeY + 6.5);
        CGContextAddLineToPoint(ctx, eyes[0] + 4.0, eyeY + 9.0);
        CGContextMoveToPoint(ctx, eyes[1] - 4.0, eyeY + 9.0);
        CGContextAddLineToPoint(ctx, eyes[1] + 4.5, eyeY + 6.5);
        CGContextStrokePath(ctx);
    }

    // Mouth / state indicator
    CGFloat mouthX = center.x + gaze.x;
    CGFloat mouthY = center.y - 9.0 + gaze.y;
    CGContextSetLineWidth(ctx, 2.2);

    if ([self hearsInMood:mood]) {
        CGFloat openH = 5.0 + self.audioLevel * 7.0;
        CGFloat openW = 7.5 + self.audioLevel * 3.0;
        CGContextFillEllipseInRect(ctx, CGRectMake(mouthX - openW * 0.5, mouthY - openH * 0.5, openW, openH));
    } else if ([mood isEqualToString:@"speaking"]) {
        // 3 animated vertical flat speech bars
        for (int i = -1; i <= 1; i++) {
            CGFloat barH = 4.0 + fabs(sin(self.phase * 1.9 + i * 1.1)) * 7.5;
            CGFloat bx = mouthX + i * 5.2 - 1.3;
            CGContextFillRect(ctx, CGRectMake(bx, mouthY - barH * 0.5, 2.6, barH));
        }
    } else if ([mood isEqualToString:@"thinking"]) {
        // 3 thinking dots
        for (int i = -1; i <= 1; i++) {
            CGFloat dy = (CGFloat)sin(self.phase * 1.6 - i * 0.9) * 2.0;
            CGContextFillEllipseInRect(ctx, CGRectMake(mouthX + i * 6.0 - 1.8, mouthY + dy - 1.8, 3.6, 3.6));
        }
    } else if ([mood isEqualToString:@"working"]) {
        // A focused line, and under it the dots that say the work moves on.
        CGContextMoveToPoint(ctx, mouthX - 5.5, mouthY);
        CGContextAddLineToPoint(ctx, mouthX + 5.5, mouthY);
        CGContextStrokePath(ctx);

        CGFloat dotPhase = fmod(self.phase, (CGFloat)(M_PI * 2.0));
        int activeIdx = (int)((dotPhase / (CGFloat)(M_PI * 2.0)) * 3.0) % 3;
        for (int i = 0; i < 3; i++) {
            CGContextSetFillColorWithColor(ctx, SlimeColor(ThinnySlimeToneInk, (i == activeIdx) ? 0.9 : 0.28).CGColor);
            CGContextFillEllipseInRect(ctx, CGRectMake(mouthX - 7.0 + i * 6.0, mouthY - 11.3, 2.8, 2.8));
        }
    } else if ([mood isEqualToString:@"needs_approval"]) {
        // Alert compact O mouth
        CGContextStrokeEllipseInRect(ctx, CGRectMake(mouthX - 3.5, mouthY - 3.5, 7.0, 7.0));
    } else if ([mood isEqualToString:@"error"]) {
        // Downward worried arc
        CGContextMoveToPoint(ctx, mouthX - 6.0, mouthY - 2.0);
        CGContextAddQuadCurveToPoint(ctx, mouthX, mouthY + 4.0, mouthX + 6.0, mouthY - 2.0);
        CGContextStrokePath(ctx);
    } else {
        // Calm idle smile
        CGContextMoveToPoint(ctx, mouthX - 6.5, mouthY + 1.5);
        CGContextAddQuadCurveToPoint(ctx, mouthX, mouthY - 4.5, mouthX + 6.5, mouthY + 1.5);
        CGContextStrokePath(ctx);
    }

    CGContextRestoreGState(ctx);
}

// The sessions around the body: a dot in the colour of its state in the console, on a backing of
// ink so that it reads on any wallpaper. A session that waits for the owner is an open ring.
- (void)drawNodesInContext:(CGContextRef)ctx {
    NSUInteger count = MIN(self.orbitNodeCenters.count, self.orbitNodeSessions.count);
    for (NSUInteger index = 0; index < count; index += 1) {
        CGPoint node = self.orbitNodeCenters[index].pointValue;
        ThinnySlimeNodeStyle style = ThinnySlimeNodeStyleForStatus(self.orbitNodeSessions[index].status);
        CGFloat r = ThinnySlimeNodeRadius;

        CGContextSaveGState(ctx);
        CGContextSetFillColorWithColor(ctx, SlimeColor(ThinnySlimeToneInk, 1.0).CGColor);
        CGContextFillEllipseInRect(ctx, CGRectMake(node.x - r - ThinnySlimeNodeBacking, node.y - r - ThinnySlimeNodeBacking,
                                                   2.0 * (r + ThinnySlimeNodeBacking), 2.0 * (r + ThinnySlimeNodeBacking)));
        if (style.open) {
            CGContextSetStrokeColorWithColor(ctx, SlimeColor(style.fill, 1.0).CGColor);
            CGContextSetLineWidth(ctx, 2.0);
            CGContextStrokeEllipseInRect(ctx, CGRectMake(node.x - r + 1.0, node.y - r + 1.0, 2.0 * (r - 1.0), 2.0 * (r - 1.0)));
        } else {
            CGContextSetFillColorWithColor(ctx, SlimeColor(style.fill, 1.0).CGColor);
            CGContextFillEllipseInRect(ctx, CGRectMake(node.x - r, node.y - r, 2.0 * r, 2.0 * r));
        }
        CGContextRestoreGState(ctx);
    }
}

// The badge of the top right corner counts what needs the owner: the approvals that wait, on
// Signal Yellow, else the open sessions on ink. A ring of ink keeps it off the body and off the wallpaper.
- (void)drawBadgeInContext:(CGContextRef)ctx origin:(CGPoint)origin {
    ThinnySlimeBadge badge = ThinnySlimeBadgeForState(self.slimeState);
    if (badge.count <= 0) {
        return;
    }
    CGRect rect = ThinnySlimeBadgeRect(badge);
    rect.origin.x += origin.x;
    rect.origin.y += origin.y;
    CGFloat radius = CGRectGetHeight(rect) / 2.0;
    CGRect ring = CGRectInset(rect, -2.0, -2.0);

    CGContextSaveGState(ctx);
    CGPathRef ringPath = CGPathCreateWithRoundedRect(ring, radius + 2.0, radius + 2.0, NULL);
    CGContextAddPath(ctx, ringPath);
    CGContextSetFillColorWithColor(ctx, SlimeColor(ThinnySlimeToneInk, 1.0).CGColor);
    CGContextFillPath(ctx);
    if (!badge.approvals) {
        // On ink, only the strong hairline of the console tells the badge from a dark wallpaper.
        CGPathRef rim = CGPathCreateWithRoundedRect(CGRectInset(ring, 0.5, 0.5), radius + 1.5, radius + 1.5, NULL);
        CGContextAddPath(ctx, rim);
        CGContextSetStrokeColorWithColor(ctx, SlimeColor(ThinnySlimeToneLine, 1.0).CGColor);
        CGContextSetLineWidth(ctx, 1.0);
        CGContextStrokePath(ctx);
        CGPathRelease(rim);
    }
    CGPathRelease(ringPath);

    CGPathRef pill = CGPathCreateWithRoundedRect(rect, radius, radius, NULL);
    CGContextAddPath(ctx, pill);
    CGContextSetFillColorWithColor(ctx, SlimeColor(badge.approvals ? ThinnySlimeToneYellow : ThinnySlimeToneInk, 1.0).CGColor);
    CGContextFillPath(ctx);
    CGPathRelease(pill);
    CGContextRestoreGState(ctx);

    NSDictionary *attributes = @{
        NSFontAttributeName: [NSFont monospacedDigitSystemFontOfSize:11.0 weight:NSFontWeightSemibold],
        NSForegroundColorAttributeName: SlimeColor(badge.approvals ? ThinnySlimeToneInk : ThinnySlimeToneIvory, 1.0),
    };
    NSString *label = ThinnySlimeBadgeLabel(badge);
    NSSize textSize = [label sizeWithAttributes:attributes];
    [label drawAtPoint:NSMakePoint(CGRectGetMidX(rect) - textSize.width * 0.5, CGRectGetMidY(rect) - textSize.height * 0.5)
         withAttributes:attributes];
}

#pragma mark - Sessions, tool tips, accessibility

- (void)reloadNodes {
    NSArray<ThinnySessionItem *> *sessions = ThinnySlimeOrbitSessions(self.slimeState);
    NSRect bounds = self.bounds;
    CGFloat dx = NSMidX(bounds) - kSlimeSquare / 2.0;
    CGFloat dy = NSMidY(bounds) - kSlimeSquare / 2.0;
    NSMutableArray<NSValue *> *centers = [NSMutableArray arrayWithCapacity:sessions.count];
    for (NSUInteger index = 0; index < sessions.count; index += 1) {
        CGPoint node = ThinnySlimeNodeCenter(index, sessions.count);
        [centers addObject:[NSValue valueWithPoint:NSMakePoint(node.x + dx, node.y + dy)]];
    }
    self.orbitNodeCenters = centers;
    self.orbitNodeSessions = sessions;
}

- (void)resizeWithOldSuperviewSize:(NSSize)oldSize {
    [super resizeWithOldSuperviewSize:oldSize];
    [self reloadNodes];
    [self setNeedsDisplay:YES];
}

- (void)viewDidMoveToWindow {
    [super viewDidMoveToWindow];
    [self installToolTip];
}

// One area of tool tip over the whole view, whose words follow the dot under the pointer: the
// title of the session and its state. Elsewhere the Slime keeps quiet.
- (void)installToolTip {
    if (_toolTipTag != 0 || !self.window) {
        return;
    }
    _toolTipTag = [self addToolTipRect:self.bounds owner:self userData:NULL];
}

- (NSString *)view:(NSView *)view stringForToolTip:(NSToolTipTag)tag point:(NSPoint)point userData:(void *)userData {
    ThinnySessionItem *session = [self sessionAtPoint:point];
    if (!session) {
        return nil;
    }
    return [NSString stringWithFormat:@"%@ · %@",
            SlimeShortTitle(session.title.length > 0 ? session.title : ThinnyT(ThinnyTextUntitledSession)),
            ThinnyT(ThinnySlimeNodeWord(session.status))];
}

// A reader that does not see the Slime hears what it shows: its name and the line of the quick view.
- (void)refreshAccessibility {
    NSString *voice = self.moodOverride.length > 0 ? self.moodOverride : @"idle";
    self.accessibilityElement = YES;
    self.accessibilityRole = NSAccessibilityButtonRole;
    self.accessibilityLabel = [NSString stringWithFormat:@"%@ · %@", ThinnyT(ThinnyTextJarvis),
                               ThinnyQuickStatusLine(self.slimeState, voice, [NSDate date])];
    self.accessibilityHelp = ThinnyT(ThinnyTextSlimeHint);
}

#pragma mark - Mouse & Interaction

- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (_trackingArea) {
        [self removeTrackingArea:_trackingArea];
        _trackingArea = nil;
    }
    // Active always: the Slime answers a hover while another app has the focus, as the Dock does.
    _trackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                  options:(NSTrackingMouseEnteredAndExited | NSTrackingMouseMoved |
                                                           NSTrackingCursorUpdate | NSTrackingActiveAlways |
                                                           NSTrackingEnabledDuringMouseDrag | NSTrackingInVisibleRect)
                                                    owner:self
                                                 userInfo:nil];
    [self addTrackingArea:_trackingArea];
}

// The hand only over what a click answers: the body, a dot, the badge.
- (BOOL)isOverSlimeAtPoint:(NSPoint)local {
    NSRect bounds = self.bounds;
    CGFloat dx = (local.x - NSMidX(bounds)) / 41.0;
    CGFloat dy = (local.y - (NSMidY(bounds) + 2.5)) / 36.0;
    if (dx * dx + dy * dy <= 1.0) {
        return YES;
    }
    ThinnySlimeBadge badge = ThinnySlimeBadgeForState(self.slimeState);
    if (badge.count > 0) {
        CGRect rect = ThinnySlimeBadgeRect(badge);
        rect.origin.x += NSMidX(bounds) - kSlimeSquare / 2.0;
        rect.origin.y += NSMidY(bounds) - kSlimeSquare / 2.0;
        if (CGRectContainsPoint(CGRectInset(rect, -2.0, -2.0), local)) {
            return YES;
        }
    }
    return [self sessionAtPoint:local] != nil;
}

- (void)cursorUpdate:(NSEvent *)event {
    NSPoint local = [self convertPoint:event.locationInWindow fromView:nil];
    if ([self isOverSlimeAtPoint:local]) {
        [[NSCursor pointingHandCursor] set];
    } else {
        [[NSCursor arrowCursor] set];
    }
}

- (void)mouseEntered:(NSEvent *)event {
    [self lookAtPoint:[self convertPoint:event.locationInWindow fromView:nil]];
}

- (void)mouseMoved:(NSEvent *)event {
    [self lookAtPoint:[self convertPoint:event.locationInWindow fromView:nil]];
}

- (void)mouseExited:(NSEvent *)event {
    [self lookAtPoint:NSMakePoint(NSMidX(self.bounds), NSMidY(self.bounds) + 4.0)];
}

- (nullable ThinnySessionItem *)sessionAtPoint:(NSPoint)localPoint {
    NSUInteger count = MIN(self.orbitNodeCenters.count, self.orbitNodeSessions.count);
    CGFloat hit = ThinnySlimeNodeHitRadius;
    for (NSUInteger index = 0; index < count; index += 1) {
        CGPoint node = self.orbitNodeCenters[index].pointValue;
        CGFloat dx = localPoint.x - node.x;
        CGFloat dy = localPoint.y - node.y;
        if ((dx * dx + dy * dy) <= (hit * hit)) {
            return self.orbitNodeSessions[index];
        }
    }
    return nil;
}

- (void)mouseDown:(NSEvent *)event {
    self.isDraggingWindow = NO;
    self.dragStartScreenPoint = [NSEvent mouseLocation];
    self.dragStartWindowOrigin = self.window.frame.origin;
    if (!self.reduceMotion) {
        [self setPressTarget:1.0];
    }
}

- (void)mouseDragged:(NSEvent *)event {
    NSPoint current = [NSEvent mouseLocation];
    CGFloat dx = current.x - self.dragStartScreenPoint.x;
    CGFloat dy = current.y - self.dragStartScreenPoint.y;

    if (!self.isDraggingWindow && hypot(dx, dy) > 4.0) {
        self.isDraggingWindow = YES;
        [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(fireSingleClick) object:nil];
    }

    if (self.isDraggingWindow && self.window) {
        NSPoint nextOrigin = NSMakePoint(self.dragStartWindowOrigin.x + dx,
                                         self.dragStartWindowOrigin.y + dy);
        [self.window setFrameOrigin:nextOrigin];
    }
}

- (void)mouseUp:(NSEvent *)event {
    [self setPressTarget:0.0];
    if (self.isDraggingWindow) {
        self.isDraggingWindow = NO;
        if ([self.delegate respondsToSelector:@selector(slimeCanvasViewDidFinishDrag:)]) {
            [self.delegate slimeCanvasViewDidFinishDrag:self];
        }
        return;
    }

    NSPoint local = [self convertPoint:event.locationInWindow fromView:nil];
    ThinnySessionItem *hitSession = [self sessionAtPoint:local];
    if (hitSession && event.clickCount == 1) {
        if ([self.delegate respondsToSelector:@selector(slimeCanvasView:didClickSession:)]) {
            [self.delegate slimeCanvasView:self didClickSession:hitSession];
        }
        return;
    }

    if (event.clickCount >= 2) {
        [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(fireSingleClick) object:nil];
        if ([self.delegate respondsToSelector:@selector(slimeCanvasViewDidDoubleClick:)]) {
            [self.delegate slimeCanvasViewDidDoubleClick:self];
        }
    } else if (event.clickCount == 1) {
        [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(fireSingleClick) object:nil];
        [self performSelector:@selector(fireSingleClick) withObject:nil afterDelay:0.18];
    }
}

- (void)fireSingleClick {
    if ([self.delegate respondsToSelector:@selector(slimeCanvasViewDidSingleClick:)]) {
        [self.delegate slimeCanvasViewDidSingleClick:self];
    }
}

- (nullable NSMenu *)menuForEvent:(NSEvent *)event {
    if ([self.delegate respondsToSelector:@selector(slimeCanvasViewContextMenu:)]) {
        return [self.delegate slimeCanvasViewContextMenu:self];
    }
    return nil;
}

@end
