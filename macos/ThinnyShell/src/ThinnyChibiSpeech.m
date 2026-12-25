#import "ThinnyChibiSpeech.h"
#import "ThinnyChibiArt.h"
#include <math.h>

ThinnyChibiOccasion const ThinnyChibiOccasionIdle = @"idle";
ThinnyChibiOccasion const ThinnyChibiOccasionWorking = @"working";
ThinnyChibiOccasion const ThinnyChibiOccasionThinking = @"thinking";
ThinnyChibiOccasion const ThinnyChibiOccasionNeedsApproval = @"needs_approval";
ThinnyChibiOccasion const ThinnyChibiOccasionError = @"error";
ThinnyChibiOccasion const ThinnyChibiOccasionStandby = @"standby";
ThinnyChibiOccasion const ThinnyChibiOccasionListening = @"listening";
ThinnyChibiOccasion const ThinnyChibiOccasionDone = @"done";

const NSTimeInterval ThinnyChibiSaySoonest = 26.0;
const NSTimeInterval ThinnyChibiSaySpread = 30.0;
const NSInteger ThinnyChibiSaySleepEvery = 4;
const NSTimeInterval ThinnyChibiSayEventLeast = 10.0;
const NSTimeInterval ThinnyChibiSayLeast = 2.2;
const NSTimeInterval ThinnyChibiSayMost = 5.0;

#pragma mark - The words

// The phrases, in French and in English: short, true of their occasion alone (they never count nor
// name anything), and never longer than two lines of the bubble. The same lists as
// AVATAR_PHRASES of the shared package.
static NSDictionary<NSString *, NSArray<NSArray<NSString *> *> *> *SpeechPools(void) {
    static NSDictionary<NSString *, NSArray<NSArray<NSString *> *> *> *pools = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        pools = @{
            @"idle": @[
                @[ @"Rien en cours. Je suis là.", @"Une tâche à me confier ?", @"Tout est calme par ici.", @"Je veille.", @"Prêt quand vous l'êtes.", @"Dites-moi si besoin.", @"Les sessions sont au repos.", @"Un mot et je m'en occupe." ],
                @[ @"Nothing running. I am here.", @"A task for me?", @"All quiet around here.", @"I am keeping watch.", @"Ready when you are.", @"Tell me if you need anything.", @"The sessions are at rest.", @"One word and I am on it." ],
            ],
            @"working": @[
                @[ @"Je travaille.", @"C'est en cours.", @"Ça avance.", @"Encore un moment.", @"Une session tourne.", @"Je vous préviens quand c'est fini.", @"Toujours au travail.", @"Je reste dessus." ],
                @[ @"I am working.", @"It is running.", @"Making progress.", @"One more moment.", @"A session is running.", @"I will tell you when it is done.", @"Still at work.", @"I am staying on it." ],
            ],
            @"thinking": @[
                @[ @"Voyons voir…", @"Hmm.", @"Une idée en chemin.", @"Je réfléchis.", @"Un instant.", @"Ça demande de la réflexion." ],
                @[ @"Let me see…", @"Hmm.", @"An idea is on its way.", @"I am thinking.", @"One moment.", @"That one takes some thought." ],
            ],
            @"needs_approval": @[
                @[ @"J'ai besoin de votre accord.", @"Une validation attend.", @"Je bloque sans vous.", @"Dès que vous validez, je continue.", @"À vous de décider." ],
                @[ @"I need your approval.", @"A decision is waiting.", @"I am stuck without you.", @"Approve it and I go on.", @"It is yours to decide." ],
            ],
            @"error": @[
                @[ @"Oups, ça a échoué.", @"Une session est en échec.", @"Quelque chose a cassé.", @"Il faut jeter un œil.", @"Ça ne s'est pas passé comme prévu.", @"Une erreur à regarder." ],
                @[ @"Oops, that failed.", @"A session has failed.", @"Something broke.", @"It needs a look.", @"That did not go as planned.", @"An error to look at." ],
            ],
            @"standby": @[
                @[ @"Je sommeille.", @"Je reste à l'écoute.", @"Réveillez-moi si besoin.", @"Rien à l'horizon.", @"Petit somme." ],
                @[ @"I am dozing.", @"I am still listening.", @"Wake me if you need me.", @"Nothing on the horizon.", @"A little nap." ],
            ],
            @"listening": @[
                @[ @"Je vous écoute.", @"Parlez, je suis là.", @"Oui ?", @"Je vous entends.", @"Un ordre, une question ?" ],
                @[ @"I am listening.", @"Speak, I am here.", @"Yes?", @"I can hear you.", @"An order, a question?" ],
            ],
            @"done": @[
                @[ @"C'est terminé.", @"Voilà, c'est fini.", @"Bon, terminé.", @"Plus rien en cours.", @"Le travail est fait.", @"C'est dans la boîte." ],
                @[ @"All done.", @"There, finished.", @"Right, done.", @"Nothing left running.", @"The work is done.", @"That is in the box." ],
            ],
        };
    });
    return pools;
}

