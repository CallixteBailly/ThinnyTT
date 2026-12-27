#import "AppDelegate.h"
#import "ThinnyModels.h"
#import "DaemonBridge.h"
#import "VoiceController.h"
#import "VoiceLog.h"
#import "HotkeyManager.h"
#import "SlimePanelController.h"
#import "MainWindowController.h"
#import "ThinnyChibi.h"
#import "ThinnyChibiArt.h"
#import "ThinnyInkOverlay.h"
#import "WidgetGlance.h"

@interface AppDelegate () <
    DaemonBridgeDelegate,
    VoiceControllerDelegate,
    SlimePanelControllerDelegate,
    MainWindowControllerDelegate
>
@property (nonatomic, strong) DaemonBridge *daemonBridge;
@property (nonatomic, strong) VoiceController *voiceController;
@property (nonatomic, strong) HotkeyManager *hotkeyManager;
@property (nonatomic, strong) SlimePanelController *slimeController;
@property (nonatomic, strong) MainWindowController *mainWindowController;
// The marks of the guide mode, drawn over the screen (D14).
@property (nonatomic, strong) ThinnyInkOverlay *inkOverlay;
// The widget of the Mac: the gate decides when WidgetKit is asked to reload (D10).
@property (nonatomic, strong) ThinnyWidgetReloadGate *widgetReloadGate;
// Said once: a rehearsal bundle never reloads the timelines, the first held attempt logs it.
@property (nonatomic, assign) BOOL widgetRehearsalLogged;

@property (nonatomic, strong) NSStatusItem *statusItem;
@property (nonatomic, strong) NSMenuItem *statusSummaryItem;
@property (nonatomic, strong) NSMenuItem *toggleSlimeMenuItem;
@property (nonatomic, strong) NSMenuItem *languageMenuItem;
@property (nonatomic, strong) NSMenuItem *alwaysOnMicMenuItem;
@property (nonatomic, strong) NSMenuItem *wakeWordMenuItem;
@property (nonatomic, strong) NSMenuItem *talkMenuItem;
// The two menus of the chibi, and what they were last built from (the chibi and the language).
@property (nonatomic, strong) NSMenuItem *chibiMenuItem;
@property (nonatomic, strong) NSMenuItem *animationMenuItem;
@property (nonatomic, copy, nullable) NSString *menuAvatar;
@property (nonatomic, copy, nullable) NSString *menuLanguage;

@property (nonatomic, strong) ThinnySlimeState *latestState;
@property (nonatomic, strong) ThinnySettingsState *latestSettings;
@property (nonatomic, copy, nullable) NSString *lastSpokenKey;
@property (nonatomic, assign) NSTimeInterval lastSpokenAt;
@property (nonatomic, assign) BOOL isAssistantThinking;
@property (nonatomic, assign) BOOL webVoiceCaptureActive;
@property (nonatomic, assign) BOOL alwaysOnMicrophone;
@property (nonatomic, assign) BOOL wakeWordEnabled;
// Counts the wake word changes asked for, so that an old answer cannot undo a newer change.
@property (nonatomic, assign) NSUInteger wakeChangeSerial;
// Counts the microphone returns asked for, so that only the latest one can happen.
@property (nonatomic, assign) NSUInteger standbyReturnToken;
@property (nonatomic, copy, nullable) NSString *lastFinalTranscriptKey;
@property (nonatomic, assign) NSTimeInterval lastFinalTranscriptAt;
// The readiness of the shell (D7): posted again every 60 s, and whether the microphone was
// open just before, so a request that ends posts the readiness whatever closed it.
@property (nonatomic, strong, nullable) NSTimer *readinessTimer;
@property (nonatomic, assign) BOOL voiceWasListening;
// The page a link of the app named before the daemon was connected (a cold start): the console
// opens on it as soon as the connection comes, instead of loading an address nothing answers.
@property (nonatomic, copy, nullable) NSDictionary<NSString *, NSString *> *pendingConsoleQuery;
@end

@implementation AppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    [self setupMainMenu];

    self.latestState = [ThinnySlimeState defaultState];
    self.latestSettings = [ThinnySettingsState defaultSettings];

    self.daemonBridge = [[DaemonBridge alloc] init];
    self.daemonBridge.delegate = self;

    self.voiceController = [[VoiceController alloc] init];
    self.voiceController.delegate = self;
    self.voiceController.daemonBridge = self.daemonBridge;

    self.slimeController = [[SlimePanelController alloc] init];
    self.slimeController.delegate = self;

    self.mainWindowController = [[MainWindowController alloc] init];
    self.mainWindowController.delegate = self;
    self.mainWindowController.daemonBridge = self.daemonBridge;

    // The accent of the controls, the one the rings of the system read with.
    self.inkOverlay = [[ThinnyInkOverlay alloc] initWithAccent:[NSColor controlAccentColor]];

    // The widget of the Mac (D10): the state changes reload its timelines at most once in
    // fifteen seconds, and a bundle moved by hand has its extension registered again. Both run
    // away from the launch: the window must not wait for the system tools.
    self.widgetReloadGate = [[ThinnyWidgetReloadGate alloc] initWithMinimumInterval:15.0];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        ThinnyWidgetEnsureExtensionRegistration([[NSBundle mainBundle] bundlePath]);
    });

    self.hotkeyManager = [[HotkeyManager alloc] init];
    __weak typeof(self) weakSelf = self;
    self.hotkeyManager.onHotkeyPressed = ^{
        [weakSelf handleVoiceToggle];
    };
    [self.hotkeyManager registerOptionSpaceHotkey];
    // The readiness of the shell (D7) asks the hotkey to its manager.
    self.voiceController.hotkeyManager = self.hotkeyManager;

    [self setupStatusBarItem];
    [self.slimeController showSlime];
    [self refreshMenuItems];

    [self.daemonBridge start];

    // The readiness of the shell (D7): at the start, when the app comes back to the front,
    // after each voice request, and every 60 s.
    [self postShellReadinessNow];
    self.readinessTimer = [NSTimer scheduledTimerWithTimeInterval:60.0
                                                           target:self
                                                         selector:@selector(postShellReadinessNow)
                                                         userInfo:nil
                                                          repeats:YES];
}

