#import "MainWindowController.h"
#import "DaemonBridge.h"
#import "ThinnyConsolePalette.h"
#import "ThinnyModels.h"
#import <WebKit/WebKit.h>

@interface ThinnyWeakScriptHandler : NSObject <WKScriptMessageHandler>
@property (nonatomic, weak) id<WKScriptMessageHandler> target;
- (instancetype)initWithTarget:(id<WKScriptMessageHandler>)target;
@end

@implementation ThinnyWeakScriptHandler
- (instancetype)initWithTarget:(id<WKScriptMessageHandler>)target {
    self = [super init];
    if (self) {
        _target = target;
    }
    return self;
}
- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    [self.target userContentController:userContentController didReceiveScriptMessage:message];
}
@end

@interface MainWindowController () <NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandler>
@property (nonatomic, strong, nullable) NSWindow *window;
@property (nonatomic, strong, nullable) WKWebView *webView;
@end

/// Hands an http(s) link from the console to the default browser. Anything else is ignored so a
/// crafted link inside an agent transcript cannot launch another app or URL scheme.
static void ThinnyOpenExternalURL(NSString *rawURL) {
    NSURL *url = [NSURL URLWithString:rawURL];
    NSString *scheme = url.scheme.lowercaseString;
    if (![scheme isEqualToString:@"https"] && ![scheme isEqualToString:@"http"]) {
        return;
    }
    [[NSWorkspace sharedWorkspace] openURL:url];
}

/// Opens one exact page of System Settings (D8, R20): the address comes from the table below,
/// never from the console, so the scheme is always the one of the pages of permissions.
static void ThinnyOpenSystemSettingsPage(NSString *rawURL) {
    NSURL *url = [NSURL URLWithString:rawURL];
    if (![url.scheme.lowercaseString isEqualToString:@"x-apple.systempreferences"]) {
        return;
    }
    [[NSWorkspace sharedWorkspace] openURL:url];
}

static void *kEffectiveAppearanceContext = &kEffectiveAppearanceContext;

@implementation MainWindowController

- (instancetype)init {
    self = [super init];
    if (self) {
        // The window paints with the theme the page sent; the page itself follows the Mac.
        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(onConsolePaletteChanged:)
                                                     name:ThinnyConsolePaletteDidChangeNotification
                                                   object:nil];
        [NSApp addObserver:self
                forKeyPath:@"effectiveAppearance"
                   options:NSKeyValueObservingOptionNew
                   context:kEffectiveAppearanceContext];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    [NSApp removeObserver:self forKeyPath:@"effectiveAppearance" context:kEffectiveAppearanceContext];
}

// The window takes the theme the page paints with: its ground before the page renders, and the
// appearance its controls read (menus, fields of the find bar, scrollers).
- (void)applyConsolePaletteToWindow:(NSWindow *)win {
    win.appearance = [NSAppearance appearanceNamed:(ThinnyConsoleThemeIsDark()
                                                        ? NSAppearanceNameDarkAqua
                                                        : NSAppearanceNameAqua)];
    win.backgroundColor = ThinnyConsoleColor(ThinnyConsoleTokenGround);
}

