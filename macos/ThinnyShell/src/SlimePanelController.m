#import "SlimePanelController.h"
#import "SlimeCanvasView.h"
#import <QuartzCore/QuartzCore.h>

static NSString * const kPrefSlimeOriginX = @"ThinnySlimeOriginX";
static NSString * const kPrefSlimeOriginY = @"ThinnySlimeOriginY";

static const CGFloat kSlimePanelSize = 128.0;
static const CGFloat kDrawerWidth = 368.0;
static const CGFloat kDrawerHeight = 464.0;

@interface ThinnyDrawerPanel : NSPanel
@end

@implementation ThinnyDrawerPanel
- (BOOL)canBecomeKeyWindow {
    return YES;
}
- (BOOL)canBecomeMainWindow {
    return NO;
}
@end

@interface ThinnyFlippedView : NSView
@end

@implementation ThinnyFlippedView
- (BOOL)isFlipped {
    return YES;
}
@end

@interface ThinnyActionButton : NSButton
@property (nonatomic, copy, nullable) NSString *payloadId;
@property (nonatomic, copy, nullable) NSString *payloadAction;
@end

@implementation ThinnyActionButton
@end

@interface SlimePanelController () <SlimeCanvasViewDelegate, NSTextFieldDelegate>
@property (nonatomic, strong) NSPanel *slimePanel;
@property (nonatomic, strong) SlimeCanvasView *slimeView;
@property (nonatomic, strong) ThinnyDrawerPanel *drawerPanel;
@property (nonatomic, strong, nullable) NSPanel *statusHudPanel;
@property (nonatomic, strong, nullable) NSView *statusHudDot;
@property (nonatomic, strong, nullable) NSTextField *statusHudLabel;

@property (nonatomic, strong) ThinnySlimeState *currentState;
@property (nonatomic, strong) ThinnySettingsState *currentSettings;
@property (nonatomic, copy) NSString *currentVoiceState;
@property (nonatomic, copy) NSString *jarvisText;
@property (nonatomic, assign) BOOL jarvisTextIsLive;
// YES while the Jarvis line is still the greeting shown at launch, which follows the language
// and the assistant name; the first transcript or reply replaces it for good.
@property (nonatomic, assign) BOOL jarvisTextIsGreeting;

// Persistent drawer controls
@property (nonatomic, strong) NSTextField *moodLabel;
@property (nonatomic, strong) NSButton *langButton;
@property (nonatomic, strong) NSTextField *jarvisOutputLabel;
@property (nonatomic, strong) NSTextField *jarvisHeaderLabel;
@property (nonatomic, strong) NSButton *voiceButton;
@property (nonatomic, strong) NSTextField *promptField;
@property (nonatomic, strong) NSScrollView *listScrollView;
@property (nonatomic, strong) ThinnyFlippedView *listDocumentView;
@end

@implementation SlimePanelController

- (instancetype)init {
    self = [super init];
    if (self) {
        _currentState = [ThinnySlimeState defaultState];
        _currentSettings = [ThinnySettingsState defaultSettings];
        _currentVoiceState = @"idle";
        _jarvisTextIsGreeting = YES;
        _jarvisText = ThinnyT(ThinnyTextReady);
        [self buildSlimePanel];
        // The drawer is built lazily on first open: it is closed most of the time and its
        // panel + controls + session list would otherwise sit in memory for nothing.
    }
    return self;
}

- (void)ensureDrawerBuilt {
    if (self.drawerPanel) {
        return;
    }
    [self buildDrawerPanel];
    // The drawer was just created: bring it up to date with everything received so far
    [self applyStateToDrawer];
    [self applySettingsToDrawer];
    [self applyVoiceStateToDrawer];
    [self applyJarvisTextToDrawer];
}

#pragma mark - Color Palette (Flat, Opaque, Neutral Borders)

- (NSColor *)colorSurfaceBg {
    return [NSColor colorWithSRGBRed:0.075 green:0.086 blue:0.106 alpha:1.0]; // #13161b
}

- (NSColor *)colorCardBg {
    return [NSColor colorWithSRGBRed:0.102 green:0.122 blue:0.153 alpha:1.0]; // #1a1f27
}

- (NSColor *)colorButtonBg {
    return [NSColor colorWithSRGBRed:0.133 green:0.157 blue:0.200 alpha:1.0]; // #222833
}

- (NSColor *)colorAccentButtonBg {
    return [NSColor colorWithSRGBRed:0.165 green:0.460 blue:0.420 alpha:1.0]; // flat teal
}

- (NSColor *)colorDangerButtonBg {
    return [NSColor colorWithSRGBRed:0.490 green:0.180 blue:0.190 alpha:1.0]; // flat muted crimson
}

- (NSColor *)colorBorderNeutral {
    return [NSColor colorWithSRGBRed:0.165 green:0.188 blue:0.231 alpha:1.0]; // #2a303b
}

- (NSColor *)colorTextPrimary {
    return [NSColor colorWithSRGBRed:0.930 green:0.945 blue:0.965 alpha:1.0];
}

- (NSColor *)colorTextSecondary {
    return [NSColor colorWithSRGBRed:0.575 green:0.620 blue:0.690 alpha:1.0];
}

#pragma mark - Build Floating Slime Panel

- (void)buildSlimePanel {
    NSPoint origin = [self initialSlimeOrigin];
    NSRect frame = NSMakeRect(origin.x, origin.y, kSlimePanelSize, kSlimePanelSize);

    NSPanel *panel = [[NSPanel alloc] initWithContentRect:frame
                                                styleMask:(NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel)
                                                  backing:NSBackingStoreBuffered
                                                    defer:NO];
    panel.level = NSStatusWindowLevel;
    panel.collectionBehavior = (NSWindowCollectionBehaviorCanJoinAllSpaces |
                                NSWindowCollectionBehaviorFullScreenAuxiliary |
                                NSWindowCollectionBehaviorStationary);
    panel.opaque = NO;
    panel.backgroundColor = [NSColor clearColor];
    panel.hasShadow = NO;
    panel.hidesOnDeactivate = NO;
    panel.movableByWindowBackground = NO;

    SlimeCanvasView *canvas = [[SlimeCanvasView alloc] initWithFrame:NSMakeRect(0, 0, kSlimePanelSize, kSlimePanelSize)];
    canvas.delegate = self;
    panel.contentView = canvas;

    self.slimePanel = panel;
    self.slimeView = canvas;
}

