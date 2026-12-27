#import "DaemonBridge.h"

static NSString * const kThinnyDefaultHost = @"127.0.0.1";
static const NSInteger kThinnyDefaultPort = 47321;

// Epoch milliseconds (Unix): the unit the daemon keeps the voice clocks in (D2, D4).
static uint64_t ThinnyNowMs(void) {
    return (uint64_t)([[NSDate date] timeIntervalSince1970] * 1000.0);
}

@interface DaemonBridge () <NSURLSessionWebSocketDelegate>
@property (nonatomic, assign, readwrite) NSInteger daemonPort;
@property (nonatomic, copy, readwrite, nullable) NSString *daemonToken;
@property (nonatomic, assign, readwrite) BOOL isConnected;
@property (nonatomic, strong) NSURLSession *httpSession;
// The synthesis of the voice waits as long as the daemon: it answers in one body once the whole
// sentence is made (a model cold, a long sentence), up to its budget of 120 s.
@property (nonatomic, strong) NSURLSession *ttsSession;
@property (nonatomic, strong) NSURLSession *wsSession;
@property (nonatomic, strong, nullable) NSURLSessionWebSocketTask *wsTask;
@property (nonatomic, strong, nullable) NSTask *managedDaemonTask;
@property (nonatomic, assign) BOOL didSpawnDaemon;
@property (nonatomic, assign) BOOL isStopping;
@property (nonatomic, assign) NSTimeInterval reconnectDelay;
@property (nonatomic, assign) NSInteger pollAttempts;
// YES while a refresh of the slime state is owed, between now and the end of a burst of events.
@property (nonatomic, assign) BOOL slimeRefreshPending;
@end

@implementation DaemonBridge

- (instancetype)init {
    self = [super init];
    if (self) {
        _daemonPort = kThinnyDefaultPort;
        _reconnectDelay = 1.0;

        NSURLSessionConfiguration *httpConfig = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        httpConfig.timeoutIntervalForRequest = 30.0;
        httpConfig.timeoutIntervalForResource = 60.0;
        _httpSession = [NSURLSession sessionWithConfiguration:httpConfig];

        NSURLSessionConfiguration *ttsConfig = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        ttsConfig.timeoutIntervalForRequest = 130.0;
        ttsConfig.timeoutIntervalForResource = 300.0;
        _ttsSession = [NSURLSession sessionWithConfiguration:ttsConfig];

        NSURLSessionConfiguration *wsConfig = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        _wsSession = [NSURLSession sessionWithConfiguration:wsConfig delegate:self delegateQueue:nil];
    }
    return self;
}

- (void)dealloc {
    [self stopManagedDaemon];
}

- (NSString *)daemonConfigPath {
    return [NSHomeDirectory() stringByAppendingPathComponent:@".thinnytt/daemon.json"];
}

- (BOOL)loadDaemonConfig {
    NSString *path = [self daemonConfigPath];
    NSData *data = [NSData dataWithContentsOfFile:path];
    if (!data) {
        return NO;
    }
    NSError *err = nil;
    id json = [NSJSONSerialization JSONObjectWithData:data options:0 error:&err];
    if (err || ![json isKindOfClass:[NSDictionary class]]) {
        return NO;
    }
    NSDictionary *dict = (NSDictionary *)json;
    NSInteger port = ThinnySafeInteger(dict[@"port"], kThinnyDefaultPort);
    NSString *token = ThinnySafeString(dict[@"token"], @"");
    if (port <= 0 || token.length == 0) {
        return NO;
    }
    self.daemonPort = port;
    self.daemonToken = token;
    return YES;
}

- (void)start {
    self.isStopping = NO;
    self.pollAttempts = 0;

    if ([self loadDaemonConfig]) {
        __weak typeof(self) weakSelf = self;
        [self checkHealthWithCompletion:^(BOOL healthy) {
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf || strongSelf.isStopping) {
                return;
            }
            if (healthy) {
                [strongSelf connectWebSocket];
            } else {
                [strongSelf spawnDaemonIfNeeded];
                [strongSelf pollUntilReady];
            }
        }];
    } else {
        [self spawnDaemonIfNeeded];
        [self pollUntilReady];
    }
}

- (void)stopManagedDaemon {
    self.isStopping = YES;
    if (self.wsTask) {
        [self.wsTask cancelWithCloseCode:NSURLSessionWebSocketCloseCodeGoingAway reason:nil];
        self.wsTask = nil;
    }
    if (self.didSpawnDaemon && self.managedDaemonTask && self.managedDaemonTask.isRunning) {
        [self.managedDaemonTask terminate];
        self.managedDaemonTask = nil;
        self.didSpawnDaemon = NO;
    }
}