// The palette changed while the window may be open: repaint it now, from the stored tokens.
- (void)onConsolePaletteChanged:(NSNotification *)notification {
    [self applyConsolePaletteToWindow:self.window];
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary *)change
                       context:(void *)context {
    if (context != kEffectiveAppearanceContext) {
        [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
        return;
    }
    if (!self.webView) {
        return;
    }
    // The Mac changed its look under a running page: the page is told the way in it installed.
    BOOL dark = ThinnySystemLooksDark();
    NSString *js = [NSString stringWithFormat:
                    @"window.__thinnySystemAppearance && window.__thinnySystemAppearance(%@);",
                    dark ? @"true" : @"false"];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (BOOL)isWindowOpen {
    return self.window != nil && self.window.isVisible;
}

- (void)showWindowWithSessionId:(nullable NSString *)sessionId {
    NSMutableDictionary<NSString *, NSString *> *query = [NSMutableDictionary dictionary];
    if (sessionId.length > 0) {
        query[@"session"] = sessionId;
    }
    [self showWindowAtQuery:query];
}

// Opens the console, on the page the query names. Without a window one is created and loads the
// page; with one, the page is loaded again when the query names a page, and kept as it is otherwise.
- (void)showWindowAtQuery:(nullable NSDictionary<NSString *, NSString *> *)query {
    NSURL *url = [self.daemonBridge dashboardURLWithQuery:query];
    if (!url) {
        return;
    }
    BOOL namesAPage = query.count > 0;

    if (!self.window) {
        NSRect frame = NSMakeRect(0, 0, 1240, 820);
        // The page draws its own band under the buttons of the window (mac.css): the content takes
        // the whole window and the title bar turns transparent. An empty toolbar gives the band its
        // height of 66 pt and sets the buttons of the window on the line of a toolbar, 26 pt from
        // the top edge (measured on macOS 26). The band moves the window itself: the page asks for
        // it (macWindow.ts).
        NSWindowStyleMask style = (NSWindowStyleMaskTitled |
                                   NSWindowStyleMaskClosable |
                                   NSWindowStyleMaskMiniaturizable |
                                   NSWindowStyleMaskResizable |
                                   NSWindowStyleMaskFullSizeContentView);
        NSWindow *win = [[NSWindow alloc] initWithContentRect:frame
                                                    styleMask:style
                                                      backing:NSBackingStoreBuffered
                                                        defer:NO];
        win.titlebarAppearsTransparent = YES;
        win.titleVisibility = NSWindowTitleHidden;
        win.title = @"ThinnyTT";
        NSToolbar *band = [[NSToolbar alloc] initWithIdentifier:@"com.thinnytt.band"];
        band.showsBaselineSeparator = NO;
        win.toolbar = band;
        win.minSize = NSMakeSize(900, 600);
        [self applyConsolePaletteToWindow:win];
        win.releasedWhenClosed = NO;
        win.delegate = self;
        [win center];

        WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
        config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];

        WKUserContentController *ucc = [[WKUserContentController alloc] init];
        ThinnyWeakScriptHandler *weakHandler = [[ThinnyWeakScriptHandler alloc] initWithTarget:self];
        [ucc addScriptMessageHandler:weakHandler name:@"thinnyNative"];

        // Inject the appearance the settings last kept and the look of the Mac, before any script
        // of the page runs: index.html reads both to paint the theme before its first frame.
        NSString *appearanceJs = @"null";
        NSDictionary *appearance = ThinnyConsoleStoredAppearance();
        if (appearance) {
            NSData *appearanceJson = [NSJSONSerialization dataWithJSONObject:appearance options:0 error:nil];
            if (appearanceJson) {
                appearanceJs = [[NSString alloc] initWithData:appearanceJson encoding:NSUTF8StringEncoding];
            }
        }
        NSString *themeJs = [NSString stringWithFormat:
                             @"window.__THINNY_APPEARANCE__ = %@; window.__THINNY_SYSTEM_DARK__ = %@;",
                             appearanceJs,
                             ThinnySystemLooksDark() ? @"true" : @"false"];
        WKUserScript *themeScript = [[WKUserScript alloc] initWithSource:themeJs
                                                           injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                        forMainFrameOnly:YES];
        [ucc addUserScript:themeScript];

        // Inject bearer token via WKUserScript instead of passing it in the window URL
        NSString *token = self.daemonBridge.daemonToken ?: @"";
        if (token.length > 0) {
            NSData *tokenJson = [NSJSONSerialization dataWithJSONObject:@[token] options:0 error:nil];
            if (tokenJson) {
                NSString *arrStr = [[NSString alloc] initWithData:tokenJson encoding:NSUTF8StringEncoding];
                if (arrStr.length >= 2) {
                    NSString *escaped = [arrStr substringWithRange:NSMakeRange(1, arrStr.length - 2)];
                    NSString *injectJs = [NSString stringWithFormat:@"window.__THINNY_AUTH_TOKEN__ = %@;", escaped];
                    WKUserScript *tokenScript = [[WKUserScript alloc] initWithSource:injectJs
                                                                       injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                                    forMainFrameOnly:YES];
                    [ucc addUserScript:tokenScript];
                }
            }
        }
        config.userContentController = ucc;

        WKWebView *wv = [[WKWebView alloc] initWithFrame:win.contentView.bounds configuration:config];
        wv.autoresizingMask = (NSViewWidthSizable | NSViewHeightSizable);
        wv.navigationDelegate = self;
        [wv setValue:@(NO) forKey:@"drawsBackground"];
        [win.contentView addSubview:wv];

        self.window = win;
        self.webView = wv;

        [self.webView loadRequest:[NSURLRequest requestWithURL:url]];
    } else if (namesAPage) {
        [self.webView loadRequest:[NSURLRequest requestWithURL:url]];
    }

    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];

    if ([self.delegate respondsToSelector:@selector(mainWindowDidOpen:)]) {
        [self.delegate mainWindowDidOpen:self];
    }
}