- (NSPoint)initialSlimeOrigin {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSScreen *screen = [NSScreen mainScreen] ?: [[NSScreen screens] firstObject];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);

    if ([defaults objectForKey:kPrefSlimeOriginX] && [defaults objectForKey:kPrefSlimeOriginY]) {
        CGFloat x = (CGFloat)[defaults doubleForKey:kPrefSlimeOriginX];
        CGFloat y = (CGFloat)[defaults doubleForKey:kPrefSlimeOriginY];
        // Clamp to visible screen bounds
        x = MAX(visible.origin.x, MIN(x, NSMaxX(visible) - kSlimePanelSize));
        y = MAX(visible.origin.y, MIN(y, NSMaxY(visible) - kSlimePanelSize));
        return NSMakePoint(x, y);
    }

    return NSMakePoint(NSMaxX(visible) - kSlimePanelSize - 24.0,
                       visible.origin.y + 24.0);
}

- (void)saveSlimeOrigin {
    NSPoint origin = self.slimePanel.frame.origin;
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    [defaults setDouble:(double)origin.x forKey:kPrefSlimeOriginX];
    [defaults setDouble:(double)origin.y forKey:kPrefSlimeOriginY];
}

#pragma mark - Build Opaque Flat Drawer Panel

- (NSButton *)makeFlatButtonWithTitle:(NSString *)title
                                frame:(NSRect)frame
                           background:(NSColor *)bgColor
                               target:(id)target
                               action:(SEL)action {
    ThinnyActionButton *btn = [[ThinnyActionButton alloc] initWithFrame:frame];
    btn.bordered = NO;
    btn.bezelStyle = NSBezelStyleRegularSquare;
    btn.wantsLayer = YES;
    btn.layer.backgroundColor = bgColor.CGColor;
    btn.layer.borderColor = [self colorBorderNeutral].CGColor;
    btn.layer.borderWidth = 1.0;
    btn.layer.cornerRadius = 4.0;
    btn.target = target;
    btn.action = action;

    NSMutableParagraphStyle *para = [[NSMutableParagraphStyle alloc] init];
    para.alignment = NSTextAlignmentCenter;
    NSAttributedString *attr = [[NSAttributedString alloc] initWithString:title attributes:@{
        NSFontAttributeName: [NSFont systemFontOfSize:11.5 weight:NSFontWeightMedium],
        NSForegroundColorAttributeName: [self colorTextPrimary],
        NSParagraphStyleAttributeName: para
    }];
    btn.attributedTitle = attr;
    return btn;
}

- (NSTextField *)makeLabelWithText:(NSString *)text
                             frame:(NSRect)frame
                              font:(NSFont *)font
                             color:(NSColor *)color {
    NSTextField *label = [[NSTextField alloc] initWithFrame:frame];
    label.stringValue = text ?: @"";
    label.font = font;
    label.textColor = color;
    label.editable = NO;
    label.selectable = NO;
    label.bezeled = NO;
    label.drawsBackground = NO;
    label.lineBreakMode = NSLineBreakByTruncatingTail;
    return label;
}