- (void)applicationWillTerminate:(NSNotification *)notification {
    [self.readinessTimer invalidate];
    self.readinessTimer = nil;
    [self.voiceController stopListeningAndCommit:NO];
    [self.voiceController stopSpeaking];
    [self.hotkeyManager unregisterHotkey];
    [self.daemonBridge stopManagedDaemon];
}

// The readiness of the shell (D7): one post, no retry. An older daemon answers 404 and it is
// dropped by the bridge.
- (void)postShellReadinessNow {
    [self.daemonBridge postShellReadiness:[self.voiceController readiness]];
}

- (void)applicationDidBecomeActive:(NSNotification *)notification {
    [self postShellReadinessNow];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    return NO;
}

- (void)application:(NSApplication *)application openURLs:(NSArray<NSURL *> *)urls {
    for (NSURL *url in urls) {
        if (![url.scheme.lowercaseString isEqualToString:@"thinnytt"]) {
            continue;
        }
        NSString *host = url.host.lowercaseString ?: @"";
        ThinnyVoiceLog(@"url %@", host);
        NSURLComponents *components = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
        NSMutableDictionary<NSString *, NSString *> *query = [NSMutableDictionary dictionary];
        for (NSURLQueryItem *item in components.queryItems) {
            if (item.name && item.value) {
                query[item.name] = item.value;
            }
        }

        // A link of the app names a page by its host and the first section of its path:
        // thinnytt://project/<id> opens a project, thinnytt://report/<id of a task> opens the page
        // of a task on the report tab of its session (see links.ts, in the shared package). The
        // hosts of before keep their query: a session is named by `session`.
        BOOL pageLink = [host isEqualToString:@"dashboard"] || [host isEqualToString:@"open"] ||
                        [host isEqualToString:@"project"] || [host isEqualToString:@"report"];
        NSDictionary<NSString *, NSString *> *named = nil;
        if ([host isEqualToString:@"dashboard"] || [host isEqualToString:@"open"]) {
            NSString *sessionId = query[@"session"];
            if (sessionId.length > 0) {
                named = @{ @"session" : sessionId };
            }
        } else if ([host isEqualToString:@"project"] || [host isEqualToString:@"report"]) {
            NSString *section = ThinnyFirstPathSection(url);
            if (section.length > 0) {
                named = @{ host : section };
            }
        }

        if (pageLink) {
            [self openConsoleOnQuery:named];
        } else if ([host isEqualToString:@"close-dashboard"] || [host isEqualToString:@"close"]) {
            [self.mainWindowController closeWindow];
        } else if ([host isEqualToString:@"drawer"]) {
            [self.slimeController toggleDrawer];
        } else if ([host isEqualToString:@"slime"]) {
            [self.slimeController showSlime];
            [self refreshMenuItems];
        } else if ([host isEqualToString:@"voice"]) {
            [self handleVoiceToggle];
        } else if ([host isEqualToString:@"speak"]) {
            NSString *text = query[@"text"] ?: @"";
            NSString *lang = query[@"lang"] ?: self.latestSettings.language;
            if (text.length > 0) {
                [self.voiceController speakText:text language:lang];
            }
        } else if ([host isEqualToString:@"wake-test"]) {
            [self runWakeSelfTest];
        }
    }
}

// A link of the app opens the console on the page it names. At a cold start the link comes
// before the daemon listens: the page then waits for the connection and opens as soon as it
// comes, instead of loading an address nothing answers yet.
- (void)openConsoleOnQuery:(nullable NSDictionary<NSString *, NSString *> *)query {
    if (query.count > 0 && !self.daemonBridge.isConnected) {
        self.pendingConsoleQuery = query;
        return;
    }
    [self.mainWindowController showWindowAtQuery:query];
}

#pragma mark - Standard Edit / Window Menu (Enables Copy/Paste/Close shortcuts)