- (void)closeWindow {
    if (self.window) {
        [self.window close];
    }
}

- (void)teardownWebViewAndWindow {
    if (self.webView) {
        [self.webView stopLoading];
        [self.webView.configuration.userContentController removeAllUserScripts];
        [self.webView.configuration.userContentController removeScriptMessageHandlerForName:@"thinnyNative"];
        self.webView.navigationDelegate = nil;
        [self.webView removeFromSuperview];
        // Releasing the web view also releases its configuration, which owns the content
        // process pool and the data store. WebKit can then recycle its helper processes
        // instead of keeping them warm. Everything happens synchronously: no run loop stall.
        self.webView = nil;
    }
    if (self.window) {
        self.window.delegate = nil;
        self.window.contentView = nil;
        self.window = nil;
    }
}

#pragma mark - NSWindowDelegate

- (void)windowWillClose:(NSNotification *)notification {
    // Destroy WKWebView completely on close so WebKit consumes 0 MB RAM at rest
    [self teardownWebViewAndWindow];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];

    if ([self.delegate respondsToSelector:@selector(mainWindowDidClose:)]) {
        [self.delegate mainWindowDidClose:self];
    }
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    NSString *probeJs =
        @"setTimeout(function() {"
        @"  var hasTok = typeof window.__THINNY_AUTH_TOKEN__ === 'string' && window.__THINNY_AUTH_TOKEN__.length > 0;"
        @"  var urlHasTok = window.location.href.indexOf('token=') !== -1;"
        @"  var alerts = document.querySelectorAll('[role=\"alert\"]').length;"
        @"  var headings = Array.prototype.slice.call(document.querySelectorAll('h1,h2')).map(function(n){return n.textContent;}).join(' | ');"
        @"  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.thinnyNative) {"
        @"    window.webkit.messageHandlers.thinnyNative.postMessage({ action: 'pageStatus', title: document.title, hasAuthToken: hasTok, urlHasToken: urlHasTok, alertCount: alerts, headings: headings });"
        @"  }"
        @"}, 900);";
    [webView evaluateJavaScript:probeJs completionHandler:nil];
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.name isEqualToString:@"thinnyNative"]) {
        return;
    }
    if (![message.body isKindOfClass:[NSDictionary class]]) {
        return;
    }
    NSDictionary *body = (NSDictionary *)message.body;
    NSString *action = ThinnySafeString(body[@"action"], @"");

    if ([action isEqualToString:@"pageStatus"]) {
        NSDictionary *status = @{
            @"open": @(YES),
            @"title": ThinnySafeString(body[@"title"], @""),
            @"hasAuthToken": @(ThinnySafeBool(body[@"hasAuthToken"], NO)),
            @"urlHasToken": @(ThinnySafeBool(body[@"urlHasToken"], NO)),
            @"alertCount": @(ThinnySafeInteger(body[@"alertCount"], 0)),
            @"headings": ThinnySafeString(body[@"headings"], @""),
            @"updatedAt": @((long long)[[NSDate date] timeIntervalSince1970])
        };
        NSData *jsonData = [NSJSONSerialization dataWithJSONObject:status options:NSJSONWritingPrettyPrinted error:nil];
        if (jsonData) {
            NSString *dir = [NSHomeDirectory() stringByAppendingPathComponent:@".thinnytt"];
            [[NSFileManager defaultManager] createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
            NSString *path = [dir stringByAppendingPathComponent:@"webview-status.json"];
            [jsonData writeToFile:path atomically:YES];
        }
        return;
    }

    // The page asks for the move of its window from the band at its top (macWindow.ts). The message
    // comes a few milliseconds after the pointer went down: the event the application still holds
    // carries the move, as a title bar would. A double click there zooms, as on any title bar.
    if ([action isEqualToString:@"windowDrag"]) {
        NSEvent *current = [NSApp currentEvent];
        if (current && self.window.isVisible) {
            [self.window performWindowDragWithEvent:current];
        }
        return;
    }
    if ([action isEqualToString:@"windowZoom"]) {
        if (self.window.isVisible) {
            [self.window performZoom:nil];
        }
        return;
    }

    if ([action isEqualToString:@"toggleVoice"]) {
        if ([self.delegate respondsToSelector:@selector(mainWindowDidRequestToggleVoice:)]) {
            [self.delegate mainWindowDidRequestToggleVoice:self];
        }
    } else if ([action isEqualToString:@"startVoice"]) {
        NSString *lang = ThinnySafeString(body[@"language"], @"");
        if ([self.delegate respondsToSelector:@selector(mainWindow:didRequestStartVoiceWithLanguage:)]) {
            [self.delegate mainWindow:self didRequestStartVoiceWithLanguage:(lang.length > 0 ? lang : nil)];
        }
    } else if ([action isEqualToString:@"stopVoice"]) {
        if ([self.delegate respondsToSelector:@selector(mainWindowDidRequestStopVoice:)]) {
            [self.delegate mainWindowDidRequestStopVoice:self];
        }
    } else if ([action isEqualToString:@"stopSpeaking"]) {
        if ([self.delegate respondsToSelector:@selector(mainWindowDidRequestStopSpeaking:)]) {
            [self.delegate mainWindowDidRequestStopSpeaking:self];
        }
    } else if ([action isEqualToString:@"speak"]) {
        NSString *text = ThinnySafeString(body[@"text"], @"");
        NSString *lang = ThinnySafeString(body[@"language"], @"");
        if (text.length > 0 && [self.delegate respondsToSelector:@selector(mainWindow:didRequestSpeakText:language:)]) {
            [self.delegate mainWindow:self didRequestSpeakText:text language:(lang.length > 0 ? lang : nil)];
        }
    } else if ([action isEqualToString:@"playAudio"]) {
        NSString *path = ThinnySafeString(body[@"path"], @"");
        if (path.length > 0 && [self.delegate respondsToSelector:@selector(mainWindow:didRequestPlayAudioAtPath:)]) {
            [self.delegate mainWindow:self didRequestPlayAudioAtPath:path];
        }
    } else if ([action isEqualToString:@"setLanguage"]) {
        NSString *lang = ThinnySafeString(body[@"language"], @"fr");
        if ([self.delegate respondsToSelector:@selector(mainWindow:didRequestSetLanguage:)]) {
            [self.delegate mainWindow:self didRequestSetLanguage:lang];
        }
    } else if ([action isEqualToString:@"openExternal"]) {
        ThinnyOpenExternalURL(ThinnySafeString(body[@"url"], @""));
    } else if ([action isEqualToString:@"openSettingsPage"]) {
        // A page of System Settings for a permission of the readiness (D8, R20): only the four
        // ids are accepted, each mapped to ONE exact address. Anything else is ignored, and the
        // console never sends an address.
        NSString *checkId = ThinnySafeString(body[@"check"], @"");
        static NSDictionary<NSString *, NSString *> *pages = nil;
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            pages = @{
                @"accessibility": @"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
                @"screen_recording": @"x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
                @"microphone": @"x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
                @"speech_recognition": @"x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition",
            };
        });
        NSString *page = pages[checkId] ?: @"";
        if (page.length > 0) {
            ThinnyOpenSystemSettingsPage(page);
        }
    } else if ([action isEqualToString:@"pickFolder"]) {
        // The page asks for a folder of the Mac: the panel of the system, folders alone, opened as
        // a sheet of the window. The choice goes back to the page under the id of its request.
        [self pickFolderWithRequestId:ThinnySafeString(body[@"requestId"], @"")
                              fromPath:ThinnySafeString(body[@"path"], @"")];
    } else if ([action isEqualToString:@"consoleTheme"]) {
        // The page paints with another theme: the palette stores it and announces it, the window
        // and the quick view repaint on the announcement.
        ThinnyConsolePaletteApplyMessage(body);
    }
}