- (void)buildDrawerPanel {
    NSRect frame = NSMakeRect(0, 0, kDrawerWidth, kDrawerHeight);
    ThinnyDrawerPanel *panel = [[ThinnyDrawerPanel alloc] initWithContentRect:frame
                                                                    styleMask:(NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel)
                                                                      backing:NSBackingStoreBuffered
                                                                        defer:NO];
    panel.level = NSStatusWindowLevel;
    panel.collectionBehavior = (NSWindowCollectionBehaviorCanJoinAllSpaces |
                                NSWindowCollectionBehaviorFullScreenAuxiliary);
    panel.opaque = YES;
    panel.backgroundColor = [self colorSurfaceBg];
    panel.hasShadow = YES;
    panel.hidesOnDeactivate = NO;
    panel.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];

    ThinnyFlippedView *root = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(0, 0, kDrawerWidth, kDrawerHeight)];
    root.wantsLayer = YES;
    root.layer.backgroundColor = [self colorSurfaceBg].CGColor;
    root.layer.borderColor = [self colorBorderNeutral].CGColor;
    root.layer.borderWidth = 1.0;
    root.layer.cornerRadius = 8.0;
    root.layer.masksToBounds = YES;
    panel.contentView = root;

    // 1. Header bar (y = 0..48, padding 16 left/right)
    NSView *header = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(0, 0, kDrawerWidth, 48)];
    header.wantsLayer = YES;
    header.layer.backgroundColor = [self colorCardBg].CGColor;
    [root addSubview:header];

    NSView *headerDivider = [[NSView alloc] initWithFrame:NSMakeRect(0, 47, kDrawerWidth, 1)];
    headerDivider.wantsLayer = YES;
    headerDivider.layer.backgroundColor = [self colorBorderNeutral].CGColor;
    [header addSubview:headerDivider];

    NSTextField *titleLabel = [self makeLabelWithText:@"ThinnyTT"
                                                frame:NSMakeRect(16, 8, 96, 18)
                                                 font:[NSFont systemFontOfSize:13.5 weight:NSFontWeightSemibold]
                                                color:[self colorTextPrimary]];
    [header addSubview:titleLabel];

    self.moodLabel = [self makeLabelWithText:@"Idle"
                                       frame:NSMakeRect(16, 26, 130, 15)
                                        font:[NSFont systemFontOfSize:11.0 weight:NSFontWeightRegular]
                                       color:[self colorTextSecondary]];
    [header addSubview:self.moodLabel];

    self.langButton = [self makeFlatButtonWithTitle:@"FR"
                                              frame:NSMakeRect(kDrawerWidth - 196, 11, 36, 26)
                                         background:[self colorButtonBg]
                                             target:self
                                             action:@selector(onToggleLanguageClicked:)];
    [header addSubview:self.langButton];

    NSButton *dashboardBtn = [self makeFlatButtonWithTitle:ThinnyT(ThinnyTextDashboard)
                                                     frame:NSMakeRect(kDrawerWidth - 152, 11, 82, 26)
                                                background:[self colorButtonBg]
                                                    target:self
                                                    action:@selector(onDashboardClicked:)];
    [header addSubview:dashboardBtn];

    NSButton *closeBtn = [self makeFlatButtonWithTitle:ThinnyT(ThinnyTextClose)
                                                 frame:NSMakeRect(kDrawerWidth - 62, 11, 46, 26)
                                            background:[self colorButtonBg]
                                                target:self
                                                action:@selector(onCloseDrawerClicked:)];
    [header addSubview:closeBtn];

    // 2. Live Jarvis box (y = 56..168)
    NSView *jarvisBox = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(16, 56, kDrawerWidth - 32, 108)];
    jarvisBox.wantsLayer = YES;
    jarvisBox.layer.backgroundColor = [self colorCardBg].CGColor;
    jarvisBox.layer.borderColor = [self colorBorderNeutral].CGColor;
    jarvisBox.layer.borderWidth = 1.0;
    jarvisBox.layer.cornerRadius = 6.0;
    [root addSubview:jarvisBox];

    // Wide enough for the longest assistant name, up to the voice button
    self.jarvisHeaderLabel = [self makeLabelWithText:ThinnyT(ThinnyTextJarvis)
                                               frame:NSMakeRect(12, 8, 264, 16)
                                                font:[NSFont systemFontOfSize:11.5 weight:NSFontWeightSemibold]
                                               color:[self colorTextSecondary]];
    [jarvisBox addSubview:self.jarvisHeaderLabel];

    self.voiceButton = [self makeFlatButtonWithTitle:ThinnyT(ThinnyTextSpeak)
                                               frame:NSMakeRect((kDrawerWidth - 32) - 76, 6, 64, 24)
                                          background:[self colorAccentButtonBg]
                                              target:self
                                              action:@selector(onToggleVoiceClicked:)];
    [jarvisBox addSubview:self.voiceButton];

    self.jarvisOutputLabel = [self makeLabelWithText:self.jarvisText
                                               frame:NSMakeRect(12, 30, (kDrawerWidth - 32) - 24, 34)
                                                font:[NSFont systemFontOfSize:12.0 weight:NSFontWeightRegular]
                                               color:[self colorTextPrimary]];
    self.jarvisOutputLabel.maximumNumberOfLines = 2;
    self.jarvisOutputLabel.usesSingleLineMode = NO;
    self.jarvisOutputLabel.cell.wraps = YES;
    [jarvisBox addSubview:self.jarvisOutputLabel];

    NSTextField *promptInput = [[NSTextField alloc] initWithFrame:NSMakeRect(12, 70, (kDrawerWidth - 32) - 84, 26)];
    promptInput.placeholderString = ThinnyT(ThinnyTextAskJarvis);
    promptInput.font = [NSFont systemFontOfSize:12.0 weight:NSFontWeightRegular];
    promptInput.textColor = [self colorTextPrimary];
    promptInput.backgroundColor = [self colorSurfaceBg];
    promptInput.drawsBackground = YES;
    promptInput.bezeled = NO;
    promptInput.focusRingType = NSFocusRingTypeNone;
    promptInput.wantsLayer = YES;
    promptInput.layer.borderColor = [self colorBorderNeutral].CGColor;
    promptInput.layer.borderWidth = 1.0;
    promptInput.layer.cornerRadius = 4.0;
    promptInput.delegate = self;
    promptInput.target = self;
    promptInput.action = @selector(onSubmitPromptAction:);
    self.promptField = promptInput;
    [jarvisBox addSubview:promptInput];

    NSButton *sendBtn = [self makeFlatButtonWithTitle:ThinnyT(ThinnyTextSend)
                                                frame:NSMakeRect((kDrawerWidth - 32) - 64, 70, 52, 26)
                                           background:[self colorButtonBg]
                                               target:self
                                               action:@selector(onSubmitPromptAction:)];
    [jarvisBox addSubview:sendBtn];

    // 3. Scrollable Approvals + Open Sessions list (y = 176..kDrawerHeight-16)
    CGFloat scrollY = 176.0;
    CGFloat scrollH = kDrawerHeight - scrollY - 16.0;
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(16, scrollY, kDrawerWidth - 32, scrollH)];
    scroll.hasVerticalScroller = YES;
    scroll.autohidesScrollers = YES;
    scroll.drawsBackground = YES;
    scroll.backgroundColor = [self colorSurfaceBg];
    scroll.borderType = NSNoBorder;

    ThinnyFlippedView *docView = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(0, 0, kDrawerWidth - 32, scrollH)];
    docView.wantsLayer = YES;
    docView.layer.backgroundColor = [self colorSurfaceBg].CGColor;
    scroll.documentView = docView;

    self.listScrollView = scroll;
    self.listDocumentView = docView;
    [root addSubview:scroll];

    self.drawerPanel = panel;
    [self rebuildScrollableContent];
}

#pragma mark - Visibility & Positioning

- (BOOL)isSlimeVisible {
    return self.slimePanel.isVisible;
}

- (BOOL)isDrawerOpen {
    return self.drawerPanel.isVisible;
}

- (void)showSlime {
    [self.slimePanel orderFrontRegardless];
    [self.slimeView startAnimating];
}

- (void)hideSlime {
    [self closeDrawer];
    [self.statusHudPanel orderOut:nil];
    [self.slimeView stopAnimating];
    [self.slimePanel orderOut:nil];
}