- (void)setupMainMenu {
    NSMenu *mainMenu = [[NSMenu alloc] initWithTitle:@"MainMenu"];

    NSMenuItem *appItem = [[NSMenuItem alloc] init];
    NSMenu *appMenu = [[NSMenu alloc] initWithTitle:@"ThinnyTT"];
    [appMenu addItemWithTitle:@"Quit ThinnyTT" action:@selector(terminate:) keyEquivalent:@"q"];
    appItem.submenu = appMenu;
    [mainMenu addItem:appItem];

    NSMenuItem *editItem = [[NSMenuItem alloc] init];
    NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"Edit"];
    [editMenu addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
    [editMenu addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
    [editMenu addItem:[NSMenuItem separatorItem]];
    [editMenu addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    editItem.submenu = editMenu;
    [mainMenu addItem:editItem];

    NSMenuItem *windowItem = [[NSMenuItem alloc] init];
    NSMenu *windowMenu = [[NSMenu alloc] initWithTitle:@"Window"];
    [windowMenu addItemWithTitle:@"Close Window" action:@selector(performClose:) keyEquivalent:@"w"];
    windowItem.submenu = windowMenu;
    [mainMenu addItem:windowItem];

    NSApp.mainMenu = mainMenu;
}

#pragma mark - Menu Bar Status Item

- (NSImage *)makeMenuBarSlimeTemplateImage {
    NSSize size = NSMakeSize(18, 18);
    NSImage *image = [NSImage imageWithSize:size flipped:NO drawingHandler:^BOOL(NSRect dstRect) {
        CGContextRef ctx = [[NSGraphicsContext currentContext] CGContext];
        if (!ctx) {
            return NO;
        }
        CGFloat cx = 9.0;
        CGFloat baseY = 3.2;
        CGFloat topY = 14.8;
        CGFloat rx = 6.8;

        CGMutablePathRef body = CGPathCreateMutable();
        CGPathMoveToPoint(body, NULL, cx - rx * 0.72, baseY);
        CGPathAddCurveToPoint(body, NULL, cx - rx * 1.05, baseY + 3.0, cx - rx * 0.92, topY - 1.5, cx, topY);
        CGPathAddCurveToPoint(body, NULL, cx + rx * 0.92, topY - 1.5, cx + rx * 1.05, baseY + 3.0, cx + rx * 0.72, baseY);
        CGPathAddCurveToPoint(body, NULL, cx + rx * 0.30, baseY - 1.4, cx - rx * 0.30, baseY - 1.4, cx - rx * 0.72, baseY);
        CGPathCloseSubpath(body);

        CGContextSetFillColorWithColor(ctx, [NSColor blackColor].CGColor);
        CGContextAddPath(ctx, body);
        CGContextFillPath(ctx);
        CGPathRelease(body);

        // Cut out two eyes using destination-out so template mask shows crisp eyes
        CGContextSetBlendMode(ctx, kCGBlendModeClear);
        CGContextFillEllipseInRect(ctx, CGRectMake(cx - 3.6, 8.2, 2.2, 2.6));
        CGContextFillEllipseInRect(ctx, CGRectMake(cx + 1.4, 8.2, 2.2, 2.6));
        CGContextSetBlendMode(ctx, kCGBlendModeNormal);
        return YES;
    }];
    image.template = YES;
    return image;
}

- (void)setupStatusBarItem {
    self.statusItem = [[NSStatusBar systemStatusBar] statusItemWithLength:NSVariableStatusItemLength];
    self.statusItem.button.image = [self makeMenuBarSlimeTemplateImage];
    self.statusItem.button.toolTip = @"ThinnyTT";

    NSMenu *menu = [[NSMenu alloc] initWithTitle:@"ThinnyTT"];

    self.statusSummaryItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextConnecting)
                                                        action:nil
                                                 keyEquivalent:@""];
    self.statusSummaryItem.enabled = NO;
    [menu addItem:self.statusSummaryItem];

    [menu addItem:[NSMenuItem separatorItem]];

    NSMenuItem *talkItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextTalkToAssistant)
                                                      action:@selector(menuTalkToAssistant:)
                                               keyEquivalent:@""];
    talkItem.target = self;
    [menu addItem:talkItem];
    self.talkMenuItem = talkItem;

    NSMenuItem *openItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextOpenWindow)
                                                      action:@selector(menuOpenControlPlane:)
                                               keyEquivalent:@""];
    openItem.target = self;
    [menu addItem:openItem];

    self.toggleSlimeMenuItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextHideSlime)
                                                          action:@selector(menuToggleSlime:)
                                                   keyEquivalent:@""];
    self.toggleSlimeMenuItem.target = self;
    [menu addItem:self.toggleSlimeMenuItem];

    self.languageMenuItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextLangLabel)
                                                       action:@selector(menuToggleLanguage:)
                                                keyEquivalent:@""];
    self.languageMenuItem.target = self;
    [menu addItem:self.languageMenuItem];

    // The chibi and its clips: their lines are built by refreshChibiMenus, as they follow the setting.
    self.chibiMenuItem = [[NSMenuItem alloc] initWithTitle:ThinnyChibiWord() action:nil keyEquivalent:@""];
    [menu addItem:self.chibiMenuItem];

    self.animationMenuItem = [[NSMenuItem alloc] initWithTitle:ThinnyChibiAnimationWord() action:nil keyEquivalent:@""];
    [menu addItem:self.animationMenuItem];

    self.alwaysOnMicMenuItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextAlwaysOnMic)
                                                          action:@selector(menuToggleAlwaysOnMic:)
                                                   keyEquivalent:@""];
    self.alwaysOnMicMenuItem.target = self;
    [menu addItem:self.alwaysOnMicMenuItem];

    self.wakeWordMenuItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextWakeWord)
                                                       action:@selector(menuToggleWakeWord:)
                                                keyEquivalent:@""];
    self.wakeWordMenuItem.target = self;
    [menu addItem:self.wakeWordMenuItem];

    NSMenuItem *syncItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextSync)
                                                      action:@selector(menuSyncSessions:)
                                               keyEquivalent:@""];
    syncItem.target = self;
    [menu addItem:syncItem];

    [menu addItem:[NSMenuItem separatorItem]];

    NSMenuItem *quitItem = [[NSMenuItem alloc] initWithTitle:ThinnyT(ThinnyTextQuit)
                                                      action:@selector(menuQuit:)
                                               keyEquivalent:@"q"];
    quitItem.target = self;
    [menu addItem:quitItem];

    self.statusItem.menu = menu;
}

- (void)refreshMenuItems {
    NSInteger openCount = self.latestState.activeSessionCount;
    if (!self.daemonBridge.isConnected) {
        self.statusSummaryItem.title = [NSString stringWithFormat:@"ThinnyTT: %@", ThinnyT(ThinnyTextConnecting)];
    } else {
        self.statusSummaryItem.title = ThinnyTF(ThinnyTextStatusSummary, @(openCount));
        if (self.latestState.pendingApprovalCount > 0) {
            self.statusSummaryItem.title = [NSString stringWithFormat:@"%@, %@",
                                            self.statusSummaryItem.title,
                                            ThinnyTF(ThinnyTextApprovalCount, @(self.latestState.pendingApprovalCount))];
        }
    }

    self.toggleSlimeMenuItem.title = self.slimeController.isSlimeVisible ? ThinnyT(ThinnyTextHideSlime) : ThinnyT(ThinnyTextShowSlime);

    // Menu label names the language in its own words, so it stays readable whichever language is active
    NSString *langCode = (self.latestSettings.language ?: @"fr").lowercaseString;
    NSString *langDisplay = [langCode isEqualToString:@"en"] ? @"English"
                          : ([langCode isEqualToString:@"auto"] ? @"Auto" : @"Fran\u00e7ais");
    self.languageMenuItem.title = [NSString stringWithFormat:@"%@ (%@)",
                                   [NSString stringWithFormat:@"%@: %@", ThinnyT(ThinnyTextLangLabel), langDisplay],
                                   ThinnyT(ThinnyTextSwitch)];

    [self refreshChibiMenus];

    self.alwaysOnMicMenuItem.state = self.alwaysOnMicrophone ? NSControlStateValueOn : NSControlStateValueOff;
    self.wakeWordMenuItem.title = ThinnyT(ThinnyTextWakeWord);
    self.wakeWordMenuItem.state = (self.alwaysOnMicrophone && self.wakeWordEnabled) ? NSControlStateValueOn : NSControlStateValueOff;
    self.wakeWordMenuItem.enabled = self.alwaysOnMicrophone;
    self.talkMenuItem.title = ThinnyT(ThinnyTextTalkToAssistant);
}

