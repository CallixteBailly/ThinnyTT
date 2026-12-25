// Test driver for the tap, the hold, the partials and the clocks of VoiceController.m (D1 to D4).
// The recognisers, the engine and the permissions are stand-ins: no recogniser of Apple, no
// microphone, no prompt, and the state of the Space key is injected with setKeyStateProvider,
// so no key is pressed on this Mac. One line per scenario on stdout:
//   name=value   (a failure says what went wrong after the =)
#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#import <math.h>
#import <objc/runtime.h>
#import <Speech/Speech.h>
#import "ThinnyModels.h"
#import "VoiceController.h"

#pragma mark - Stand-ins for the Speech framework

// What the system side would see: the properties it was given, the audio it received, and how
// many times it was told the audio was over.
@interface FakeRequest : NSObject
@property (nonatomic, assign) BOOL shouldReportPartialResults;
@property (nonatomic, assign) BOOL requiresOnDeviceRecognition;
@property (nonatomic, assign) SFSpeechRecognitionTaskHint taskHint;
@property (nonatomic, copy) NSArray<NSString *> *contextualStrings;
@property (nonatomic, assign) NSUInteger appended;
@property (nonatomic, assign) NSUInteger ends;
- (void)appendAudioPCMBuffer:(AVAudioPCMBuffer *)buffer;
- (void)endAudio;
@end

@implementation FakeRequest
- (void)appendAudioPCMBuffer:(AVAudioPCMBuffer *)buffer {
    if (buffer.frameLength > 0) {
        self.appended += 1;
    }
}

- (void)endAudio {
    self.ends += 1;
}
@end

typedef void (^FakeHandler)(SFSpeechRecognitionResult * _Nullable result, NSError * _Nullable error);

@interface FakeTask : NSObject
@property (nonatomic, weak) FakeRequest *request;
@property (nonatomic, copy) FakeHandler handler;
@property (nonatomic, assign) NSUInteger cancels;
- (void)cancel;
@end

@implementation FakeTask
- (void)cancel {
    self.cancels += 1;
}
@end

// A transcription and a result the probe feeds the handler with, as the system would.
@interface FakeTranscription : NSObject
@property (nonatomic, copy) NSString *formattedString;
@end

@implementation FakeTranscription
@end

@interface FakeResult : NSObject
@property (nonatomic, strong) FakeTranscription *bestTranscription;
@property (nonatomic, assign, getter=isFinal) BOOL final;
@end

@implementation FakeResult
@end

// The system asks a recogniser whether it can run: the stand-in answers with the name the
// system uses. Every recogniser created since the start is kept, and the last task with it.
@interface FakeRecognizer : NSObject
@property (nonatomic, assign, getter=isAvailable) BOOL available;
@property (nonatomic, assign, getter=supportsOnDeviceRecognition) BOOL onDevice;
@property (nonatomic, copy) NSString *localeId;
@property (nonatomic, strong) FakeTask *task;
- (instancetype)initWithLocale:(NSLocale *)locale;
- (FakeTask *)recognitionTaskWithRequest:(FakeRequest *)request resultHandler:(FakeHandler)handler;
@end

static NSMutableArray<FakeRecognizer *> *recognizers;

@implementation FakeRecognizer
- (instancetype)initWithLocale:(NSLocale *)locale {
    self = [super init];
    if (self) {
        _available = YES;
        _onDevice = YES;
        _localeId = locale.localeIdentifier;
        [recognizers addObject:self];
    }
    return self;
}

- (FakeTask *)recognitionTaskWithRequest:(FakeRequest *)request resultHandler:(FakeHandler)handler {
    FakeTask *task = [[FakeTask alloc] init];
    task.request = request;
    task.handler = handler;
    self.task = task;
    return task;
}
@end

// +alloc of the system classes hands out a stand-in. The message that follows (init,
// initWithLocale:) reaches the stand-in, which answers it itself. Like +alloc, these hand the
// object over owned by the caller.
static id NewRecognizer(id cls, SEL selector) NS_RETURNS_RETAINED {
    (void)cls;
    (void)selector;
    return [[FakeRecognizer alloc] init];
}

static id NewRequest(id cls, SEL selector) NS_RETURNS_RETAINED {
    (void)cls;
    (void)selector;
    return [[FakeRequest alloc] init];
}

static void StandIn(Class cls, IMP replacement) {
    class_replaceMethod(object_getClass(cls), @selector(alloc), replacement, "@@:");
    class_replaceMethod(object_getClass(cls), @selector(allocWithZone:), replacement, "@@:^v");
}

