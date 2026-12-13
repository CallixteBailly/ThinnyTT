#import "SlimeCanvasView.h"
#import <math.h>

@interface SlimeCanvasView ()
@property (nonatomic, strong, nullable) NSTimer *animTimer;
@property (nonatomic, strong, nullable) NSTimer *blinkTimer;
@property (nonatomic, assign) CGFloat phase;
@property (nonatomic, assign) NSTimeInterval nextBlinkTime;
@property (nonatomic, assign) NSTimeInterval blinkStartTime;
@property (nonatomic, assign) BOOL isBlinking;
@property (nonatomic, assign) BOOL highRateTimer;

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
        _orbitNodeCenters = @[];
        _orbitNodeSessions = @[];
        self.wantsLayer = YES;
        self.layer.backgroundColor = [NSColor clearColor].CGColor;
    }
    return self;
}

- (void)dealloc {
    [self stopAnimating];
}

- (BOOL)isOpaque {
    return NO;
}

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}

- (NSString *)effectiveMood {
    if (self.moodOverride.length > 0) {
        return self.moodOverride;
    }
    return self.slimeState.mood ?: @"idle";
}

- (void)setSlimeState:(ThinnySlimeState *)slimeState {
    _slimeState = slimeState ?: [ThinnySlimeState defaultState];
    [self updateTimerCadence];
    [self setNeedsDisplay:YES];
}

- (void)setMoodOverride:(NSString *)moodOverride {
    if ((_moodOverride == nil && moodOverride == nil) || [_moodOverride isEqualToString:moodOverride]) {
        return;
    }
    _moodOverride = [moodOverride copy];
    // A new state starts from silence: the level heard in the one before is not carried over.
    _audioLevel = 0;
    [self updateTimerCadence];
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

- (BOOL)needsHighFrameRate {
    NSString *mood = [self effectiveMood];
    if (self.isBlinking) {
        return YES;
    }
    return ![mood isEqualToString:@"idle"] && ![mood isEqualToString:@"error"];
}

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
}

// Idle costs nothing: the slime is a static drawing, so no timer runs between eye blinks.
// A single one-shot timer wakes the view for the next blink, the blink itself runs at 30 fps
// for ~0.13s, then everything goes back to sleep.
- (void)updateTimerCadence {
    BOOL wantHigh = [self needsHighFrameRate];
    BOOL animatedMood = ![self isIdleMood];

    if (animatedMood || self.isBlinking) {
        [self cancelBlinkTimer];
        if (self.animTimer && self.highRateTimer == wantHigh) {
            return;
        }
        [self.animTimer invalidate];
        self.highRateTimer = wantHigh;
        NSTimeInterval interval = wantHigh ? (1.0 / 30.0) : (1.0 / 12.0);
        self.animTimer = [NSTimer scheduledTimerWithTimeInterval:interval
                                                          target:self
                                                        selector:@selector(onAnimTick)
                                                        userInfo:nil
                                                         repeats:YES];
        [[NSRunLoop mainRunLoop] addTimer:self.animTimer forMode:NSRunLoopCommonModes];
        return;
    }

    // Idle (or error, which is a static alert face): stop the frame loop entirely
    [self.animTimer invalidate];
    self.animTimer = nil;
    self.highRateTimer = NO;
    [self scheduleNextBlink];
}

- (BOOL)isIdleMood {
    NSString *mood = [self effectiveMood];
    // Standby rests like idle: it lasts for hours, so only its colour tells it apart
    return [mood isEqualToString:@"idle"] || [mood isEqualToString:@"error"] || [mood isEqualToString:@"standby"];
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
    self.phase += self.highRateTimer ? 0.14 : 0.08;
    if (self.phase > (CGFloat)(M_PI * 200.0)) {
        self.phase = 0.0;
    }

    if (!self.isBlinking && now >= self.nextBlinkTime) {
        self.isBlinking = YES;
        self.blinkStartTime = now;
        [self updateTimerCadence];
    } else if (self.isBlinking && (now - self.blinkStartTime) >= 0.13) {
        self.isBlinking = NO;
        self.nextBlinkTime = now + 3.5 + ((double)(arc4random_uniform(25)) / 10.0);
        [self updateTimerCadence];
    }

    [self setNeedsDisplay:YES];
}

