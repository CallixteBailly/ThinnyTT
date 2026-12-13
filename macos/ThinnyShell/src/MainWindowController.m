#import "MainWindowController.h"
#import "DaemonBridge.h"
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

@implementation MainWindowController

- (BOOL)isWindowOpen {
    return self.window != nil && self.window.isVisible;
}

- (void)showWindowWithSessionId:(nullable NSString *)sessionId {
    NSURL *url = [self.daemonBridge dashboardURLWithSessionId:sessionId];
    if (!url) {
        return;
    }

    if (!self.window) {
        NSRect frame = NSMakeRect(0, 0, 1240, 820);
        NSWindowStyleMask style = (NSWindowStyleMaskTitled |
                                   NSWindowStyleMaskClosable |
                                   NSWindowStyleMaskMiniaturizable |
                                   NSWindowStyleMaskResizable);
        NSWindow *win = [[NSWindow alloc] initWithContentRect:frame
                                                    styleMask:style
                                                      backing:NSBackingStoreBuffered
                                                        defer:NO];
        win.title = @"ThinnyTT Control Plane";
        win.minSize = NSMakeSize(900, 600);
        win.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
        // The ground of the console (#1f1e1c), so the window shows the page's own tone before it paints.
        win.backgroundColor = [NSColor colorWithSRGBRed:0.1216 green:0.1176 blue:0.1098 alpha:1.0];
        win.releasedWhenClosed = NO;
        win.delegate = self;
        [win center];

        WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
        config.websiteDataStore = [WKWebsiteDataStore nonPersistentDataStore];

        WKUserContentController *ucc = [[WKUserContentController alloc] init];
        ThinnyWeakScriptHandler *weakHandler = [[ThinnyWeakScriptHandler alloc] initWithTarget:self];
        [ucc addScriptMessageHandler:weakHandler name:@"thinnyNative"];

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
    } else if (sessionId.length > 0) {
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
    } else if ([action isEqualToString:@"setLanguage"]) {
        NSString *lang = ThinnySafeString(body[@"language"], @"fr");
        if ([self.delegate respondsToSelector:@selector(mainWindow:didRequestSetLanguage:)]) {
            [self.delegate mainWindow:self didRequestSetLanguage:lang];
        }
    } else if ([action isEqualToString:@"openExternal"]) {
        ThinnyOpenExternalURL(ThinnySafeString(body[@"url"], @""));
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

@end
