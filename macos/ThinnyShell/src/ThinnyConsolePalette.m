#import "ThinnyConsolePalette.h"

// The palette the console page sends is stored here so the native side paints with the same tokens
// as the page: the window, the quick view and its buttons. Storage is the standard defaults, one
// consoleTheme. key per token, so a fresh process starts painted with the last theme.

static NSString * const kKeyPrefix = @"consoleTheme.";
static NSString * const kKeyThemeId = @"consoleTheme.id";
static NSString * const kKeyMode = @"consoleTheme.mode";
static NSString * const kKeyAppearance = @"consoleTheme.appearance";

NSNotificationName const ThinnyConsolePaletteDidChangeNotification =
    @"ThinnyConsolePaletteDidChangeNotification";

NSString * const ThinnyConsoleTokenGround = @"--console-ground";
NSString * const ThinnyConsoleTokenSurface = @"--console-surface";
NSString * const ThinnyConsoleTokenStrip = @"--console-strip";
NSString * const ThinnyConsoleTokenStripHover = @"--console-strip-hover";
NSString * const ThinnyConsoleTokenRaise = @"--console-raise";
NSString * const ThinnyConsoleTokenLine = @"--console-line";
NSString * const ThinnyConsoleTokenLineStrong = @"--console-line-strong";
NSString * const ThinnyConsoleTokenText = @"--console-text";
NSString * const ThinnyConsoleTokenTextMuted = @"--console-text-muted";
NSString * const ThinnyConsoleTokenTextFaint = @"--console-text-faint";
NSString * const ThinnyConsoleTokenSignalYellow = @"--signal-yellow";
NSString * const ThinnyConsoleTokenSignalYellowHover = @"--signal-yellow-hover";
NSString * const ThinnyConsoleTokenSignalYellowPale = @"--signal-yellow-pale";
NSString * const ThinnyConsoleTokenOnYellow = @"--on-yellow";
NSString * const ThinnyConsoleTokenSignalGreen = @"--signal-green";
NSString * const ThinnyConsoleTokenSignalGrey = @"--signal-grey";
NSString * const ThinnyConsoleTokenSignalRed = @"--signal-red";
NSString * const ThinnyConsoleTokenSignalRedText = @"--signal-red-text";
NSString * const ThinnyConsoleTokenSignalRedDim = @"--signal-red-dim";
NSString * const ThinnyConsoleTokenSignalRedHover = @"--signal-red-hover";
NSString * const ThinnyConsoleTokenMarkYellow = @"--mark-yellow";
NSString * const ThinnyConsoleTokenMarkGreen = @"--mark-green";
NSString * const ThinnyConsoleTokenMarkRed = @"--mark-red";
NSString * const ThinnyConsoleTokenMarkGrey = @"--mark-grey";

// The tones of the dark palette, the first :root block of console.css: the incumbent colours of the
// shell. The aliases are resolved there (--signal-yellow-pale is --signal-yellow-text, and the four
// --mark-* are the four signal fills), so this table holds plain hex values.
static NSDictionary<NSString *, NSString *> *ThinnyDefaultPalette(void) {
    static NSDictionary<NSString *, NSString *> *defaults = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        defaults = @{
            ThinnyConsoleTokenGround: @"#1f1e1c",
            ThinnyConsoleTokenSurface: @"#262522",
            ThinnyConsoleTokenStrip: @"#2e2d29",
            ThinnyConsoleTokenStripHover: @"#35342f",
            ThinnyConsoleTokenRaise: @"#45443e",
            ThinnyConsoleTokenLine: @"#3a3934",
            ThinnyConsoleTokenLineStrong: @"#4a4943",
            ThinnyConsoleTokenText: @"#f3f1ea",
            ThinnyConsoleTokenTextMuted: @"#b9b6ac",
            ThinnyConsoleTokenTextFaint: @"#a3a096",
            ThinnyConsoleTokenSignalYellow: @"#f2b705",
            ThinnyConsoleTokenSignalYellowHover: @"#ffc61a",
            ThinnyConsoleTokenSignalYellowPale: @"#f2d27a",
            ThinnyConsoleTokenOnYellow: @"#1b1d21",
            ThinnyConsoleTokenSignalGreen: @"#4cc38a",
            ThinnyConsoleTokenSignalGrey: @"#827f76",
            ThinnyConsoleTokenSignalRed: @"#f06a6f",
            ThinnyConsoleTokenSignalRedText: @"#f4a3a6",
            ThinnyConsoleTokenSignalRedDim: @"#3c1a1d",
            ThinnyConsoleTokenSignalRedHover: @"#4a2024",
            ThinnyConsoleTokenMarkYellow: @"#f2b705",
            ThinnyConsoleTokenMarkGreen: @"#4cc38a",
            ThinnyConsoleTokenMarkRed: @"#f06a6f",
            ThinnyConsoleTokenMarkGrey: @"#827f76",
        };
    });
    return defaults;
}

// ^#[0-9a-f]{6}$ case insensitive: what a token value must look like to be trusted.
static BOOL ThinnyPaletteIsHexColor(NSString *value) {
    if (![value isKindOfClass:[NSString class]] || value.length != 7 || [value characterAtIndex:0] != '#') {
        return NO;
    }
    for (NSUInteger index = 1; index < value.length; index += 1) {
        unichar c = [value characterAtIndex:index];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) {
            return NO;
        }
    }
    return YES;
}

// A string of the message put back on its feet: any other type reads as absent.
static NSString *ThinnyPaletteString(id value) {
    return [value isKindOfClass:[NSString class]] ? value : nil;
}

