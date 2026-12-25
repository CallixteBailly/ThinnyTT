#import <Foundation/Foundation.h>
#import "ThinnyModels.h"

NS_ASSUME_NONNULL_BEGIN

// The reload of the widget timelines goes through WidgetCenter, and WidgetCenter has no
// Objective-C interface in the Command Line Tools SDK. The call is therefore compiled by
// swiftc into a small object the shell links (WidgetReload.swift). The symbol is weak: when
// the build had no swiftc, it stays nil and the shell simply never reloads the widget.
extern void thinny_widget_reload_timelines(void) __attribute__((weak_import));

/// Decides when the shell asks WidgetKit to reload the timelines of the widget. A YES leaves
/// the window closed for minimumInterval seconds; a change that arrives inside the window is
/// remembered and flushed by the first call that comes past it.
@interface ThinnyWidgetReloadGate : NSObject

@property (nonatomic, readonly) NSTimeInterval minimumInterval;

- (instancetype)init NS_UNAVAILABLE;
- (instancetype)new NS_UNAVAILABLE;
- (instancetype)initWithMinimumInterval:(NSTimeInterval)minimumInterval;

/// YES when the signature changed since the last reload (a nil signature is a change) and the
/// last reload is at least minimumInterval seconds old, or when a change held back by the
/// window waits and the window is now open. NO keeps the widget as it is.
- (BOOL)shouldReloadForSignature:(nullable NSString *)signature atTime:(NSTimeInterval)now;

@end

/// A short signature of the state of the Slime: the three counts (at work, waiting, failed)
/// and the sessions that ended, the last results. The subtitles and the other words are left
/// out on purpose: they change too often to be worth a reload. Nil for a nil state.
NSString * _Nullable ThinnyWidgetGlanceSignature(ThinnySlimeState * _Nullable state);

/// The file a rehearsal build drops into its bundle (THINNY_BUILD_DIR): its presence keeps the
/// shell from registering the bundle and from reloading the widget, even if someone launches
/// the rehearsal by hand. Nil for an empty path.
NSString * _Nullable ThinnyWidgetRehearsalMarkerPath(NSString *bundlePath);

/// YES when the bundle carries the rehearsal marker. A pure read of the bundle folder.
BOOL ThinnyWidgetBundleIsRehearsal(NSString *bundlePath);

/// The registration decision for a bundle, without any side effect: @"rehearsal" (marker
/// present, never registered), @"missing-appex" (nothing to register), or @"run" (the bundle
/// may be registered).
NSString *ThinnyWidgetRegistrationDecision(NSString *bundlePath);

/// Registers the widget extension of the bundle with LaunchServices and pluginkit when
/// pluginkit does not list it yet (a bundle moved by hand loses its registration). A bundle
/// that carries no appex registers nothing, and a rehearsal bundle (the marker of
/// THINNY_BUILD_DIR) never registers anything. The system tools are slow: call it away from
/// the main queue, at launch.
void ThinnyWidgetEnsureExtensionRegistration(NSString *bundlePath);

NS_ASSUME_NONNULL_END
