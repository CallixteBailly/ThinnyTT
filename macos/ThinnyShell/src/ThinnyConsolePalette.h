#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

// Posted on the main queue after a consoleTheme message stored something new. The main window and
// the quick view repaint from the stored palette when they receive it.
FOUNDATION_EXPORT NSNotificationName const ThinnyConsolePaletteDidChangeNotification;

// The token names the console page paints with, exactly as its CSS variables name them. Each one
// is stored under its own consoleTheme. key in the standard defaults.
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenGround;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSurface;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenStrip;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenStripHover;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenRaise;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenLine;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenLineStrong;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenText;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenTextMuted;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenTextFaint;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalYellow;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalYellowHover;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalYellowPale;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenOnYellow;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalGreen;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalGrey;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalRed;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalRedText;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalRedDim;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenSignalRedHover;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenMarkYellow;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenMarkGreen;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenMarkRed;
FOUNDATION_EXPORT NSString * const ThinnyConsoleTokenMarkGrey;

// Applies a consoleTheme message the page sent through the thinnyNative bridge: the theme id, the
// mode, its tokens and the appearance choice. Each token is kept only when it is a #rrggbb colour;
// anything missing or broken keeps its previous value, or the default of the dark palette. The
// appearance comes whole ({scheme, light, dark}) or not at all. Returns YES when something stored
// changed, and the change notification follows on the main queue.
BOOL ThinnyConsolePaletteApplyMessage(NSDictionary *message);

// The colour of one console token: the value stored by the last message, else the default of the
// incumbent dark palette. An unknown token is a programmer error: it reads as a clear colour.
NSColor *ThinnyConsoleColor(NSString *token);

// Whether the console the page last painted is dark. Anything the page never sent reads as dark.
BOOL ThinnyConsoleThemeIsDark(void);

// The appearance choice the page last sent ({scheme, light, dark}), or nil when it never did: the
// shell gives it back to the page at the start of its next document.
NSDictionary * _Nullable ThinnyConsoleStoredAppearance(void);

// Whether the Mac itself looks dark, whatever a window of this app is forced to: the application's
// effective appearance matched against Aqua and DarkAqua.
BOOL ThinnySystemLooksDark(void);

NS_ASSUME_NONNULL_END