// Writes a value only when it differs from the effective one (stored, else the fallback), so a
// message that repeats what is stored changes nothing and posts no notification.
static BOOL ThinnyPaletteStoreString(NSUserDefaults *defaults, NSString *key, NSString *value, NSString *fallback) {
    if (value.length == 0) {
        return NO;
    }
    NSString *current = [defaults stringForKey:key] ?: fallback;
    if ([value isEqualToString:current]) {
        return NO;
    }
    [defaults setObject:value forKey:key];
    return YES;
}

static NSColor *ThinnyPaletteColorFromHex(NSString *hex) {
    if (!ThinnyPaletteIsHexColor(hex)) {
        return nil;
    }
    NSUInteger value = 0;
    [[NSScanner scannerWithString:[hex substringFromIndex:1]] scanHexInt:&value];
    return [NSColor colorWithSRGBRed:((value >> 16) & 0xFF) / 255.0
                               green:((value >> 8) & 0xFF) / 255.0
                                blue:(value & 0xFF) / 255.0
                               alpha:1.0];
}

BOOL ThinnyConsolePaletteApplyMessage(NSDictionary *message) {
    if (![message isKindOfClass:[NSDictionary class]]) {
        return NO;
    }
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSDictionary<NSString *, NSString *> *defaultPalette = ThinnyDefaultPalette();
    __block BOOL changed = NO;

    // The mode decides how the native controls of the window and the panels read. Only dark and
    // light are trusted; anything else keeps the mode stored before.
    NSString *mode = ThinnyPaletteString(message[@"mode"]);
    if ([mode isEqualToString:@"dark"] || [mode isEqualToString:@"light"]) {
        changed |= ThinnyPaletteStoreString(defaults, kKeyMode, mode, @"dark");
    }

    // The theme id is kept as sent: the shell paints with the tokens, never with the name.
    NSString *theme = ThinnyPaletteString(message[@"theme"]);
    if (theme.length > 0) {
        changed |= ThinnyPaletteStoreString(defaults, kKeyThemeId, theme, @"dark");
    }

    // A token is stored only when it is a colour. A missing or broken one keeps its previous value,
    // or the default of the dark palette when the page never sent one.
    NSDictionary *tokens = [message[@"tokens"] isKindOfClass:[NSDictionary class]] ? message[@"tokens"] : nil;
    if (tokens) {
        for (NSString *token in defaultPalette) {
            NSString *value = ThinnyPaletteString(tokens[token]);
            if (ThinnyPaletteIsHexColor(value)) {
                changed |= ThinnyPaletteStoreString(defaults,
                                                    [kKeyPrefix stringByAppendingString:token],
                                                    value.lowercaseString,
                                                    defaultPalette[token]);
            }
        }
    }

    // The appearance choice comes whole ({scheme, light, dark}) or not at all: a null or a broken
    // one keeps the choice stored before, so a restart reads what the settings last kept.
    id rawAppearance = message[@"appearance"];
    if ([rawAppearance isKindOfClass:[NSDictionary class]]) {
        NSString *scheme = ThinnyPaletteString(rawAppearance[@"scheme"]);
        NSString *light = ThinnyPaletteString(rawAppearance[@"light"]);
        NSString *dark = ThinnyPaletteString(rawAppearance[@"dark"]);
        if (scheme.length > 0 && light.length > 0 && dark.length > 0) {
            NSDictionary *appearance = @{ @"scheme": scheme, @"light": light, @"dark": dark };
            if (![appearance isEqual:[defaults dictionaryForKey:kKeyAppearance]]) {
                [defaults setObject:appearance forKey:kKeyAppearance];
                changed = YES;
            }
        }
    }

    if (changed) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [[NSNotificationCenter defaultCenter] postNotificationName:ThinnyConsolePaletteDidChangeNotification
                                                                object:nil];
        });
    }
    return changed;
}

NSColor *ThinnyConsoleColor(NSString *token) {
    NSDictionary<NSString *, NSString *> *defaultPalette = ThinnyDefaultPalette();
    if (![token isKindOfClass:[NSString class]] || defaultPalette[token] == nil) {
        // An unknown token is a programmer error: a clear colour shows it instead of painting.
        return [NSColor clearColor];
    }
    NSString *hex = [[NSUserDefaults standardUserDefaults] stringForKey:[kKeyPrefix stringByAppendingString:token]]
                    ?: defaultPalette[token];
    NSColor *color = ThinnyPaletteColorFromHex(hex);
    return color ?: ThinnyPaletteColorFromHex(defaultPalette[token]) ?: [NSColor clearColor];
}

BOOL ThinnyConsoleThemeIsDark(void) {
    NSString *mode = [[NSUserDefaults standardUserDefaults] stringForKey:kKeyMode];
    // The incumbent palette is dark: anything the page never sent reads as dark.
    return ![mode isEqualToString:@"light"];
}

NSDictionary *ThinnyConsoleStoredAppearance(void) {
    return [[NSUserDefaults standardUserDefaults] dictionaryForKey:kKeyAppearance];
}

BOOL ThinnySystemLooksDark(void) {
    // The application's effective appearance, not the one a window is forced to: a nil NSApp (a
    // tool without an application object) falls back on the current appearance.
    NSAppearance *appearance = [NSApp effectiveAppearance] ?: [NSAppearance currentAppearance];
    NSAppearanceName best = [appearance bestMatchFromAppearancesWithNames:@[ NSAppearanceNameAqua,
                                                                            NSAppearanceNameDarkAqua ]];
    return [best isEqualToString:NSAppearanceNameDarkAqua];
}
