#import "SlimePanelController.h"
#import "SlimeCanvasView.h"
#import "ThinnyChibi.h"
#import "ThinnyChibiArt.h"
#import "ThinnyConsolePalette.h"
#import "ThinnyQuickButton.h"
#import "ThinnyQuickView.h"
#include <CoreText/CoreText.h>
#include <QuartzCore/QuartzCore.h>

static NSString * const kPrefSlimeOriginX = @"ThinnySlimeOriginX";
static NSString * const kPrefSlimeOriginY = @"ThinnySlimeOriginY";

static const CGFloat kSlimePanelSize = 128.0;

// The quick view: the identity of the assistant, one column of reading, the composer at the foot.
// Its width is fixed. Its height follows the content, up to the height of the screen less its margins.
static const CGFloat kQuickViewWidth = 400.0;
static const CGFloat kQuickViewMaxHeight = 640.0;
static const CGFloat kQuickViewMinListHeight = 56.0;
// The spacing scale of the console: 4, 8, 16, 24, 32.
static const CGFloat kQuickPad = 16.0;
// The header: 16 above the name and its chips (a band of 24), a 14 px state line, 12 to the divider: 66.
static const CGFloat kQuickIdentityBand = 24.0;
static const CGFloat kQuickStatusTop = 40.0;
static const CGFloat kQuickStatusLine = 14.0;
static const CGFloat kQuickHeaderGap = 12.0;
static const CGFloat kQuickAssistantTop = 66.0;
static const CGFloat kQuickFootHeight = 88.0;
static const CGFloat kQuickLine = 16.0;
static const NSTimeInterval kQuickMotion = 0.15;
// Rows of the reading column, inset 8 px from the edges so their highlight reads as a row.
static const CGFloat kRowWidth = 384.0;
static const CGFloat kRowRadius = 12.0;
static const CGFloat kRowPadX = 16.0;
static const CGFloat kRowPadTop = 8.0;
static const CGFloat kRowPadBottom = 8.0;
static const CGFloat kRowDotSize = 8.0;
static const CGFloat kRowTextX = 32.0;
static const CGFloat kRowTextWidth = 336.0;
static const CGFloat kRowLine1Height = 24.0;
static const CGFloat kRowTitleHeight = 20.0;
static const CGFloat kRowTailTop = 34.0;
static const CGFloat kRowDetailTop = 54.0;
static const CGFloat kRowChipHeight = 24.0;
static const CGFloat kRowChipPadding = 8.0;
static const CGFloat kRowDecisionHeight = 28.0;
static const CGFloat kRowDecisionPadding = 16.0;

// The tones the console page sent: the quick view paints with the same tokens as the console and
// follows its changes (ThinnyConsolePaletteDidChangeNotification). The avatar keeps its own colours:
// the blob is the identity of the app, drawn over other apps.
static NSColor *QVColor(NSString *token) {
    return ThinnyConsoleColor(token);
}

static NSColor *QVInk(void) { return QVColor(ThinnyConsoleTokenText); }
static NSColor *QVMuted(void) { return QVColor(ThinnyConsoleTokenTextMuted); }
static NSColor *QVFaint(void) { return QVColor(ThinnyConsoleTokenTextFaint); }
static NSColor *QVYellow(void) { return QVColor(ThinnyConsoleTokenSignalYellow); }
static NSColor *QVGreen(void) { return QVColor(ThinnyConsoleTokenSignalGreen); }
static NSColor *QVRed(void) { return QVColor(ThinnyConsoleTokenSignalRed); }
static NSColor *QVRedText(void) { return QVColor(ThinnyConsoleTokenSignalRedText); }
static NSColor *QVGrey(void) { return QVColor(ThinnyConsoleTokenSignalGrey); }

// A word or a glyph of the yellow signal: pale on a dark ground, as the dark palette always drew
// it; on a light one the darkened mark, where the pale fill would not read.
static NSColor *QVYellowText(void) {
    return ThinnyConsoleThemeIsDark() ? QVColor(ThinnyConsoleTokenSignalYellowPale)
                                      : QVColor(ThinnyConsoleTokenMarkYellow);
}

// The appearance the native controls of a panel read: it follows the mode the page sent.
static NSAppearance *QVPanelAppearance(void) {
    return [NSAppearance appearanceNamed:(ThinnyConsoleThemeIsDark() ? NSAppearanceNameDarkAqua
                                                                     : NSAppearanceNameAqua)];
}

static NSFont *QVFont(CGFloat size, NSFontWeight weight) {
    return [NSFont systemFontOfSize:size weight:weight];
}

static NSFont *QVBodyFont(void) {
    return QVFont(12.0, NSFontWeightRegular);
}

// The same font with figures of one width, so the times of a column line up.
static NSFont *QVTabular(NSFont *font) {
    NSDictionary *attributes = @{
        NSFontFeatureSettingsAttribute: @[@{
            NSFontFeatureTypeIdentifierKey: @(kNumberSpacingType),
            NSFontFeatureSelectorIdentifierKey: @(kMonospacedNumbersSelector),
        }],
    };
    NSFont *tabular = [NSFont fontWithDescriptor:[[font fontDescriptor] fontDescriptorByAddingAttributes:attributes]
                                             size:font.pointSize];
    return tabular ?: font;
}

static NSTextField *QVLabel(NSFont *font, NSColor *color, NSInteger lines) {
    NSTextField *label = [NSTextField labelWithString:@""];
    label.font = font;
    label.textColor = color;
    label.alignment = NSTextAlignmentLeft;
    label.lineBreakMode = NSLineBreakByTruncatingTail;
    label.maximumNumberOfLines = lines;
    label.usesSingleLineMode = (lines == 1);
    label.cell.wraps = (lines > 1);
    label.cell.truncatesLastVisibleLine = YES;
    return label;
}

// How many lines of kQuickLine a text takes in a width, capped: an explicit break always counts.
static NSInteger QVLineCount(NSString *text, NSFont *font, CGFloat width, NSInteger maxLines) {
    if (text.length == 0) {
        return 0;
    }
    NSAttributedString *measured = [[NSAttributedString alloc] initWithString:text attributes:@{ NSFontAttributeName: font }];
    CGRect bounds = [measured boundingRectWithSize:CGSizeMake(MAX(width - 4.0, 40.0), 10000.0)
                                            options:(NSStringDrawingUsesLineFragmentOrigin | NSStringDrawingTruncatesLastVisibleLine)
                                            context:nil];
    NSInteger explicit = 1;
    for (NSUInteger index = 0; index < text.length; index += 1) {
        if ([text characterAtIndex:index] == '\n') {
            explicit += 1;
        }
    }
    NSInteger wrapped = (NSInteger)ceil(bounds.size.height / kQuickLine);
    return MIN(maxLines, MAX(1, MAX(explicit, wrapped)));
}

static CGFloat QVTextWidth(NSString *text, NSFont *font) {
    return ceil([text sizeWithAttributes:@{ NSFontAttributeName: font }].width);
}