#pragma mark - Colors (Flat, Opaque, Sober)

- (NSColor *)bodyFillColorForMood:(NSString *)mood {
    if ([mood isEqualToString:@"listening"]) {
        return [NSColor colorWithSRGBRed:0.15 green:0.55 blue:0.65 alpha:1.0];
    }
    if ([mood isEqualToString:@"speaking"]) {
        return [NSColor colorWithSRGBRed:0.18 green:0.60 blue:0.54 alpha:1.0];
    }
    if ([mood isEqualToString:@"thinking"]) {
        return [NSColor colorWithSRGBRed:0.31 green:0.38 blue:0.60 alpha:1.0];
    }
    if ([mood isEqualToString:@"needs_approval"]) {
        return [NSColor colorWithSRGBRed:0.78 green:0.50 blue:0.14 alpha:1.0];
    }
    if ([mood isEqualToString:@"error"]) {
        return [NSColor colorWithSRGBRed:0.72 green:0.25 blue:0.25 alpha:1.0];
    }
    if ([mood isEqualToString:@"working"]) {
        return [NSColor colorWithSRGBRed:0.17 green:0.57 blue:0.40 alpha:1.0];
    }
    if ([mood isEqualToString:@"standby"]) {
        // Armed and quiet: a calmer blue than the one it takes an order with
        return [NSColor colorWithSRGBRed:0.24 green:0.37 blue:0.52 alpha:1.0];
    }
    return [NSColor colorWithSRGBRed:0.18 green:0.48 blue:0.48 alpha:1.0];
}

- (NSColor *)bodyShadowColorForMood:(NSString *)mood {
    NSColor *base = [self bodyFillColorForMood:mood];
    return [NSColor colorWithSRGBRed:MAX(0.0, base.redComponent - 0.08)
                               green:MAX(0.0, base.greenComponent - 0.08)
                                blue:MAX(0.0, base.blueComponent - 0.08)
                               alpha:1.0];
}

// While the microphone hears something: during an order, and in the standby whenever a sound is
// loud enough. A standby at rest keeps the still face of the idle.
- (BOOL)hearsInMood:(NSString *)mood {
    return [mood isEqualToString:@"listening"] || ([mood isEqualToString:@"standby"] && self.audioLevel > 0.02);
}

// The colour of the ring drawn around the body while the microphone hears something.
- (NSColor *)ringColorForMood:(NSString *)mood {
    NSColor *base = [self bodyFillColorForMood:mood];
    return [NSColor colorWithSRGBRed:MIN(1.0, base.redComponent + 0.13)
                               green:MIN(1.0, base.greenComponent + 0.15)
                                blue:MIN(1.0, base.blueComponent + 0.15)
                               alpha:0.92];
}

- (NSColor *)dotColorForSessionStatus:(NSString *)status {
    if ([status isEqualToString:@"running"]) {
        return [NSColor colorWithSRGBRed:0.22 green:0.76 blue:0.49 alpha:1.0];
    }
    if ([status isEqualToString:@"waiting_approval"]) {
        return [NSColor colorWithSRGBRed:0.92 green:0.63 blue:0.18 alpha:1.0];
    }
    if ([status isEqualToString:@"error"]) {
        return [NSColor colorWithSRGBRed:0.86 green:0.31 blue:0.31 alpha:1.0];
    }
    if ([status isEqualToString:@"completed"]) {
        return [NSColor colorWithSRGBRed:0.46 green:0.62 blue:0.74 alpha:1.0];
    }
    return [NSColor colorWithSRGBRed:0.56 green:0.60 blue:0.66 alpha:1.0];
}

#pragma mark - Drawing