#pragma mark - Menu Bar Actions

- (void)menuTalkToAssistant:(id)sender {
    [self handleVoiceToggle];
}

- (void)menuToggleWakeWord:(id)sender {
    [self applyWakeWordEnabled:!self.wakeWordEnabled];
}

- (void)menuOpenControlPlane:(id)sender {
    [self.mainWindowController showWindowWithSessionId:nil];
}

- (void)menuToggleSlime:(id)sender {
    [self.slimeController toggleSlimeVisibility];
    [self refreshMenuItems];
}

- (void)menuToggleLanguage:(id)sender {
    [self handleLanguageToggle];
}

- (void)menuToggleAlwaysOnMic:(id)sender {
    [self applyAlwaysOnMicrophone:!self.alwaysOnMicrophone];
}

// Keeps the microphone armed between orders. The assistant still cuts the mic while it speaks
// (so it never hears itself) and re-arms it once the reply is done.
- (void)applyAlwaysOnMicrophone:(BOOL)enabled {
    self.alwaysOnMicrophone = enabled;
    self.latestSettings.alwaysOnMicrophone = enabled;
    self.voiceController.continuousListening = enabled;
    [self refreshMenuItems];

    __weak typeof(self) weakSelf = self;
    [self.daemonBridge updateSettings:@{ @"alwaysOnMicrophone": @(enabled) } completion:^(ThinnySettingsState * _Nullable settings, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || !settings) {
            return;
        }
        // Keep the authoritative daemon value, but never let a stale response turn the mode back on
        if (!strongSelf.alwaysOnMicrophone) {
            settings.alwaysOnMicrophone = NO;
        }
        strongSelf.latestSettings = settings;
        strongSelf.voiceController.continuousListening = settings.alwaysOnMicrophone;
        [strongSelf.slimeController updateSettings:settings];
        [strongSelf refreshMenuItems];
    }];

    if (enabled) {
        if ([self.voiceController.state isEqualToString:@"idle"]) {
            if (self.wakeWordEnabled) {
                [self.voiceController enterStandby];
            } else {
                [self.voiceController startListening];
            }
        }
    } else if ([self voiceControllerIsArmed]) {
        [self.voiceController stopListeningAndCommit:NO];
    }
}

// With the wake word the armed microphone waits for "hello <name>"; without it every sentence
// said near the microphone is an order.
- (void)applyWakeWordEnabled:(BOOL)enabled {
    self.wakeWordEnabled = enabled;
    self.latestSettings.wakeWordEnabled = enabled;
    self.voiceController.wakeWordEnabled = enabled;
    [self refreshMenuItems];

    self.wakeChangeSerial += 1;
    NSUInteger serial = self.wakeChangeSerial;
    __weak typeof(self) weakSelf = self;
    [self.daemonBridge updateSettings:@{ @"wakeWordEnabled": @(enabled) } completion:^(ThinnySettingsState * _Nullable settings, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        // A newer change was asked for meanwhile: its answer is the one that counts
        if (!strongSelf || !settings || serial != strongSelf.wakeChangeSerial) {
            return;
        }
        strongSelf.latestSettings = settings;
        strongSelf.voiceController.wakeWordEnabled = settings.wakeWordEnabled;
        [strongSelf.slimeController updateSettings:settings];
        [strongSelf refreshMenuItems];
    }];

    if (!self.alwaysOnMicrophone) {
        return;
    }
    [self applyMicrophoneMode];
}

// YES while the microphone is open: an order is being taken, or the wake phrase is waited for.
- (BOOL)voiceControllerIsArmed {
    NSString *state = self.voiceController.state;
    return [state isEqualToString:@"listening"] || [state isEqualToString:@"standby"];
}

// Brings the microphone in line with the settings: released, waiting for the wake phrase, or open
// to every sentence. A reply being prepared or spoken re-arms the microphone by itself.
- (void)applyMicrophoneMode {
    NSString *state = self.voiceController.state;
    ThinnyVoiceLog(@"microphone mode: armed=%d wake=%d state=%@ thinking=%d web=%d",
                   self.alwaysOnMicrophone, self.wakeWordEnabled, state, self.isAssistantThinking, self.webVoiceCaptureActive);
    if (!self.alwaysOnMicrophone) {
        if ([self voiceControllerIsArmed] && !self.webVoiceCaptureActive) {
            [self.voiceController stopListeningAndCommit:NO];
        }
        return;
    }
    if (self.isAssistantThinking || self.webVoiceCaptureActive || [state isEqualToString:@"speaking"]) {
        return;
    }
    if (self.wakeWordEnabled) {
        if (![state isEqualToString:@"standby"]) {
            // What was being taken as an order is dropped: from now on the wake phrase comes first
            [self.voiceController restartStandby];
        }
    } else if ([state isEqualToString:@"standby"]) {
        [self.voiceController stopListeningAndCommit:NO];
        [self.voiceController startListening];
    } else if ([state isEqualToString:@"idle"]) {
        [self.voiceController startListening];
    }
}

