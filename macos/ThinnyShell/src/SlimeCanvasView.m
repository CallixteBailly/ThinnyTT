#import "SlimeCanvasView.h"
#import "ThinnySlime.h"
#import "ThinnyChibi.h"
#import "ThinnyChibiArt.h"
#import "ThinnyChibiSpeech.h"
#import "ThinnyQuickView.h"
#include <math.h>

// The motion of the console (150 ms on its curve), the frame rate of the chibi, the length of a blink,
// and the wait between two gestures it plays on its own (14 to 30 seconds). Its phrases keep the
// clock of ThinnyChibiSpeech: a phrase every 26 to 56 seconds.
static const NSTimeInterval kSlimeMotion = 0.15;
static const NSTimeInterval kSlimeFrame = 1.0 / 30.0;
static const NSTimeInterval kSlimeBlink = 0.13;
static const NSTimeInterval kSlimeIdleSoonest = 14.0;
static const NSTimeInterval kSlimeIdleSpread = 16.0;
// The geometry of ThinnySlime and ThinnyChibi is written for a square of this size (ThinnyChibiSquare),
// moved to the centre of the view.
static const CGFloat kSlimeSquare = 128.0;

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

// The drawn pixels of a frame of a sheet of a pack, in the square of 128 points, at a scale.
static CGRect SlimeFrameInView(NSString *chibi, NSString *sheet, CGRect bounds, CGFloat scale) {
    CGRect cell = ThinnyChibiSheetCellRectInViewAt(chibi, sheet, scale);
    // The rows of a cell are counted from its top; the view from its bottom.
    return CGRectMake(CGRectGetMinX(cell) + CGRectGetMinX(bounds) * scale,
                      CGRectGetMaxY(cell) - CGRectGetMaxY(bounds) * scale,
                      CGRectGetWidth(bounds) * scale,
                      CGRectGetHeight(bounds) * scale);
}

// What a chibi of the packs shows at a moment: a sheet, the frame of that sheet, its scale, and the
// mark drawn over it.
typedef struct {
    NSString *sheet;
    NSInteger frame;
    CGFloat scale;
    ThinnyChibiMark mark;
} SlimePackFrame;

// What tells two such pictures apart: the sheet, the frame, the scale, and the mark to the hundredth.
static NSString *SlimePictureKey(SlimePackFrame shown, ThinnyChibiMarkFrame sign) {
    NSMutableString *key = [NSMutableString stringWithFormat:@"%@|%ld|%.3f|%d|%.2f", shown.sheet, (long)shown.frame, shown.scale, sign.shown, sign.lift];
    for (NSInteger index = 0; index < 3; index += 1) {
        [key appendFormat:@"|%.2f|%.2f|%.2f", sign.dots[index], sign.bars[index], sign.letters[index].alpha];
    }
    return key;
}

@interface SlimeCanvasView () <NSViewToolTipOwner>
{
    SlimeToneMove _tone;
    // The eyes follow the pointer while it rests on the chibi.
    SlimeMove _gazeX;
    SlimeMove _gazeY;
    // The body squashes while it is held.
    SlimeMove _press;
    // The area of tool tip of the dots, once the view has a window.
    NSToolTipTag _toolTipTag;
    // When the sheet of the mood began to play: a clip of that sheet is its first run, and the mood
    // goes on playing it when the clip ends.
    NSTimeInterval _stateSince;
    // The size shown just before the sheet that plays began: a sheet joins its own size from there.
    CGFloat _scaleFrom;
    // The scale drawn last.
    CGFloat _scaleShown;
    // What was drawn last of a chibi that moves by steps: the view is not drawn again while it holds.
    NSString *_drawnKey;
    // The outline the ring of the microphone echoes around a pack, read once for a chibi.
    ThinnyChibiPath *_packRing;
    NSString *_packRingChibi;
}
@property (nonatomic, strong, nullable) NSTimer *animTimer;
@property (nonatomic, strong, nullable) NSTimer *blinkTimer;
@property (nonatomic, strong, nullable) NSTimer *idleTimer;
@property (nonatomic, assign) CGFloat phase;
@property (nonatomic, assign) NSTimeInterval nextBlinkTime;
@property (nonatomic, assign) NSTimeInterval blinkStartTime;
@property (nonatomic, assign) BOOL isBlinking;
// When the next gesture of its own is due.
@property (nonatomic, assign) NSTimeInterval nextIdleTime;
// The gesture of rest played last, so that the next one is another.
@property (nonatomic, copy, nullable) NSString *lastIdleClip;
// The clock of its phrases: when the next is due, how many have come, the last said, and when the
// last phrase that answered an event was said.
@property (nonatomic, strong, nullable) NSTimer *sayTimer;
@property (nonatomic, assign) NSTimeInterval nextSayTime;
@property (nonatomic, assign) NSUInteger sayCalls;
@property (nonatomic, copy, nullable) NSString *lastPhrase;
@property (nonatomic, assign) NSTimeInterval lastEventSay;
// The bubble of its phrases, a child of the window of the chibi: it follows when the chibi is dragged.
@property (nonatomic, strong, nullable) ThinnyChibiSpeechPanel *speech;
// The mood whose tone the body wears or is on its way to wear.
@property (nonatomic, copy) NSString *shownMood;
@property (nonatomic, assign) BOOL reduceMotion;
@property (nonatomic, strong, nullable) NSTrackingArea *trackingArea;
// YES from startAnimating to stopAnimating: hidden, the chibi asks for no frame.
@property (nonatomic, assign) BOOL animating;
// YES once a state of the daemon was received: nothing answers the first one.
@property (nonatomic, assign) BOOL primed;
// The pointer rests on the chibi.
@property (nonatomic, assign) BOOL pointerInside;
// The clip playing, and when it started.
@property (nonatomic, copy, nullable) NSString *clip;
@property (nonatomic, assign) NSTimeInterval clipStart;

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
        _chibi = @"slime";
        _nextBlinkTime = [NSDate timeIntervalSinceReferenceDate] + 3.2;
        _shownMood = @"idle";
        _stateSince = [NSDate timeIntervalSinceReferenceDate];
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
    [self updateTimerCadence];
}