- (nullable NSString *)findDevRepoRoot {
    NSFileManager *fm = [NSFileManager defaultManager];
    NSMutableArray<NSString *> *candidates = [NSMutableArray array];

    NSString *cwd = [fm currentDirectoryPath];
    if (cwd.length > 0) {
        [candidates addObject:cwd];
    }

    NSString *execPath = [[NSBundle mainBundle] executablePath];
    if (execPath.length > 0) {
        NSString *dir = [execPath stringByDeletingLastPathComponent];
        for (int i = 0; i < 6; i++) {
            if (dir.length == 0 || [dir isEqualToString:@"/"]) {
                break;
            }
            [candidates addObject:dir];
            dir = [dir stringByDeletingLastPathComponent];
        }
    }

    for (NSString *dir in candidates) {
        NSString *daemonSrc = [dir stringByAppendingPathComponent:@"packages/daemon/src/index.ts"];
        NSString *daemonDist = [dir stringByAppendingPathComponent:@"packages/daemon/dist/thinny-daemon"];
        if ([fm fileExistsAtPath:daemonSrc] || [fm fileExistsAtPath:daemonDist]) {
            return dir;
        }
    }
    return nil;
}

- (nullable NSString *)findBunBinary {
    NSFileManager *fm = [NSFileManager defaultManager];
    NSArray<NSString *> *paths = @[
        [NSHomeDirectory() stringByAppendingPathComponent:@".bun/bin/bun"],
        @"/opt/homebrew/bin/bun",
        @"/usr/local/bin/bun"
    ];
    for (NSString *path in paths) {
        if ([fm isExecutableFileAtPath:path]) {
            return path;
        }
    }
    return nil;
}

- (void)spawnDaemonIfNeeded {
    if (self.managedDaemonTask && self.managedDaemonTask.isRunning) {
        return;
    }

    NSFileManager *fm = [NSFileManager defaultManager];
    NSMutableDictionary<NSString *, NSString *> *env = [NSMutableDictionary dictionaryWithDictionary:[[NSProcessInfo processInfo] environment]];

    // Build a reliable PATH instead of trusting the inherited one. When the app is opened from
    // another app (or by launchd) the inherited PATH can be a single unrelated directory, which
    // leaves the agent CLIs (claude, hermes, node, git) unable to find their own tools and hanging.
    NSString *home = NSHomeDirectory();
    NSMutableArray<NSString *> *pathDirs = [NSMutableArray array];
    [pathDirs addObject:[NSString stringWithFormat:@"%@/.bun/bin", home]];
    [pathDirs addObject:[NSString stringWithFormat:@"%@/.local/bin", home]];
    [pathDirs addObject:@"/opt/homebrew/bin"];
    [pathDirs addObject:@"/opt/homebrew/sbin"];
    [pathDirs addObject:@"/usr/local/bin"];
    [pathDirs addObject:@"/usr/local/sbin"];
    [pathDirs addObject:[NSString stringWithFormat:@"%@/.cargo/bin", home]];
    [pathDirs addObject:[NSString stringWithFormat:@"%@/go/bin", home]];
    // Keep any inherited entry that is a real directory, appended after the standard ones
    NSString *inheritedPath = env[@"PATH"];
    if (inheritedPath.length > 0) {
        for (NSString *dir in [inheritedPath componentsSeparatedByString:@":"]) {
            if (dir.length == 0 || [pathDirs containsObject:dir]) {
                continue;
            }
            if ([fm fileExistsAtPath:dir isDirectory:NULL]) {
                [pathDirs addObject:dir];
            }
        }
    }
    [pathDirs addObject:@"/usr/bin"];
    [pathDirs addObject:@"/bin"];
    [pathDirs addObject:@"/usr/sbin"];
    [pathDirs addObject:@"/sbin"];
    env[@"PATH"] = [pathDirs componentsJoinedByString:@":"];

    // Non-interactive context: make sure nothing waits on a terminal that does not exist
    if (!env[@"HOME"] || [env[@"HOME"] length] == 0) {
        env[@"HOME"] = home;
    }
    if (!env[@"USER"] || [env[@"USER"] length] == 0) {
        env[@"USER"] = NSUserName() ?: @"";
    }

    NSString *bundledUI = [[[NSBundle mainBundle] resourcePath] stringByAppendingPathComponent:@"ui"];
    if (bundledUI && [fm fileExistsAtPath:bundledUI]) {
        if (!env[@"THINNY_UI_DIR"]) {
            env[@"THINNY_UI_DIR"] = bundledUI;
        }
        if (!env[@"THINNY_UI_DIST"]) {
            env[@"THINNY_UI_DIST"] = bundledUI;
        }
    }

    NSString *launchPath = nil;
    NSArray<NSString *> *arguments = @[];
    NSString *workingDir = nil;

    // 1. THINNY_DAEMON_BIN env var
    NSString *envBin = env[@"THINNY_DAEMON_BIN"];
    if (envBin.length > 0 && [fm isExecutableFileAtPath:envBin]) {
        launchPath = envBin;
    }

    // 2. Bundled Resources/thinny-daemon
    if (!launchPath) {
        NSString *bundledBin = [[NSBundle mainBundle] pathForResource:@"thinny-daemon" ofType:nil];
        if (bundledBin.length > 0 && [fm isExecutableFileAtPath:bundledBin]) {
            launchPath = bundledBin;
        }
    }

    // 3. Dev fallback relative to repo
    if (!launchPath) {
        NSString *repoRoot = [self findDevRepoRoot];
        if (repoRoot) {
            workingDir = repoRoot;
            NSString *distBin = [repoRoot stringByAppendingPathComponent:@"packages/daemon/dist/thinny-daemon"];
            NSString *srcEntry = [repoRoot stringByAppendingPathComponent:@"packages/daemon/src/index.ts"];
            if ([fm isExecutableFileAtPath:distBin]) {
                launchPath = distBin;
            } else if ([fm fileExistsAtPath:srcEntry]) {
                NSString *bunPath = [self findBunBinary];
                if (bunPath) {
                    launchPath = bunPath;
                    arguments = @[ @"run", srcEntry ];
                }
            }
            NSString *devUIDist = [repoRoot stringByAppendingPathComponent:@"packages/ui/dist"];
            if ([fm fileExistsAtPath:devUIDist]) {
                if (!env[@"THINNY_UI_DIR"]) {
                    env[@"THINNY_UI_DIR"] = devUIDist;
                }
                if (!env[@"THINNY_UI_DIST"]) {
                    env[@"THINNY_UI_DIST"] = devUIDist;
                }
            }
        }
    }

    if (!launchPath) {
        NSLog(@"[ThinnyShell] Unable to locate thinny-daemon binary or dev entrypoint.");
        return;
    }

    NSTask *task = [[NSTask alloc] init];
    task.executableURL = [NSURL fileURLWithPath:launchPath];
    task.arguments = arguments;
    task.environment = env;
    // Never leave the daemon with "/" as working directory (launchd's default): relative paths
    // and tools that read the cwd would behave unexpectedly.
    task.currentDirectoryURL = [NSURL fileURLWithPath:(workingDir.length > 0 ? workingDir : home)];

    NSError *launchErr = nil;
    if ([task launchAndReturnError:&launchErr]) {
        self.managedDaemonTask = task;
        self.didSpawnDaemon = YES;
        NSLog(@"[ThinnyShell] Spawned managed thinny-daemon (%@)", launchPath);
    } else {
        NSLog(@"[ThinnyShell] Failed to launch thinny-daemon: %@", launchErr);
    }
}