#pragma mark - Stand-ins for the engine and the permissions

// The tap the controller installed on the input node, so the probe feeds the microphone without
// a microphone. One engine lives at a time: the last one created is the one in use.
@interface FakeInputNode : NSObject
@property (nonatomic, copy) void (^tap)(AVAudioPCMBuffer *buffer, AVAudioTime *when);
- (AVAudioFormat *)outputFormatForBus:(NSUInteger)bus;
- (void)installTapOnBus:(NSUInteger)bus
             bufferSize:(NSUInteger)frames
                 format:(AVAudioFormat *)format
                  block:(void (^)(AVAudioPCMBuffer *buffer, AVAudioTime *when))block;
- (void)removeTapOnBus:(NSUInteger)bus;
@end

@implementation FakeInputNode
- (AVAudioFormat *)outputFormatForBus:(NSUInteger)bus {
    (void)bus;
    return [[AVAudioFormat alloc] initStandardFormatWithSampleRate:48000 channels:1];
}

- (void)installTapOnBus:(NSUInteger)bus
             bufferSize:(NSUInteger)frames
                 format:(AVAudioFormat *)format
                  block:(void (^)(AVAudioPCMBuffer *buffer, AVAudioTime *when))block {
    (void)bus;
    (void)frames;
    (void)format;
    self.tap = block;
}

- (void)removeTapOnBus:(NSUInteger)bus {
    (void)bus;
    self.tap = nil;
}
@end

static FakeInputNode *tapNode = nil;

@interface FakeEngine : NSObject
@property (nonatomic, strong) FakeInputNode *node;
- (id)inputNode;
- (void)prepare;
- (BOOL)startAndReturnError:(NSError **)outError;
- (void)stop;
- (BOOL)isRunning;
@end

@implementation FakeEngine
- (instancetype)init {
    self = [super init];
    if (self) {
        _node = [[FakeInputNode alloc] init];
        tapNode = _node;
    }
    return self;
}

- (id)inputNode {
    return self.node;
}

- (void)prepare {
}

- (BOOL)startAndReturnError:(NSError **)outError {
    (void)outError;
    return YES;
}

- (void)stop {
}

- (BOOL)isRunning {
    return YES;
}
@end

static id NewEngine(id cls, SEL selector) NS_RETURNS_RETAINED {
    (void)cls;
    (void)selector;
    return [[FakeEngine alloc] init];
}

// The controller hard-checks the TCC status before touching any private API (measured on
// macOS 26): the stand-ins answer granted, so no prompt appears and nothing aborts.
static AVAuthorizationStatus FakeMicAuthorizationStatus(id self, SEL cmd, NSString *mediaType) {
    (void)self;
    (void)cmd;
    (void)mediaType;
    return AVAuthorizationStatusAuthorized;
}

static SFSpeechRecognizerAuthorizationStatus FakeSpeechAuthorizationStatus(id self, SEL cmd) {
    (void)self;
    (void)cmd;
    return SFSpeechRecognizerAuthorizationStatusAuthorized;
}

#pragma mark - The delegate of the probe

// Records what the controller says: the partials with their request id and sequence, the final
// orders, the clocks, the failures, and the time of the last voiced level it passed on.
@interface HoldDelegate : NSObject <VoiceControllerDelegate>
@property (nonatomic, strong) NSMutableArray<NSString *> *partialTexts;
@property (nonatomic, strong) NSMutableArray<NSString *> *partialIds;
@property (nonatomic, strong) NSMutableArray<NSNumber *> *partialSeqs;
@property (nonatomic, assign) NSUInteger finals;
@property (nonatomic, copy, nullable) NSString *finalRequestId;
@property (nonatomic, assign) NSUInteger clocks;
@property (nonatomic, copy, nullable) NSString *clockName;
@property (nonatomic, copy, nullable) NSString *clockRequestId;
@property (nonatomic, assign) NSUInteger errors;
@property (nonatomic, copy, nullable) NSString *lastError;
@property (nonatomic, assign) CFAbsoluteTime lastVoicedLevelAt;
/** When the first final order came: the delay of a commit is read from the clocks, not from a loop. */
@property (nonatomic, assign) CFAbsoluteTime firstFinalAt;
@end