- (void)drawRect:(NSRect)dirtyRect {
    [super drawRect:dirtyRect];

    CGContextRef ctx = [[NSGraphicsContext currentContext] CGContext];
    if (!ctx) {
        return;
    }

    NSRect bounds = self.bounds;
    CGFloat cx = NSMidX(bounds);
    CGFloat cy = NSMidY(bounds);
    NSString *mood = [self effectiveMood];

    // While the microphone hears something: during an order, and in the standby whenever a
    // sound is loud enough. A standby at rest keeps the still face of the idle.
    BOOL hears = [self hearsInMood:mood];

    CGFloat breathe = 0.0;
    if ([mood isEqualToString:@"working"] || [mood isEqualToString:@"thinking"] || [mood isEqualToString:@"speaking"]) {
        breathe = (CGFloat)sin(self.phase) * 1.6;
    } else if (hears) {
        breathe = self.audioLevel * 3.8;
    }

    // Audio-reactive flat ring
    if (hears) {
        CGFloat ringRadius = 40.0 + self.audioLevel * 12.0 + (CGFloat)sin(self.phase * 1.4) * 1.5;
        CGContextSaveGState(ctx);
        CGContextSetStrokeColorWithColor(ctx, [self ringColorForMood:mood].CGColor);
        CGContextSetLineWidth(ctx, 2.0);
        CGContextAddEllipseInRect(ctx, CGRectMake(cx - ringRadius, cy - ringRadius, ringRadius * 2.0, ringRadius * 2.0));
        CGContextStrokePath(ctx);
        CGContextRestoreGState(ctx);
    }

    // Draw organic Bezier Slime body
    CGFloat rx = 35.0 + breathe * 0.45;
    CGFloat ry = 30.0 - breathe * 0.25;
    CGFloat baseY = cy - ry + 2.0;
    CGFloat topY = cy + ry + 3.0;

    CGMutablePathRef slimePath = CGPathCreateMutable();
    // Bottom flat-curved base
    CGPathMoveToPoint(slimePath, NULL, cx - rx * 0.72, baseY);
    CGPathAddCurveToPoint(slimePath, NULL,
                          cx - rx * 1.06, baseY + ry * 0.22,
                          cx - rx * 0.96, topY - ry * 0.12,
                          cx, topY);
    CGPathAddCurveToPoint(slimePath, NULL,
                          cx + rx * 0.96, topY - ry * 0.12,
                          cx + rx * 1.06, baseY + ry * 0.22,
                          cx + rx * 0.72, baseY);
    CGPathAddCurveToPoint(slimePath, NULL,
                          cx + rx * 0.34, baseY - 5.5,
                          cx - rx * 0.34, baseY - 5.5,
                          cx - rx * 0.72, baseY);
    CGPathCloseSubpath(slimePath);

    // Fill body
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, slimePath);
    CGContextSetFillColorWithColor(ctx, [self bodyFillColorForMood:mood].CGColor);
    CGContextFillPath(ctx);

    // Clipped flat lower shading band
    CGContextAddPath(ctx, slimePath);
    CGContextClip(ctx);
    CGContextSetFillColorWithColor(ctx, [self bodyShadowColorForMood:mood].CGColor);
    CGContextFillRect(ctx, CGRectMake(cx - rx - 4, baseY - 8, (rx + 4) * 2.0, 17.0));

    // Crisp flat highlight pill on upper-left shoulder
    CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:1.0 green:1.0 blue:1.0 alpha:0.22].CGColor);
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, cx - 13.0, cy + 15.0);
    CGContextRotateCTM(ctx, 0.35);
    CGContextFillEllipseInRect(ctx, CGRectMake(-7.5, -3.0, 15.0, 6.0));
    CGContextRestoreGState(ctx);
    CGContextRestoreGState(ctx);

    // Neutral dark outer outline
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, slimePath);
    CGContextSetStrokeColorWithColor(ctx, [NSColor colorWithSRGBRed:0.14 green:0.17 blue:0.21 alpha:1.0].CGColor);
    CGContextSetLineWidth(ctx, 2.0);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);

    CGPathRelease(slimePath);

    // Eyes & expression
    [self drawFaceInContext:ctx center:CGPointMake(cx, cy) mood:mood];

    // Orbiting session nodes
    [self drawOrbitingSessionNodesInContext:ctx center:CGPointMake(cx, cy)];

    // Open session count badge (top-right)
    [self drawSessionCountBadgeInContext:ctx center:CGPointMake(cx, cy)];
}