// Brings back an armed microphone left idle: a reply that was not spoken, a failed request, an
// order cut short. A spoken reply re-arms it by itself, and this short wait lets a reply that is
// about to be spoken start first, so the microphone is not armed and cut again in the same beat.
- (void)scheduleArmedMicrophoneReturn {
    if (!self.alwaysOnMicrophone) {
        return;
    }
    self.standbyReturnToken += 1;
    NSUInteger token = self.standbyReturnToken;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || token != strongSelf.standbyReturnToken || !strongSelf.alwaysOnMicrophone) {
            return;
        }
        if (strongSelf.isAssistantThinking || strongSelf.webVoiceCaptureActive) {
            return;
        }
        if (![strongSelf.voiceController.state isEqualToString:@"idle"]) {
            return;
        }
        ThinnyVoiceLog(@"armed microphone brought back in state %@", strongSelf.voiceController.state);
        if (strongSelf.wakeWordEnabled) {
            [strongSelf.voiceController enterStandby];
        } else {
            [strongSelf.voiceController startListening];
        }
    });
}

// Says the wake phrase through the speakers once and checks that the assistant wakes by itself.
// The result stays as the slime text and subtitle until the next voice state.
- (void)runWakeSelfTest {
    if (!self.alwaysOnMicrophone || !self.wakeWordEnabled) {
        [self reportWakeTest:ThinnyT(ThinnyTextWakeTestOff)];
        return;
    }
    [self.voiceController runWakeSelfTestWithCompletion:^(BOOL woke, NSString *heard) {
        NSString *report;
        if (woke) {
            report = ThinnyTF(ThinnyTextWakeTestHeard, heard);
        } else if ([heard isEqualToString:@"disabled"]) {
            report = ThinnyT(ThinnyTextWakeTestOff);
        } else if ([heard isEqualToString:@"not-armed"]) {
            report = ThinnyT(ThinnyTextWakeTestNotArmed);
        } else if ([heard isEqualToString:@"synthesis"] || [heard isEqualToString:@"player"]) {
            report = ThinnyTF(ThinnyTextWakeTestFailed, heard);
        } else if (heard.length > 0) {
            // The standby heard the speakers but made something else of it
            report = ThinnyTF(ThinnyTextWakeTestHeardInstead, heard);
        } else {
            report = ThinnyTF(ThinnyTextWakeTestMissed, self.voiceController.assistantName);
        }
        // The test ends on a standby being re-armed: its state changes pass before the result
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.6 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [self reportWakeTest:report];
        });
    }];
}

- (void)reportWakeTest:(NSString *)report {
    [self.slimeController updateAssistantDisplayText:report isLiveTranscript:NO];
    [self publishVoiceState:self.voiceController.state ?: @"idle" subtitle:report];
}

// Shows the voice state on the slime, sends it to the daemon and to the web page. While the
// assistant is thinking, an idle or standby microphone is shown as thinking. Standby sends no line of its
// own: the phrase to say is in the drawer, and the line under the slime stays free for what
// asks for attention (a result, an approval, a running session).
- (void)publishVoiceState:(NSString *)state subtitle:(nullable NSString *)subtitle {
    BOOL quiet = [state isEqualToString:@"idle"] || [state isEqualToString:@"standby"];
    NSString *effective = (quiet && self.isAssistantThinking) ? @"thinking" : state;
    [self.slimeController updateVoiceState:effective];
    [self.daemonBridge sendVoiceState:effective subtitle:subtitle];
    [self.mainWindowController notifyWebVoiceState:effective transcript:nil];
}

// The two menus of the chibi are rebuilt when the chibi or the language changed: each line carries
// a figure, and their words follow the language.
- (void)refreshChibiMenus {
    NSString *avatar = ThinnyChibiIdentifier(self.latestSettings.avatar);
    NSString *language = self.latestSettings.language ?: @"fr";
    if ([avatar isEqualToString:self.menuAvatar] && [language isEqualToString:self.menuLanguage]) {
        return;
    }
    self.menuAvatar = avatar;
    self.menuLanguage = language;
    self.chibiMenuItem.title = ThinnyChibiWord();
    self.animationMenuItem.title = ThinnyChibiAnimationWord();
    self.chibiMenuItem.submenu = ThinnyChibiChooseMenu(avatar, self, @selector(menuChooseChibi:));
    self.animationMenuItem.submenu = ThinnyChibiClipMenu(avatar, self, @selector(menuPlayClip:));
}

- (void)menuChooseChibi:(id)sender {
    [self applyAvatarChange:[sender representedObject]];
}

- (void)menuPlayClip:(id)sender {
    // A clip plays on the chibi shown: hidden, there is nothing to play it on.
    if (self.slimeController.isSlimeVisible) {
        [self.slimeController playClip:[sender representedObject]];
    }
}

- (void)applyAvatarChange:(NSString *)avatar {
    NSString *next = ThinnyChibiIdentifier(avatar);
    if ([next isEqualToString:ThinnyChibiIdentifier(self.latestSettings.avatar)]) {
        return;
    }
    // The chibi changes at once; the daemon keeps the setting and answers with the settings.
    self.latestSettings.avatar = next;
    [self.slimeController updateSettings:self.latestSettings];
    [self refreshMenuItems];

    __weak typeof(self) weakSelf = self;
    [self.daemonBridge updateSettings:@{ @"avatar": next } completion:^(ThinnySettingsState * _Nullable settings, NSError * _Nullable error) {
        if (settings) {
            weakSelf.latestSettings = settings;
            [weakSelf.slimeController updateSettings:settings];
            [weakSelf refreshMenuItems];
        }
    }];
}

- (void)menuSyncSessions:(id)sender {
    [self.daemonBridge triggerDiscovery:nil];
}

- (void)menuQuit:(id)sender {
    [NSApp terminate:nil];
}

#pragma mark - Core Orchestration Actions