// The height a text wraps to in a width, as the label of that width draws it.
static CGFloat QVTextHeight(NSString *text, NSFont *font, CGFloat width) {
    NSAttributedString *measured = [[NSAttributedString alloc] initWithString:text attributes:@{ NSFontAttributeName: font }];
    CGRect bounds = [measured boundingRectWithSize:CGSizeMake(MAX(width - 4.0, 40.0), 10000.0)
                                            options:NSStringDrawingUsesLineFragmentOrigin
                                            context:nil];
    return ceil(bounds.size.height);
}

// The words up to a cut never end on their punctuation: the ellipsis of the cut says the end.
static NSString *QVTrimForCut(NSString *text) {
    NSMutableCharacterSet *marks = [[NSCharacterSet whitespaceAndNewlineCharacterSet] mutableCopy];
    [marks addCharactersInString:@",;:.!?…"];
    return [text stringByTrimmingCharactersInSet:marks];
}

// The longest run of whole words of a line that fits a height with its ellipsis.
static NSString *QVCut(NSString *line, NSFont *font, CGFloat width, CGFloat room) {
    NSArray<NSString *> *words = [line componentsSeparatedByString:@" "];
    NSInteger low = 1;
    NSInteger high = (NSInteger)words.count;
    NSString *best = nil;
    while (low <= high) {
        NSInteger middle = (low + high) / 2;
        NSString *head = [[words subarrayWithRange:NSMakeRange(0, (NSUInteger)middle)] componentsJoinedByString:@" "];
        NSString *candidate = [QVTrimForCut(head) stringByAppendingString:@"…"];
        if (QVTextHeight(candidate, font, width) <= room + 0.5) {
            best = candidate;
            low = middle + 1;
        } else {
            high = middle - 1;
        }
    }
    return best ?: @"…";
}

// Keeps a text within a number of lines and marks the cut itself. A field asked to truncate
// adds its ellipsis after the last whole line it keeps, which doubles a full stop that ends it.
static NSString *QVClipped(NSString *text, NSFont *font, CGFloat width, NSInteger maxLines) {
    CGFloat room = maxLines * kQuickLine;
    NSMutableArray<NSString *> *kept = [NSMutableArray array];
    NSArray<NSString *> *lines = [text componentsSeparatedByString:@"\n"];
    for (NSUInteger index = 0; index < lines.count; index += 1) {
        NSString *line = lines[index];
        CGFloat height = QVTextHeight(line, font, width);
        BOOL fits = (height <= room + 0.5);
        BOOL last = (index + 1 == lines.count);
        if (fits && (last || (room - height >= kQuickLine - 0.5))) {
            [kept addObject:line];
            room -= height;
            continue;
        }
        [kept addObject:QVCut(line, font, width, MAX(room, kQuickLine))];
        break;
    }
    return [kept componentsJoinedByString:@"\n"];
}

static CGFloat QVChipWidth(NSString *title) {
    return QVTextWidth(title, QVFont(12.0, NSFontWeightMedium)) + 2.0 * kRowChipPadding;
}

static CGFloat QVDecisionWidth(NSString *title) {
    return QVTextWidth(title, QVFont(12.0, NSFontWeightSemibold)) + 2.0 * kRowDecisionPadding;
}

// The colour of the dot of a row. A row that waits for the owner wears Signal Yellow and is drawn
// as an open ring (QVDotIsOpen), as on the Slime: there, no word sits beside the dot, and the grey
// of the idle ones would hide the very thing the owner is needed for. The ring is a thin stroke and
// takes the mark of the theme (darkened on a light one); the filled dots keep the signal fills.
static NSColor *QVDotColor(ThinnyQuickState state) {
    if ([state isEqualToString:ThinnyQuickStateWaiting]) {
        return QVColor(ThinnyConsoleTokenMarkYellow);
    }
    if ([state isEqualToString:ThinnyQuickStateRunning] || [state isEqualToString:ThinnyQuickStatePlanning]) {
        return QVYellow();
    }
    if ([state isEqualToString:ThinnyQuickStateFailed]) {
        return QVRed();
    }
    if ([state isEqualToString:ThinnyQuickStateDone]) {
        return QVGreen();
    }
    return QVGrey();
}

static BOOL QVDotIsOpen(ThinnyQuickState state) {
    return [state isEqualToString:ThinnyQuickStateWaiting];
}

// The state word is a glyph on the row: the marks of the theme, darkened on a light ground, except
// the red one whose token already darkens with the theme.
static NSColor *QVWordColor(ThinnyQuickState state) {
    if ([state isEqualToString:ThinnyQuickStateRunning] || [state isEqualToString:ThinnyQuickStatePlanning]) {
        return QVColor(ThinnyConsoleTokenMarkYellow);
    }
    if ([state isEqualToString:ThinnyQuickStateWaiting]) {
        return QVYellowText();
    }
    if ([state isEqualToString:ThinnyQuickStateFailed]) {
        return QVRedText();
    }
    if ([state isEqualToString:ThinnyQuickStateDone]) {
        return QVColor(ThinnyConsoleTokenMarkGreen);
    }
    return QVFaint();
}

// The faint line under a title: the lead, the state word in its colour, then a time.
static NSAttributedString *QVTail(ThinnyQuickRow *row) {
    NSMutableAttributedString *text = [[NSMutableAttributedString alloc] init];
    NSDictionary *faint = @{ NSFontAttributeName: QVFont(11.0, NSFontWeightRegular), NSForegroundColorAttributeName: QVFaint() };
    NSDictionary *word = @{ NSFontAttributeName: QVFont(11.0, NSFontWeightSemibold), NSForegroundColorAttributeName: QVWordColor(row.state) };
    if (row.tailLead.length > 0) {
        [text appendAttributedString:[[NSAttributedString alloc] initWithString:row.tailLead attributes:faint]];
        [text appendAttributedString:[[NSAttributedString alloc] initWithString:@" · " attributes:faint]];
    }
    [text appendAttributedString:[[NSAttributedString alloc] initWithString:row.tailWord ?: @"" attributes:word]];
    if (row.tailRest.length > 0) {
        [text appendAttributedString:[[NSAttributedString alloc] initWithString:row.tailRest attributes:faint]];
    }
    return text;
}

static void QVAnimate(void) {
    [CATransaction begin];
    [CATransaction setAnimationDuration:kQuickMotion];
    [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithControlPoints:0.2 :0.0 :0.0 :1.0]];
}

@interface ThinnyDrawerPanel : NSPanel
@property (nonatomic, copy, nullable) void (^onEscape)(void);
@end

@implementation ThinnyDrawerPanel
- (BOOL)canBecomeKeyWindow {
    return YES;
}
- (BOOL)canBecomeMainWindow {
    return NO;
}
// Escape comes up the responder chain from the field or the button that has the focus.
- (void)cancelOperation:(id)sender {
    if (self.onEscape) {
        self.onEscape();
    }
}
@end

@interface ThinnyFlippedView : NSView
@end

@implementation ThinnyFlippedView
- (BOOL)isFlipped {
    return YES;
}
@end

// What a control of the quick view hands back with its click.
@protocol ThinnyQuickPayload <NSObject>
@property (nonatomic, copy, nullable) NSString *payloadId;
@property (nonatomic, copy, nullable) NSString *payloadAction;
@end

@interface ThinnyQuickButton (Payload) <ThinnyQuickPayload>
@end