- (void)drawFaceInContext:(CGContextRef)ctx center:(CGPoint)center mood:(NSString *)mood {
    CGFloat eyeOffsetX = 11.5;
    CGFloat eyeY = center.y + 4.0;
    CGFloat leftEyeX = center.x - eyeOffsetX;
    CGFloat rightEyeX = center.x + eyeOffsetX;
    NSColor *ink = [NSColor colorWithSRGBRed:0.08 green:0.10 blue:0.13 alpha:1.0];

    CGContextSaveGState(ctx);
    CGContextSetFillColorWithColor(ctx, ink.CGColor);
    CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextSetLineWidth(ctx, 2.2);

    if (self.isBlinking) {
        CGContextMoveToPoint(ctx, leftEyeX - 4.0, eyeY);
        CGContextAddLineToPoint(ctx, leftEyeX + 4.0, eyeY);
        CGContextMoveToPoint(ctx, rightEyeX - 4.0, eyeY);
        CGContextAddLineToPoint(ctx, rightEyeX + 4.0, eyeY);
        CGContextStrokePath(ctx);
    } else {
        CGFloat eyeW = 6.8;
        CGFloat eyeH = [mood isEqualToString:@"working"] ? 6.4 : 8.2;
        CGContextFillEllipseInRect(ctx, CGRectMake(leftEyeX - eyeW * 0.5, eyeY - eyeH * 0.5, eyeW, eyeH));
        CGContextFillEllipseInRect(ctx, CGRectMake(rightEyeX - eyeW * 0.5, eyeY - eyeH * 0.5, eyeW, eyeH));

        // Crisp white eye catchlights
        CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:0.96 green:0.97 blue:0.99 alpha:1.0].CGColor);
        CGContextFillEllipseInRect(ctx, CGRectMake(leftEyeX - 1.6, eyeY + 1.0, 2.2, 2.2));
        CGContextFillEllipseInRect(ctx, CGRectMake(rightEyeX - 1.6, eyeY + 1.0, 2.2, 2.2));
    }

    // Eyebrows for alert / error states
    CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
    CGContextSetLineWidth(ctx, 2.0);
    if ([mood isEqualToString:@"needs_approval"]) {
        // Raised alert brows
        CGContextMoveToPoint(ctx, leftEyeX - 4.5, eyeY + 7.5);
        CGContextAddLineToPoint(ctx, leftEyeX + 3.5, eyeY + 9.0);
        CGContextMoveToPoint(ctx, rightEyeX - 3.5, eyeY + 9.0);
        CGContextAddLineToPoint(ctx, rightEyeX + 4.5, eyeY + 7.5);
        CGContextStrokePath(ctx);
    } else if ([mood isEqualToString:@"error"]) {
        // Worried angled brows
        CGContextMoveToPoint(ctx, leftEyeX - 4.5, eyeY + 6.5);
        CGContextAddLineToPoint(ctx, leftEyeX + 4.0, eyeY + 9.0);
        CGContextMoveToPoint(ctx, rightEyeX - 4.0, eyeY + 9.0);
        CGContextAddLineToPoint(ctx, rightEyeX + 4.5, eyeY + 6.5);
        CGContextStrokePath(ctx);
    }

    // Mouth / state indicator
    CGFloat mouthY = center.y - 9.0;
    CGContextSetFillColorWithColor(ctx, ink.CGColor);
    CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
    CGContextSetLineWidth(ctx, 2.2);

    if ([self hearsInMood:mood]) {
        CGFloat openH = 5.0 + self.audioLevel * 7.0;
        CGFloat openW = 7.5 + self.audioLevel * 3.0;
        CGContextFillEllipseInRect(ctx, CGRectMake(center.x - openW * 0.5, mouthY - openH * 0.5, openW, openH));
    } else if ([mood isEqualToString:@"speaking"]) {
        // 3 animated vertical flat speech bars
        for (int i = -1; i <= 1; i++) {
            CGFloat barH = 4.0 + fabs(sin(self.phase * 1.9 + i * 1.1)) * 7.5;
            CGFloat bx = center.x + i * 5.2 - 1.3;
            CGContextFillRect(ctx, CGRectMake(bx, mouthY - barH * 0.5, 2.6, barH));
        }
    } else if ([mood isEqualToString:@"thinking"]) {
        // 3 thinking dots
        for (int i = -1; i <= 1; i++) {
            CGFloat dy = (CGFloat)sin(self.phase * 1.6 - i * 0.9) * 2.0;
            CGContextFillEllipseInRect(ctx, CGRectMake(center.x + i * 6.0 - 1.8, mouthY + dy - 1.8, 3.6, 3.6));
        }
    } else if ([mood isEqualToString:@"working"]) {
        // Subtle focused line + 2 tiny activity dots
        CGContextMoveToPoint(ctx, center.x - 5.5, mouthY);
        CGContextAddLineToPoint(ctx, center.x + 5.5, mouthY);
        CGContextStrokePath(ctx);

        CGFloat dotPhase = fmod(self.phase, (CGFloat)(M_PI * 2.0));
        int activeIdx = (int)((dotPhase / (M_PI * 2.0)) * 3.0) % 3;
        for (int i = 0; i < 3; i++) {
            CGFloat alpha = (i == activeIdx) ? 0.95 : 0.35;
            CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:0.92 green:0.96 blue:0.94 alpha:alpha].CGColor);
            CGContextFillEllipseInRect(ctx, CGRectMake(center.x - 7.0 + i * 6.0, mouthY - 8.5, 2.8, 2.8));
        }
    } else if ([mood isEqualToString:@"needs_approval"]) {
        // Alert compact O mouth
        CGContextStrokeEllipseInRect(ctx, CGRectMake(center.x - 3.5, mouthY - 3.5, 7.0, 7.0));
    } else if ([mood isEqualToString:@"error"]) {
        // Downward worried arc
        CGContextMoveToPoint(ctx, center.x - 6.0, mouthY - 2.0);
        CGContextAddQuadCurveToPoint(ctx, center.x, mouthY + 4.0, center.x + 6.0, mouthY - 2.0);
        CGContextStrokePath(ctx);
    } else {
        // Calm idle smile
        CGContextMoveToPoint(ctx, center.x - 6.5, mouthY + 1.5);
        CGContextAddQuadCurveToPoint(ctx, center.x, mouthY - 4.5, center.x + 6.5, mouthY + 1.5);
        CGContextStrokePath(ctx);
    }

    CGContextRestoreGState(ctx);
}