- (void)pollUntilReady {
    if (self.isStopping) {
        return;
    }
    self.pollAttempts += 1;

    __weak typeof(self) weakSelf = self;
    if ([self loadDaemonConfig]) {
        [self checkHealthWithCompletion:^(BOOL healthy) {
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf || strongSelf.isStopping) {
                return;
            }
            if (healthy) {
                strongSelf.reconnectDelay = 1.0;
                [strongSelf connectWebSocket];
            } else {
                [strongSelf scheduleNextPoll];
            }
        }];
    } else {
        [self scheduleNextPoll];
    }
}

- (void)scheduleNextPoll {
    if (self.isStopping) {
        return;
    }
    NSTimeInterval delay = self.pollAttempts < 20 ? 0.5 : 2.0;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        [weakSelf pollUntilReady];
    });
}

- (void)checkHealthWithCompletion:(void (^)(BOOL healthy))completion {
    NSString *urlString = [NSString stringWithFormat:@"http://%@:%ld/health",
                           kThinnyDefaultHost, (long)self.daemonPort];
    NSURL *url = [NSURL URLWithString:urlString];
    NSURLRequest *req = [NSURLRequest requestWithURL:url
                                         cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                     timeoutInterval:2.0];
    NSURLSessionDataTask *task = [self.httpSession dataTaskWithRequest:req
                                                     completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        BOOL ok = NO;
        if (!error && [response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSHTTPURLResponse *httpResp = (NSHTTPURLResponse *)response;
            if (httpResp.statusCode == 200 && data) {
                id json = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                if ([json isKindOfClass:[NSDictionary class]] && ThinnySafeBool(json[@"ok"], NO)) {
                    ok = YES;
                }
            }
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (completion) {
                completion(ok);
            }
        });
    }];
    [task resume];
}

#pragma mark - WebSocket Connection

- (void)connectWebSocket {
    if (self.isStopping) {
        return;
    }
    if (!self.daemonToken || self.daemonToken.length == 0) {
        if (![self loadDaemonConfig]) {
            [self scheduleReconnect];
            return;
        }
    }

    if (self.wsTask) {
        [self.wsTask cancelWithCloseCode:NSURLSessionWebSocketCloseCodeNormalClosure reason:nil];
        self.wsTask = nil;
    }

    NSString *encodedToken = [self.daemonToken stringByAddingPercentEncodingWithAllowedCharacters:[NSCharacterSet URLQueryAllowedCharacterSet]];
    NSString *wsURLString = [NSString stringWithFormat:@"ws://%@:%ld/ws?token=%@",
                             kThinnyDefaultHost, (long)self.daemonPort, encodedToken ?: @""];
    NSURL *url = [NSURL URLWithString:wsURLString];
    if (!url) {
        return;
    }

    NSURLSessionWebSocketTask *task = [self.wsSession webSocketTaskWithURL:url];
    self.wsTask = task;
    [task resume];
    [self receiveNextWebSocketMessage];
}