@implementation HoldDelegate
- (instancetype)init {
    self = [super init];
    if (self) {
        _partialTexts = [NSMutableArray array];
        _partialIds = [NSMutableArray array];
        _partialSeqs = [NSMutableArray array];
    }
    return self;
}

- (void)voiceController:(VoiceController *)controller didUpdateAudioLevel:(float)level {
    if (level > 0.3f) {
        self.lastVoicedLevelAt = CFAbsoluteTimeGetCurrent();
    }
}

- (void)voiceController:(VoiceController *)controller didPartialTranscript:(NSString *)transcript {
    [self.partialTexts addObject:transcript ?: @""];
}

- (void)voiceController:(VoiceController *)controller
 didPartialTranscript:(NSString *)transcript
             requestId:(NSString *)requestId
                    seq:(NSInteger)seq {
    (void)transcript;
    [self.partialIds addObject:requestId ?: @""];
    [self.partialSeqs addObject:@(seq)];
}

- (void)voiceController:(VoiceController *)controller didFinalTranscript:(NSString *)transcript {
    (void)transcript;
    if (self.finals == 0) {
        self.firstFinalAt = CFAbsoluteTimeGetCurrent();
    }
    self.finals += 1;
    self.finalRequestId = [controller lastRequestMeta][@"requestId"];
}

- (void)voiceController:(VoiceController *)controller
               didClock:(NSString *)clock
              requestId:(NSString *)requestId {
    self.clocks += 1;
    self.clockName = clock;
    self.clockRequestId = requestId;
}

- (void)voiceController:(VoiceController *)controller didFailWithError:(NSString *)message {
    self.errors += 1;
    self.lastError = message;
}

- (void)voiceController:(VoiceController *)controller didChangeState:(NSString *)state {
    (void)controller;
    (void)state;
}
@end

#pragma mark - Driving the controller

static AVAudioPCMBuffer *Buffer(float value) {
    AVAudioFormat *format = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:48000 channels:1];
    AVAudioPCMBuffer *buffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:format frameCapacity:1024];
    buffer.frameLength = 1024;
    float *samples = buffer.floatChannelData[0];
    for (AVAudioFrameCount i = 0; i < 1024; i++) {
        samples[i] = value;
    }
    return buffer;
}

static void Spin(NSTimeInterval seconds) {
    NSDate *until = [NSDate dateWithTimeIntervalSinceNow:seconds];
    while ([until timeIntervalSinceNow] > 0) {
        [[NSRunLoop currentRunLoop] runMode:NSDefaultRunLoopMode beforeDate:until];
    }
}

// Waits for a condition, spinning the run loop so the timers and the main queue run.
static void WaitFor(int (^done)(void), NSTimeInterval seconds) {
    NSDate *limit = [NSDate dateWithTimeIntervalSinceNow:seconds];
    while (!done() && [limit timeIntervalSinceNow] > 0) {
        Spin(0.02);
    }
}

// The injected state of the Space key (D1): the scenarios set when the key reads down. Nothing
// is pressed on this Mac.
static CFAbsoluteTime keyDownUntil = 0.0;
static BOOL keyNeverDown = NO;
// When the controller first read the key up in the scenario: a commit of a hold is measured from
// there, since the controller ends the request on the very poll that sees the release.
static CFAbsoluteTime keyReleasedReadAt = 0.0;

static BOOL ProbeKeyState(void) {
    if (keyNeverDown) {
        return NO;
    }
    BOOL down = CFAbsoluteTimeGetCurrent() < keyDownUntil;
    if (!down && keyReleasedReadAt == 0.0) {
        keyReleasedReadAt = CFAbsoluteTimeGetCurrent();
    }
    return down;
}

// Feeds the microphone tap: buffers above the threshold of voice, or silence.
static void Feed(float value, NSUInteger count) {
    for (NSUInteger i = 0; i < count; i++) {
        void (^tap)(AVAudioPCMBuffer *, AVAudioTime *) = tapNode.tap;
        if (!tap) {
            return;
        }
        tap(Buffer(value), nil);
    }
}

static void Say(NSString *line) {
    printf("%s\n", line.UTF8String);
}

// A request opened by the hotkey the way the scenarios begin: the press, the wait for the
// permissions (stand-ins answer at once), the capture and the recogniser.
static NSString *OpenHotkeyRequest(VoiceController *controller, HoldDelegate *delegate) {
    controller.delegate = delegate;
    [controller beginHotkeyRequest];
    Spin(0.10);
    if (![controller.state isEqualToString:@"listening"]) {
        return [NSString stringWithFormat:@"state %@ after the press", controller.state];
    }
    if (recognizers.count == 0 || recognizers.lastObject.task == nil) {
        return @"no order recogniser was started by the press";
    }
    return nil;
}