- (NSString *)effectiveMood {
    if (self.moodOverride.length > 0) {
        return self.moodOverride;
    }
    return self.slimeState.mood ?: @"idle";
}

- (ThinnyChibiInfo *)chibiInfo {
    return ThinnyChibiInfoFor(self.chibi);
}

- (void)setSlimeState:(ThinnySlimeState *)slimeState {
    ThinnySlimeState *before = _slimeState;
    ThinnySlimeState *next = slimeState ?: [ThinnySlimeState defaultState];
    _slimeState = next;
    [self reloadNodes];
    [self refreshAccessibility];
    // What happened between the two states makes the chibi answer, but not the first state it receives.
    ThinnyChibiEvent event = self.primed ? ThinnyChibiEventBetween(before, next) : nil;
    self.primed = YES;
    if (event) {
        [self reactTo:event];
    }
    [self moodChanged];
    [self setNeedsDisplay:YES];
}

- (void)setMoodOverride:(NSString *)moodOverride {
    if ((_moodOverride == nil && moodOverride == nil) || [_moodOverride isEqualToString:moodOverride]) {
        return;
    }
    NSString *before = _moodOverride;
    _moodOverride = [moodOverride copy];
    // A new state starts from silence: the level heard in the one before is not carried over.
    _audioLevel = 0;
    [self refreshAccessibility];
    if (self.primed && [moodOverride isEqualToString:@"listening"] && ![before isEqualToString:@"listening"]) {
        [self reactTo:ThinnyChibiEventListening];
    }
    [self moodChanged];
    [self setNeedsDisplay:YES];
}

- (void)setChibi:(NSString *)chibi {
    NSString *next = ThinnyChibiIdentifier(chibi);
    if ([next isEqualToString:_chibi]) {
        return;
    }
    _chibi = next;
    // The new chibi starts at its own size: nothing of the one before is carried over.
    _scaleShown = ThinnyChibiRestScale(next);
    _scaleFrom = _scaleShown;
    _stateSince = [NSDate timeIntervalSinceReferenceDate];
    _drawnKey = nil;
    self.clip = nil;
    self.lastIdleClip = nil;
    // The new chibi shows itself: a turn for one drawn in code, a rest for the pack.
    if (self.primed && !self.reduceMotion) {
        [self playClip:self.chibiInfo.sheets ? @"rest" : @"turn"];
    }
    [self setNeedsDisplay:YES];
    [self updateTimerCadence];
}

- (void)setAudioLevel:(float)audioLevel {
    float clamped = fmaxf(0.0f, fminf(1.0f, audioLevel));
    float smoothed = _audioLevel * 0.45f + clamped * 0.55f;
    // At rest the chibi stays a still drawing: nothing is redrawn while the level stays near
    // silence, which is what the standby sends for hours.
    BOOL still = smoothed < 0.01f && _audioLevel < 0.01f;
    _audioLevel = smoothed;
    if (!still) {
        [self setNeedsDisplay:YES];
    }
}

// The words of the chibi follow the language of the interface: its label and the tool tips of its dots.
- (void)refreshLocalization {
    [self refreshAccessibility];
}

#pragma mark - Animation

- (void)startAnimating {
    self.animating = YES;
    [self updateTimerCadence];
}

- (void)stopAnimating {
    if (self.animTimer) {
        [self.animTimer invalidate];
        self.animTimer = nil;
    }
    [self cancelBlinkTimer];
    [self cancelIdleTimer];
    self.animating = NO;
    // What was under way ends where it was going: a hidden chibi has no frame to finish it.
    SlimeToneMoveSettle(&_tone);
    SlimeMoveSettle(&_gazeX);
    SlimeMoveSettle(&_gazeY);
    SlimeMoveSettle(&_press);
    self.isBlinking = NO;
    self.clip = nil;
    [self cancelSayTimer];
    // A hidden chibi holds its tongue: the phrase under way is not taken up again when it is shown.
    [self.speech hush];
    // Shown again, the sheet of the mood joins its size from the one that was on the screen.
    _scaleFrom = [self scaleShown];
    // Shown again under the pointer, the tracking area says so: until then the chibi rests alone.
    self.pointerInside = NO;
}