- (void)receiveNextWebSocketMessage {
    NSURLSessionWebSocketTask *currentTask = self.wsTask;
    if (!currentTask || self.isStopping) {
        return;
    }

    __weak typeof(self) weakSelf = self;
    [currentTask receiveMessageWithCompletionHandler:^(NSURLSessionWebSocketMessage *message, NSError *error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || strongSelf.isStopping) {
            return;
        }
        if (error) {
            [strongSelf handleWebSocketDisconnect];
            return;
        }
        if (message.type == NSURLSessionWebSocketMessageTypeString && message.string) {
            [strongSelf handleIncomingEventString:message.string];
        } else if (message.type == NSURLSessionWebSocketMessageTypeData && message.data) {
            NSString *str = [[NSString alloc] initWithData:message.data encoding:NSUTF8StringEncoding];
            if (str) {
                [strongSelf handleIncomingEventString:str];
            }
        }
        [strongSelf receiveNextWebSocketMessage];
    }];
}

- (void)handleWebSocketDisconnect {
    dispatch_async(dispatch_get_main_queue(), ^{
        BOOL wasConnected = self.isConnected;
        self.isConnected = NO;
        self.wsTask = nil;
        if (wasConnected && [self.delegate respondsToSelector:@selector(daemonBridgeDidDisconnect:)]) {
            [self.delegate daemonBridgeDidDisconnect:self];
        }
        [self scheduleReconnect];
    });
}

- (void)scheduleReconnect {
    if (self.isStopping) {
        return;
    }
    NSTimeInterval delay = self.reconnectDelay;
    self.reconnectDelay = MIN(self.reconnectDelay * 2.0, 10.0);

    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || strongSelf.isStopping) {
            return;
        }
        [strongSelf loadDaemonConfig];
        [strongSelf checkHealthWithCompletion:^(BOOL healthy) {
            if (strongSelf.isStopping) {
                return;
            }
            if (healthy) {
                [strongSelf connectWebSocket];
            } else {
                [strongSelf spawnDaemonIfNeeded];
                [strongSelf scheduleReconnect];
            }
        }];
    });
}

- (void)URLSession:(NSURLSession *)session
     webSocketTask:(NSURLSessionWebSocketTask *)webSocketTask
didOpenWithProtocol:(nullable NSString *)protocol {
    dispatch_async(dispatch_get_main_queue(), ^{
        self.isConnected = YES;
        self.reconnectDelay = 1.0;
        if ([self.delegate respondsToSelector:@selector(daemonBridgeDidConnect:)]) {
            [self.delegate daemonBridgeDidConnect:self];
        }
        [self fetchSnapshot:nil];
    });
}

- (void)URLSession:(NSURLSession *)session
     webSocketTask:(NSURLSessionWebSocketTask *)webSocketTask
  didCloseWithCode:(NSURLSessionWebSocketCloseCode)closeCode
            reason:(nullable NSData *)reason {
    [self handleWebSocketDisconnect];
}

- (void)handleIncomingEventString:(NSString *)jsonString {
    NSData *data = [jsonString dataUsingEncoding:NSUTF8StringEncoding];
    if (!data) {
        return;
    }
    id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![parsed isKindOfClass:[NSDictionary class]]) {
        return;
    }
    NSDictionary *event = (NSDictionary *)parsed;
    NSString *type = ThinnySafeString(event[@"type"], @"");
    id payload = event[@"payload"];
    if (![payload isKindOfClass:[NSDictionary class]]) {
        return;
    }
    NSDictionary *payloadDict = (NSDictionary *)payload;

    dispatch_async(dispatch_get_main_queue(), ^{
        if ([type isEqualToString:@"snapshot"]) {
            if ([payloadDict[@"slimeState"] isKindOfClass:[NSDictionary class]]) {
                ThinnySlimeState *state = [ThinnySlimeState fromDictionary:payloadDict[@"slimeState"]];
                if ([self.delegate respondsToSelector:@selector(daemonBridge:didReceiveSlimeState:)]) {
                    [self.delegate daemonBridge:self didReceiveSlimeState:state];
                }
            }
            if ([payloadDict[@"settings"] isKindOfClass:[NSDictionary class]]) {
                ThinnySettingsState *settings = [ThinnySettingsState fromDictionary:payloadDict[@"settings"]];
                if ([self.delegate respondsToSelector:@selector(daemonBridge:didReceiveSettings:)]) {
                    [self.delegate daemonBridge:self didReceiveSettings:settings];
                }
            }
        } else if ([type isEqualToString:@"slime.state"]) {
            ThinnySlimeState *state = [ThinnySlimeState fromDictionary:payloadDict];
            if ([self.delegate respondsToSelector:@selector(daemonBridge:didReceiveSlimeState:)]) {
                [self.delegate daemonBridge:self didReceiveSlimeState:state];
            }
        } else if ([type isEqualToString:@"settings.updated"]) {
            ThinnySettingsState *settings = [ThinnySettingsState fromDictionary:payloadDict];
            if ([self.delegate respondsToSelector:@selector(daemonBridge:didReceiveSettings:)]) {
                [self.delegate daemonBridge:self didReceiveSettings:settings];
            }
        } else if ([type isEqualToString:@"assistant.speak"]) {
            ThinnyAssistantSpeech *speech = [ThinnyAssistantSpeech fromDictionary:payloadDict];
            if (speech && [self.delegate respondsToSelector:@selector(daemonBridge:didReceiveAssistantSpeech:)]) {
                [self.delegate daemonBridge:self didReceiveAssistantSpeech:speech];
            }
        } else if ([type isEqualToString:@"assistant.message"]) {
            ThinnyAssistantSpeech *msg = [ThinnyAssistantSpeech fromDictionary:payloadDict];
            NSString *role = ThinnySafeString(payloadDict[@"role"], @"assistant");
            if (msg && [role isEqualToString:@"assistant"] && [self.delegate respondsToSelector:@selector(daemonBridge:didReceiveAssistantMessage:)]) {
                [self.delegate daemonBridge:self didReceiveAssistantMessage:msg];
            }
        } else if ([type isEqualToString:@"approval.created"]) {
            ThinnyApprovalItem *approval = [ThinnyApprovalItem fromDictionary:payloadDict];
            if (approval && [self.delegate respondsToSelector:@selector(daemonBridge:didReceiveApprovalCreated:)]) {
                [self.delegate daemonBridge:self didReceiveApprovalCreated:approval];
            }
        } else if ([type isEqualToString:@"computer_use.ink"]) {
            // The marks of the guide mode: the shell draws them, the daemon only sends (D14). An
            // older shell that does not know the event ignores it, as with any unknown event.
            if ([self.delegate respondsToSelector:@selector(daemonBridge:didReceiveInk:)]) {
                [self.delegate daemonBridge:self didReceiveInk:payloadDict];
            }
        } else if ([type isEqualToString:@"schedule.updated"] ||
                   [type isEqualToString:@"schedule.deleted"] ||
                   [type isEqualToString:@"assistant.mission_updated"] ||
                   [type isEqualToString:@"approval.resolved"]) {
            // The event of the Slime does not follow the tasks, the missions or a permission that
            // was answered elsewhere: the state is asked for again.
            [self scheduleSlimeStateRefresh];
        }
    });
}