// One row of the reading column: a dot, a title, a faint line of state, an optional excerpt, and
// what there is to click on the right.
@interface ThinnyQuickRowView : ThinnyFlippedView <ThinnyQuickPayload>
@property (nonatomic, copy, nullable) NSString *payloadId;
@property (nonatomic, copy, nullable) NSString *payloadAction;
- (instancetype)initWithRow:(ThinnyQuickRow *)row
                     target:(id)target
               rowSelector:(SEL)rowSelector
          approvalSelector:(SEL)approvalSelector;
@end

@implementation ThinnyQuickRowView {
    BOOL _hovered;
    NSTrackingArea *_hoverArea;
    __weak id _target;
    SEL _selector;
}

- (ThinnyQuickButton *)chipTitled:(NSString *)title row:(ThinnyQuickRow *)row target:(id)target selector:(SEL)selector {
    ThinnyQuickButton *chip = [ThinnyQuickButton buttonWithStyle:ThinnyQuickButtonStyleChip title:title target:target action:selector];
    chip.payloadId = row.sessionId;
    chip.payloadAction = row.action;
    return chip;
}

- (instancetype)initWithRow:(ThinnyQuickRow *)row
                     target:(id)target
               rowSelector:(SEL)rowSelector
          approvalSelector:(SEL)approvalSelector {
    self = [super initWithFrame:NSMakeRect(0, 0, kRowWidth, kRowDetailTop)];
    if (!self) {
        return self;
    }
    self.wantsLayer = YES;
    self.layer.cornerRadius = kRowRadius;
    self.payloadId = row.sessionId;
    self.payloadAction = row.action;
    _target = target;
    _selector = rowSelector;

    BOOL isRoutine = [row.kind isEqualToString:ThinnyQuickKindRoutine];
    NSString *chipTitle = row.action ? ThinnyT([row.action isEqualToString:ThinnyQuickActionReport] ? ThinnyTextQuickReport : ThinnyTextOpen) : nil;
    CGFloat chipWidth = chipTitle ? QVChipWidth(chipTitle) : 0.0;

    NSView *dot = [[NSView alloc] initWithFrame:NSMakeRect(kRowPadX, kRowPadTop + (kRowLine1Height - kRowDotSize) / 2.0, kRowDotSize, kRowDotSize)];
    dot.wantsLayer = YES;
    dot.layer.cornerRadius = kRowDotSize / 2.0;
    if (QVDotIsOpen(row.state)) {
        // The ring of 2 px is drawn inside the 8 px of the dot, which keeps the width of every row.
        dot.layer.borderWidth = 2.0;
        dot.layer.borderColor = QVDotColor(row.state).CGColor;
    } else {
        dot.layer.backgroundColor = QVDotColor(row.state).CGColor;
    }
    [self addSubview:dot];

    // Line 1: the title, and at its right the next run of a task or the chip of a conversation.
    CGFloat rightWidth = 0.0;
    if (isRoutine) {
        NSTextField *meta = QVLabel(QVTabular(QVFont(12.0, NSFontWeightSemibold)), QVFaint(), 1);
        meta.alignment = NSTextAlignmentRight;
        meta.stringValue = row.meta ?: @"";
        // The field keeps 2 px on each side of its text: the frame is 8 px wider than the words.
        CGFloat metaWidth = MIN(kRowTextWidth * 0.6, QVTextWidth(row.meta ?: @"", meta.font) + 8.0);
        meta.frame = NSMakeRect(kRowWidth - kRowPadX - metaWidth, kRowPadTop + (kRowLine1Height - kQuickLine) / 2.0, metaWidth, kQuickLine);
        [self addSubview:meta];
        rightWidth = metaWidth + kQuickPad / 2.0;
    } else if (chipTitle) {
        ThinnyQuickButton *chip = [self chipTitled:chipTitle row:row target:target selector:rowSelector];
        [chip setFrame:NSMakeRect(kRowWidth - kRowPadX - chipWidth, kRowPadTop, chipWidth, kRowChipHeight)];
        [self addSubview:chip];
        rightWidth = chipWidth + kQuickPad / 2.0;
    }

    NSTextField *title = QVLabel(QVFont(14.0, NSFontWeightSemibold), QVInk(), 1);
    title.stringValue = row.title ?: @"";
    title.frame = NSMakeRect(kRowTextX, kRowPadTop + (kRowLine1Height - kRowTitleHeight) / 2.0, kRowTextWidth - rightWidth, kRowTitleHeight);
    [self addSubview:title];

    // Line 2: the project and the agent (or the rhythm), the state word in its colour, a time.
    CGFloat tailWidth = kRowTextWidth;
    BOOL chipBesideDetail = (isRoutine && chipTitle && row.detail.length > 0);
    if (isRoutine && chipTitle && row.detail.length == 0) {
        ThinnyQuickButton *chip = [self chipTitled:chipTitle row:row target:target selector:rowSelector];
        [chip setFrame:NSMakeRect(kRowWidth - kRowPadX - chipWidth, kRowTailTop + (kQuickLine - kRowChipHeight) / 2.0, chipWidth, kRowChipHeight)];
        [self addSubview:chip];
        tailWidth -= chipWidth + kQuickPad / 2.0;
    }
    NSTextField *tail = QVLabel(QVFont(11.0, NSFontWeightRegular), QVFaint(), 1);
    tail.attributedStringValue = QVTail(row);
    tail.frame = NSMakeRect(kRowTextX, kRowTailTop, tailWidth, kQuickLine);
    [self addSubview:tail];

    // Then the tool a permission is asked for, and the excerpt or the step.
    CGFloat y = kRowDetailTop;
    if (row.detailLead.length > 0) {
        NSTextField *lead = QVLabel([NSFont monospacedSystemFontOfSize:12.0 weight:NSFontWeightSemibold], QVYellowText(), 1);
        lead.stringValue = row.detailLead;
        lead.frame = NSMakeRect(kRowTextX, y, kRowTextWidth, kQuickLine);
        [self addSubview:lead];
        y += kQuickLine + 4.0;
    }
    if (row.detail.length > 0) {
        CGFloat detailWidth = kRowTextWidth - (chipBesideDetail ? chipWidth + kQuickPad / 2.0 : 0.0);
        NSString *detailText = QVClipped(row.detail, QVBodyFont(), detailWidth, 2);
        NSInteger lines = QVLineCount(detailText, QVBodyFont(), detailWidth, 2);
        NSTextField *detail = QVLabel(QVBodyFont(), QVMuted(), 2);
        detail.stringValue = detailText;
        detail.frame = NSMakeRect(kRowTextX, y, detailWidth, lines * kQuickLine);
        [self addSubview:detail];
        if (chipBesideDetail) {
            ThinnyQuickButton *chip = [self chipTitled:chipTitle row:row target:target selector:rowSelector];
            [chip setFrame:NSMakeRect(kRowWidth - kRowPadX - chipWidth, y + (kQuickLine - kRowChipHeight) / 2.0, chipWidth, kRowChipHeight)];
            [self addSubview:chip];
        }
        y += lines * kQuickLine + 4.0;
    }
    if (row.approvalId.length > 0) {
        y += 4.0;
        CGFloat denyWidth = QVDecisionWidth(ThinnyT(ThinnyTextDeny));
        CGFloat allowWidth = QVDecisionWidth(ThinnyT(ThinnyTextAllow));
        ThinnyQuickButton *deny = [ThinnyQuickButton buttonWithStyle:ThinnyQuickButtonStyleSecondary title:ThinnyT(ThinnyTextDeny) target:target action:approvalSelector];
        deny.payloadId = row.approvalId;
        deny.payloadAction = @"deny";
        [deny setFrame:NSMakeRect(kRowWidth - kRowPadX - denyWidth, y, denyWidth, kRowDecisionHeight)];
        ThinnyQuickButton *allow = [ThinnyQuickButton buttonWithStyle:ThinnyQuickButtonStylePrimary title:ThinnyT(ThinnyTextAllow) target:target action:approvalSelector];
        allow.payloadId = row.approvalId;
        allow.payloadAction = @"allow";
        [allow setFrame:NSMakeRect(NSMinX(deny.frame) - kQuickPad / 2.0 - allowWidth, y, allowWidth, kRowDecisionHeight)];
        [self addSubview:deny];
        [self addSubview:allow];
        y += kRowDecisionHeight;
    }
    self.frame = NSMakeRect(0, 0, kRowWidth, y + kRowPadBottom);
    return self;
}