- (void)handleVoiceToggle {
    if (!self.slimeController.isSlimeVisible) {
        [self.slimeController showSlime];
        [self refreshMenuItems];
    }
    if ([self.voiceController.state isEqualToString:@"speaking"]) {
        // Barge-in: interrupt the assistant and take the next order
        [self.voiceController stopSpeaking];
        [self.voiceController startListening];
        return;
    }
    if ([self.voiceController.state isEqualToString:@"standby"]) {
        // The hotkey does away with the wake phrase: the order is taken at once
        [self.voiceController startListening];
        return;
    }
    if (self.alwaysOnMicrophone && [self.voiceController.state isEqualToString:@"listening"]) {
        // In continuous mode the hotkey means "pause listening" rather than "commit now"
        if (self.wakeWordEnabled) {
            // Back to the wake phrase; what was being said is not sent
            [self.voiceController restartStandby];
        } else {
            [self applyAlwaysOnMicrophone:NO];
        }
        return;
    }
    // The tap and the hold (D1): the order begins at the press and the key is watched.
    [self.voiceController beginHotkeyRequest];
}

- (void)handleLanguageToggle {
    NSString *current = (self.latestSettings.language ?: @"fr").lowercaseString;
    NSString *next = [current isEqualToString:@"en"] ? @"fr" : @"en";
    [self applyLanguageChange:next];
}

- (void)applyLanguageChange:(NSString *)language {
    self.latestSettings.language = language;
    self.voiceController.language = language;
    [self.slimeController updateSettings:self.latestSettings];
    [self refreshMenuItems];

    __weak typeof(self) weakSelf = self;
    [self.daemonBridge updateSettings:@{ @"language": language } completion:^(ThinnySettingsState * _Nullable settings, NSError * _Nullable error) {
        if (settings) {
            weakSelf.latestSettings = settings;
            weakSelf.voiceController.language = settings.language;
            [weakSelf.slimeController updateSettings:settings];
            [weakSelf refreshMenuItems];
        }
    }];
}

- (void)submitAssistantMessage:(NSString *)text source:(NSString *)source {
    NSString *trimmed = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (trimmed.length == 0) {
        return;
    }

    self.isAssistantThinking = YES;
    [self.slimeController updateVoiceState:@"thinking"];
    [self.slimeController updateAssistantDisplayText:ThinnyTF(ThinnyTextQuickThinkingAbout, trimmed) isLiveTranscript:NO];
    [self.mainWindowController notifyWebVoiceState:@"thinking" transcript:trimmed];

    __weak typeof(self) weakSelf = self;
    // The meta of the voice request (D3) rides with an order that was spoken. The controller
    // keeps it until the next request begins, so a cloud transcription carries its own.
    NSDictionary *voiceMeta = [source isEqualToString:@"voice"] ? self.voiceController.lastRequestMeta : nil;
    [self.daemonBridge sendAssistantMessage:trimmed
                                language:self.latestSettings.language
                                  source:source
                                    meta:voiceMeta
                              completion:^(NSDictionary * _Nullable response, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        strongSelf.isAssistantThinking = NO;
        // Standby sends no state change of its own when the thinking ends
        if ([strongSelf.voiceController.state isEqualToString:@"idle"] || [strongSelf.voiceController.state isEqualToString:@"standby"]) {
            [strongSelf publishVoiceState:strongSelf.voiceController.state subtitle:nil];
        }

        if (error) {
            NSString *errMsg = ThinnyTF(ThinnyTextAssistantError, error.localizedDescription ?: @"request failed");
            [strongSelf.slimeController updateAssistantDisplayText:errMsg isLiveTranscript:NO];
            [strongSelf scheduleArmedMicrophoneReturn];
            return;
        }

        ThinnyAssistantSpeech *reply = [ThinnyAssistantSpeech fromDictionary:response ?: @{}];
        if (reply) {
            [strongSelf.slimeController updateAssistantDisplayText:reply.text isLiveTranscript:NO];
            [strongSelf speakAssistantReplyOnce:reply];
            if (reply.speechText.length > 0 && strongSelf.latestSettings.ttsEnabled && strongSelf.latestSettings.autoSpeakReplies) {
                // Spoken, or already being spoken: the end of the reply re-arms the microphone
                return;
            }
        }
        [strongSelf scheduleArmedMicrophoneReturn];
    }];
}

// Single speaking path for the replies of the assistant. The same reply reaches the shell through
// the HTTP response AND the WebSocket assistant.speak event; both carry the same speakId, so whichever
// arrives first speaks and the other one is dropped.
- (void)speakAssistantReplyOnce:(ThinnyAssistantSpeech *)reply {
    if (!self.latestSettings.ttsEnabled || !self.latestSettings.autoSpeakReplies) {
        return;
    }
    if (reply.speechText.length == 0) {
        return;
    }

    NSString *dedupeKey = reply.speakId;
    if (dedupeKey.length == 0) {
        dedupeKey = reply.messageId;
    }
    if (dedupeKey.length == 0) {
        // Older daemon without ids: dedupe on the spoken content itself
        dedupeKey = [NSString stringWithFormat:@"%@|%@", reply.language ?: @"", reply.speechText];
    }

    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    // Same reply delivered twice: never speak it again. After a long pause the same text is
    // allowed again so the assistant can legitimately repeat an answer later in the conversation.
    if (self.lastSpokenKey.length > 0 && [self.lastSpokenKey isEqualToString:dedupeKey] && (now - self.lastSpokenAt) < 30.0) {
        return;
    }
    self.lastSpokenKey = dedupeKey;
    self.lastSpokenAt = now;
    [self.voiceController speakText:reply.speechText language:reply.language];
}

#pragma mark - DaemonBridgeDelegate

- (void)daemonBridgeDidConnect:(DaemonBridge *)bridge {
    [self refreshMenuItems];
    // The post of the start leaves before the daemon answers and is lost (D7): the daemon gets
    // the readiness of the shell as soon as it is connected, and again after each reconnection.
    [self postShellReadinessNow];
    // The page a link of the app named while nothing listened yet opens now that the daemon answers.
    if (self.pendingConsoleQuery) {
        NSDictionary<NSString *, NSString *> *query = self.pendingConsoleQuery;
        self.pendingConsoleQuery = nil;
        [self.mainWindowController showWindowAtQuery:query];
    }
}