// A burst of changes costs one request.
- (void)scheduleSlimeStateRefresh {
    if (self.slimeRefreshPending) {
        return;
    }
    self.slimeRefreshPending = YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        self.slimeRefreshPending = NO;
        if (self.isConnected) {
            [self fetchSlimeState];
        }
    });
}

#pragma mark - URL Helpers

- (nullable NSURL *)dashboardURLWithSessionId:(nullable NSString *)sessionId {
    NSMutableDictionary<NSString *, NSString *> *query = [NSMutableDictionary dictionary];
    if (sessionId.length > 0) {
        query[@"session"] = sessionId;
    }
    return [self dashboardURLWithQuery:query];
}

// The address of the console with the page its query names. Each value is encoded as a query
// component by NSURLComponents: an id never brings a second key with it.
- (nullable NSURL *)dashboardURLWithQuery:(nullable NSDictionary<NSString *, NSString *> *)query {
    if (!self.daemonToken || self.daemonToken.length == 0) {
        [self loadDaemonConfig];
    }
    NSURLComponents *components = [NSURLComponents componentsWithURL:[NSURL URLWithString:[NSString stringWithFormat:@"http://%@:%ld/", kThinnyDefaultHost, (long)self.daemonPort]]
                                          resolvingAgainstBaseURL:NO];
    NSMutableArray<NSURLQueryItem *> *items = [NSMutableArray array];
    [query enumerateKeysAndObjectsUsingBlock:^(NSString *key, NSString *value, BOOL *stop) {
        if (key.length > 0 && value.length > 0) {
            [items addObject:[NSURLQueryItem queryItemWithName:key value:value]];
        }
    }];
    // An empty query leaves no "?" at the end of the address: the console is asked as it always was.
    components.queryItems = items.count > 0 ? items : nil;
    return components.URL;
}

// One payload over the socket, dropped without an error when it is not connected.
- (void)sendSocketJSON:(NSDictionary *)payload {
    if (!self.wsTask || !self.isConnected) {
        return;
    }
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (!jsonData) {
        return;
    }
    NSString *jsonStr = [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding];
    if (!jsonStr) {
        return;
    }
    NSURLSessionWebSocketMessage *msg = [[NSURLSessionWebSocketMessage alloc] initWithString:jsonStr];
    [self.wsTask sendMessage:msg completionHandler:^(NSError * _Nullable error) {
        (void)error;
    }];
}

- (void)sendVoiceState:(NSString *)state subtitle:(nullable NSString *)subtitle {
    NSDictionary *payload = @{
        @"type": @"voice.state",
        @"state": state ?: @"idle",
        @"subtitle": subtitle ?: @""
    };
    [self sendSocketJSON:payload];
}

- (void)sendVoicePartial:(NSString *)text requestId:(NSString *)requestId seq:(NSInteger)seq {
    if (requestId.length == 0) {
        return;
    }
    NSDictionary *payload = @{
        @"type": @"voice.partial",
        @"requestId": requestId,
        @"text": text ?: @"",
        @"seq": @(seq),
        @"at": @(ThinnyNowMs())
    };
    [self sendSocketJSON:payload];
}