- (void)updateTrackingAreas {
    [super updateTrackingAreas];
    if (_hoverArea) {
        [self removeTrackingArea:_hoverArea];
        _hoverArea = nil;
    }
    if (!self.payloadAction) {
        return;
    }
    _hoverArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                               options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInKeyWindow | NSTrackingInVisibleRect)
                                                 owner:self
                                              userInfo:nil];
    [self addTrackingArea:_hoverArea];
}

- (void)mouseEntered:(NSEvent *)event {
    _hovered = YES;
    [self paintHover];
}

- (void)mouseExited:(NSEvent *)event {
    _hovered = NO;
    [self paintHover];
}

- (void)paintHover {
    QVAnimate();
    self.layer.backgroundColor = (_hovered && self.payloadAction) ? QVColor(ThinnyConsoleTokenStripHover).CGColor : nil;
    [CATransaction commit];
}

// The whole row answers like its chip: a wider target for the same action.
- (void)mouseUp:(NSEvent *)event {
    if (!self.payloadAction) {
        return;
    }
    NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
    id target = _target;
    if (NSPointInRect(point, self.bounds) && target) {
        [NSApp sendAction:_selector to:target from:self];
    }
}

- (void)resetCursorRects {
    if (self.payloadAction) {
        [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
    }
}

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
@property (nonatomic, copy) NSString *assistantText;
@property (nonatomic, assign) BOOL assistantTextIsLive;
// YES until the first transcript or reply: the greeting is not shown in the quick view.
@property (nonatomic, assign) BOOL assistantTextIsGreeting;

// The quick view, built on first open.
@property (nonatomic, strong) ThinnyFlippedView *quickRoot;
@property (nonatomic, strong) NSTextField *nameLabel;
@property (nonatomic, strong) NSTextField *statusLine;
@property (nonatomic, strong) NSTextField *assistantLine;
@property (nonatomic, strong) NSView *headerDivider;
@property (nonatomic, strong) ThinnyQuickButton *langChip;
@property (nonatomic, strong) ThinnyQuickButton *dashboardChip;
@property (nonatomic, strong) ThinnyQuickButton *closeChip;
@property (nonatomic, strong) NSScrollView *listScrollView;
@property (nonatomic, strong) ThinnyFlippedView *listDocument;
@property (nonatomic, assign) CGFloat listContentHeight;
@property (nonatomic, strong) NSView *footBand;
@property (nonatomic, strong) NSView *composerShell;
@property (nonatomic, strong) ThinnyQuickButton *voiceButton;
@property (nonatomic, strong) NSTextField *promptField;
@property (nonatomic, strong) ThinnyQuickButton *sendButton;
// The relative times of the rows are said again every minute while the view is open.
@property (nonatomic, strong, nullable) NSTimer *refreshTimer;
@property (nonatomic, assign) BOOL needsLayout;
// Whether the composer field holds the focus: its shell border reads stronger then.
@property (nonatomic, assign) BOOL composerFocused;
@end

@implementation SlimePanelController

- (instancetype)init {
    self = [super init];
    if (self) {
        _currentState = [ThinnySlimeState defaultState];
        _currentSettings = [ThinnySettingsState defaultSettings];
        _currentVoiceState = @"idle";
        _assistantText = @"";
        _assistantTextIsGreeting = YES;
        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(onConsolePaletteChanged:)
                                                     name:ThinnyConsolePaletteDidChangeNotification
                                                   object:nil];
        [self buildSlimePanel];
        // The quick view is built lazily on first open: it is closed most of the time and its
        // panel, controls and rows would otherwise sit in memory for nothing.
    }
    return self;
}

- (void)dealloc {
    [_refreshTimer invalidate];
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)ensureDrawerBuilt {
    if (self.drawerPanel) {
        return;
    }
    [self buildDrawerPanel];
    [self layoutQuickView];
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

#pragma mark - Build the Quick View

- (NSView *)hairlineWithColor:(NSColor *)color {
    NSView *line = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, kQuickViewWidth, 1.0)];
    line.wantsLayer = YES;
    line.layer.backgroundColor = color.CGColor;
    return line;
}

- (ThinnyQuickButton *)chipWithTitle:(NSString *)title action:(SEL)action {
    ThinnyQuickButton *chip = [ThinnyQuickButton buttonWithStyle:ThinnyQuickButtonStyleChip title:title target:self action:action];
    chip.cornerRadius = 6.0;
    return chip;
}