- (void)daemonBridgeDidDisconnect:(DaemonBridge *)bridge {
    [self refreshMenuItems];
}

- (void)daemonBridge:(DaemonBridge *)bridge didReceiveSlimeState:(ThinnySlimeState *)state {
    self.latestState = state;
    [self.slimeController updateSlimeState:state];
    [self refreshMenuItems];
    [self reloadWidgetTimelinesIfNeededForState:state];
}

// The widget of the Mac reads the glance of its own container: the shell only tells WidgetKit
// to look again, when one of the three counts or the last result changed, at most once in
// fifteen seconds. Without the Swift helper of the build (no swiftc on the machine) the weak
// symbol stays nil and nothing happens. A rehearsal bundle (the marker of THINNY_BUILD_DIR)
// does neither: it never registers itself and never drives the timelines.
- (void)reloadWidgetTimelinesIfNeededForState:(ThinnySlimeState *)state {
    if (ThinnyWidgetBundleIsRehearsal([[NSBundle mainBundle] bundlePath])) {
        if (!self.widgetRehearsalLogged) {
            self.widgetRehearsalLogged = YES;
            ThinnyVoiceLog(@"widget reload: rehearsal bundle (THINNY_BUILD_DIR), the timelines are left alone");
        }
        return;
    }
    NSString *signature = ThinnyWidgetGlanceSignature(state);
    if (![self.widgetReloadGate shouldReloadForSignature:signature atTime:[NSDate timeIntervalSinceReferenceDate]]) {
        return;
    }
    if (thinny_widget_reload_timelines) {
        thinny_widget_reload_timelines();
    }
}

- (void)daemonBridge:(DaemonBridge *)bridge didReceiveSettings:(ThinnySettingsState *)settings {
    BOOL micModeChanged = (settings.alwaysOnMicrophone != self.alwaysOnMicrophone);
    BOOL wakeModeChanged = (settings.wakeWordEnabled != self.wakeWordEnabled);
    BOOL nameChanged = ![settings.assistantName isEqualToString:self.voiceController.assistantName];
    // The whole native interface follows the language of the assistant: drawer labels, buttons, menus.
    ThinnySetInterfaceLanguage(settings.language);
    ThinnySetAssistantName(settings.assistantName);
    ThinnyVoiceLog(@"settings received: always-on=%d wake=%d voice mode=%@",
                   settings.alwaysOnMicrophone, settings.wakeWordEnabled, settings.voiceMode);
    self.latestSettings = settings;
    self.voiceController.language = settings.language;
    self.voiceController.voiceMode = settings.voiceMode;
    self.voiceController.ttsEnabled = settings.ttsEnabled;
    self.voiceController.assistantName = settings.assistantName;
    self.alwaysOnMicrophone = settings.alwaysOnMicrophone;
    self.wakeWordEnabled = settings.wakeWordEnabled;
    self.voiceController.continuousListening = settings.alwaysOnMicrophone;
    self.voiceController.wakeWordEnabled = settings.wakeWordEnabled;
    [self.slimeController updateSettings:settings];
    [self.slimeController refreshLocalizedStrings];
    [self refreshMenuItems];
    // Load voice assets up front so the first spoken reply starts without a hiccup
    [self.voiceController primeSynthesizerForLanguage:settings.language];

    if (nameChanged && [self.voiceController.state isEqualToString:@"standby"]) {
        // The standby recogniser is told the name it listens for now
        [self.voiceController enterStandby];
    }

    // Setting changed from the Control Panel, the menu bar or restored at launch: arm or release the mic
    if (micModeChanged || wakeModeChanged) {
        [self applyMicrophoneMode];
    }
}

- (void)daemonBridge:(DaemonBridge *)bridge didReceiveAssistantSpeech:(ThinnyAssistantSpeech *)speech {
    [self.slimeController updateAssistantDisplayText:speech.text isLiveTranscript:NO];
    [self speakAssistantReplyOnce:speech];
}

- (void)daemonBridge:(DaemonBridge *)bridge didReceiveAssistantMessage:(ThinnyAssistantSpeech *)message {
    // Text only: the speech of the assistant is handled exclusively by assistant.speak and the HTTP reply path
    [self.slimeController updateAssistantDisplayText:message.text isLiveTranscript:NO];
}

- (void)daemonBridge:(DaemonBridge *)bridge didReceiveApprovalCreated:(ThinnyApprovalItem *)approval {
    NSString *notice = ThinnyTF(ThinnyTextApprovalNeededFor, [NSString stringWithFormat:@"%@ - %@", approval.toolName, approval.itemDescription]);
    [self.slimeController updateAssistantDisplayText:notice isLiveTranscript:NO];
    if (self.slimeController.isSlimeVisible && !self.slimeController.isDrawerOpen) {
        [self.slimeController openDrawer];
    }
}

- (void)daemonBridge:(DaemonBridge *)bridge didReceiveInk:(NSDictionary *)event {
    [self.inkOverlay apply:event];
}

#pragma mark - VoiceControllerDelegate

- (void)voiceController:(VoiceController *)controller didChangeState:(NSString *)state {
    BOOL wasListening = self.voiceWasListening;
    self.voiceWasListening = [state isEqualToString:@"listening"];
    [self publishVoiceState:state subtitle:nil];
    if (wasListening && ![state isEqualToString:@"listening"]) {
        // A voice request is over, whatever ended it (D7): the readiness is posted again.
        [self postShellReadinessNow];
    }
    if ([state isEqualToString:@"listening"]) {
        [self.slimeController updateAssistantDisplayText:@"..." isLiveTranscript:YES];
        if (self.webVoiceCaptureActive) {
            [self.mainWindowController notifyWebVoiceEventType:@"listening" text:nil error:nil];
        }
    } else if ([state isEqualToString:@"idle"]) {
        if (self.webVoiceCaptureActive) {
            self.webVoiceCaptureActive = NO;
            [self.mainWindowController notifyWebVoiceEventType:@"idle" text:nil error:nil];
        }
        // Cloud mode: the order is still being transcribed at this point, and its reply brings
        // the microphone back.
        if (![self.latestSettings.voiceMode isEqualToString:@"cloud"]) {
            [self scheduleArmedMicrophoneReturn];
        }
    }
}