- (void)drawOrbitingSessionNodesInContext:(CGContextRef)ctx center:(CGPoint)center {
    NSArray<ThinnySessionItem *> *sessions = self.slimeState.activeSessions ?: @[];
    NSUInteger count = MIN(sessions.count, (NSUInteger)10);
    if (count == 0) {
        self.orbitNodeCenters = @[];
        self.orbitNodeSessions = @[];
        return;
    }

    NSMutableArray<NSValue *> *centers = [NSMutableArray arrayWithCapacity:count];
    NSMutableArray<ThinnySessionItem *> *shown = [NSMutableArray arrayWithCapacity:count];

    CGFloat orbitR = 49.0;
    // Place nodes around the lower/left/top arc avoiding top-right count badge (around +45 deg)
    CGFloat startAngle = (CGFloat)(M_PI * 0.65);
    CGFloat arcSpan = (CGFloat)(M_PI * 1.55);

    for (NSUInteger i = 0; i < count; i++) {
        ThinnySessionItem *session = sessions[i];
        CGFloat t = (count == 1) ? 0.5 : ((CGFloat)i / (CGFloat)(count - 1));
        CGFloat angle = startAngle + t * arcSpan;
        CGFloat nx = center.x + cos(angle) * orbitR;
        CGFloat ny = center.y + sin(angle) * orbitR;

        [centers addObject:[NSValue valueWithPoint:NSMakePoint(nx, ny)]];
        [shown addObject:session];

        CGFloat r = 5.5;
        NSColor *dotFill = [self dotColorForSessionStatus:session.status];

        CGContextSaveGState(ctx);
        // Dark neutral backing ring
        CGContextSetFillColorWithColor(ctx, [NSColor colorWithSRGBRed:0.08 green:0.10 blue:0.13 alpha:1.0].CGColor);
        CGContextFillEllipseInRect(ctx, CGRectMake(nx - r - 1.5, ny - r - 1.5, (r + 1.5) * 2.0, (r + 1.5) * 2.0));

        // Status color dot
        CGContextSetFillColorWithColor(ctx, dotFill.CGColor);
        CGContextFillEllipseInRect(ctx, CGRectMake(nx - r, ny - r, r * 2.0, r * 2.0));
        CGContextRestoreGState(ctx);
    }

    self.orbitNodeCenters = centers;
    self.orbitNodeSessions = shown;
}

