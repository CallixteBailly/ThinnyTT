#import <Cocoa/Cocoa.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, ThinnyQuickButtonStyle) {
    /// Yellow, with the dark ink of the console on it: the action to take (Autoriser, Envoyer).
    ThinnyQuickButtonStylePrimary,
    /// A strip of the surface with the ivory ink: the other action (Refuser).
    ThinnyQuickButtonStyleSecondary,
    /// The red notice of the console: Arrêter while the dictation runs.
    ThinnyQuickButtonStyleDanger,
    /// A small quiet chip on the surface (Ouvrir, Rapport, Fermer).
    ThinnyQuickButtonStyleChip,
    /// The pill of Parler: transparent at rest, its glyph in yellow.
    ThinnyQuickButtonStyleVoice,
};

/// A flat, opaque button of the quick view. The hover changes its colour only, in 150 ms:
/// nothing lifts, nothing grows, no shadow follows the pointer. The keyboard focus is a 2 px
/// yellow ring outside the button.
@interface ThinnyQuickButton : NSButton

@property (nonatomic, assign) ThinnyQuickButtonStyle style;
@property (nonatomic, assign) CGFloat cornerRadius;
/// An identifier and an action word handed back to the target with the click.
@property (nonatomic, copy, nullable) NSString *payloadId;
@property (nonatomic, copy, nullable) NSString *payloadAction;

+ (instancetype)buttonWithStyle:(ThinnyQuickButtonStyle)style
                          title:(NSString *)title
                         target:(nullable id)target
                         action:(nullable SEL)action;
/// Draws again after the title, the glyph or the enabled state changed.
- (void)refreshAppearance;
/// The width that fits the title and the glyph, with the padding on each side.
- (CGFloat)fittingWidthWithPadding:(CGFloat)padding;

@end

NS_ASSUME_NONNULL_END