- (void)buildDrawerPanel {
    NSRect frame = NSMakeRect(0, 0, kQuickViewWidth, 320.0);
    ThinnyDrawerPanel *panel = [[ThinnyDrawerPanel alloc] initWithContentRect:frame
                                                                    styleMask:(NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel)
                                                                      backing:NSBackingStoreBuffered
                                                                        defer:NO];
    panel.level = NSStatusWindowLevel;
    panel.collectionBehavior = (NSWindowCollectionBehaviorCanJoinAllSpaces |
                                NSWindowCollectionBehaviorFullScreenAuxiliary);
    // The 12 px corners are those of the view: nothing is drawn behind them.
    panel.opaque = NO;
    panel.backgroundColor = [NSColor clearColor];
    panel.hasShadow = YES;
    panel.hidesOnDeactivate = NO;
    panel.animationBehavior = NSWindowAnimationBehaviorNone;
    panel.appearance = QVPanelAppearance();
    __weak SlimePanelController *weakSelf = self;
    panel.onEscape = ^{
        [weakSelf closeDrawer];
    };

    ThinnyFlippedView *root = [[ThinnyFlippedView alloc] initWithFrame:frame];
    root.wantsLayer = YES;
    root.layer.backgroundColor = QVColor(ThinnyConsoleTokenSurface).CGColor;
    root.layer.borderColor = QVColor(ThinnyConsoleTokenLineStrong).CGColor;
    root.layer.borderWidth = 1.0;
    root.layer.cornerRadius = 12.0;
    root.layer.masksToBounds = YES;
    panel.contentView = root;
    self.quickRoot = root;

    // 1. The identity: the name over one line that counts what is at work.
    self.nameLabel = QVLabel(QVFont(13.0, NSFontWeightSemibold), QVInk(), 1);
    self.statusLine = QVLabel(QVTabular(QVFont(11.0, NSFontWeightRegular)), QVFaint(), 1);
    self.assistantLine = QVLabel(QVBodyFont(), QVMuted(), 2);
    self.headerDivider = [self hairlineWithColor:QVColor(ThinnyConsoleTokenLine)];
    self.langChip = [self chipWithTitle:@"FR" action:@selector(onToggleLanguageClicked:)];
    self.dashboardChip = [self chipWithTitle:ThinnyT(ThinnyTextDashboard) action:@selector(onDashboardClicked:)];
    self.closeChip = [self chipWithTitle:ThinnyT(ThinnyTextClose) action:@selector(onCloseDrawerClicked:)];
    for (NSView *view in @[self.nameLabel, self.statusLine, self.assistantLine, self.headerDivider, self.langChip, self.dashboardChip, self.closeChip]) {
        [root addSubview:view];
    }

    // 2. The reading column: conversations at work, then the automatic tasks.
    NSScrollView *scroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, kQuickViewWidth, 100.0)];
    scroll.hasVerticalScroller = YES;
    scroll.autohidesScrollers = YES;
    scroll.drawsBackground = NO;
    scroll.borderType = NSNoBorder;
    scroll.scrollerStyle = NSScrollerStyleOverlay;
    ThinnyFlippedView *document = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(0, 0, kQuickViewWidth, 100.0)];
    scroll.documentView = document;
    self.listScrollView = scroll;
    self.listDocument = document;
    [root addSubview:scroll];

    // 3. The composer of the assistant, docked at the foot on the ground tone.
    self.footBand = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(0, 0, kQuickViewWidth, kQuickFootHeight)];
    self.footBand.wantsLayer = YES;
    self.footBand.layer.backgroundColor = QVColor(ThinnyConsoleTokenGround).CGColor;
    [root addSubview:self.footBand];

    self.composerShell = [[ThinnyFlippedView alloc] initWithFrame:NSMakeRect(kQuickPad, kQuickPad, kQuickViewWidth - 2.0 * kQuickPad, 56.0)];
    self.composerShell.wantsLayer = YES;
    self.composerShell.layer.backgroundColor = QVColor(ThinnyConsoleTokenSurface).CGColor;
    self.composerShell.layer.borderColor = QVColor(ThinnyConsoleTokenLineStrong).CGColor;
    self.composerShell.layer.borderWidth = 1.0;
    self.composerShell.layer.cornerRadius = 16.0;
    self.composerShell.layer.shadowColor = [NSColor blackColor].CGColor;
    self.composerShell.layer.shadowOpacity = 0.3;
    self.composerShell.layer.shadowRadius = 6.0;
    self.composerShell.layer.shadowOffset = CGSizeMake(0.0, -4.0);
    [self.footBand addSubview:self.composerShell];

    self.voiceButton = [ThinnyQuickButton buttonWithStyle:ThinnyQuickButtonStyleVoice title:ThinnyT(ThinnyTextSpeak) target:self action:@selector(onToggleVoiceClicked:)];
    self.voiceButton.cornerRadius = 18.0;
    self.voiceButton.imagePosition = NSImageLeading;
    self.voiceButton.imageScaling = NSImageScaleProportionallyDown;

    NSTextField *promptInput = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 100.0, 40.0)];
    promptInput.font = QVFont(13.0, NSFontWeightRegular);
    promptInput.textColor = QVInk();
    promptInput.backgroundColor = [NSColor clearColor];
    promptInput.drawsBackground = NO;
    promptInput.bezeled = NO;
    promptInput.bordered = NO;
    promptInput.focusRingType = NSFocusRingTypeNone;
    promptInput.lineBreakMode = NSLineBreakByTruncatingTail;
    promptInput.usesSingleLineMode = YES;
    promptInput.delegate = self;
    promptInput.target = self;
    promptInput.action = @selector(onSubmitPromptAction:);
    self.promptField = promptInput;

    self.sendButton = [ThinnyQuickButton buttonWithStyle:ThinnyQuickButtonStylePrimary title:ThinnyT(ThinnyTextSend) target:self action:@selector(onSubmitPromptAction:)];
    self.sendButton.cornerRadius = 12.0;

    for (NSView *view in @[self.voiceButton, self.promptField, self.sendButton]) {
        [self.composerShell addSubview:view];
    }

    self.drawerPanel = panel;
}

// The words that never depend on the state: they follow the language only.
- (void)refreshStaticTitles {
    self.langChip.title = ThinnyInterfaceLanguage().uppercaseString;
    self.dashboardChip.title = ThinnyT(ThinnyTextDashboard);
    self.dashboardChip.toolTip = ThinnyT(ThinnyTextOpenWindow);
    self.closeChip.title = ThinnyT(ThinnyTextClose);
    self.closeChip.toolTip = ThinnyT(ThinnyTextQuickCloseHint);
    self.sendButton.title = ThinnyT(ThinnyTextSend);
    for (ThinnyQuickButton *chip in @[self.langChip, self.dashboardChip, self.closeChip, self.sendButton]) {
        [chip refreshAppearance];
    }
    NSFont *font = QVFont(13.0, NSFontWeightRegular);
    self.promptField.placeholderAttributedString = [[NSAttributedString alloc] initWithString:ThinnyT(ThinnyTextAskAssistant)
                                                                                      attributes:@{
                                                                                          NSFontAttributeName: font,
                                                                                          NSForegroundColorAttributeName: QVFaint(),
                                                                                      }];
}

- (NSString *)quickAssistantLine {
    if (self.assistantTextIsGreeting || self.assistantText.length == 0) {
        return nil;
    }
    NSString *text = ThinnyQuickPlain(self.assistantText);
    if (text.length == 0) {
        return nil;
    }
    // What the dictation hears is quoted, so it never reads as a reply.
    return self.assistantTextIsLive ? ThinnyTF(ThinnyTextQuickHeard, text) : text;
}