NSArray<ThinnyChibiOccasion> *ThinnyChibiOccasions(void) {
    return @[ ThinnyChibiOccasionIdle, ThinnyChibiOccasionWorking, ThinnyChibiOccasionThinking, ThinnyChibiOccasionNeedsApproval,
              ThinnyChibiOccasionError, ThinnyChibiOccasionStandby, ThinnyChibiOccasionListening, ThinnyChibiOccasionDone ];
}

NSArray<NSString *> *ThinnyChibiPhrases(ThinnyChibiOccasion occasion, NSString *language) {
    NSArray<NSArray<NSString *> *> *both = SpeechPools()[occasion ?: @""];
    return both[[language isEqualToString:@"en"] ? 1 : 0] ?: @[];
}

NSString *ThinnyChibiPhraseAt(ThinnyChibiOccasion occasion, NSInteger index) {
    NSArray<NSString *> *phrases = ThinnyChibiPhrases(occasion, ThinnyInterfaceLanguage());
    if (phrases.count == 0) {
        return @"";
    }
    return phrases[index >= 0 && index < (NSInteger)phrases.count ? (NSUInteger)index : 0];
}

NSString *ThinnyChibiPhrase(ThinnyChibiOccasion occasion, NSString *last) {
    NSArray<NSString *> *phrases = ThinnyChibiPhrases(occasion, ThinnyInterfaceLanguage());
    if (phrases.count == 0) {
        return @"";
    }
    NSMutableArray<NSString *> *choices = [NSMutableArray array];
    for (NSString *phrase in phrases) {
        if (![phrase isEqualToString:last ?: @""]) {
            [choices addObject:phrase];
        }
    }
    NSArray<NSString *> *pool = choices.count > 0 ? choices : phrases;
    return pool[arc4random_uniform((uint32_t)pool.count)];
}

ThinnyChibiOccasion ThinnyChibiOccasionOfMood(NSString *mood) {
    // The assistant is the one speaking: the chibi keeps quiet.
    if ([mood isEqualToString:@"speaking"] || [mood isEqualToString:ThinnyChibiOccasionDone] || mood.length == 0) {
        return nil;
    }
    for (ThinnyChibiOccasion occasion in ThinnyChibiOccasions()) {
        if ([occasion isEqualToString:mood]) {
            return occasion;
        }
    }
    return nil;
}

ThinnyChibiOccasion ThinnyChibiOccasionOfEvent(ThinnyChibiEvent event) {
    if ([event isEqualToString:ThinnyChibiEventWork]) {
        return ThinnyChibiOccasionWorking;
    }
    if ([event isEqualToString:ThinnyChibiEventFailed]) {
        return ThinnyChibiOccasionError;
    }
    if ([event isEqualToString:ThinnyChibiEventApproval]) {
        return ThinnyChibiOccasionNeedsApproval;
    }
    if ([event isEqualToString:ThinnyChibiEventDone]) {
        return ThinnyChibiOccasionDone;
    }
    return ThinnyChibiOccasionListening;
}