- (BOOL)isIdleMood {
    NSString *mood = [self effectiveMood];
    // Standby rests like idle: it lasts for hours, so only its face tells it apart.
    return [mood isEqualToString:@"idle"] || [mood isEqualToString:@"error"] || [mood isEqualToString:@"standby"];
}

// A chibi of the packs: one drawn from images, whose sheets are there.
- (BOOL)hasPack {
    return self.chibiInfo.sheets && [ThinnyChibiPack packForIdentifier:self.chibi] != nil;
}

// The mark the chibi wears in its mood: the letters of sleep alone for one drawn in code.
- (ThinnyChibiMark)markOfMood {
    return ThinnyChibiMarkFor(self.chibi, [self effectiveMood]);
}

// The scale drawn last; that of rest before anything was drawn.
- (CGFloat)scaleShown {
    return _scaleShown > 0.0 ? _scaleShown : ThinnyChibiRestScale(self.chibi);
}

- (BOOL)isSettling {
    return _tone.moving || _gazeX.moving || _gazeY.moving || _press.moving;
}

// Idle costs nothing for a chibi drawn in code: at rest it is a static drawing, so no timer runs
// between two blinks and between two gestures of rest. A single one-shot timer wakes the view for
// each; a blink runs at 30 fps for ~0.13s. A mood that breathes or talks, a clip, a blink, or a
// short move (a tone, the gaze, the press) runs the frame loop, and only until nothing moves any
// more. A chibi drawn from images always moves unless motion is reduced (its sheet loops, plays
// again, or its mark moves), and so does a mark of sleep: their loop never stops, but the view is
// drawn again only when the picture changes (onAnimTick).
- (void)updateTimerCadence {
    if (!self.animating) {
        if (self.animTimer) {
            [self.animTimer invalidate];
            self.animTimer = nil;
        }
        [self cancelBlinkTimer];
        [self cancelIdleTimer];
        [self cancelSayTimer];
        return;
    }

    BOOL always = !self.reduceMotion && ([self hasPack] || [self markOfMood] != ThinnyChibiMarkNone);
    if (!always && [self isIdleMood] && !self.isBlinking && ![self isSettling] && !self.clip) {
        if (self.animTimer) {
            [self.animTimer invalidate];
            self.animTimer = nil;
        }
        [self scheduleNextBlink];
        [self scheduleNextIdle];
        [self scheduleNextSay];
        return;
    }

    [self cancelBlinkTimer];
    [self cancelIdleTimer];
    if (!self.animTimer) {
        self.animTimer = [NSTimer timerWithTimeInterval:kSlimeFrame
                                                 target:self
                                               selector:@selector(onAnimTick)
                                               userInfo:nil
                                                repeats:YES];
        self.animTimer.tolerance = 0.01;
        [[NSRunLoop mainRunLoop] addTimer:self.animTimer forMode:NSRunLoopCommonModes];
    }
    // A loop that never stops waits for the gestures of its own, and for its phrases, from here, on
    // every change: a clock that was refused once (the pointer on it, a clip playing) starts again.
    if ([self fidgetsAlone]) {
        [self scheduleNextIdle];
    }
    [self scheduleNextSay];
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

// It plays on its own only when nothing asks anything of it: shown, at rest, at work or in thought,
// with the pointer elsewhere. A failure, a decision asked, a sleep or a microphone keeps it still.
- (BOOL)fidgetsAlone {
    return self.animating && !self.reduceMotion && !self.pointerInside && !self.clip && ThinnyChibiFidgetsIn([self effectiveMood]);
}

- (void)scheduleNextIdle {
    if (self.idleTimer || ![self fidgetsAlone]) {
        return;
    }
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if (self.nextIdleTime < now) {
        self.nextIdleTime = now + kSlimeIdleSoonest + (NSTimeInterval)(arc4random_uniform((uint32_t)(kSlimeIdleSpread * 10.0))) / 10.0;
    }
    self.idleTimer = [NSTimer timerWithTimeInterval:MAX(0.05, self.nextIdleTime - now)
                                              target:self
                                            selector:@selector(onIdleTimer)
                                            userInfo:nil
                                             repeats:NO];
    self.idleTimer.tolerance = 2.0;
    [[NSRunLoop mainRunLoop] addTimer:self.idleTimer forMode:NSRunLoopCommonModes];
}

- (void)cancelIdleTimer {
    if (self.idleTimer) {
        [self.idleTimer invalidate];
        self.idleTimer = nil;
    }
}

// A gesture of its own in the mood it is in, another one than the last when it has several.
- (void)onIdleTimer {
    self.idleTimer = nil;
    if (![self fidgetsAlone]) {
        return;
    }
    NSArray<NSString *> *clips = ThinnyChibiFidgetClips(self.chibi, [self effectiveMood]);
    if (clips.count == 0) {
        return;
    }
    NSUInteger position = arc4random_uniform((uint32_t)clips.count);
    if (clips.count > 1 && [clips[position] isEqualToString:self.lastIdleClip]) {
        position = (position + 1) % clips.count;
    }
    self.lastIdleClip = clips[position];
    [self playClip:clips[position]];
}

#pragma mark - The phrases

- (void)scheduleNextSay {
    if (self.sayTimer || !self.animating) {
        return;
    }
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if (self.nextSayTime < now) {
        self.nextSayTime = now + ThinnyChibiSaySoonest + (NSTimeInterval)(arc4random_uniform((uint32_t)(ThinnyChibiSaySpread * 10.0))) / 10.0;
    }
    self.sayTimer = [NSTimer timerWithTimeInterval:MAX(0.05, self.nextSayTime - now)
                                             target:self
                                           selector:@selector(onSayTimer)
                                           userInfo:nil
                                            repeats:NO];
    self.sayTimer.tolerance = 2.0;
    [[NSRunLoop mainRunLoop] addTimer:self.sayTimer forMode:NSRunLoopCommonModes];
}

- (void)cancelSayTimer {
    if (self.sayTimer) {
        [self.sayTimer invalidate];
        self.sayTimer = nil;
    }
}

// It speaks when shown and when what holds it allows: the pointer elsewhere for a phrase of its own.
- (BOOL)maySpeakWithPointerOnIt:(BOOL)onIt {
    if (!self.animating) {
        return NO;
    }
    if ([self.delegate respondsToSelector:@selector(slimeCanvasViewCanSpeak:)] && ![self.delegate slimeCanvasViewCanSpeak:self]) {
        return NO;
    }
    return onIt || !self.pointerInside;
}

// A phrase of its own, in the mood it is in: on every fourth call of the clock in standby, never
// while the assistant speaks. A call refused (the pointer on it, the quick view open) goes on to
// the next one: the clock never stops while the chibi is shown.
- (void)onSayTimer {
    self.sayTimer = nil;
    if ([self maySpeakWithPointerOnIt:NO]) {
        self.sayCalls += 1;
        ThinnyChibiOccasion occasion = ThinnyChibiOccasionOfMood([self effectiveMood]);
        if (occasion && (![[self effectiveMood] isEqualToString:@"standby"] || self.sayCalls % (NSUInteger)ThinnyChibiSaySleepEvery == 0)) {
            NSString *phrase = ThinnyChibiPhrase(occasion, self.lastPhrase);
            self.lastPhrase = phrase;
            [self say:phrase];
        }
    }
    [self scheduleNextSay];
}

// Says a phrase in its bubble, over the figure: the phrase of an event is said with the pointer on it too.
- (void)say:(NSString *)phrase {
    if (phrase.length == 0 || !self.window || ![self maySpeakWithPointerOnIt:YES]) {
        return;
    }
    if (!self.speech) {
        self.speech = [[ThinnyChibiSpeechPanel alloc] init];
    }
    if (self.speech.parentWindow != self.window) {
        [self.speech.parentWindow removeChildWindow:self.speech];
        [self.window addChildWindow:self.speech ordered:NSWindowAbove];
    }
    NSRect taken = NSZeroRect;
    if ([self.delegate respondsToSelector:@selector(slimeCanvasViewSpaceTaken:)]) {
        taken = [self.delegate slimeCanvasViewSpaceTaken:self];
    }
    [self.speech say:phrase reduced:self.reduceMotion above:self.window.frame taken:taken];
}

- (void)hush {
    [self.speech hush];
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
    // A clip ends where the sheet of the mood takes over.
    BOOL clipEnded = NO;
    if (self.clip && now - self.clipStart >= ThinnyChibiClipDuration(self.chibi, self.clip)) {
        [self clipEndedAt:now];
        clipEnded = YES;
    }

    if (!self.isBlinking && now >= self.nextBlinkTime) {
        self.isBlinking = YES;
        self.blinkStartTime = now;
    } else if (self.isBlinking && (now - self.blinkStartTime) >= kSlimeBlink) {
        self.isBlinking = NO;
        self.nextBlinkTime = now + 3.5 + ((double)(arc4random_uniform(25)) / 10.0);
    }

    // A sheet shows a new image at its own rate and a mark moves in steps: the view is not drawn
    // again while the picture holds.
    BOOL steps = [self hasPack] || [self markOfMood] != ThinnyChibiMarkNone;
    NSString *key = (steps && !self.isBlinking && ![self isSettling]) ? [self pictureKeyAt:now] : nil;
    if (!key || ![key isEqualToString:_drawnKey]) {
        [self setNeedsDisplay:YES];
    }

    // A clip over (the next gesture of its own is waited for from there, over a sheet that goes on
    // looping), or nothing left to show: the loop stops here, and the next blink and the next
    // gesture are scheduled.
    if (clipEnded || (![self hasPack] && [self markOfMood] == ThinnyChibiMarkNone && [self isIdleMood] && !self.isBlinking && ![self isSettling] && !self.clip)) {
        [self updateTimerCadence];
    }
}

// What tells the picture of a moment apart from the one drawn, or nil when something else than the
// sheet and its mark is moving (a blink, a move of the body, a clip of a chibi drawn in code).
- (nullable NSString *)pictureKeyAt:(NSTimeInterval)now {
    NSString *mood = [self effectiveMood];
    ThinnyChibiMark mark = [self markOfMood];
    ThinnyChibiMarkFrame sign = ThinnyChibiMarkFrameAt(mark, self.reduceMotion ? -1.0 : MAX(0.0, now - _stateSince));
    if ([self hasPack]) {
        // The body moves over the sheet during a gesture of its own: the picture changes at every frame.
        if (self.clip && !ThinnyChibiClipIsSheet(self.chibi, self.clip)) {
            return nil;
        }
        return SlimePictureKey([self packFrameAt:now mood:mood], sign);
    }
    // A chibi drawn in code wears one mark that moves, the letters of sleep; the pose of a clip has no key.
    if (self.clip) {
        return nil;
    }
    SlimePackFrame still = { @"", 0, 0, mark };
    return SlimePictureKey(still, sign);
}

// A clip ended: the sheet of the mood takes over from its first frame, joining its size from the one
// the clip left, unless the clip was of that very sheet: the mood goes on playing it.
- (void)clipEndedAt:(NSTimeInterval)now {
    NSString *ended = ThinnyChibiSheetForClip(self.chibi, self.clip);
    self.clip = nil;
    // A gesture of the body over the sheet of the mood: that sheet went on under it, nothing starts again.
    if (ended == nil) {
        return;
    }
    _scaleFrom = [self scaleShown];
    ThinnyChibiSheetRole role = ThinnyChibiStateFor([self effectiveMood]).role;
    if (![ended isEqualToString:ThinnyChibiSheetOfRole(self.chibi, role)]) {
        _stateSince = now;
    }
}

// What a chibi of the packs shows: the frame of its clip, or the sheet of its mood from the moment it
// began (or the clip that led to it), looping, playing again or holding its last frame. Under Reduce
// Motion it rests on a frame: the last of its end in standby, the first of its rest otherwise.
- (SlimePackFrame)packFrameAt:(NSTimeInterval)now mood:(NSString *)mood {
    NSString *identifier = self.chibi;
    SlimePackFrame shown = { ThinnyChibiSheetOfRole(identifier, ThinnyChibiSheetRoleRest), 0, ThinnyChibiRestScale(identifier), ThinnyChibiMarkFor(identifier, mood) };
    NSString *clipSheet = self.clip ? ThinnyChibiSheetForClip(identifier, self.clip) : nil;
    if (clipSheet) {
        NSTimeInterval elapsed = now - self.clipStart;
        shown.sheet = clipSheet;
        shown.scale = ThinnyChibiSheetScaleAt(identifier, clipSheet, elapsed, _scaleFrom);
        shown.frame = ThinnyChibiSheetFrame(identifier, clipSheet, elapsed, NO);
        shown.mark = ThinnyChibiMarkNone;
        return shown;
    }
    ThinnyChibiSheetRole role = ThinnyChibiStateFor(mood).role;
    shown.sheet = ThinnyChibiSheetOfRole(identifier, role);
    if (self.reduceMotion) {
        shown.frame = role == ThinnyChibiSheetRoleEnd ? MAX(0, [[ThinnyChibiPack packForIdentifier:identifier] frameCountOfSheet:shown.sheet] - 1) : 0;
        return shown;
    }
    ThinnyChibiStateFrame state = ThinnyChibiStateFrameAt(identifier, mood, _stateSince, now, _scaleFrom);
    shown.sheet = ThinnyChibiSheetOfRole(identifier, state.role);
    shown.frame = state.frame;
    shown.scale = state.scale;
    return shown;
}

// The outline the ring of the microphone echoes around a pack: an oval on the drawn pixels of its
// rest (88 per cent of their width, 78 of their height: the body without what stands on it), standing
// on the foot of the character. For the Slime Pousse it is the oval drawn before the other packs
// came. Read once for a chibi.
- (ThinnyChibiPath *)packRing {
    if (_packRing && [_packRingChibi isEqualToString:self.chibi]) {
        return _packRing;
    }
    ThinnyChibiPack *pack = [ThinnyChibiPack packForIdentifier:self.chibi];
    NSString *rest = ThinnyChibiSheetOfRole(self.chibi, ThinnyChibiSheetRoleRest);
    CGRect drawn = [pack drawnBoundsOfSheet:rest frame:0];
    CGRect body = CGRectNull;
    if (!CGRectIsNull(drawn)) {
        CGFloat scale = ThinnyChibiRestScale(self.chibi);
        CGRect frame = SlimeFrameInView(self.chibi, rest, drawn, scale);
        CGFloat width = CGRectGetWidth(frame) * 0.88;
        CGFloat height = CGRectGetHeight(frame) * 0.78;
        body = CGRectMake(ThinnyChibiSheetFoot.x - width / 2.0, ThinnyChibiSheetFoot.y, width, height);
    }
    _packRing = [ThinnyChibiPath taking:(CGRectIsNull(body) ? ThinnyChibiArtCreatePackRing() : CGPathCreateWithEllipseInRect(body, NULL))];
    _packRingChibi = self.chibi;
    return _packRing;
}

// The body takes the tone of its new mood over the motion of the console, and the sheet of the mood
// starts from its first frame at the size shown until then.
- (void)moodChanged {
    NSString *mood = [self effectiveMood];
    if ([mood isEqualToString:self.shownMood]) {
        return;
    }
    BOOL wasStandby = [self.shownMood isEqualToString:@"standby"];
    self.shownMood = mood;
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    _stateSince = now;
    _scaleFrom = [self scaleShown];
    SlimeToneMoveTo(&_tone, ThinnySlimeLookForMood(mood).body, now);
    // The pack tells standby in its own way: it melts into a puddle, and rises when it wakes.
    if (self.chibiInfo.sheets && self.primed && !self.reduceMotion) {
        if ([mood isEqualToString:@"standby"]) {
            [self playClip:@"sleep"];
        } else if (wasStandby) {
            [self playClip:@"rest"];
        }
    }
    [self updateTimerCadence];
}

// Plays a clip of the chibi. A clip it does not have plays nothing, and a hidden chibi plays none:
// it has no frame to play it on. The sheet of the clip joins its size from the one shown.
- (void)playClip:(NSString *)clip {
    if (!self.animating || ThinnyChibiClipDuration(self.chibi, clip) <= 0) {
        return;
    }
    self.clip = clip;
    self.clipStart = [NSDate timeIntervalSinceReferenceDate];
    _scaleFrom = [self scaleShown];
    [self updateTimerCadence];
}

// What happens around the chibi: it answers with a clip, unless motion is reduced, and says what
// happened: two phrases that answer an event are never nearer than ThinnyChibiSayEventLeast, so
// many sessions do not make a chatterbox.
- (void)reactTo:(ThinnyChibiEvent)event {
    if (!self.reduceMotion) {
        [self playClip:self.chibiInfo.eventClips[event] ?: @""];
    }
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if (now - self.lastEventSay < ThinnyChibiSayEventLeast) {
        return;
    }
    NSString *phrase = ThinnyChibiPhrase(ThinnyChibiOccasionOfEvent(event), self.lastPhrase);
    if (phrase.length == 0) {
        return;
    }
    self.lastPhrase = phrase;
    self.lastEventSay = now;
    [self say:phrase];
}

- (ThinnySlimeTone)toneNow {
    return SlimeToneMoveValue(_tone, [NSDate timeIntervalSinceReferenceDate]);
}

- (CGPoint)gazeNow {
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    return CGPointMake(SlimeMoveValue(_gazeX, now), SlimeMoveValue(_gazeY, now));
}

// The pose of the body now: that of the clip playing, or rest. Held, the body yields where it stands.
- (ThinnyChibiPose)poseNow:(NSTimeInterval)now {
    ThinnyChibiPose pose = self.clip ? ThinnyChibiGesturePose(self.clip, now - self.clipStart) : ThinnyChibiRest();
    CGFloat press = SlimeMoveValue(_press, now);
    pose.sx *= 1.0 + 0.05 * press;
    pose.sy *= 1.0 - 0.07 * press;
    return pose;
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
    // The geometry is written for a 128 x 128 square: move it to the centre of the view.
    CGPoint origin = CGPointMake(NSMidX(bounds) - kSlimeSquare / 2.0, NSMidY(bounds) - kSlimeSquare / 2.0);
    NSString *mood = [self effectiveMood];
    BOOL hears = [self hearsInMood:mood];
    ThinnySlimeTone tone = [self toneNow];
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];

    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, origin.x, origin.y);
    if ([self hasPack]) {
        [self drawPackInContext:ctx mood:mood tone:tone hears:hears now:now];
    } else {
        [self drawFigureInContext:ctx mood:mood tone:tone hears:hears now:now];
    }
    CGContextRestoreGState(ctx);

    [self drawNodesInContext:ctx];
    [self drawBadgeInContext:ctx origin:origin];

    // What is on the screen now: the next frame is asked for only if the picture changes, unless a
    // blink or a move of the body has its say.
    _drawnKey = (!self.isBlinking && ![self isSettling] && ([self hasPack] || [self markOfMood] != ThinnyChibiMarkNone)) ? [self pictureKeyAt:now] : nil;
}