- (void)ensureStatusHudBuilt {
    if (self.statusHudPanel) return;

    NSRect frame = NSMakeRect(0, 0, 220, 32);
    NSPanel *hud = [[NSPanel alloc] initWithContentRect:frame
                                              styleMask:(NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel)
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
    hud.level = NSStatusWindowLevel;
    hud.collectionBehavior = (NSWindowCollectionBehaviorCanJoinAllSpaces |
                              NSWindowCollectionBehaviorFullScreenAuxiliary |
                              NSWindowCollectionBehaviorStationary);
    hud.opaque = YES;
    hud.backgroundColor = [self colorSurfaceBg];
    hud.hasShadow = NO;
    hud.hidesOnDeactivate = NO;
    hud.ignoresMouseEvents = YES;

    NSView *root = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 220, 32)];
    root.wantsLayer = YES;
    root.layer.backgroundColor = [self colorSurfaceBg].CGColor;
    root.layer.borderColor = [self colorBorderNeutral].CGColor;
    root.layer.borderWidth = 1.0;
    root.layer.cornerRadius = 6.0;
    hud.contentView = root;

    NSView *dot = [[NSView alloc] initWithFrame:NSMakeRect(10, 12, 8, 8)];
    dot.wantsLayer = YES;
    dot.layer.cornerRadius = 4.0;
    dot.layer.backgroundColor = [NSColor colorWithSRGBRed:0.20 green:0.72 blue:0.46 alpha:1.0].CGColor;
    [root addSubview:dot];

    NSTextField *lbl = [NSTextField labelWithString:@""];
    lbl.frame = NSMakeRect(24, 7, 186, 18);
    lbl.font = [NSFont systemFontOfSize:12.0 weight:NSFontWeightMedium];
    lbl.textColor = [self colorTextPrimary];
    lbl.lineBreakMode = NSLineBreakByTruncatingTail;
    lbl.maximumNumberOfLines = 1;
    [root addSubview:lbl];

    self.statusHudPanel = hud;
    self.statusHudDot = dot;
    self.statusHudLabel = lbl;
}

- (void)repositionStatusHudRelativeToSlimeWithWidth:(CGFloat)hudWidth {
    if (!self.statusHudPanel) return;
    NSRect slimeFrame = self.slimePanel.frame;
    NSScreen *screen = self.slimePanel.screen ?: [NSScreen mainScreen] ?: [[NSScreen screens] firstObject];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
    CGFloat hudHeight = 32.0;

    CGFloat x = NSMaxX(slimeFrame) - hudWidth;
    if (x < visible.origin.x + 8.0) x = visible.origin.x + 8.0;
    if (x + hudWidth > NSMaxX(visible) - 8.0) x = NSMaxX(visible) - hudWidth - 8.0;

    CGFloat y = NSMaxY(slimeFrame) + 6.0;
    if (y + hudHeight > NSMaxY(visible) - 8.0) {
        y = slimeFrame.origin.y - hudHeight - 6.0;
    }
    if (y < visible.origin.y + 8.0) y = visible.origin.y + 8.0;

    [self.statusHudPanel setFrame:NSMakeRect(x, y, hudWidth, hudHeight) display:YES];
    self.statusHudPanel.contentView.frame = NSMakeRect(0, 0, hudWidth, hudHeight);
    self.statusHudLabel.frame = NSMakeRect(24, 7, hudWidth - 34, 18);
}

- (void)refreshStatusHud {
    if (!self.isSlimeVisible || self.isDrawerOpen) {
        [self.statusHudPanel orderOut:nil];
        return;
    }
    NSString *sub = [self.currentState.subtitle stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] ?: @"";
    NSString *lower = sub.lowercaseString;
    BOOL isIdleGeneric = (sub.length == 0 ||
                          [lower isEqualToString:@"ready"] ||
                          [lower isEqualToString:@"pret"] ||
                          [lower isEqualToString:@"prêt"] ||
                          [lower hasSuffix:@"open session"] ||
                          [lower hasSuffix:@"open sessions"]);
    NSString *mood = self.currentState.mood ?: @"idle";
    BOOL hasActiveStatus = (!isIdleGeneric) ||
                           [mood isEqualToString:@"working"] ||
                           [mood isEqualToString:@"thinking"] ||
                           [mood isEqualToString:@"listening"] ||
                           [mood isEqualToString:@"speaking"] ||
                           [mood isEqualToString:@"error"];

    if (!hasActiveStatus || sub.length == 0) {
        [self.statusHudPanel orderOut:nil];
        return;
    }

    [self ensureStatusHudBuilt];
    self.statusHudLabel.stringValue = sub;

    NSColor *dotColor = [NSColor colorWithSRGBRed:0.20 green:0.72 blue:0.46 alpha:1.0];
    if ([mood isEqualToString:@"error"] || [lower containsString:@"erreur"] || [lower containsString:@"error"]) {
        dotColor = [NSColor colorWithSRGBRed:0.82 green:0.30 blue:0.30 alpha:1.0];
    } else if ([mood isEqualToString:@"needs_approval"]) {
        dotColor = [NSColor colorWithSRGBRed:0.88 green:0.60 blue:0.16 alpha:1.0];
    }
    self.statusHudDot.layer.backgroundColor = dotColor.CGColor;

    NSSize textSize = [sub sizeWithAttributes:@{NSFontAttributeName: self.statusHudLabel.font}];
    CGFloat hudWidth = MIN(360.0, MAX(148.0, ceil(textSize.width) + 42.0));
    [self repositionStatusHudRelativeToSlimeWithWidth:hudWidth];
    [self.statusHudPanel orderFrontRegardless];
}

- (void)toggleSlimeVisibility {
    if (self.isSlimeVisible) {
        [self hideSlime];
    } else {
        [self showSlime];
    }
}