// The request id the controller holds, read through the meta of the last request.
static NSString *RequestIdOf(VoiceController *controller) {
    return [controller valueForKey:@"requestId"] ?: @"";
}

static NSString *SameRequestId(NSArray<NSString *> *ids) {
    NSMutableSet<NSString *> *seen = [NSMutableSet set];
    for (NSString *one in ids) {
        if (one.length == 0) {
            return @"empty";
        }
        [seen addObject:one];
    }
    return seen.count == 1 ? @"same" : @"mixed";
}

// One partial transcript through the recogniser task, as the system would report it: the
// controller keeps it, so the commit has an order to deliver.
static void FeedPartial(NSString *text, BOOL final) {
    FakeTask *task = recognizers.lastObject.task;
    if (!task || !task.handler) {
        return;
    }
    FakeTranscription *transcription = [[FakeTranscription alloc] init];
    transcription.formattedString = text;
    FakeResult *result = [[FakeResult alloc] init];
    result.bestTranscription = transcription;
    result.final = final;
    task.handler((SFSpeechRecognitionResult *)result, nil);
}

int main(void) {
    @autoreleasepool {
        recognizers = [NSMutableArray array];
        StandIn([SFSpeechRecognizer class], (IMP)NewRecognizer);
        StandIn([SFSpeechAudioBufferRecognitionRequest class], (IMP)NewRequest);
        StandIn([AVAudioEngine class], (IMP)NewEngine);
        class_replaceMethod(object_getClass([AVCaptureDevice class]),
                            @selector(authorizationStatusForMediaType:),
                            (IMP)FakeMicAuthorizationStatus, "l@:@");
        class_replaceMethod(object_getClass([SFSpeechRecognizer class]),
                            @selector(authorizationStatus),
                            (IMP)FakeSpeechAuthorizationStatus, "l@:");
        [VoiceController setKeyStateProvider:^BOOL {
            return ProbeKeyState();
        }];

        // 1. A tap: the key down 100 ms, then up, voice, then silence. The commit waits 1.2 s
        //    of silence (SILENCE_COMMIT_TAP), not the 1.8 s of the wake word.
        {
            keyNeverDown = NO;
            keyDownUntil = CFAbsoluteTimeGetCurrent() + 0.10;
            HoldDelegate *delegate = [[HoldDelegate alloc] init];
            VoiceController *controller = [[VoiceController alloc] init];
            double silenceMs = 0.0;
            NSString *problem = OpenHotkeyRequest(controller, delegate);
            if (!problem) {
                FeedPartial(@"bonjour Thinny", NO);
                Feed(0.5f, 20);
                Spin(0.10);
                CFAbsoluteTime lastVoice = delegate.lastVoicedLevelAt;
                Feed(0.0f, 4);
                WaitFor(^{ return delegate.finals > 0; }, 2.0);
                silenceMs = (CFAbsoluteTimeGetCurrent() - lastVoice) * 1000.0;
                if (delegate.finals == 0) {
                    problem = delegate.errors > 0
                        ? [NSString stringWithFormat:@"no commit, the controller said %@", delegate.lastError]
                        : @"no commit at the silence";
                } else if (silenceMs < 1100.0 || silenceMs > 1500.0) {
                    problem = [NSString stringWithFormat:@"silence %.0f ms, expected 1200 to 1500", silenceMs];
                } else {
                    NSString *startedBy = [controller valueForKey:@"startedBy"];
                    if (![startedBy isEqualToString:@"hotkey_tap"]) {
                        problem = [NSString stringWithFormat:@"startedBy %@ at the commit", startedBy];
                    }
                }
            }
            Say(problem
                ? [NSString stringWithFormat:@"tap=%@", problem]
                : [NSString stringWithFormat:@"tap=committed_after_silence silence=%.0f", round(silenceMs)]);
            [controller stopListeningAndCommit:NO];
        }

        // 2. A hold: the key down 700 ms with the voice inside, then released. The commit lands
        //    at the release, never before it, and under 150 ms of the poll that read the release.
        {
            keyNeverDown = NO;
            keyReleasedReadAt = 0.0;
            CFAbsoluteTime pressAt = CFAbsoluteTimeGetCurrent();
            keyDownUntil = pressAt + 0.70;
            HoldDelegate *delegate = [[HoldDelegate alloc] init];
            VoiceController *controller = [[VoiceController alloc] init];
            NSString *problem = OpenHotkeyRequest(controller, delegate);
            if (!problem) {
                FeedPartial(@"bonjour Thinny", NO);
                Feed(0.5f, 8);
                Spin(0.05);
                WaitFor(^{ return delegate.finals > 0; }, 0.45);
                if (delegate.finals > 0) {
                    problem = @"the request ended before the release";
                }
            }
            CFAbsoluteTime releaseAt = pressAt + 0.70;
            if (!problem) {
                WaitFor(^{ return delegate.finals > 0 ? YES : NO; }, 0.5);
                if (delegate.finals == 0) {
                    problem = @"the release did not commit";
                } else if (delegate.firstFinalAt < releaseAt) {
                    problem = @"the commit came before the release";
                } else if (keyReleasedReadAt == 0.0) {
                    problem = @"the controller never read the key up";
                } else {
                    // From the poll that read the release: the delay is the controller's own.
                    // From the release itself it would also hold the lateness of a loaded machine
                    // before that poll, which reached 168 ms once on a runner of GitHub.
                    double afterReadMs = (delegate.firstFinalAt - keyReleasedReadAt) * 1000.0;
                    if (afterReadMs > 150.0) {
                        problem = [NSString stringWithFormat:@"the commit came %.0f ms after the release was read", afterReadMs];
                    } else {
                        NSString *startedBy = [controller valueForKey:@"startedBy"];
                        if (![startedBy isEqualToString:@"hotkey_hold"]) {
                            problem = [NSString stringWithFormat:@"startedBy %@ at the commit", startedBy];
                        }
                    }
                }
            }
            Say(problem ? [NSString stringWithFormat:@"hold=%@", problem] : @"hold=committed_at_release");
            [controller stopListeningAndCommit:NO];
        }

        // 3. The state never reads down: the request is a tap and the poll stops, nothing is
        //    lost. The request stays open until the silence commits it.
        {
            keyNeverDown = YES;
            HoldDelegate *delegate = [[HoldDelegate alloc] init];
            VoiceController *controller = [[VoiceController alloc] init];
            NSString *problem = OpenHotkeyRequest(controller, delegate);
            if (!problem) {
                FeedPartial(@"bonjour Thinny", NO);
                Feed(0.5f, 20);
                Spin(0.10);
                CFAbsoluteTime lastVoice = delegate.lastVoicedLevelAt;
                Feed(0.0f, 4);
                if (![controller.state isEqualToString:@"listening"]) {
                    problem = [NSString stringWithFormat:@"state %@ before the silence", controller.state];
                }
                if (!problem) {
                    WaitFor(^{ return delegate.finals > 0; }, 2.0);
                    double silenceMs = (CFAbsoluteTimeGetCurrent() - lastVoice) * 1000.0;
                    if (delegate.finals == 0) {
                        problem = @"no commit at the silence";
                    } else if (silenceMs < 1100.0 || silenceMs > 1500.0) {
                        problem = [NSString stringWithFormat:@"silence %.0f ms, expected 1200 to 1500", silenceMs];
                    }
                }
            }
            Say(problem ? [NSString stringWithFormat:@"unreadable=%@", problem] : @"unreadable=tap");
            [controller stopListeningAndCommit:NO];
        }

        // 4. A tap while a request is open, past its first 300 ms: the request commits at once.
        {
            keyNeverDown = NO;
            keyDownUntil = CFAbsoluteTimeGetCurrent() + 0.10;
            HoldDelegate *delegate = [[HoldDelegate alloc] init];
            VoiceController *controller = [[VoiceController alloc] init];
            NSString *problem = OpenHotkeyRequest(controller, delegate);
            if (!problem) {
                FeedPartial(@"bonjour Thinny", NO);
                Feed(0.5f, 6);
                Spin(0.50);
                if (delegate.finals > 0) {
                    problem = @"the request ended on its own before the second press";
                }
            }
            if (!problem) {
                CFAbsoluteTime againAt = CFAbsoluteTimeGetCurrent();
                [controller beginHotkeyRequest];
                WaitFor(^{ return delegate.finals > 0 ? YES : NO; }, 0.4);
                double waitedMs = (CFAbsoluteTimeGetCurrent() - againAt) * 1000.0;
                if (delegate.finals == 0) {
                    problem = @"the second press did not commit";
                } else if (waitedMs > 150.0) {
                    problem = [NSString stringWithFormat:@"the commit came %.0f ms after the second press", waitedMs];
                }
            }
            Say(problem ? [NSString stringWithFormat:@"tap_again=%@", problem] : @"tap_again=committed_at_once");
            [controller stopListeningAndCommit:NO];
        }

        // 5. Three partials then the final: the same request id on the four, sequences 1, 2, 3.
        {
            keyNeverDown = NO;
            keyDownUntil = CFAbsoluteTimeGetCurrent() + 0.10;
            HoldDelegate *delegate = [[HoldDelegate alloc] init];
            VoiceController *controller = [[VoiceController alloc] init];
            NSString *problem = OpenHotkeyRequest(controller, delegate);
            if (!problem) {
                Feed(0.5f, 6);
                Spin(0.05);
                FakeTask *task = recognizers.lastObject.task;
                FakeTranscription *first = [[FakeTranscription alloc] init];
                first.formattedString = @"recharge la page";
                FakeResult *r1 = [[FakeResult alloc] init];
                r1.bestTranscription = first;
                FakeTranscription *second = [[FakeTranscription alloc] init];
                second.formattedString = @"recharge la page de";
                FakeResult *r2 = [[FakeResult alloc] init];
                r2.bestTranscription = second;
                FakeTranscription *third = [[FakeTranscription alloc] init];
                third.formattedString = @"recharge la page de discussion";
                FakeResult *r3 = [[FakeResult alloc] init];
                r3.bestTranscription = third;
                r3.final = YES;
                task.handler((SFSpeechRecognitionResult *)r1, nil);
                task.handler((SFSpeechRecognitionResult *)r2, nil);
                task.handler((SFSpeechRecognitionResult *)r3, nil);
                Spin(0.20);
                if (delegate.partialIds.count != 3 || delegate.finals != 1) {
                    problem = [NSString stringWithFormat:@"%lu partial(s) and %lu final(s)",
                               (unsigned long)delegate.partialIds.count, (unsigned long)delegate.finals];
                } else {
                    NSArray<NSNumber *> *seqs = delegate.partialSeqs;
                    BOOL seqsOk = seqs.count == 3 && seqs[0].integerValue == 1
                        && seqs[1].integerValue == 2 && seqs[2].integerValue == 3;
                    if (!seqsOk) {
                        problem = @"the sequences are not 1, 2, 3";
                    }
                }
            }
            NSString *requestId = problem ? @"mixed" : SameRequestId([delegate.partialIds arrayByAddingObject:delegate.finalRequestId ?: @""]);
            Say(problem
                ? [NSString stringWithFormat:@"partial=%@", problem]
                : [NSString stringWithFormat:@"partial=%lu final=%lu requestId=%@",
                   (unsigned long)delegate.partialIds.count, (unsigned long)delegate.finals, requestId]);
            [controller stopListeningAndCommit:NO];
        }

        // 6. The state leaves listening: the delegate is told once, with the feedback clock.
        {
            keyNeverDown = NO;
            keyDownUntil = CFAbsoluteTimeGetCurrent() + 0.10;
            HoldDelegate *delegate = [[HoldDelegate alloc] init];
            VoiceController *controller = [[VoiceController alloc] init];
            NSString *requestId = @"";
            NSString *problem = OpenHotkeyRequest(controller, delegate);
            if (!problem) {
                requestId = RequestIdOf(controller);
                FeedPartial(@"bonjour Thinny", NO);
                Feed(0.5f, 20);
                Spin(0.10);
                Feed(0.0f, 4);
                WaitFor(^{ return delegate.finals > 0; }, 2.0);
                if (delegate.finals == 0) {
                    problem = @"no commit, no clock";
                } else if (delegate.clocks != 1) {
                    problem = [NSString stringWithFormat:@"%lu clock(s) instead of 1", (unsigned long)delegate.clocks];
                } else if (![delegate.clockName isEqualToString:@"feedback"]) {
                    problem = [NSString stringWithFormat:@"the clock was %@", delegate.clockName];
                } else if (![delegate.clockRequestId isEqualToString:requestId]) {
                    problem = @"the clock carried another request id";
                }
            }
            Say(problem
                ? [NSString stringWithFormat:@"clock=%@", problem]
                : [NSString stringWithFormat:@"clock=%@", delegate.clockName]);
            [controller stopListeningAndCommit:NO];
        }
    }
    return 0;
}