// A chibi of the pack: the frame of its clip, or of the sheet its mood asks for, and over it the
// mark that says its state. At rest its sheet turns; at work it walks; in standby it has melted
// into a puddle and the letters of sleep come one after the other. A sheet joins its size from the
// one shown just before: a chibi never passes from one size to another at once. A gesture of its
// body (a lean, a stretch, a turn, a bounce) stands that sheet in a pose, as the body of a chibi
// drawn in code stands, while the sheet goes on playing under it.
- (void)drawPackInContext:(CGContextRef)ctx mood:(NSString *)mood tone:(ThinnySlimeTone)tone hears:(BOOL)hears now:(NSTimeInterval)now {
    ThinnyChibiPack *pack = [ThinnyChibiPack packForIdentifier:self.chibi];
    SlimePackFrame shown = [self packFrameAt:now mood:mood];
    if (hears) {
        ThinnyChibiPath *ring = [self packRing];
        CGRect around = CGPathGetPathBoundingBox(ring.ref);
        [self drawHearingRingInContext:ctx
                                  body:ring.ref
                                center:CGPointMake(CGRectGetMidX(around), CGRectGetMidY(around))];
    }
    ThinnyChibiPose pose = ThinnyChibiRest();
    if (self.clip && !ThinnyChibiClipIsSheet(self.chibi, self.clip)) {
        pose = ThinnyChibiGesturePose(self.clip, now - self.clipStart);
    }
    BOOL stood = pose.dx != 0.0 || pose.dy != 0.0 || pose.sx != 1.0 || pose.sy != 1.0 || pose.rotate != 0.0;
    if (stood) {
        CGContextSaveGState(ctx);
        CGContextConcatCTM(ctx, ThinnyChibiSheetStand(pose));
    }
    pack.stoodScaled = pose.sx != 1.0 || pose.sy != 1.0;
    [pack drawSheet:shown.sheet frame:shown.frame scale:shown.scale inContext:ctx tone:tone];
    pack.stoodScaled = NO;
    if (stood) {
        CGContextRestoreGState(ctx);
    }
    _scaleShown = shown.scale;
    // Over the figure, what says its state when its face cannot.
    ThinnyChibiArtDrawMark(ctx, shown.mark, ThinnyChibiMarkFrameAt(shown.mark, self.reduceMotion ? -1.0 : MAX(0.0, now - _stateSince)), ThinnyChibiMarkSeat(self.chibi, shown.mark));
}