- (void)repositionDrawerRelativeToSlime {
    NSRect slimeFrame = self.slimePanel.frame;
    NSScreen *screen = self.slimePanel.screen ?: [NSScreen mainScreen] ?: [[NSScreen screens] firstObject];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);

    // Prefer placing above the Slime, aligned to its right edge, clamped cleanly inside visibleFrame
    CGFloat x = NSMaxX(slimeFrame) - kDrawerWidth;
    if (x < visible.origin.x + 8.0) {
        x = slimeFrame.origin.x;
    }
    if (x + kDrawerWidth > NSMaxX(visible) - 8.0) {
        x = NSMaxX(visible) - kDrawerWidth - 8.0;
    }
    x = MAX(visible.origin.x + 8.0, x);

    CGFloat yAbove = NSMaxY(slimeFrame) + 8.0;
    CGFloat yBelow = slimeFrame.origin.y - kDrawerHeight - 8.0;
    CGFloat y = yAbove;

    if (yAbove + kDrawerHeight > NSMaxY(visible) - 8.0) {
        if (yBelow >= visible.origin.y + 8.0) {
            y = yBelow;
        } else {
            // Try placing to the left or right of the Slime
            y = MAX(visible.origin.y + 8.0, MIN(slimeFrame.origin.y, NSMaxY(visible) - kDrawerHeight - 8.0));
            CGFloat xLeft = slimeFrame.origin.x - kDrawerWidth - 8.0;
            CGFloat xRight = NSMaxX(slimeFrame) + 8.0;
            if (xLeft >= visible.origin.x + 8.0) {
                x = xLeft;
            } else if (xRight + kDrawerWidth <= NSMaxX(visible) - 8.0) {
                x = xRight;
            }
        }
    }

    [self.drawerPanel setFrame:NSMakeRect(x, y, kDrawerWidth, kDrawerHeight) display:YES];
}

