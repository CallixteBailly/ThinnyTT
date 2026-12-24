#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

// The ink of the guide mode (D11, D12, D14). The geometry functions hold to Foundation and
// CoreGraphics only, no window, so a probe renders them into a bitmap. Every coordinate is a
// point of the screen, top-left origin, global (the space of the AX values the helper reads).

/// The frame of a shape clipped to its display; CGRectNull when the shape is entirely outside.
CGRect ThinnyInkFrame(NSDictionary *shape, CGRect display);

/// The points of an arrow: the tip and the tail, the tail placed by default below and left of the
/// tip when none is given (below and right when the left would leave the display, above and left
/// then, and the centre of the display at last). Either out point may be omitted.
BOOL ThinnyInkArrow(NSDictionary *shape, CGRect display, CGPoint * _Nullable tip,
                    CGPoint * _Nullable tail);

/// Renders the shapes into a bitmap (points, a scale of 2), for the probe and the sheet; NULL
/// when there is nothing to render onto.
CGImageRef _Nullable ThinnyInkRender(NSArray<NSDictionary *> *shapes, CGRect canvas,
                                     CGColorRef accent) CF_RETURNS_RETAINED;

// The panels of ink: one transparent NSPanel per display, kept from one burst to the next. The
// panel does not activate, ignores the mouse, shares nothing with the captures of the screen,
// sits one step under the Slime, joins every Space and every full-screen application, orders
// itself out while it holds no mark and orders front again when a mark arrives.
@interface ThinnyInkOverlay : NSObject

- (instancetype)initWithAccent:(NSColor *)accent;

/// One event of the daemon: { shapes: [...], ttlMs, clearAll }. With clearAll every mark is
/// erased first; ttlMs 0 with no shape and clearAll true is the order to clear. A null or a
/// container in a number of a shape is skipped, never fatal.
- (void)apply:(NSDictionary *)event;

/// Erases every mark and retires the panels.
- (void)clear;

/// The identifiers of the displays whose panel currently holds ink (the tests).
- (NSArray<NSNumber *> *)visiblePanels;

/// { frame: NSValue(NSRect), sublayers: NSNumber } for the panel of a display, or nil when the
/// display holds no panel with ink (the tests).
- (NSDictionary * _Nullable)infoForPanelOfDisplay:(NSNumber *)displayId;

@end

NS_ASSUME_NONNULL_END