NSTimeInterval ThinnyChibiSaySeconds(NSString *phrase) {
    return MIN(ThinnyChibiSayMost, MAX(ThinnyChibiSayLeast, 1.6 + 0.055 * (CGFloat)(phrase ?: @"").length));
}

#pragma mark - The bubble

// The bubble is 12 points of text, ivory closed by ink like the marks of the states, with a tail
// that points at the head of the chibi. Its text is wrapped at 150 points as in the console: a
// phrase folds on two lines rather than stretch over the desktop. Every number is in points of the
// screen.
static const CGFloat kSpeechRadius = 10.0;
static const CGFloat kSpeechPadX = 14.0;
static const CGFloat kSpeechPadY = 8.0;
static const CGFloat kSpeechTail = 7.0;
static const CGFloat kSpeechTailHalf = 7.0;
static const CGFloat kSpeechTextMost = 150.0;
static const CGFloat kSpeechEdge = 6.0;
static const NSTimeInterval kSpeechFade = 0.15;

static NSFont *SpeechFont(void) {
    return [NSFont systemFontOfSize:12.0 weight:NSFontWeightMedium];
}

@interface ThinnySpeechBubbleView : NSView
@property (nonatomic, copy) NSString *phrase;
/// YES when the tail points down, at a figure under the bubble; no when it points up.
@property (nonatomic, assign) BOOL tailDown;
/// The size of the bubble for a phrase: its text wrapped at 150 points, the padding and the tail.
+ (CGSize)sizeForPhrase:(NSString *)phrase;
@end

// The bubble draws everything itself, its text included: the window and the image written for
// eyes draw the same way, and the text has exactly the room it was measured in.
@implementation ThinnySpeechBubbleView

- (BOOL)isFlipped {
    return YES;
}

- (instancetype)initWithFrame:(NSRect)frameRect {
    self = [super initWithFrame:frameRect];
    if (self) {
        _phrase = @"";
        _tailDown = YES;
        self.accessibilityElement = YES;
        self.accessibilityRole = NSAccessibilityStaticTextRole;
    }
    return self;
}

// The text as drawn: the font of the bubble, in ink.
+ (NSDictionary<NSAttributedStringKey, id> *)attributes {
    return @{ NSFontAttributeName: SpeechFont(), NSForegroundColorAttributeName: ThinnyChibiArtColor(ThinnySlimeToneInk, 1.0) };
}

+ (CGSize)sizeForPhrase:(NSString *)phrase {
    // Measured as it is drawn: in lines of a block, from its top.
    NSRect text = [(phrase ?: @"") boundingRectWithSize:NSMakeSize(kSpeechTextMost, 1000.0)
                                                 options:(NSStringDrawingUsesLineFragmentOrigin | NSStringDrawingUsesFontLeading)
                                              attributes:[self attributes]];
    // The body is inset half a point on every side for its stroke: a point more across and up.
    return CGSizeMake(ceil(text.size.width) + 2.0 * kSpeechPadX + 1.0, ceil(text.size.height) + 2.0 * kSpeechPadY + kSpeechTail + 1.0);
}

- (void)setPhrase:(NSString *)phrase {
    _phrase = [phrase copy];
    self.accessibilityLabel = phrase;
    [self setNeedsDisplay:YES];
}

- (void)setTailDown:(BOOL)tailDown {
    _tailDown = tailDown;
    [self setNeedsDisplay:YES];
}

// The rectangle of the body of the bubble, in the flipped view: the tail stands under it or over it.
- (NSRect)bodyRect {
    return NSMakeRect(0.5, self.tailDown ? 0.5 : kSpeechTail + 0.5, self.bounds.size.width - 1.0, self.bounds.size.height - kSpeechTail - 1.0);
}