- (void)openDrawer {
    [self ensureDrawerBuilt];
    [self.statusHudPanel orderOut:nil];
    [self repositionDrawerRelativeToSlime];
    [self.drawerPanel makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

- (void)closeDrawer {
    // Safe when the drawer was never built (nil receiver)
    [self.drawerPanel orderOut:nil];
    [self refreshStatusHud];
}

- (void)toggleDrawer {
    if (self.isDrawerOpen) {
        [self closeDrawer];
    } else {
        [self openDrawer];
    }
}

#pragma mark - State Updates

- (NSString *)displayMoodTitle:(NSString *)mood {
    if ([mood isEqualToString:@"listening"]) return ThinnyT(ThinnyTextListening);
    if ([mood isEqualToString:@"speaking"]) return ThinnyT(ThinnyTextSpeaking);
    if ([mood isEqualToString:@"thinking"]) return ThinnyT(ThinnyTextThinking);
    if ([mood isEqualToString:@"needs_approval"]) return ThinnyT(ThinnyTextApprovalNeeded);
    if ([mood isEqualToString:@"error"]) return ThinnyT(ThinnyTextError);
    if ([mood isEqualToString:@"working"]) return ThinnyT(ThinnyTextWorking);
    if ([mood isEqualToString:@"standby"]) return ThinnyT(ThinnyTextStandby);
    return ThinnyT(ThinnyTextIdle);
}

- (NSString *)displayAgentName:(NSString *)agentType {
    // Agent names are brand names and stay identical in French and English
    NSString *lower = agentType.lowercaseString;
    if ([lower isEqualToString:@"claude"]) return @"Claude";
    if ([lower isEqualToString:@"zcode"]) return @"ZCode";
    if ([lower isEqualToString:@"hermes"]) return @"Hermes";
    if ([lower isEqualToString:@"acp"]) return @"ACP";
    return agentType.length > 0 ? agentType : ThinnyT(ThinnyTextAgent);
}

- (NSString *)displaySessionStatus:(NSString *)status {
    if ([status isEqualToString:@"running"]) return ThinnyT(ThinnyTextRunning);
    if ([status isEqualToString:@"waiting_approval"]) return ThinnyT(ThinnyTextWaitingApproval);
    if ([status isEqualToString:@"completed"]) return ThinnyT(ThinnyTextCompleted);
    if ([status isEqualToString:@"error"]) return ThinnyT(ThinnyTextError);
    if ([status isEqualToString:@"archived"]) return ThinnyT(ThinnyTextArchived);
    return ThinnyT(ThinnyTextIdle);
}

- (NSColor *)statusBadgeColor:(NSString *)status {
    if ([status isEqualToString:@"running"]) {
        return [NSColor colorWithSRGBRed:0.20 green:0.72 blue:0.46 alpha:1.0];
    }
    if ([status isEqualToString:@"waiting_approval"]) {
        return [NSColor colorWithSRGBRed:0.88 green:0.60 blue:0.16 alpha:1.0];
    }
    if ([status isEqualToString:@"error"]) {
        return [NSColor colorWithSRGBRed:0.82 green:0.30 blue:0.30 alpha:1.0];
    }
    if ([status isEqualToString:@"completed"]) {
        return [NSColor colorWithSRGBRed:0.46 green:0.62 blue:0.74 alpha:1.0];
    }
    return [self colorTextSecondary];
}

- (void)refreshHeaderState {
    NSString *effectiveMood = ![self.currentVoiceState isEqualToString:@"idle"]
        ? self.currentVoiceState
        : (self.currentState.mood ?: @"idle");

    NSString *subtitle = self.currentState.subtitle;
    if (subtitle.length == 0) {
        // Standby names the phrase to say; the other moods repeat their title
        subtitle = [effectiveMood isEqualToString:@"standby"] ? ThinnyT(ThinnyTextWakeHint) : [self displayMoodTitle:effectiveMood];
    }
    self.moodLabel.stringValue = [NSString stringWithFormat:@"%@ - %@",
                                  [self displayMoodTitle:effectiveMood], subtitle];

    NSString *lang = (self.currentSettings.language ?: @"fr").uppercaseString;
    if ([lang isEqualToString:@"AUTO"]) {
        lang = @"AUTO";
    }
    [self updateButtonTitle:self.langButton title:lang background:[self colorButtonBg]];

    BOOL listening = [self.currentVoiceState isEqualToString:@"listening"];
    BOOL speaking = [self.currentVoiceState isEqualToString:@"speaking"];
    NSString *voiceLabel = listening ? ThinnyT(ThinnyTextStop) : (speaking ? ThinnyT(ThinnyTextInterrupt) : ThinnyT(ThinnyTextSpeak));
    NSColor *voiceBg = listening ? [self colorDangerButtonBg] : [self colorAccentButtonBg];
    [self updateButtonTitle:self.voiceButton title:voiceLabel background:voiceBg];
}

- (void)refreshLocalizedStrings {
    // Static labels that are built once and would otherwise keep the language of the first build
    self.promptField.placeholderString = ThinnyT(ThinnyTextAskJarvis);
    self.jarvisHeaderLabel.stringValue = ThinnyT(ThinnyTextJarvis);
    if (self.jarvisTextIsGreeting) {
        self.jarvisText = ThinnyT(ThinnyTextReady);
        [self applyJarvisTextToDrawer];
    }
    [self refreshHeaderState];
    [self rebuildScrollableContent];
}

- (void)updateButtonTitle:(NSButton *)button title:(NSString *)title background:(NSColor *)bgColor {
    button.layer.backgroundColor = bgColor.CGColor;
    NSMutableParagraphStyle *para = [[NSMutableParagraphStyle alloc] init];
    para.alignment = NSTextAlignmentCenter;
    button.attributedTitle = [[NSAttributedString alloc] initWithString:title attributes:@{
        NSFontAttributeName: [NSFont systemFontOfSize:11.5 weight:NSFontWeightMedium],
        NSForegroundColorAttributeName: [self colorTextPrimary],
        NSParagraphStyleAttributeName: para
    }];
}

// Every update below keeps the state in sync (the Slime depends on it) but only refreshes
// drawer widgets when the drawer has actually been built.

- (void)updateSlimeState:(ThinnySlimeState *)state {
    self.currentState = state ?: [ThinnySlimeState defaultState];
    self.slimeView.slimeState = self.currentState;
    [self applyStateToDrawer];
    [self refreshStatusHud];
}

- (void)updateSettings:(ThinnySettingsState *)settings {
    self.currentSettings = settings ?: [ThinnySettingsState defaultSettings];
    [self applySettingsToDrawer];
}

- (void)updateVoiceState:(NSString *)voiceState {
    self.currentVoiceState = voiceState ?: @"idle";
    if ([self.currentVoiceState isEqualToString:@"idle"]) {
        self.slimeView.moodOverride = nil;
    } else {
        self.slimeView.moodOverride = self.currentVoiceState;
    }
    [self applyVoiceStateToDrawer];
}

- (void)updateAudioLevel:(float)level {
    self.slimeView.audioLevel = level;
}

- (void)updateJarvisDisplayText:(NSString *)text isLiveTranscript:(BOOL)isLive {
    self.jarvisText = text ?: @"";
    self.jarvisTextIsLive = isLive;
    self.jarvisTextIsGreeting = NO;
    [self applyJarvisTextToDrawer];
}

- (void)applyStateToDrawer {
    if (!self.drawerPanel) {
        return;
    }
    [self refreshHeaderState];
    [self rebuildScrollableContent];
}

- (void)applySettingsToDrawer {
    if (!self.drawerPanel) {
        return;
    }
    [self refreshHeaderState];
}

- (void)applyVoiceStateToDrawer {
    if (!self.drawerPanel) {
        return;
    }
    [self refreshHeaderState];
}

- (void)applyJarvisTextToDrawer {
    if (!self.drawerPanel || !self.jarvisOutputLabel) {
        return;
    }
    if (self.jarvisTextIsLive) {
        self.jarvisOutputLabel.stringValue = [NSString stringWithFormat:@"%@: %@", ThinnyT(ThinnyTextListening), self.jarvisText];
    } else {
        self.jarvisOutputLabel.stringValue = self.jarvisText;
    }
}

#pragma mark - Rebuild Approvals & Open Sessions List

- (void)rebuildScrollableContent {
    for (NSView *sub in [self.listDocumentView.subviews copy]) {
        [sub removeFromSuperview];
    }

    CGFloat contentWidth = self.listScrollView.bounds.size.width;
    CGFloat y = 0.0;

    // Pending Approvals section
    NSArray<ThinnyApprovalItem *> *approvals = self.currentState.pendingApprovals ?: @[];
    if (approvals.count > 0) {
        NSTextField *appHeader = [self makeLabelWithText:ThinnyTF(ThinnyTextApprovalCount, @(approvals.count))
                                                   frame:NSMakeRect(0, y, contentWidth, 16)
                                                    font:[NSFont systemFontOfSize:11.5 weight:NSFontWeightSemibold]
                                                   color:[NSColor colorWithSRGBRed:0.90 green:0.65 blue:0.22 alpha:1.0]];
        [self.listDocumentView addSubview:appHeader];
        y += 22.0;

        for (ThinnyApprovalItem *item in approvals) {
            CGFloat cardH = 74.0;
            NSView *card = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(0, y, contentWidth, cardH)];
            card.wantsLayer = YES;
            card.layer.backgroundColor = [self colorCardBg].CGColor;
            card.layer.borderColor = [self colorBorderNeutral].CGColor;
            card.layer.borderWidth = 1.0;
            card.layer.cornerRadius = 6.0;

            NSString *head = [NSString stringWithFormat:@"%@ - %@",
                              item.toolName, [self displayAgentName:item.agentType]];
            NSTextField *nameLbl = [self makeLabelWithText:head
                                                     frame:NSMakeRect(10, 8, contentWidth - 20, 16)
                                                      font:[NSFont systemFontOfSize:12.0 weight:NSFontWeightSemibold]
                                                     color:[self colorTextPrimary]];
            [card addSubview:nameLbl];

            NSTextField *descLbl = [self makeLabelWithText:item.itemDescription
                                                     frame:NSMakeRect(10, 26, contentWidth - 20, 15)
                                                      font:[NSFont systemFontOfSize:11.0 weight:NSFontWeightRegular]
                                                     color:[self colorTextSecondary]];
            [card addSubview:descLbl];

            ThinnyActionButton *allowBtn = (ThinnyActionButton *)[self makeFlatButtonWithTitle:ThinnyT(ThinnyTextAllow)
                                                                                         frame:NSMakeRect(10, 44, 68, 22)
                                                                                    background:[self colorAccentButtonBg]
                                                                                        target:self
                                                                                        action:@selector(onApprovalActionClicked:)];
            allowBtn.payloadId = item.approvalId;
            allowBtn.payloadAction = @"allow";
            [card addSubview:allowBtn];

            ThinnyActionButton *denyBtn = (ThinnyActionButton *)[self makeFlatButtonWithTitle:ThinnyT(ThinnyTextDeny)
                                                                                        frame:NSMakeRect(86, 44, 68, 22)
                                                                                   background:[self colorDangerButtonBg]
                                                                                       target:self
                                                                                       action:@selector(onApprovalActionClicked:)];
            denyBtn.payloadId = item.approvalId;
            denyBtn.payloadAction = @"deny";
            [card addSubview:denyBtn];

            [self.listDocumentView addSubview:card];
            y += cardH + 8.0;
        }
        y += 8.0;
    }

    // Open Sessions (In Slime)
    NSArray<ThinnySessionItem *> *sessions = self.currentState.activeSessions ?: @[];
    NSTextField *sessHeader = [self makeLabelWithText:ThinnyTF(ThinnyTextOpenSessions, @(sessions.count))
                                                frame:NSMakeRect(0, y, contentWidth, 16)
                                                 font:[NSFont systemFontOfSize:11.5 weight:NSFontWeightSemibold]
                                                color:[self colorTextSecondary]];
    [self.listDocumentView addSubview:sessHeader];
    y += 22.0;

    if (sessions.count == 0) {
        NSView *emptyCard = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(0, y, contentWidth, 48)];
        emptyCard.wantsLayer = YES;
        emptyCard.layer.backgroundColor = [self colorCardBg].CGColor;
        emptyCard.layer.borderColor = [self colorBorderNeutral].CGColor;
        emptyCard.layer.borderWidth = 1.0;
        emptyCard.layer.cornerRadius = 6.0;

        NSTextField *emptyLbl = [self makeLabelWithText:ThinnyT(ThinnyTextNoSessions)
                                                  frame:NSMakeRect(12, 16, contentWidth - 24, 16)
                                                   font:[NSFont systemFontOfSize:12.0 weight:NSFontWeightRegular]
                                                  color:[self colorTextSecondary]];
        [emptyCard addSubview:emptyLbl];
        [self.listDocumentView addSubview:emptyCard];
        y += 56.0;
    } else {
        for (ThinnySessionItem *session in sessions) {
            CGFloat cardH = 78.0;
            NSView *card = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(0, y, contentWidth, cardH)];
            card.wantsLayer = YES;
            card.layer.backgroundColor = [self colorCardBg].CGColor;
            card.layer.borderColor = [self colorBorderNeutral].CGColor;
            card.layer.borderWidth = 1.0;
            card.layer.cornerRadius = 6.0;

            NSTextField *titleLbl = [self makeLabelWithText:session.title
                                                      frame:NSMakeRect(10, 8, contentWidth - 102, 16)
                                                       font:[NSFont systemFontOfSize:12.0 weight:NSFontWeightSemibold]
                                                      color:[self colorTextPrimary]];
            [card addSubview:titleLbl];

            NSTextField *statusLbl = [self makeLabelWithText:[self displaySessionStatus:session.status]
                                                       frame:NSMakeRect(contentWidth - 90, 8, 80, 16)
                                                        font:[NSFont systemFontOfSize:10.5 weight:NSFontWeightMedium]
                                                       color:[self statusBadgeColor:session.status]];
            statusLbl.alignment = NSTextAlignmentRight;
            [card addSubview:statusLbl];

            NSString *meta = [NSString stringWithFormat:@"%@ - %@",
                              session.projectName, [self displayAgentName:session.agentType]];
            NSTextField *metaLbl = [self makeLabelWithText:meta
                                                     frame:NSMakeRect(10, 26, contentWidth - 20, 15)
                                                      font:[NSFont systemFontOfSize:11.0 weight:NSFontWeightRegular]
                                                     color:[self colorTextSecondary]];
            [card addSubview:metaLbl];

            // 3 always-visible flat action buttons: Open, Close, Archive
            CGFloat btnY = 47.0;
            CGFloat btnW = 66.0;
            CGFloat btnH = 22.0;

            ThinnyActionButton *openBtn = (ThinnyActionButton *)[self makeFlatButtonWithTitle:ThinnyT(ThinnyTextOpen)
                                                                                        frame:NSMakeRect(10, btnY, btnW, btnH)
                                                                                   background:[self colorButtonBg]
                                                                                       target:self
                                                                                       action:@selector(onSessionActionClicked:)];
            openBtn.payloadId = session.sessionId;
            openBtn.payloadAction = @"open";
            [card addSubview:openBtn];

            ThinnyActionButton *closeBtn = (ThinnyActionButton *)[self makeFlatButtonWithTitle:ThinnyT(ThinnyTextClose)
                                                                                         frame:NSMakeRect(10 + btnW + 8, btnY, btnW, btnH)
                                                                                    background:[self colorButtonBg]
                                                                                        target:self
                                                                                        action:@selector(onSessionActionClicked:)];
            closeBtn.payloadId = session.sessionId;
            closeBtn.payloadAction = @"close";
            [card addSubview:closeBtn];

            ThinnyActionButton *archiveBtn = (ThinnyActionButton *)[self makeFlatButtonWithTitle:ThinnyT(ThinnyTextArchive)
                                                                                           frame:NSMakeRect(10 + (btnW + 8) * 2, btnY, btnW, btnH)
                                                                                      background:[self colorButtonBg]
                                                                                          target:self
                                                                                          action:@selector(onSessionActionClicked:)];
            archiveBtn.payloadId = session.sessionId;
            archiveBtn.payloadAction = @"archive";
            [card addSubview:archiveBtn];

            [self.listDocumentView addSubview:card];
            y += cardH + 8.0;
        }
    }

    CGFloat finalH = MAX(y, self.listScrollView.bounds.size.height);
    self.listDocumentView.frame = NSMakeRect(0, 0, contentWidth, finalH);
}