- (void)layoutQuickView {
    if (!self.drawerPanel) {
        return;
    }
    CGFloat width = kQuickViewWidth;
    [self refreshStaticTitles];

    // The header follows its content: the assistant line comes and goes.
    self.nameLabel.stringValue = self.currentSettings.assistantName.length > 0 ? self.currentSettings.assistantName : @"Thinny";
    self.statusLine.stringValue = ThinnyQuickStatusLine(self.currentState, self.currentVoiceState, [NSDate date]);
    CGFloat headerWidth = width - 2.0 * kQuickPad;
    NSString *line = [self quickAssistantLine];
    if (line) {
        line = QVClipped(line, QVBodyFont(), headerWidth, 2);
    }
    self.assistantLine.stringValue = line ?: @"";
    self.assistantLine.hidden = (line == nil);
    NSInteger lineCount = line ? QVLineCount(line, QVBodyFont(), headerWidth, 2) : 0;
    self.assistantLine.frame = NSMakeRect(kQuickPad, kQuickAssistantTop, headerWidth, lineCount * kQuickLine);
    CGFloat headerHeight = kQuickAssistantTop + (lineCount > 0 ? lineCount * kQuickLine + kQuickHeaderGap : 0.0);

    // The chips sit in the band of the name, on the scale; the name stays clear of them by 8.
    CGFloat right = width - kQuickPad;
    for (ThinnyQuickButton *chip in @[self.closeChip, self.dashboardChip, self.langChip]) {
        CGFloat chipWidth = [chip fittingWidthWithPadding:kRowChipPadding];
        [chip setFrame:NSMakeRect(right - chipWidth, kQuickPad, chipWidth, kQuickIdentityBand)];
        right -= chipWidth + 4.0;
    }
    self.nameLabel.frame = NSMakeRect(kQuickPad, kQuickPad + (kQuickIdentityBand - kQuickLine) / 2.0, right - 8.0 - kQuickPad, kQuickLine);
    self.statusLine.frame = NSMakeRect(kQuickPad, kQuickStatusTop, headerWidth, kQuickStatusLine);
    self.headerDivider.frame = NSMakeRect(0, headerHeight - 1.0, width, 1.0);

    // The column takes what it needs, up to the height of the screen less its margins.
    NSClipView *clip = self.listScrollView.contentView;
    CGFloat keptOffset = clip.bounds.size.height > 0.0 ? clip.bounds.origin.y : 0.0;
    [self rebuildList];
    NSScreen *screen = self.slimePanel.screen ?: [NSScreen mainScreen] ?: [[NSScreen screens] firstObject];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
    CGFloat maxHeight = MIN(kQuickViewMaxHeight, visible.size.height - 32.0);
    CGFloat listHeight = MAX(kQuickViewMinListHeight, MIN(self.listContentHeight, maxHeight - headerHeight - kQuickFootHeight));
    CGFloat totalHeight = headerHeight + listHeight + kQuickFootHeight;

    self.listScrollView.frame = NSMakeRect(0, headerHeight, width, listHeight);
    self.listDocument.frame = NSMakeRect(0, 0, width, MAX(self.listContentHeight, listHeight));
    // A row that changed under the reader does not send him back to the top.
    [clip scrollToPoint:NSMakePoint(0.0, MAX(0.0, MIN(keptOffset, self.listContentHeight - listHeight)))];
    [self.listScrollView reflectScrolledClipView:clip];

    self.footBand.frame = NSMakeRect(0, headerHeight + listHeight, width, kQuickFootHeight);
    [self layoutComposer];
    self.quickRoot.frame = NSMakeRect(0, 0, width, totalHeight);
    [self applyPanelHeight:totalHeight];
    self.needsLayout = NO;
}

- (void)addHeading:(NSString *)title count:(NSInteger)count atY:(CGFloat *)y {
    NSTextField *label = QVLabel(QVFont(12.0, NSFontWeightSemibold), QVFaint(), 1);
    label.stringValue = title;
    NSTextField *number = QVLabel(QVTabular(QVFont(12.0, NSFontWeightRegular)), QVFaint(), 1);
    number.alignment = NSTextAlignmentRight;
    number.stringValue = count > 0 ? [@((long)count) stringValue] : @"";
    CGFloat numberWidth = QVTextWidth(number.stringValue, number.font) + 4.0;
    label.frame = NSMakeRect(kQuickPad, *y, kQuickViewWidth - 2.0 * kQuickPad - numberWidth - 8.0, kQuickLine);
    number.frame = NSMakeRect(kQuickViewWidth - kQuickPad - numberWidth, *y, numberWidth, kQuickLine);
    [self.listDocument addSubview:label];
    [self.listDocument addSubview:number];
    *y += kQuickLine + 4.0;
}

- (void)addRow:(ThinnyQuickRow *)model atY:(CGFloat *)y {
    ThinnyQuickRowView *row = [[ThinnyQuickRowView alloc] initWithRow:model
                                                                 target:self
                                                           rowSelector:@selector(onRowActionClicked:)
                                                        approvalSelector:@selector(onApprovalActionClicked:)];
    row.frame = NSMakeRect(kQuickPad / 2.0, *y, kRowWidth, row.frame.size.height);
    [self.listDocument addSubview:row];
    *y += row.frame.size.height;
}

// Draws the column again from the state: at most a score of rows, each a handful of views.
- (void)rebuildList {
    for (NSView *view in self.listDocument.subviews) {
        [view removeFromSuperview];
    }
    NSMutableArray<ThinnyQuickRow *> *conversations = [NSMutableArray array];
    NSMutableArray<ThinnyQuickRow *> *routines = [NSMutableArray array];
    for (ThinnyQuickRow *model in ThinnyQuickRows(self.currentState, [NSDate date])) {
        if ([model.kind isEqualToString:ThinnyQuickKindRoutine]) {
            [routines addObject:model];
        } else {
            [conversations addObject:model];
        }
    }

    CGFloat y = 8.0;
    if (conversations.count > 0) {
        [self addHeading:ThinnyT(ThinnyTextQuickConversations) count:conversations.count atY:&y];
        for (ThinnyQuickRow *model in conversations) {
            [self addRow:model atY:&y];
        }
        y += 8.0;
    }
    [self addHeading:ThinnyT(ThinnyTextQuickRoutines) count:routines.count atY:&y];
    if (routines.count == 0) {
        NSTextField *empty = QVLabel(QVBodyFont(), QVMuted(), 3);
        CGFloat textWidth = kQuickViewWidth - 2.0 * kQuickPad;
        empty.stringValue = QVClipped(ThinnyT(ThinnyTextQuickNoRoutines), QVBodyFont(), textWidth, 3);
        empty.frame = NSMakeRect(kQuickPad, y, textWidth, QVLineCount(empty.stringValue, QVBodyFont(), textWidth, 3) * kQuickLine);
        [self.listDocument addSubview:empty];
        y += empty.frame.size.height;
    } else {
        for (ThinnyQuickRow *model in routines) {
            [self addRow:model atY:&y];
        }
    }
    self.listContentHeight = y + 2.0 * kQuickPad;
}

- (void)layoutComposer {
    self.composerShell.frame = NSMakeRect(kQuickPad, kQuickPad, kQuickViewWidth - 2.0 * kQuickPad, 56.0);
    [self updateVoiceButton];
    CGFloat voiceWidth = [self.voiceButton fittingWidthWithPadding:12.0];
    self.voiceButton.frame = NSMakeRect(kQuickPad, 10.0, voiceWidth, 36.0);
    CGFloat sendWidth = [self.sendButton fittingWidthWithPadding:kQuickPad];
    self.sendButton.frame = NSMakeRect(kQuickViewWidth - 2.0 * kQuickPad - 4.0 - sendWidth, 8.0, sendWidth, 40.0);
    CGFloat fieldX = kQuickPad + voiceWidth + 8.0;
    self.promptField.frame = NSMakeRect(fieldX, 8.0, kQuickViewWidth - 2.0 * kQuickPad - fieldX - 8.0 - sendWidth - 4.0, 40.0);
}