- (void)drawRect:(NSRect)dirtyRect {
    [super drawRect:dirtyRect];
    NSRect body = self.bodyRect;
    CGFloat centre = NSMidX(body);
    // The tail is rooted on the outer edge of the outline of the body. Its point stays half a point
    // inside the view: the round join of its outline reaches the edge and no further.
    CGFloat root = self.tailDown ? NSMaxY(body) + 0.5 : NSMinY(body) - 0.5;
    CGFloat tip = self.tailDown ? root + kSpeechTail - 0.5 : root - kSpeechTail + 0.5;
    NSPoint left = CGPointMake(centre - kSpeechTailHalf, root);
    NSPoint right = CGPointMake(centre + kSpeechTailHalf, root);
    NSBezierPath *shell = [NSBezierPath bezierPathWithRoundedRect:body xRadius:kSpeechRadius yRadius:kSpeechRadius];
    NSBezierPath *tail = [NSBezierPath bezierPath];
    [tail moveToPoint:left];
    [tail lineToPoint:CGPointMake(centre, tip)];
    [tail lineToPoint:right];
    [tail closePath];

    NSColor *ivory = ThinnyChibiArtColor(ThinnySlimeToneIvory, 1.0);
    NSColor *ink = ThinnyChibiArtColor(ThinnySlimeToneInk, 1.0);
    [ivory setFill];
    [shell fill];
    // The outline of the body is not drawn inside the tail: nothing crosses its root.
    NSBezierPath *outside = [NSBezierPath bezierPathWithRect:NSInsetRect(self.bounds, -1.0, -1.0)];
    [outside moveToPoint:left];
    [outside lineToPoint:CGPointMake(centre, tip)];
    [outside lineToPoint:right];
    [outside closePath];
    outside.windingRule = NSWindingRuleEvenOdd;
    [NSGraphicsContext saveGraphicsState];
    [outside addClip];
    shell.lineWidth = 1.0;
    [ink setStroke];
    [shell stroke];
    [NSGraphicsContext restoreGraphicsState];
    [tail fill];
    // The two sides of the tail alone.
    NSBezierPath *sides = [NSBezierPath bezierPath];
    [sides moveToPoint:left];
    [sides lineToPoint:CGPointMake(centre, tip)];
    [sides lineToPoint:right];
    sides.lineWidth = 1.0;
    sides.lineJoinStyle = NSLineJoinStyleRound;
    [sides stroke];

    [(self.phrase ?: @"") drawWithRect:NSInsetRect(body, kSpeechPadX, kSpeechPadY)
                              options:(NSStringDrawingUsesLineFragmentOrigin | NSStringDrawingUsesFontLeading)
                          attributes:[ThinnySpeechBubbleView attributes]];
}

@end

@interface ThinnyChibiSpeechPanel ()
@property (nonatomic, copy) NSString *phrase;
@property (nonatomic, strong) ThinnySpeechBubbleView *bubble;
@property (nonatomic, strong, nullable) NSTimer *leaveTimer;
/// YES while the bubble is on its way out.
@property (nonatomic, assign) BOOL fadingOut;
/// How many phrases were said: a fade that was cut short by a newer phrase ends without a word.
@property (nonatomic, assign) NSUInteger said;
@end

@implementation ThinnyChibiSpeechPanel

- (instancetype)init {
    self = [super initWithContentRect:NSMakeRect(0.0, 0.0, 120.0, 40.0)
                            styleMask:(NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel)
                              backing:NSBackingStoreBuffered
                                defer:NO];
    if (self) {
        // Where the chibi stands: above the other windows, on every space, never in front of a full screen.
        self.level = NSStatusWindowLevel;
        self.collectionBehavior = (NSWindowCollectionBehaviorCanJoinAllSpaces |
                                  NSWindowCollectionBehaviorFullScreenAuxiliary |
                                  NSWindowCollectionBehaviorStationary);
        self.opaque = NO;
        self.backgroundColor = [NSColor clearColor];
        self.hasShadow = YES;
        self.hidesOnDeactivate = NO;
        self.ignoresMouseEvents = YES;
        self.releasedWhenClosed = NO;
        self.animationBehavior = NSWindowAnimationBehaviorNone;
        _phrase = @"";
        _bubble = [[ThinnySpeechBubbleView alloc] initWithFrame:NSMakeRect(0.0, 0.0, 120.0, 40.0)];
        self.contentView = _bubble;
    }
    return self;
}