- (void)sendVoiceClock:(NSString *)clock requestId:(NSString *)requestId {
    if (requestId.length == 0 || clock.length == 0) {
        return;
    }
    NSDictionary *payload = @{
        @"type": @"voice.clock",
        @"requestId": requestId,
        @"clock": clock,
        @"at": @(ThinnyNowMs())
    };
    [self sendSocketJSON:payload];
}

// The readiness of the shell (D7). One post, no retry: an older daemon answers 404 and the
// route is simply not there.
- (void)postShellReadiness:(NSDictionary *)readiness {
    if (![readiness isKindOfClass:[NSDictionary class]]) {
        return;
    }
    NSURLRequest *req = [self authorizedRequestForPath:@"/api/shell/readiness" method:@"POST" body:readiness];
    NSURLSessionDataTask *task = [self.httpSession dataTaskWithRequest:req
                                                     completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        (void)data;
        if (error || ![response isKindOfClass:[NSHTTPURLResponse class]]) {
            return;
        }
        NSInteger status = ((NSHTTPURLResponse *)response).statusCode;
        if (status == 404) {
            return;   // an older daemon: nothing to do, never retried
        }
        (void)status;
    }];
    [task resume];
}

- (NSMutableURLRequest *)authorizedRequestForPath:(NSString *)path method:(NSString *)method body:(nullable NSDictionary *)body {
    if (!self.daemonToken || self.daemonToken.length == 0) {
        [self loadDaemonConfig];
    }
    NSString *urlString = [NSString stringWithFormat:@"http://%@:%ld%@",
                           kThinnyDefaultHost, (long)self.daemonPort, path];
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:urlString]];
    req.HTTPMethod = method;
    if (self.daemonToken.length > 0) {
        [req setValue:[NSString stringWithFormat:@"Bearer %@", self.daemonToken] forHTTPHeaderField:@"Authorization"];
    }
    if (body) {
        [req setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
        req.HTTPBody = [NSJSONSerialization dataWithJSONObject:body options:0 error:nil];
    }
    return req;
}

- (void)performJSONRequest:(NSURLRequest *)request
                completion:(void (^ _Nullable)(NSDictionary * _Nullable json, NSError * _Nullable error))completion {
    NSURLSessionDataTask *task = [self.httpSession dataTaskWithRequest:request
                                                     completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        NSDictionary *resultDict = nil;
        NSError *outError = error;

        if (!outError && [response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSHTTPURLResponse *httpResp = (NSHTTPURLResponse *)response;
            if (data.length > 0) {
                id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                if ([obj isKindOfClass:[NSDictionary class]]) {
                    resultDict = (NSDictionary *)obj;
                }
            }
            if (httpResp.statusCode < 200 || httpResp.statusCode >= 300) {
                NSString *msg = ThinnySafeString(resultDict[@"error"], [NSString stringWithFormat:@"HTTP %ld", (long)httpResp.statusCode]);
                outError = [NSError errorWithDomain:@"ThinnyDaemonError"
                                               code:httpResp.statusCode
                                           userInfo:@{ NSLocalizedDescriptionKey: msg }];
            }
        }

        if (completion) {
            dispatch_async(dispatch_get_main_queue(), ^{
                completion(resultDict, outError);
            });
        }
    }];
    [task resume];
}

#pragma mark - REST API Methods

- (void)fetchSnapshot:(void (^ _Nullable)(ThinnySlimeState * _Nullable state,
                                          ThinnySettingsState * _Nullable settings,
                                          NSError * _Nullable error))completion {
    // The shell keeps two things of the state of the daemon: the state of the Slime and the
    // settings. The whole state carries every session of the base and weighs megabytes: the two
    // are read apart, on the routes that give them.
    dispatch_group_t group = dispatch_group_create();
    __block ThinnySlimeState *slimeState = nil;
    __block ThinnySettingsState *settingsState = nil;
    __block NSError *firstError = nil;

    dispatch_group_enter(group);
    NSURLRequest *slimeRequest = [self authorizedRequestForPath:@"/api/slime-state" method:@"GET" body:nil];
    [self performJSONRequest:slimeRequest completion:^(NSDictionary *json, NSError *error) {
        if (error && !firstError) {
            firstError = error;
        }
        if ([json[@"slimeState"] isKindOfClass:[NSDictionary class]]) {
            slimeState = [ThinnySlimeState fromDictionary:json[@"slimeState"]];
            if ([self.delegate respondsToSelector:@selector(daemonBridge:didReceiveSlimeState:)]) {
                [self.delegate daemonBridge:self didReceiveSlimeState:slimeState];
            }
        }
        dispatch_group_leave(group);
    }];

    dispatch_group_enter(group);
    NSURLRequest *settingsRequest = [self authorizedRequestForPath:@"/api/settings" method:@"GET" body:nil];
    [self performJSONRequest:settingsRequest completion:^(NSDictionary *json, NSError *error) {
        if (error && !firstError) {
            firstError = error;
        }
        if ([json[@"settings"] isKindOfClass:[NSDictionary class]]) {
            settingsState = [ThinnySettingsState fromDictionary:json[@"settings"]];
            if ([self.delegate respondsToSelector:@selector(daemonBridge:didReceiveSettings:)]) {
                [self.delegate daemonBridge:self didReceiveSettings:settingsState];
            }
        }
        dispatch_group_leave(group);
    }];

    // The answers of the requests come on the main queue: the group is notified there too, and
    // the completion comes once with what came.
    dispatch_group_notify(group, dispatch_get_main_queue(), ^{
        if (completion) {
            completion(slimeState, settingsState, firstError);
        }
    });
}