- (void)updateVoiceButton {
    BOOL listening = [self.currentVoiceState isEqualToString:@"listening"];
    BOOL speaking = [self.currentVoiceState isEqualToString:@"speaking"];
    self.voiceButton.style = listening ? ThinnyQuickButtonStyleDanger
                                       : (speaking ? ThinnyQuickButtonStyleSecondary : ThinnyQuickButtonStyleVoice);
    NSImage *glyph = [NSImage imageWithSystemSymbolName:((listening || speaking) ? @"stop.fill" : @"mic.fill") accessibilityDescription:nil];
    self.voiceButton.image = [glyph imageWithSymbolConfiguration:[NSImageSymbolConfiguration configurationWithPointSize:12.0 weight:NSFontWeightSemibold]];
    self.voiceButton.title = ThinnyT(listening ? ThinnyTextStop : (speaking ? ThinnyTextInterrupt : ThinnyTextSpeak));
    [self.voiceButton refreshAppearance];
}

- (void)applyPanelHeight:(CGFloat)height {
    if (ABS(self.drawerPanel.frame.size.height - height) < 0.5) {
        return;
    }
    if (!self.isDrawerOpen) {
        [self.drawerPanel setContentSize:NSMakeSize(kQuickViewWidth, height)];
        return;
    }
    // Above the Slime its lower edge stays on the Slime: the view grows or shrinks upward.
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *context) {
        context.duration = kQuickMotion;
        [self.drawerPanel setFrame:[self quickViewFrameWithHeight:height] display:YES animate:YES];
    }];
}

- (NSRect)quickViewFrameWithHeight:(CGFloat)height {
    NSRect slimeFrame = self.slimePanel.frame;
    NSScreen *screen = self.slimePanel.screen ?: [NSScreen mainScreen] ?: [[NSScreen screens] firstObject];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
    CGFloat width = kQuickViewWidth;
    CGFloat margin = 8.0;

    // Above the Slime, aligned to its right edge, inside the visible frame.
    CGFloat x = MAX(visible.origin.x + margin, MIN(NSMaxX(slimeFrame) - width, NSMaxX(visible) - width - margin));
    CGFloat y = NSMaxY(slimeFrame) + margin;
    if (y + height > NSMaxY(visible) - margin) {
        // Not enough room above: beside the Slime, else under it.
        CGFloat besideX = (NSMinX(slimeFrame) - width - margin >= visible.origin.x + margin)
            ? NSMinX(slimeFrame) - width - margin
            : NSMaxX(slimeFrame) + margin;
        CGFloat besideY = MAX(visible.origin.y + margin, MIN(NSMinY(slimeFrame), NSMaxY(visible) - height - margin));
        if (besideX + width <= NSMaxX(visible) - margin) {
            x = besideX;
            y = besideY;
        } else {
            y = MAX(visible.origin.y + margin, NSMinY(slimeFrame) - height - margin);
        }
    }
    return NSMakeRect(x, y, width, height);
}

- (void)setComposerFocused:(BOOL)focused {
    _composerFocused = focused;
    QVAnimate();
    self.composerShell.layer.borderColor = (focused ? QVFaint() : QVColor(ThinnyConsoleTokenLineStrong)).CGColor;
    [CATransaction commit];
    if (focused) {
        // The caret of the fields of the console is yellow: the mark, darkened on a light theme.
        ((NSTextView *)self.promptField.currentEditor).insertionPointColor = QVColor(ThinnyConsoleTokenMarkYellow);
    }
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
    hud.backgroundColor = QVColor(ThinnyConsoleTokenSurface);
    hud.hasShadow = NO;
    hud.hidesOnDeactivate = NO;
    hud.ignoresMouseEvents = YES;
    hud.appearance = QVPanelAppearance();

    NSView *root = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 220, 32)];
    root.wantsLayer = YES;
    root.layer.backgroundColor = QVColor(ThinnyConsoleTokenSurface).CGColor;
    root.layer.borderColor = QVColor(ThinnyConsoleTokenLineStrong).CGColor;
    root.layer.borderWidth = 1.0;
    root.layer.cornerRadius = 8.0;
    root.layer.masksToBounds = YES;
    hud.contentView = root;

    NSView *dot = [[NSView alloc] initWithFrame:NSMakeRect(10, 12, 8, 8)];
    dot.wantsLayer = YES;
    dot.layer.cornerRadius = 4.0;
    dot.layer.backgroundColor = QVGreen().CGColor;
    [root addSubview:dot];

    NSTextField *lbl = [NSTextField labelWithString:@""];
    lbl.frame = NSMakeRect(24, 8, 186, 16);
    lbl.font = QVFont(12.0, NSFontWeightMedium);
    lbl.textColor = QVInk();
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
    self.statusHudLabel.frame = NSMakeRect(24, 8, hudWidth - 34, 16);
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

    NSColor *dotColor = QVGreen();
    if ([mood isEqualToString:@"error"] || [lower containsString:@"erreur"] || [lower containsString:@"error"]) {
        dotColor = QVRed();
    } else if ([mood isEqualToString:@"needs_approval"]) {
        dotColor = QVYellow();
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
    [self.drawerPanel setFrame:[self quickViewFrameWithHeight:self.drawerPanel.frame.size.height] display:YES];
}

#pragma mark - Console Palette

// The console changed its theme under panels that may be built: the static chrome of the drawer is
// repainted here, the rows are rebuilt by the next layout (their labels take the palette at build
// time), and the HUD follows its own restyle. Closed, the drawer is repainted before it is shown.
- (void)onConsolePaletteChanged:(NSNotification *)notification {
    [self restyleDrawerPanel];
    [self restyleStatusHud];
    [self requestLayout];
    [self refreshStatusHud];
}

- (void)restyleDrawerPanel {
    if (!self.drawerPanel) {
        return;
    }
    self.drawerPanel.appearance = QVPanelAppearance();
    self.quickRoot.layer.backgroundColor = QVColor(ThinnyConsoleTokenSurface).CGColor;
    self.quickRoot.layer.borderColor = QVColor(ThinnyConsoleTokenLineStrong).CGColor;
    self.headerDivider.layer.backgroundColor = QVColor(ThinnyConsoleTokenLine).CGColor;
    self.footBand.layer.backgroundColor = QVColor(ThinnyConsoleTokenGround).CGColor;
    self.composerShell.layer.backgroundColor = QVColor(ThinnyConsoleTokenSurface).CGColor;
    self.composerShell.layer.borderColor =
        (_composerFocused ? QVFaint() : QVColor(ThinnyConsoleTokenLineStrong)).CGColor;
    self.nameLabel.textColor = QVInk();
    self.statusLine.textColor = QVFaint();
    self.assistantLine.textColor = QVMuted();
    self.promptField.textColor = QVInk();
    if (_composerFocused && self.promptField.currentEditor) {
        ((NSTextView *)self.promptField.currentEditor).insertionPointColor = QVColor(ThinnyConsoleTokenMarkYellow);
    }
    // The chips read the palette in their own style, and the placeholder keeps its faint ink.
    [self refreshStaticTitles];
}

- (void)restyleStatusHud {
    if (!self.statusHudPanel) {
        return;
    }
    self.statusHudPanel.appearance = QVPanelAppearance();
    self.statusHudPanel.backgroundColor = QVColor(ThinnyConsoleTokenSurface);
    self.statusHudPanel.contentView.layer.backgroundColor = QVColor(ThinnyConsoleTokenSurface).CGColor;
    self.statusHudPanel.contentView.layer.borderColor = QVColor(ThinnyConsoleTokenLineStrong).CGColor;
    self.statusHudLabel.textColor = QVInk();
}