#pragma mark - Button & TextField Actions

- (void)onToggleLanguageClicked:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanelDidRequestToggleLanguage:)]) {
        [self.delegate slimePanelDidRequestToggleLanguage:self];
    }
}

- (void)onDashboardClicked:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestOpenDashboardWithSessionId:)]) {
        [self.delegate slimePanel:self didRequestOpenDashboardWithSessionId:nil];
    }
}

- (void)onCloseDrawerClicked:(id)sender {
    [self closeDrawer];
}

- (void)onToggleVoiceClicked:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanelDidRequestToggleVoice:)]) {
        [self.delegate slimePanelDidRequestToggleVoice:self];
    }
}

- (void)onSubmitPromptAction:(id)sender {
    NSString *text = [self.promptField.stringValue stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (text.length == 0) {
        return;
    }
    self.promptField.stringValue = @"";
    if ([self.delegate respondsToSelector:@selector(slimePanel:didSubmitJarvisPrompt:)]) {
        [self.delegate slimePanel:self didSubmitJarvisPrompt:text];
    }
}

- (void)onApprovalActionClicked:(ThinnyActionButton *)sender {
    if (sender.payloadId.length == 0 || sender.payloadAction.length == 0) {
        return;
    }
    if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestResolveApproval:decision:)]) {
        [self.delegate slimePanel:self didRequestResolveApproval:sender.payloadId decision:sender.payloadAction];
    }
}