// The state of the Slime alone, with its tasks and their last run: what the quick view shows.
- (void)fetchSlimeState {
    NSURLRequest *req = [self authorizedRequestForPath:@"/api/slime-state" method:@"GET" body:nil];
    [self performJSONRequest:req completion:^(NSDictionary *json, NSError *error) {
        if (error || ![json[@"slimeState"] isKindOfClass:[NSDictionary class]]) {
            return;
        }
        ThinnySlimeState *state = [ThinnySlimeState fromDictionary:json[@"slimeState"]];
        if ([self.delegate respondsToSelector:@selector(daemonBridge:didReceiveSlimeState:)]) {
            [self.delegate daemonBridge:self didReceiveSlimeState:state];
        }
    }];
}

// The fields of the voice meta (D3) that ride along in a body. Every field is optional for the
// daemon: what the meta does not carry stays out.
static void ThinnyAddVoiceMeta(NSMutableDictionary *body, NSDictionary *meta) {
    if (!meta) {
        return;
    }
    for (NSString *key in @[@"requestId", @"speechEndedAt", @"committedAt", @"startedBy", @"stt", @"wakeWord"]) {
        id value = meta[key];
        if (value != nil) {
            body[key] = value;
        }
    }
}

- (void)sendAssistantMessage:(NSString *)text
                 language:(nullable NSString *)language
                   source:(NSString *)source
                     meta:(nullable NSDictionary *)meta
               completion:(void (^ _Nullable)(NSDictionary * _Nullable response, NSError * _Nullable error))completion {
    NSMutableDictionary *body = [NSMutableDictionary dictionary];
    body[@"text"] = text ?: @"";
    body[@"source"] = source ?: @"text";
    if (language.length > 0) {
        body[@"language"] = language;
    }
    ThinnyAddVoiceMeta(body, meta);
    NSURLRequest *req = [self authorizedRequestForPath:@"/api/assistant/message" method:@"POST" body:body];
    [self performJSONRequest:req completion:completion];
}

- (void)resolveApproval:(NSString *)approvalId
               decision:(NSString *)decision
             completion:(void (^ _Nullable)(BOOL ok, NSError * _Nullable error))completion {
    NSString *encodedId = [approvalId stringByAddingPercentEncodingWithAllowedCharacters:[NSCharacterSet URLPathAllowedCharacterSet]] ?: approvalId;
    NSString *path = [NSString stringWithFormat:@"/api/approvals/%@/resolve", encodedId];
    NSURLRequest *req = [self authorizedRequestForPath:path
                                                method:@"POST"
                                                  body:@{ @"decision": decision ?: @"deny" }];
    [self performJSONRequest:req completion:^(NSDictionary *json, NSError *error) {
        if (completion) {
            completion(error == nil, error);
        }
    }];
}

- (void)triggerDiscovery:(void (^ _Nullable)(BOOL ok, NSError * _Nullable error))completion {
    NSURLRequest *req = [self authorizedRequestForPath:@"/api/sessions/discover" method:@"POST" body:@{}];
    [self performJSONRequest:req completion:^(NSDictionary *json, NSError *error) {
        if (completion) {
            completion(error == nil, error);
        }
    }];
}

- (void)updateSettings:(NSDictionary *)patch
            completion:(void (^ _Nullable)(ThinnySettingsState * _Nullable settings, NSError * _Nullable error))completion {
    NSURLRequest *req = [self authorizedRequestForPath:@"/api/settings" method:@"PATCH" body:patch ?: @{}];
    [self performJSONRequest:req completion:^(NSDictionary *json, NSError *error) {
        ThinnySettingsState *settings = nil;
        if (json) {
            NSDictionary *settingsDict = [json[@"settings"] isKindOfClass:[NSDictionary class]] ? json[@"settings"] : json;
            settings = [ThinnySettingsState fromDictionary:settingsDict];
        }
        if (completion) {
            completion(settings, error);
        }
    }];
}

- (void)transcribeCloudAudio:(NSData *)wavData
                    language:(nullable NSString *)language
                        meta:(nullable NSDictionary *)meta
                  completion:(void (^)(NSString * _Nullable transcript, NSError * _Nullable error))completion {
    NSString *b64 = [wavData base64EncodedStringWithOptions:0];
    NSMutableDictionary *body = [NSMutableDictionary dictionaryWithDictionary:@{
        @"audioBase64": b64 ?: @"",
        @"mimeType": @"audio/wav"
    }];
    if (language.length > 0) {
        body[@"language"] = language;
    }
    ThinnyAddVoiceMeta(body, meta);
    NSURLRequest *req = [self authorizedRequestForPath:@"/api/voice/transcribe" method:@"POST" body:body];
    [self performJSONRequest:req completion:^(NSDictionary *json, NSError *error) {
        if (error || !json) {
            completion(nil, error ?: [NSError errorWithDomain:@"ThinnyVoiceError" code:-1 userInfo:@{ NSLocalizedDescriptionKey: @"Cloud transcription failed" }]);
            return;
        }
        NSString *text = ThinnySafeString(json[@"text"], @"");
        if (text.length == 0) {
            text = ThinnySafeString(json[@"transcript"], @"");
        }
        if (text.length == 0) {
            completion(nil, [NSError errorWithDomain:@"ThinnyVoiceError" code:-2 userInfo:@{ NSLocalizedDescriptionKey: @"Empty cloud transcript" }]);
            return;
        }
        completion(text, nil);
    }];
}