// A chibi drawn in code: stood in the pose of its clip, the ring of the microphone first, then what
// stands behind it, on it, and its face. The body and its face are one: held, they squash together.
- (void)drawFigureInContext:(CGContextRef)ctx mood:(NSString *)mood tone:(ThinnySlimeTone)tone hears:(BOOL)hears now:(NSTimeInterval)now {
    CGFloat breathe = 0.0;
    BOOL busy = [mood isEqualToString:@"working"] || [mood isEqualToString:@"thinking"] || [mood isEqualToString:@"speaking"];
    if (busy && !self.reduceMotion) {
        breathe = (CGFloat)sin(self.phase) * 1.6;
    } else if (hears) {
        breathe = self.audioLevel * 3.8;
    }

    ThinnyChibiPose pose = [self poseNow:now];
    ThinnyChibiShape *shape = [[ThinnyChibiShape alloc] initWithChibi:(self.chibiInfo.sheets ? @"slime" : self.chibiInfo.identifier)
                                                               centre:ThinnyChibiCentre
                                                               breathe:breathe
                                                                  sway:pose.sway];
    CGAffineTransform stand = ThinnyChibiArtTransform(shape, pose);

    if (hears) {
        for (ThinnyChibiPath *held in shape.ring) {
            CGPathRef stood = CGPathCreateCopyByTransformingPath(held.ref, &stand);
            [self drawHearingRingInContext:ctx body:stood center:CGPointMake(shape.centre.x, shape.baseY)];
            CGPathRelease(stood);
        }
    }

    // The lids close and open again over one blink.
    CGFloat blink = 0.0;
    if (self.isBlinking) {
        NSTimeInterval elapsed = now - self.blinkStartTime;
        blink = (CGFloat)sin(MIN(1.0, MAX(0.0, elapsed / kSlimeBlink)) * M_PI);
    }
    ThinnyChibiArtDrawStood(ctx, shape, pose, mood, tone, blink, [self gazeNow], self.phase, self.audioLevel, hears);
    // The letters of sleep over a chibi that rests in standby: the rest of its states, its face says.
    ThinnyChibiMark mark = ThinnyChibiMarkFor(self.chibi, mood);
    if (mark != ThinnyChibiMarkNone && !self.clip) {
        ThinnyChibiArtDrawMark(ctx, mark, ThinnyChibiMarkFrameAt(mark, self.reduceMotion ? -1.0 : MAX(0.0, now - _stateSince)), ThinnyChibiMarkSeat(self.chibi, mark));
    }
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
    CGContextSetStrokeColorWithColor(ctx, ThinnyChibiArtColor(ThinnySlimeToneInk, 0.45).CGColor);
    CGContextSetLineWidth(ctx, ThinnySlimeHearingStroke / spread);
    CGContextStrokePath(ctx);
    CGContextAddPath(ctx, body);
    CGContextSetStrokeColorWithColor(ctx, ThinnyChibiArtColor(ThinnySlimeToneYellow, 0.7 + 0.3 * self.audioLevel).CGColor);
    CGContextSetLineWidth(ctx, (ThinnySlimeHearingStroke - 1.0) / spread);
    CGContextStrokePath(ctx);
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
        CGContextSetFillColorWithColor(ctx, ThinnyChibiArtColor(ThinnySlimeToneInk, 1.0).CGColor);
        CGContextFillEllipseInRect(ctx, CGRectMake(node.x - r - ThinnySlimeNodeBacking, node.y - r - ThinnySlimeNodeBacking,
                                                   2.0 * (r + ThinnySlimeNodeBacking), 2.0 * (r + ThinnySlimeNodeBacking)));
        if (style.open) {
            CGContextSetStrokeColorWithColor(ctx, ThinnyChibiArtColor(style.fill, 1.0).CGColor);
            CGContextSetLineWidth(ctx, 2.0);
            CGContextStrokeEllipseInRect(ctx, CGRectMake(node.x - r + 1.0, node.y - r + 1.0, 2.0 * (r - 1.0), 2.0 * (r - 1.0)));
        } else {
            CGContextSetFillColorWithColor(ctx, ThinnyChibiArtColor(style.fill, 1.0).CGColor);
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
    CGContextSetFillColorWithColor(ctx, ThinnyChibiArtColor(ThinnySlimeToneInk, 1.0).CGColor);
    CGContextFillPath(ctx);
    if (!badge.approvals) {
        // On ink, only the strong hairline of the console tells the badge from a dark wallpaper.
        CGPathRef rim = CGPathCreateWithRoundedRect(CGRectInset(ring, 0.5, 0.5), radius + 1.5, radius + 1.5, NULL);
        CGContextAddPath(ctx, rim);
        CGContextSetStrokeColorWithColor(ctx, ThinnyChibiArtColor(ThinnySlimeToneLine, 1.0).CGColor);
        CGContextSetLineWidth(ctx, 1.0);
        CGContextStrokePath(ctx);
        CGPathRelease(rim);
    }
    CGPathRelease(ringPath);

    CGPathRef pill = CGPathCreateWithRoundedRect(rect, radius, radius, NULL);
    CGContextAddPath(ctx, pill);
    CGContextSetFillColorWithColor(ctx, ThinnyChibiArtColor(badge.approvals ? ThinnySlimeToneYellow : ThinnySlimeToneInk, 1.0).CGColor);
    CGContextFillPath(ctx);
    CGPathRelease(pill);
    CGContextRestoreGState(ctx);

    NSDictionary *attributes = @{
        NSFontAttributeName: [NSFont monospacedDigitSystemFontOfSize:11.0 weight:NSFontWeightSemibold],
        NSForegroundColorAttributeName: ThinnyChibiArtColor(badge.approvals ? ThinnySlimeToneInk : ThinnySlimeToneIvory, 1.0),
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
// title of the session and its state. Elsewhere the chibi keeps quiet.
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

// A reader that does not see the chibi hears what it shows: its name and the line of the quick view.
- (void)refreshAccessibility {
    NSString *voice = self.moodOverride.length > 0 ? self.moodOverride : @"idle";
    self.accessibilityElement = YES;
    self.accessibilityRole = NSAccessibilityButtonRole;
    self.accessibilityLabel = [NSString stringWithFormat:@"%@ · %@", ThinnyT(ThinnyTextAssistant),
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
    // Active always: the chibi answers a hover while another app has the focus, as the Dock does.
    _trackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                  options:(NSTrackingMouseEnteredAndExited | NSTrackingMouseMoved |
                                                           NSTrackingCursorUpdate | NSTrackingActiveAlways |
                                                           NSTrackingEnabledDuringMouseDrag | NSTrackingInVisibleRect)
                                                    owner:self
                                                 userInfo:nil];
    [self addTrackingArea:_trackingArea];
}

// The hand only over what a click answers: the body, its ears or its antenna, a dot, the badge.
- (BOOL)isOverSlimeAtPoint:(NSPoint)local {
    NSRect bounds = self.bounds;
    CGFloat dx = (local.x - NSMidX(bounds)) / 41.0;
    CGFloat dy = (local.y - (NSMidY(bounds) + 2.5)) / 36.0;
    if (dx * dx + dy * dy <= 1.0) {
        return YES;
    }
    NSString *chibi = self.chibiInfo.identifier;
    if ([chibi isEqualToString:@"cat"] || [chibi isEqualToString:@"bunny"] || [chibi isEqualToString:@"robot"]) {
        if (CGRectContainsPoint(CGRectMake(NSMidX(bounds) - 18.0, NSMidY(bounds) + 24.0, 36.0, 26.0), local)) {
            return YES;
        }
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
    // Under the pointer the chibi answers the gaze alone: it starts no gesture of rest.
    self.pointerInside = YES;
    [self cancelIdleTimer];
    [self lookAtPoint:[self convertPoint:event.locationInWindow fromView:nil]];
}

- (void)mouseMoved:(NSEvent *)event {
    [self lookAtPoint:[self convertPoint:event.locationInWindow fromView:nil]];
}

- (void)mouseExited:(NSEvent *)event {
    self.pointerInside = NO;
    [self lookAtPoint:NSMakePoint(NSMidX(self.bounds), NSMidY(self.bounds) + 4.0)];
    [self scheduleNextIdle];
}

- (ThinnySessionItem *)sessionAtPoint:(NSPoint)localPoint {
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

- (NSMenu *)menuForEvent:(NSEvent *)event {
    if ([self.delegate respondsToSelector:@selector(slimeCanvasViewContextMenu:)]) {
        return [self.delegate slimeCanvasViewContextMenu:self];
    }
    return nil;
}

@end
