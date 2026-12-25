#import "WidgetGlance.h"
#import "VoiceLog.h"

// The widget of the Mac reads the glance file of its own container: the shell has one job,
// telling WidgetKit when the glance is worth another look, and keeping the extension
// registered with the system. Everything here stays off the hot paths of the interface.

NSString * _Nullable ThinnyWidgetGlanceSignature(ThinnySlimeState * _Nullable state) {
    if (!state) {
        return nil;
    }
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    [parts addObject:[NSString stringWithFormat:@"r%ld w%ld f%ld",
                      (long)state.runningCount, (long)state.pendingApprovalCount, (long)state.errorCount]];
    for (ThinnySessionItem *session in state.activeSessions) {
        BOOL ended = [session.status isEqualToString:@"completed"] || [session.status isEqualToString:@"error"];
        if (ended) {
            [parts addObject:[NSString stringWithFormat:@"%@:%@", session.sessionId ?: @"", session.status ?: @""]];
        }
    }
    return [parts componentsJoinedByString:@" | "];
}

@implementation ThinnyWidgetReloadGate {
    NSString *lastSignature;
    NSTimeInterval lastReloadAt;
    BOOL hasReloaded;
    BOOL changeHeldBack;
}

- (instancetype)initWithMinimumInterval:(NSTimeInterval)minimumInterval {
    self = [super init];
    if (self) {
        _minimumInterval = minimumInterval;
        hasReloaded = NO;
        changeHeldBack = NO;
    }
    return self;
}

- (BOOL)shouldReloadForSignature:(NSString * _Nullable)signature atTime:(NSTimeInterval)now {
    BOOL changed = !hasReloaded
        || ((signature == nil) != (lastSignature == nil))
        || (signature && lastSignature && ![signature isEqualToString:lastSignature]);
    BOOL windowOpen = !hasReloaded || (now - lastReloadAt) >= self.minimumInterval;
    if (changed) {
        changeHeldBack = YES;
    }
    if (!changeHeldBack || !windowOpen) {
        lastSignature = signature;
        return NO;
    }
    lastSignature = signature;
    lastReloadAt = now;
    hasReloaded = YES;
    changeHeldBack = NO;
    return YES;
}

@end

#pragma mark - Registration of the extension

NSString * _Nullable ThinnyWidgetRehearsalMarkerPath(NSString *bundlePath) {
    if (bundlePath.length == 0) {
        return nil;
    }
    return [bundlePath stringByAppendingPathComponent:@"Contents/Resources/rehearsal.txt"];
}

BOOL ThinnyWidgetBundleIsRehearsal(NSString *bundlePath) {
    NSString *marker = ThinnyWidgetRehearsalMarkerPath(bundlePath);
    return marker != nil && [[NSFileManager defaultManager] fileExistsAtPath:marker];
}

NSString *ThinnyWidgetRegistrationDecision(NSString *bundlePath) {
    if (ThinnyWidgetBundleIsRehearsal(bundlePath)) {
        return @"rehearsal";
    }
    NSString *appexPath = [bundlePath stringByAppendingPathComponent:@"Contents/PlugIns/ThinnyWidget.appex"];
    if (![[NSFileManager defaultManager] fileExistsAtPath:appexPath]) {
        return @"missing-appex";
    }
    return @"run";
}

static NSString *ThinnyWidgetStdoutOfTool(NSString *launchPath, NSArray<NSString *> *arguments) {
    NSTask *task = [[NSTask alloc] init];
    task.launchPath = launchPath;
    task.arguments = arguments;
    NSPipe *pipe = [NSPipe pipe];
    task.standardOutput = pipe;
    task.standardError = pipe;
    task.standardInput = [NSPipe pipe];
    @try {
        [task launch];
        NSData *data = [[pipe fileHandleForReading] readDataToEndOfFile];
        [task waitUntilExit];
        if (task.terminationStatus != 0) {
            return nil;
        }
        NSString *output = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
        if (!output) {
            output = @"";
        }
        return [output stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    } @catch (NSException *exception) {
        ThinnyVoiceLog(@"widget registration: %@ could not run (%@)", launchPath, exception.reason);
        return nil;
    }
}

void ThinnyWidgetEnsureExtensionRegistration(NSString *bundlePath) {
    if (bundlePath.length == 0) {
        return;
    }
    NSString *decision = ThinnyWidgetRegistrationDecision(bundlePath);
    if ([decision isEqualToString:@"rehearsal"]) {
        // A bundle built with THINNY_BUILD_DIR carries the same identifiers as the app in
        // service: whoever launches it by hand must not register it under those identifiers.
        ThinnyVoiceLog(@"widget registration: rehearsal bundle (THINNY_BUILD_DIR), nothing is registered");
        return;
    }
    if ([decision isEqualToString:@"missing-appex"]) {
        // A bundle built without the extension (no swiftc on the machine) registers nothing.
        ThinnyVoiceLog(@"widget registration: no appex in %@, nothing to register", bundlePath);
        return;
    }

    NSString *appexPath = [bundlePath stringByAppendingPathComponent:@"Contents/PlugIns/ThinnyWidget.appex"];
    NSString *listed = ThinnyWidgetStdoutOfTool(@"/usr/bin/pluginkit",
                                                @[@"-m", @"-p", @"com.apple.widgetkit-extension", @"-i", @"com.thinnytt.app.Widget"]);
    if (listed.length > 0) {
        ThinnyVoiceLog(@"widget registration: the extension is already listed by pluginkit");
        return;
    }

    NSString *lsregister = @"/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
    NSString *registered = ThinnyWidgetStdoutOfTool(lsregister, @[@"-f", bundlePath]);
    if (registered == nil) {
        ThinnyVoiceLog(@"widget registration: lsregister failed for %@, pluginkit is not called", bundlePath);
        return;
    }
    NSString *added = ThinnyWidgetStdoutOfTool(@"/usr/bin/pluginkit", @[@"-a", appexPath]);
    ThinnyVoiceLog(@"widget registration: %@", added != nil ? @"the extension was handed to pluginkit" : @"pluginkit -a failed");
}
