#import "ThinnyQuickButton.h"
#include <QuartzCore/QuartzCore.h>

// The one motion token of the console.
static const NSTimeInterval kQuickButtonMotion = 0.15;

static NSColor *ThinnyQuickHex(uint32_t value) {
    return [NSColor colorWithSRGBRed:((value >> 16) & 0xFF) / 255.0
                                green:((value >> 8) & 0xFF) / 255.0
                                 blue:(value & 0xFF) / 255.0
                                alpha:1.0];
}

// The tones of DESIGN.md.
static NSColor *ThinnyQuickStrip(void) { return ThinnyQuickHex(0x2e2d29); }
static NSColor *ThinnyQuickStripHover(void) { return ThinnyQuickHex(0x35342f); }
static NSColor *ThinnyQuickRaise(void) { return ThinnyQuickHex(0x45443e); }
static NSColor *ThinnyQuickInk(void) { return ThinnyQuickHex(0xf3f1ea); }
static NSColor *ThinnyQuickMuted(void) { return ThinnyQuickHex(0xb9b6ac); }
static NSColor *ThinnyQuickYellow(void) { return ThinnyQuickHex(0xf2b705); }
static NSColor *ThinnyQuickYellowHover(void) { return ThinnyQuickHex(0xffc61a); }
static NSColor *ThinnyQuickOnYellow(void) { return ThinnyQuickHex(0x1b1d21); }
static NSColor *ThinnyQuickRedText(void) { return ThinnyQuickHex(0xf4a3a6); }
static NSColor *ThinnyQuickRedDim(void) { return ThinnyQuickHex(0x3c1a1d); }
static NSColor *ThinnyQuickRedHover(void) { return ThinnyQuickHex(0x4a2024); }

@interface ThinnyQuickButton ()
@property (nonatomic, strong) CALayer *focusLayer;
@property (nonatomic, assign) BOOL hovered;
@property (nonatomic, strong, nullable) NSTrackingArea *hoverArea;
@end

@implementation ThinnyQuickButton

- (instancetype)initWithFrame:(NSRect)frameRect {
    self = [super initWithFrame:frameRect];
    if (self) {
        [self setup];
    }
    return self;
}

- (instancetype)initWithCoder:(NSCoder *)coder {
    self = [super initWithCoder:coder];
    if (self) {
        [self setup];
    }
    return self;
}

+ (instancetype)buttonWithStyle:(ThinnyQuickButtonStyle)style
                          title:(NSString *)title
                         target:(id)target
                         action:(SEL)action {
    ThinnyQuickButton *button = [[ThinnyQuickButton alloc] initWithFrame:NSMakeRect(0, 0, 10, 10)];
    button.target = target;
    button.action = action;
    button.style = style;
    button.title = title;
    [button refreshAppearance];
    return button;
}

- (void)setup {
    _style = ThinnyQuickButtonStyleChip;
    _cornerRadius = 6.0;
    self.bordered = NO;
    self.wantsLayer = YES;
    self.focusRingType = NSFocusRingTypeNone;
    self.lineBreakMode = NSLineBreakByClipping;

    // The ring sits outside the bounds, so the layer must not clip.
    self.layer.masksToBounds = NO;
    _focusLayer = [CALayer layer];
    _focusLayer.cornerRadius = _cornerRadius + 2.0;
    _focusLayer.borderWidth = 2.0;
    _focusLayer.borderColor = ThinnyQuickYellow().CGColor;
    _focusLayer.hidden = YES;
    [self.layer addSublayer:_focusLayer];
    [self applyStyle];
}

- (void)setCornerRadius:(CGFloat)cornerRadius {
    _cornerRadius = cornerRadius;
    self.layer.cornerRadius = cornerRadius;
    _focusLayer.cornerRadius = cornerRadius + 2.0;
}

- (void)setStyle:(ThinnyQuickButtonStyle)style {
    _style = style;
    [self applyStyle];
}

- (void)setEnabled:(BOOL)enabled {
    [super setEnabled:enabled];
    [self applyStyle];
}

- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    [self applyStyle];
}

- (void)setFrameSize:(NSSize)newSize {
    [super setFrameSize:newSize];
    [self layoutFocusLayer];
}

// A ring centred on the button, 3 px outside it: the same rect whichever way the layer is flipped.
- (void)layoutFocusLayer {
    if (_focusLayer) {
        _focusLayer.frame = CGRectInset(self.bounds, -3.0, -3.0);
    }
}

- (void)refreshAppearance {
    [self applyStyle];
}

// The colour comes from the style and from the state (rest, hover, pressed); the ink from the style.
- (void)applyStyle {
    BOOL live = self.highlighted || self.hovered;
    NSColor *background = nil;
    NSColor *ink = ThinnyQuickInk();
    NSColor *glyph = ThinnyQuickYellow();
    NSFont *font = [NSFont systemFontOfSize:12.0 weight:NSFontWeightSemibold];
    switch (self.style) {
        case ThinnyQuickButtonStylePrimary:
            background = live ? ThinnyQuickYellowHover() : ThinnyQuickYellow();
            ink = ThinnyQuickOnYellow();
            glyph = ThinnyQuickOnYellow();
            break;
        case ThinnyQuickButtonStyleSecondary:
            background = live ? ThinnyQuickRaise() : ThinnyQuickStrip();
            break;
        case ThinnyQuickButtonStyleDanger:
            background = live ? ThinnyQuickRedHover() : ThinnyQuickRedDim();
            ink = ThinnyQuickRedText();
            glyph = ThinnyQuickRedText();
            break;
        case ThinnyQuickButtonStyleChip:
            background = live ? ThinnyQuickRaise() : ThinnyQuickStripHover();
            ink = live ? ThinnyQuickInk() : ThinnyQuickMuted();
            font = [NSFont systemFontOfSize:12.0 weight:NSFontWeightMedium];
            break;
        case ThinnyQuickButtonStyleVoice:
            background = live ? ThinnyQuickStrip() : nil;
            break;
    }

    [CATransaction begin];
    [CATransaction setAnimationDuration:kQuickButtonMotion];
    [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithControlPoints:0.2 :0.0 :0.0 :1.0]];
    self.layer.backgroundColor = background.CGColor;
    self.layer.cornerRadius = self.cornerRadius;
    [CATransaction commit];

    NSMutableParagraphStyle *paragraph = [[NSMutableParagraphStyle alloc] init];
    paragraph.alignment = NSTextAlignmentCenter;
    self.attributedTitle = [[NSAttributedString alloc] initWithString:self.title ?: @""
                                                           attributes:@{
                                                               NSFontAttributeName: font,
                                                               NSForegroundColorAttributeName: ink,
                                                               NSParagraphStyleAttributeName: paragraph,
                                                           }];
    self.contentTintColor = glyph;
    self.alphaValue = self.enabled ? 1.0 : 0.55;
}

- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (_hoverArea) {
        [self removeTrackingArea:_hoverArea];
    }
    _hoverArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                               options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInKeyWindow | NSTrackingInVisibleRect)
                                                 owner:self
                                              userInfo:nil];
    [self addTrackingArea:_hoverArea];
}

- (void)mouseEntered:(NSEvent *)event {
    self.hovered = YES;
    [self applyStyle];
}

- (void)mouseExited:(NSEvent *)event {
    self.hovered = NO;
    [self applyStyle];
}

- (BOOL)becomeFirstResponder {
    BOOL accepted = [super becomeFirstResponder];
    if (accepted) {
        _focusLayer.hidden = NO;
    }
    return accepted;
}

- (BOOL)resignFirstResponder {
    BOOL resigned = [super resignFirstResponder];
    if (resigned) {
        _focusLayer.hidden = YES;
    }
    return resigned;
}

- (CGFloat)fittingWidthWithPadding:(CGFloat)padding {
    NSSize size = [self.cell cellSize];
    return ceil(size.width) + 2.0 * padding;
}

@end