- (void)openDrawer {
    [self ensureDrawerBuilt];
    if (self.needsLayout) {
        [self layoutQuickView];
    }
    [self.statusHudPanel orderOut:nil];
    // The quick view stands where a phrase would: the chibi holds its tongue while it is open.
    [self.slimeView hush];
    [self repositionDrawerRelativeToSlime];
    [self.drawerPanel makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [self startRefreshTimer];
}

- (void)closeDrawer {
    // Safe when the drawer was never built (nil receiver)
    [self.refreshTimer invalidate];
    self.refreshTimer = nil;
    [self.drawerPanel makeFirstResponder:nil];
    [self.drawerPanel orderOut:nil];
    [self refreshStatusHud];
}

- (void)toggleDrawer {
    if (self.isDrawerOpen) {
        [self closeDrawer];
        return;
    }
    [self openDrawer];
    // He clicked the Slime to talk to the assistant: the field takes his words at once.
    [self.drawerPanel makeFirstResponder:self.promptField];
}

- (void)startRefreshTimer {
    [self.refreshTimer invalidate];
    self.refreshTimer = [NSTimer timerWithTimeInterval:60.0
                                                target:self
                                              selector:@selector(onRefreshTimer)
                                              userInfo:nil
                                               repeats:YES];
    self.refreshTimer.tolerance = 8.0;
    // On the common modes, so a finger kept on the field or a scroller does not hold it back.
    [[NSRunLoop mainRunLoop] addTimer:self.refreshTimer forMode:NSRunLoopCommonModes];
}

- (void)onRefreshTimer {
    if (self.isDrawerOpen) {
        [self layoutQuickView];
    }
}

#pragma mark - State Updates

// Every update keeps the state in sync (the Slime depends on it) and draws the quick view again
// when it is open; closed, it only remembers that a draw is owed.

- (void)updateSlimeState:(ThinnySlimeState *)state {
    self.currentState = state ?: [ThinnySlimeState defaultState];
    self.slimeView.slimeState = self.currentState;
    [self requestLayout];
    [self refreshStatusHud];
}

- (void)updateSettings:(ThinnySettingsState *)settings {
    self.currentSettings = settings ?: [ThinnySettingsState defaultSettings];
    // The chibi shown follows the setting; an unknown one is the Slime.
    self.slimeView.chibi = ThinnyChibiIdentifier(settings.avatar);
    [self requestLayout];
}

- (void)updateVoiceState:(NSString *)voiceState {
    self.currentVoiceState = voiceState ?: @"idle";
    if ([self.currentVoiceState isEqualToString:@"idle"]) {
        self.slimeView.moodOverride = nil;
    } else {
        self.slimeView.moodOverride = self.currentVoiceState;
    }
    [self requestLayout];
}

- (void)updateAudioLevel:(float)level {
    self.slimeView.audioLevel = level;
}

- (void)updateAssistantDisplayText:(NSString *)text isLiveTranscript:(BOOL)isLive {
    self.assistantText = text ?: @"";
    self.assistantTextIsLive = isLive;
    self.assistantTextIsGreeting = NO;
    [self requestLayout];
}

- (void)refreshLocalizedStrings {
    [self.slimeView refreshLocalization];
    [self requestLayout];
}

- (void)requestLayout {
    self.needsLayout = YES;
    if (self.drawerPanel && self.isDrawerOpen) {
        [self layoutQuickView];
    }
}

#pragma mark - Button & TextField Actions

- (void)onToggleLanguageClicked:(id)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanelDidRequestToggleLanguage:)]) {
        [self.delegate slimePanelDidRequestToggleLanguage:self];
    }
}

- (void)onDashboardClicked:(id)sender {
    // The window takes over: the quick view gives it the floor.
    [self closeDrawer];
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
    if ([self.delegate respondsToSelector:@selector(slimePanel:didSubmitAssistantPrompt:)]) {
        [self.delegate slimePanel:self didSubmitAssistantPrompt:text];
    }
}

// A row, its chip, or the chip of a mission: the session or its report opens in the window.
- (void)onRowActionClicked:(id<ThinnyQuickPayload>)sender {
    if (sender.payloadAction.length == 0) {
        return;
    }
    [self closeDrawer];
    NSString *sessionId = sender.payloadId.length > 0 ? sender.payloadId : nil;
    if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestOpenDashboardWithSessionId:)]) {
        [self.delegate slimePanel:self didRequestOpenDashboardWithSessionId:sessionId];
    }
}

- (void)onApprovalActionClicked:(id<ThinnyQuickPayload>)sender {
    if (sender.payloadId.length == 0 || sender.payloadAction.length == 0) {
        return;
    }
    if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestResolveApproval:decision:)]) {
        [self.delegate slimePanel:self didRequestResolveApproval:sender.payloadId decision:sender.payloadAction];
    }
}

#pragma mark - Context Menu Actions

- (void)onContextTalkToAssistant:(id)sender {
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

- (void)onContextChooseChibi:(NSMenuItem *)sender {
    if ([self.delegate respondsToSelector:@selector(slimePanel:didRequestAvatar:)]) {
        [self.delegate slimePanel:self didRequestAvatar:sender.representedObject];
    }
}

- (void)onContextPlayClip:(NSMenuItem *)sender {
    [self playClip:sender.representedObject];
}

- (void)playClip:(NSString *)clip {
    [self.slimeView playClip:clip];
}

#pragma mark - NSTextFieldDelegate

- (void)controlTextDidBeginEditing:(NSNotification *)notification {
    [self setComposerFocused:YES];
}

- (void)controlTextDidEndEditing:(NSNotification *)notification {
    [self setComposerFocused:NO];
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

// A phrase of the chibi stands over the line of its status, never on it.
- (NSRect)slimeCanvasViewSpaceTaken:(SlimeCanvasView *)view {
    return self.statusHudPanel.isVisible ? self.statusHudPanel.frame : NSZeroRect;
}

// Its quick view open under the hand of the owner, the chibi keeps quiet.
- (BOOL)slimeCanvasViewCanSpeak:(SlimeCanvasView *)view {
    return !self.isDrawerOpen;
}

- (NSMenu *)slimeCanvasViewContextMenu:(SlimeCanvasView *)view {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"ThinnyTT"];

    NSMenuItem *talkItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextTalkToAssistant)
                                                      action:@selector(onContextTalkToAssistant:)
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

    // The chibi and its clips: a line a chibi (its figure, or its mark), a line a clip of the chibi shown.
    NSMenuItem *chibiItem = [[NSMenuItem alloc] initWithTitle:ThinnyChibiWord() action:nil keyEquivalent:@""];
    chibiItem.submenu = ThinnyChibiChooseMenu(self.slimeView.chibi, self, @selector(onContextChooseChibi:));
    [menu addItem:chibiItem];

    NSMenuItem *animationItem = [[NSMenuItem alloc] initWithTitle:ThinnyChibiAnimationWord() action:nil keyEquivalent:@""];
    animationItem.submenu = ThinnyChibiClipMenu(self.slimeView.chibi, self, @selector(onContextPlayClip:));
    [menu addItem:animationItem];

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