- (void)synthesizeCloudSpeech:(NSString *)text
                     language:(nullable NSString *)language
                   completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion {
    NSMutableDictionary *body = [NSMutableDictionary dictionaryWithDictionary:@{
        @"text": text ?: @""
    }];
    if (language.length > 0) {
        body[@"language"] = language;
    }
    NSURLRequest *req = [self authorizedRequestForPath:@"/api/voice/synthesize" method:@"POST" body:body];
    NSURLSessionDataTask *task = [self.httpSession dataTaskWithRequest:req
                                                     completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        NSData *audio = nil;
        NSError *outErr = error;
        if (!outErr && [response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSHTTPURLResponse *httpResp = (NSHTTPURLResponse *)response;
            NSString *contentType = [[httpResp valueForHTTPHeaderField:@"Content-Type"] lowercaseString] ?: @"";
            if (httpResp.statusCode >= 200 && httpResp.statusCode < 300 && data.length > 0) {
                if ([contentType hasPrefix:@"audio/"]) {
                    audio = data;
                } else {
                    id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                    if ([obj isKindOfClass:[NSDictionary class]]) {
                        NSString *b64 = ThinnySafeString(obj[@"audioBase64"], @"");
                        if (b64.length > 0) {
                            audio = [[NSData alloc] initWithBase64EncodedString:b64 options:0];
                        }
                    }
                }
            } else {
                outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                             code:httpResp.statusCode
                                         userInfo:@{ NSLocalizedDescriptionKey: @"Cloud TTS unavailable" }];
            }
        }
        if (!audio && !outErr) {
            outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                         code:-3
                                     userInfo:@{ NSLocalizedDescriptionKey: @"No audio payload returned" }];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            completion(audio, outErr);
        });
    }];
    [task resume];
}

- (void)synthesizeQwenSpeech:(NSString *)text
                    language:(nullable NSString *)language
                  completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion {
    NSMutableDictionary *body = [NSMutableDictionary dictionaryWithDictionary:@{
        @"text": text ?: @""
    }];
    if (language.length > 0) {
        body[@"language"] = language;
    }
    NSMutableURLRequest *req = [self authorizedRequestForPath:@"/api/tts/synthesize" method:@"POST" body:body];
    // No timeoutInterval on the request: NSURLSession follows the configuration of ttsSession
    // (measured on this bridge: a request left at its default of 60 s waited as long as the session).
    NSURLSessionDataTask *task = [self.ttsSession dataTaskWithRequest:req
                                                     completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        NSData *audio = nil;
        NSError *outErr = error;
        if (!outErr && [response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSHTTPURLResponse *httpResp = (NSHTTPURLResponse *)response;
            if (httpResp.statusCode >= 200 && httpResp.statusCode < 300 && data.length > 0) {
                audio = data;
            } else {
                NSString *code = @"";
                id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                if ([obj isKindOfClass:[NSDictionary class]]) {
                    code = ThinnySafeString(obj[@"code"], @"");
                }
                outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                             code:httpResp.statusCode
                                         userInfo:@{ NSLocalizedDescriptionKey: @"Qwen3-TTS synthesis refused",
                                                     @"TtsCode": code }];
            }
        }
        if (!audio && !outErr) {
            outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                         code:-3
                                     userInfo:@{ NSLocalizedDescriptionKey: @"No audio payload returned" }];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            completion(audio, outErr);
        });
    }];
    [task resume];
}

- (void)fetchDaemonAudioAtPath:(NSString *)path
                    completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion {
    NSURLRequest *req = [self authorizedRequestForPath:path method:@"GET" body:nil];
    NSURLSessionDataTask *task = [self.httpSession dataTaskWithRequest:req
                                                     completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        NSData *audio = nil;
        NSError *outErr = error;
        if (!outErr && [response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSHTTPURLResponse *httpResp = (NSHTTPURLResponse *)response;
            if (httpResp.statusCode >= 200 && httpResp.statusCode < 300 && data.length > 0) {
                audio = data;
            } else {
                outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                             code:httpResp.statusCode
                                         userInfo:@{ NSLocalizedDescriptionKey: @"Audio unavailable" }];
            }
        }
        if (!audio && !outErr) {
            outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                         code:-3
                                     userInfo:@{ NSLocalizedDescriptionKey: @"No audio payload returned" }];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            completion(audio, outErr);
        });
    }];
    [task resume];
}

@end