- (void)onSessionActionClicked:(ThinnyActionButton *)sender {
    if (sender.payloadId.length == 0 || sender.payloadAction.length == 0) {
        return;
    }
    if ([sender.payloadAction isEqualToString:@"open"]) {
        if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestOpenDashboardWithSessionId:)]) {
            [self.delegate slimePanel:self didRequestOpenDashboardWithSessionId:sender.payloadId];
        }
    } else if ([sender.payloadAction isEqualToString:@"close"]) {
        if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestCloseSession:)]) {
            [self.delegate slimePanel:self didRequestCloseSession:sender.payloadId];
        }
    } else if ([sender.payloadAction isEqualToString:@"archive"]) {
        if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestArchiveSession:)]) {
            [self.delegate slimePanel:self didRequestArchiveSession:sender.payloadId];
        }
    }
}

#pragma mark - Context Menu Actions

- (void)onContextTalkToJarvis:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanelDidRequestToggleVoice:)]) {
        [self.delegate slimePanelDidRequestToggleVoice:self];
    }
}

- (void)onContextOpenWindow:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestOpenDashboardWithSessionId:)]) {
        [self.delegate slimePanel:self didRequestOpenDashboardWithSessionId:nil];
    }
}

- (void)onContextSwitchLanguage:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanelDidRequestToggleLanguage:)]) {
        [self.delegate slimePanelDidRequestToggleLanguage:self];
    }
}

- (void)onContextSyncSessions:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanelDidRequestSyncSessions:)]) {
        [self.delegate slimePanelDidRequestSyncSessions:self];
    }
}

- (void)onContextHideSlime:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanelDidRequestHideSlime:)]) {
        [self.delegate slimePanelDidRequestHideSlime:self];
    }
}

#pragma mark - SlimeCanvasViewDelegate

- (void)slimeCanvasViewDidSingleClick:(SlimeCanvasView *)view {
    [self toggleDrawer];
}

- (void)slimeCanvasViewDidDoubleClick:(SlimeCanvasView *)view {
    if ([self.delegate respondsToSelector:@selector(slimePanelDidRequestToggleVoice:)]) {
        [self.delegate slimePanelDidRequestToggleVoice:self];
    }
}

- (void)slimeCanvasView:(SlimeCanvasView *)view didClickSession:(ThinnySessionItem *)session {
    if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestOpenDashboardWithSessionId:)]) {
        [self.delegate slimePanel:self didRequestOpenDashboardWithSessionId:session.sessionId];
    }
}

- (void)slimeCanvasViewDidFinishDrag:(SlimeCanvasView *)view {
    [self saveSlimeOrigin];
    if (self.isDrawerOpen) {
        [self repositionDrawerRelativeToSlime];
    } else {
        [self refreshStatusHud];
    }
}

- (NSMenu *)slimeCanvasViewContextMenu:(SlimeCanvasView *)view {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"ThinnyTT"];

    NSMenuItem *talkItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextTalkToJarvis)
                                                      action:@selector(onContextTalkToJarvis:)
                                               keyEquivalent:@""];
    talkItem.target = self;
    [menu addItem:talkItem];

    NSMenuItem *openItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextOpenWindow)
                                                      action:@selector(onContextOpenWindow:)
                                               keyEquivalent:@""];
    openItem.target = self;
    [menu addItem:openItem];

    [menu addItem:[NSMenuItem separatorItem]];

    // The switch entry names the target language in its own words, so it is readable either way
    NSString *langTitle = [[self.currentSettings.language lowercaseString] isEqualToString:@"en"]
        ? [NSString stringWithFormat:@"%@ Fran\u00e7ais", ThinnyT(ThinnyTextLangLabel)]
        : [NSString stringWithFormat:@"%@ English", ThinnyT(ThinnyTextLangLabel)];
    NSMenuItem *langItem = [[NSMenuItem alloc] initWithTitle:langTitle
                                                      action:@selector(onContextSwitchLanguage:)
                                               keyEquivalent:@""];
    langItem.target = self;
    [menu addItem:langItem];

    NSMenuItem *syncItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextSync)
                                                      action:@selector(onContextSyncSessions:)
                                               keyEquivalent:@""];
    syncItem.target = self;
    [menu addItem:syncItem];

    [menu addItem:[NSMenuItem separatorItem]];

    NSMenuItem *hideItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextHideSlime)
                                                      action:@selector(onContextHideSlime:)
                                               keyEquivalent:@""];
    hideItem.target = self;
    [menu addItem:hideItem];

    return menu;
}

@end