- (void)voiceController:(VoiceController *)controller didUpdateAudioLevel:(float)level {
    [self.slimeController updateAudioLevel:level];
}

- (void)voiceController:(VoiceController *)controller didPartialTranscript:(NSString *)transcript {
    [self.slimeController updateAssistantDisplayText:transcript isLiveTranscript:YES];
    [self.mainWindowController notifyWebVoiceState:@"listening" transcript:transcript];
    if (self.webVoiceCaptureActive) {
        [self.mainWindowController notifyWebVoiceEventType:@"partial" text:transcript error:nil];
    }
}

// The partial with its request (D2): it goes to the daemon as soon as it changes, so the
// shortcuts run while the order is still being spoken.
- (void)voiceController:(VoiceController *)controller
 didPartialTranscript:(NSString *)transcript
             requestId:(NSString *)requestId
                    seq:(NSInteger)seq {
    [self.daemonBridge sendVoicePartial:transcript requestId:requestId seq:seq];
}

// The one clock the shell alone sees (D4): the Slime left listening.
- (void)voiceController:(VoiceController *)controller
               didClock:(NSString *)clock
              requestId:(NSString *)requestId {
    [self.daemonBridge sendVoiceClock:clock requestId:requestId];
}

- (void)voiceController:(VoiceController *)controller didFinalTranscript:(NSString *)transcript {
    if (self.webVoiceCaptureActive) {
        self.webVoiceCaptureActive = NO;
        [self.mainWindowController notifyWebVoiceEventType:@"final" text:transcript error:nil];
        return;
    }

    // The same dictated sentence can be delivered twice (final result + end-of-audio commit).
    // Submit it to the assistant only once per short window.
    NSString *clean = [transcript stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (clean.length == 0) {
        [self scheduleArmedMicrophoneReturn];
        return;
    }
    NSString *lowerKey = clean.lowercaseString;
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if (self.lastFinalTranscriptKey.length > 0 && [self.lastFinalTranscriptKey isEqualToString:lowerKey] && (now - self.lastFinalTranscriptAt) < 4.0) {
        return;
    }
    self.lastFinalTranscriptKey = lowerKey;
    self.lastFinalTranscriptAt = now;
    [self submitAssistantMessage:clean source:@"voice"];
}

- (void)voiceController:(VoiceController *)controller didFailWithError:(NSString *)message {
    [self.slimeController updateAssistantDisplayText:message isLiveTranscript:NO];
    // The failure is said once: the microphone is not brought back to fail the same way again
    self.standbyReturnToken += 1;
    [self postShellReadinessNow];
    if (self.webVoiceCaptureActive) {
        self.webVoiceCaptureActive = NO;
        [self.mainWindowController notifyWebVoiceEventType:@"error" text:nil error:message];
    }
}

#pragma mark - SlimePanelControllerDelegate

- (void)slimePanelDidRequestToggleVoice:(SlimePanelController *)controller {
    [self handleVoiceToggle];
}

- (void)slimePanel:(SlimePanelController *)controller didSubmitAssistantPrompt:(NSString *)prompt {
    [self submitAssistantMessage:prompt source:@"text"];
}

- (void)slimePanel:(SlimePanelController *)controller didRequestOpenDashboardWithSessionId:(nullable NSString *)sessionId {
    [self.mainWindowController showWindowWithSessionId:sessionId];
}

- (void)slimePanel:(SlimePanelController *)controller didRequestResolveApproval:(NSString *)approvalId decision:(NSString *)decision {
    [self.daemonBridge resolveApproval:approvalId decision:decision completion:nil];
}

- (void)slimePanelDidRequestToggleLanguage:(SlimePanelController *)controller {
    [self handleLanguageToggle];
}

- (void)slimePanelDidRequestSyncSessions:(SlimePanelController *)controller {
    [self.daemonBridge triggerDiscovery:nil];
}

- (void)slimePanelDidRequestHideSlime:(SlimePanelController *)controller {
    [self.slimeController hideSlime];
    [self refreshMenuItems];
}

- (void)slimePanel:(SlimePanelController *)controller didRequestAvatar:(NSString *)avatar {
    [self applyAvatarChange:avatar];
}

#pragma mark - MainWindowControllerDelegate

- (void)mainWindowDidRequestToggleVoice:(MainWindowController *)controller {
    self.webVoiceCaptureActive = NO;
    [self handleVoiceToggle];
}

- (void)mainWindow:(MainWindowController *)controller didRequestStartVoiceWithLanguage:(nullable NSString *)language {
    if (language.length > 0) {
        self.voiceController.language = language;
    }
    self.webVoiceCaptureActive = YES;
    [self.voiceController stopSpeaking];
    [self.voiceController startListening];
}

- (void)mainWindowDidRequestStopVoice:(MainWindowController *)controller {
    self.webVoiceCaptureActive = NO;
    [self.voiceController stopListeningAndCommit:YES];
}

- (void)mainWindowDidRequestStopSpeaking:(MainWindowController *)controller {
    [self.voiceController stopSpeaking];
}

- (void)mainWindow:(MainWindowController *)controller didRequestSpeakText:(NSString *)text language:(nullable NSString *)language {
    [self.voiceController speakText:text language:language];
}

- (void)mainWindow:(MainWindowController *)controller didRequestPlayAudioAtPath:(NSString *)path {
    [self.voiceController playPreviewFromPath:path];
}

- (void)mainWindow:(MainWindowController *)controller didRequestSetLanguage:(NSString *)language {
    [self applyLanguageChange:language];
}

@end