#pragma mark - Native -> Web Notification

- (void)notifyWebVoiceState:(NSString *)state transcript:(nullable NSString *)transcript {
    if (!self.webView) {
        return;
    }
    NSDictionary *payload = @{
        @"state": state ?: @"idle",
        @"transcript": transcript ?: @""
    };
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (!jsonData) {
        return;
    }
    NSString *jsonStr = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
    if (!jsonStr) {
        return;
    }
    NSString *js = [NSString stringWithFormat:@"window.dispatchEvent(new CustomEvent('thinny:voice', { detail: %@ }));", jsonStr];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)notifyWebVoiceEventType:(NSString *)type text:(nullable NSString *)text error:(nullable NSString *)error {
    if (!self.webView) {
        return;
    }
    NSMutableDictionary *payload = [NSMutableDictionary dictionaryWithObject:(type ?: @"idle") forKey:@"type"];
    if (text.length > 0) {
        payload[@"text"] = text;
    }
    if (error.length > 0) {
        payload[@"error"] = error;
    }
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (!jsonData) {
        return;
    }
    NSString *jsonStr = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
    if (!jsonStr) {
        return;
    }
    NSString *js = [NSString stringWithFormat:@"if (typeof window.__thinnyNativeEvent === 'function') { window.__thinnyNativeEvent(%@); }", jsonStr];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

#pragma mark - Folder panel

- (void)pickFolderWithRequestId:(NSString *)requestId fromPath:(NSString *)startPath {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseDirectories = YES;
    panel.canChooseFiles = NO;
    panel.allowsMultipleSelection = NO;
    panel.canCreateDirectories = YES;
    // The panel opens where the page was looking: a folder the page names and that is there.
    if (startPath.length > 0) {
        BOOL isDirectory = NO;
        NSString *folder = startPath;
        NSFileManager *files = [NSFileManager defaultManager];
        if ([files fileExistsAtPath:folder isDirectory:&isDirectory] && !isDirectory) {
            folder = [folder stringByDeletingLastPathComponent];
        }
        if ([files fileExistsAtPath:folder]) {
            panel.directoryURL = [NSURL fileURLWithPath:folder];
        }
    }
    __weak MainWindowController *weakSelf = self;
    void (^done)(NSModalResponse) = ^(NSModalResponse result) {
        MainWindowController *strongSelf = weakSelf;
        // No folder chosen: the page is told so too, and stops waiting.
        NSString *path = @"";
        if (result == NSModalResponseOK && panel.URLs.count > 0) {
            path = [panel.URLs.firstObject path] ?: @"";
        }
        [strongSelf notifyWebFolderPick:requestId path:path];
    };
    if (self.window) {
        [panel beginSheetModalForWindow:self.window completionHandler:done];
    } else {
        [panel beginWithCompletionHandler:done];
    }
}

- (void)notifyWebFolderPick:(NSString *)requestId path:(NSString *)path {
    if (!self.webView) {
        return;
    }
    NSDictionary *payload = @{
        @"requestId": requestId ?: @"",
        @"path": path ?: @""
    };
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    NSString *jsonStr = jsonData ? [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding] : nil;
    if (!jsonStr) {
        return;
    }
    NSString *js = [NSString stringWithFormat:@"window.dispatchEvent(new CustomEvent('thinny:folder', { detail: %@ }));", jsonStr];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

@end