- (BOOL)canBecomeKeyWindow {
    return NO;
}

- (BOOL)canBecomeMainWindow {
    return NO;
}

+ (CGSize)sizeForPhrase:(NSString *)phrase {
    return [ThinnySpeechBubbleView sizeForPhrase:phrase];
}

+ (BOOL)writePhrase:(NSString *)phrase tailDown:(BOOL)tailDown toURL:(NSURL *)url {
    CGSize size = [ThinnySpeechBubbleView sizeForPhrase:phrase];
    ThinnySpeechBubbleView *view = [[ThinnySpeechBubbleView alloc] initWithFrame:NSMakeRect(0.0, 0.0, size.width, size.height)];
    view.tailDown = tailDown;
    view.phrase = phrase;
    // Twice the points in pixels: the bitmap is sized in points, so the view draws in points.
    // The SDK of this macOS dropped the old drawing through a bitmap image rep, so the view
    // draws into a Core Graphics context and the context goes to a PNG by its own writer.
    size_t pixelsWide = (size_t)ceil(size.width * 2.0);
    size_t pixelsHigh = (size_t)ceil(size.height * 2.0);
    CGColorSpaceRef colorSpace = CGColorSpaceCreateDeviceRGB();
    CGContextRef cg = CGBitmapContextCreate(NULL, pixelsWide, pixelsHigh, 8, 0, colorSpace, (CGBitmapInfo)kCGImageAlphaPremultipliedLast);
    CGColorSpaceRelease(colorSpace);
    if (!cg) {
        return NO;
    }
    // The view is flipped (its origin at the top left, y going down): the context is turned the
    // same way, with two pixels to a point.
    CGContextTranslateCTM(cg, 0.0, (CGFloat)pixelsHigh);
    CGContextScaleCTM(cg, 2.0, -2.0);
    NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithCGContext:cg flipped:YES];
    if (!context) {
        CGContextRelease(cg);
        return NO;
    }
    [NSGraphicsContext saveGraphicsState];
    [NSGraphicsContext setCurrentContext:context];
    [[NSGraphicsContext currentContext] setImageInterpolation:NSImageInterpolationHigh];
    [view drawRect:NSMakeRect(0.0, 0.0, size.width, size.height)];
    [NSGraphicsContext restoreGraphicsState];
    CGImageRef image = CGBitmapContextCreateImage(cg);
    CGContextRelease(cg);
    if (!image) {
        return NO;
    }
    NSMutableData *png = [NSMutableData data];
    CGImageDestinationRef destination = CGImageDestinationCreateWithData(
        (__bridge CFMutableDataRef)png, (__bridge CFStringRef)@"public.png", 1, NULL);
    if (!destination) {
        CGImageRelease(image);
        return NO;
    }
    CGImageDestinationAddImage(destination, image, NULL);
    BOOL wrote = CGImageDestinationFinalize(destination);
    CFRelease(destination);
    CGImageRelease(image);
    return wrote && [png writeToURL:url atomically:YES];
}

// The screen a rectangle mostly stands on.
+ (nullable NSScreen *)screenOfRect:(NSRect)rect {
    NSScreen *best = nil;
    CGFloat most = -1.0;
    for (NSScreen *screen in [NSScreen screens]) {
        NSRect share = NSIntersectionRect(rect, screen.frame);
        CGFloat area = NSIsEmptyRect(share) ? 0.0 : NSWidth(share) * NSHeight(share);
        if (area > most) {
            most = area;
            best = screen;
        }
    }
    return best ?: [NSScreen mainScreen] ?: [[NSScreen screens] firstObject];
}