- (void)drawSessionCountBadgeInContext:(CGContextRef)ctx center:(CGPoint)center {
    NSInteger count = self.slimeState.activeSessionCount;
    NSInteger approvals = self.slimeState.pendingApprovalCount;
    if (count <= 0 && approvals <= 0) {
        return;
    }

    NSString *label = count > 99 ? @"99+" : [NSString stringWithFormat:@"%ld", (long)MAX(count, approvals)];
    CGFloat bx = center.x + 33.0;
    CGFloat by = center.y + 30.0;
    CGFloat badgeW = label.length >= 3 ? 28.0 : 22.0;
    CGFloat badgeH = 22.0;
    CGRect badgeRect = CGRectMake(bx - badgeW * 0.5, by - badgeH * 0.5, badgeW, badgeH);

    CGContextSaveGState(ctx);
    CGPathRef pill = CGPathCreateWithRoundedRect(badgeRect, badgeH * 0.5, badgeH * 0.5, NULL);

    NSColor *badgeBg = approvals > 0
        ? [NSColor colorWithSRGBRed:0.80 green:0.50 blue:0.12 alpha:1.0]
        : [NSColor colorWithSRGBRed:0.11 green:0.13 blue:0.17 alpha:1.0];
    CGContextAddPath(ctx, pill);
    CGContextSetFillColorWithColor(ctx, badgeBg.CGColor);
    CGContextFillPath(ctx);

    CGContextAddPath(ctx, pill);
    CGContextSetStrokeColorWithColor(ctx, [NSColor colorWithSRGBRed:0.26 green:0.30 blue:0.36 alpha:1.0].CGColor);
    CGContextSetLineWidth(ctx, 1.2);
    CGContextStrokePath(ctx);
    CGPathRelease(pill);
    CGContextRestoreGState(ctx);

    NSDictionary *attrs = @{
        NSFontAttributeName: [NSFont monospacedDigitSystemFontOfSize:11.0 weight:NSFontWeightSemibold],
        NSForegroundColorAttributeName: [NSColor colorWithSRGBRed:0.95 green:0.96 blue:0.98 alpha:1.0]
    };
    NSSize textSize = [label sizeWithAttributes:attrs];
    NSPoint textOrigin = NSMakePoint(bx - textSize.width * 0.5, by - textSize.height * 0.5);
    [label drawAtPoint:textOrigin withAttributes:attrs];
}

#pragma mark - Mouse & Interaction

- (nullable ThinnySessionItem *)sessionAtPoint:(NSPoint)localPoint {
    NSUInteger count = MIN(self.orbitNodeCenters.count, self.orbitNodeSessions.count);
    for (NSUInteger i = 0; i < count; i++) {
        NSPoint center = [self.orbitNodeCenters[i] pointValue];
        CGFloat dx = localPoint.x - center.x;
        CGFloat dy = localPoint.y - center.y;
        if ((dx * dx + dy * dy) <= (10.5 * 10.5)) {
            return self.orbitNodeSessions[i];
        }
    }
    return nil;
}

- (void)mouseDown:(NSEvent *)event {
    self.isDraggingWindow = NO;
    self.dragStartScreenPoint = [NSEvent mouseLocation];
    self.dragStartWindowOrigin = self.window.frame.origin;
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