- (void)say:(NSString *)phrase reduced:(BOOL)reduced above:(NSRect)figure taken:(NSRect)taken {
    [self cancelLeave];
    self.fadingOut = NO;
    self.said += 1;
    self.phrase = phrase;
    CGSize size = [ThinnySpeechBubbleView sizeForPhrase:phrase];
    NSScreen *screen = [ThinnyChibiSpeechPanel screenOfRect:figure];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0.0, 0.0, 1440.0, 900.0);

    // Centred over the figure, kept on the screen.
    CGFloat x = NSMidX(figure) - size.width / 2.0;
    x = MIN(MAX(x, NSMinX(visible) + kSpeechEdge), NSMaxX(visible) - size.width - kSpeechEdge);
    // Over the figure, and over what already stands there (the line of a status); under the figure
    // where the screen has no room above.
    BOOL anythingThere = NSWidth(taken) > 0.0 && NSHeight(taken) > 0.0;
    CGFloat gap = kSpeechEdge / 3.0;
    self.bubble.tailDown = YES;
    CGFloat y = MAX(NSMaxY(figure), anythingThere ? NSMaxY(taken) : NSMinY(figure)) + gap;
    if (y + size.height > NSMaxY(visible) - kSpeechEdge) {
        self.bubble.tailDown = NO;
        y = MIN(NSMinY(figure), anythingThere ? NSMinY(taken) : NSMaxY(figure)) - size.height - gap;
    }
    y = MAX(y, NSMinY(visible) + kSpeechEdge);

    [self setFrame:NSMakeRect(x, y, size.width, size.height) display:YES];
    self.bubble.phrase = phrase;
    [self invalidateShadow];

    BOOL shown = self.isVisible && self.alphaValue >= 1.0;
    BOOL wasVisible = self.isVisible;
    [self orderFrontRegardless];
    if (!reduced && !shown) {
        // It comes in 150 ms: a fade of opacity, nothing moves.
        if (!wasVisible) {
            self.alphaValue = 0.0;
        }
        [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
            context.duration = kSpeechFade;
            [[self animator] setAlphaValue:1.0];
        } completionHandler:nil];
    } else {
        self.alphaValue = 1.0;
    }
    self.leaveTimer = [NSTimer timerWithTimeInterval:MAX(0.1, ThinnyChibiSaySeconds(phrase))
                                               target:self
                                             selector:@selector(leave)
                                             userInfo:nil
                                              repeats:NO];
    [[NSRunLoop mainRunLoop] addTimer:self.leaveTimer forMode:NSRunLoopCommonModes];
}

- (void)cancelLeave {
    if (self.leaveTimer) {
        [self.leaveTimer invalidate];
        self.leaveTimer = nil;
    }
}

- (void)leave {
    self.leaveTimer = nil;
    [self hush];
}

- (void)hush {
    [self cancelLeave];
    if (!self.isVisible) {
        self.phrase = @"";
        return;
    }
    if ([[NSWorkspace sharedWorkspace] accessibilityDisplayShouldReduceMotion]) {
        [self orderOut:nil];
        self.alphaValue = 1.0;
        self.phrase = @"";
        return;
    }
    // It goes in 150 ms: a fade of opacity, nothing moves.
    self.fadingOut = YES;
    NSUInteger said = self.said;
    __weak ThinnyChibiSpeechPanel *weak = self;
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
        context.duration = kSpeechFade;
        [[weak animator] setAlphaValue:0.0];
    } completionHandler:^{
        ThinnyChibiSpeechPanel *panel = weak;
        // A newer phrase came while it faded: that one has the bubble now.
        if (!panel || panel.said != said) {
            return;
        }
        [panel orderOut:nil];
        panel.alphaValue = 1.0;
        panel.fadingOut = NO;
        panel.phrase = @"";
    }];
}

@end
