// Test driver for the recogniser requests of VoiceController.m. The Speech framework classes are
// replaced by stand-ins before anything is created: no recogniser reaches the system, no
// microphone is opened, no permission is needed. One line per check on stdout:
//   name<TAB>ok   or   name<TAB>what went wrong
#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#import <Speech/Speech.h>
#import "ThinnyModels.h"
#import "VoiceController.h"
#import "WakePhrase.h"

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

// Stands in for the synthesizer: keeps the sentences it is given and says nothing. Like the
// system one (measured on macOS 26.3.1), it is not speaking while a sentence just ended and the
// next one has not started.
@interface FakeSynthesizer : NSObject
@property (nonatomic, assign, getter=isSpeaking) BOOL speaking;
@property (nonatomic, assign, getter=isPaused) BOOL held;
@property (nonatomic, strong) NSMutableArray<AVSpeechUtterance *> *spoken;
@property (nonatomic, assign) NSUInteger stops;
- (void)speakUtterance:(AVSpeechUtterance *)utterance;
- (void)stopSpeakingAtBoundary:(AVSpeechBoundary)boundary;
@end

@implementation FakeSynthesizer
- (instancetype)init {
    self = [super init];
    if (self) {
        _spoken = [NSMutableArray array];
    }
    return self;
}

- (void)speakUtterance:(AVSpeechUtterance *)utterance {
    [self.spoken addObject:utterance];
}

- (void)stopSpeakingAtBoundary:(AVSpeechBoundary)boundary {
    (void)boundary;
    self.stops += 1;
    [self.spoken removeAllObjects];
}
@end

// The system asks a recogniser whether it can run and whether it works on the device: the
// stand-ins answer with the names the system uses.
@interface FakeRecognizer : NSObject
@property (nonatomic, assign, getter=isAvailable) BOOL available;
@property (nonatomic, assign, getter=supportsOnDeviceRecognition) BOOL onDevice;
@property (nonatomic, copy) NSString *localeId;
@property (nonatomic, strong) FakeTask *task;
- (instancetype)initWithLocale:(NSLocale *)locale;
- (FakeTask *)recognitionTaskWithRequest:(FakeRequest *)request resultHandler:(FakeHandler)handler;
@end

// Every recogniser created since the start, and the last task started. The requests outlive
// the controller here as they do in the system, where the task keeps its request.
static NSMutableArray<FakeRecognizer *> *recognizers;
static NSMutableArray<FakeRequest *> *requests;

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

// +alloc of the two system classes hands out a stand-in. The message that follows (init,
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
    FakeRequest *request = [[FakeRequest alloc] init];
    [requests addObject:request];
    return request;
}

static void StandIn(Class cls, IMP replacement) {
    class_replaceMethod(object_getClass(cls), @selector(alloc), replacement, "@@:");
    class_replaceMethod(object_getClass(cls), @selector(allocWithZone:), replacement, "@@:^v");
}

#pragma mark - Stand-ins for the players and the bridge of the daemon

// Stands in for AVAudioPlayer: counts the plays and the stops, never makes a sound. The swizzle
// of +alloc hands it out, like the recognisers above.
@interface FakePlayer : NSObject
@property (nonatomic, strong) NSData *data;
@property (nonatomic, assign) NSUInteger plays;
@property (nonatomic, assign) NSUInteger stops;
@property (nonatomic, assign) float volume;
@property (nonatomic, weak) id<AVAudioPlayerDelegate> delegate;
- (nullable instancetype)initWithData:(NSData *)data error:(NSError * _Nullable * _Nullable)outError;
- (BOOL)play;
- (void)stop;
@end

static NSMutableArray<FakePlayer *> *players;

@implementation FakePlayer
- (instancetype)initWithData:(NSData *)data error:(NSError * _Nullable * _Nullable)outError {
    self = [super init];
    if (self) {
        _data = data;
        [players addObject:self];
    }
    return self;
}
- (BOOL)play {
    self.plays += 1;
    return YES;
}
- (void)stop {
    self.stops += 1;
}
@end

static id NewPlayer(id cls, SEL selector) NS_RETURNS_RETAINED {
    (void)cls;
    (void)selector;
    return [[FakePlayer alloc] init];
}

typedef void (^QwenCompletion)(NSData * _Nullable audio, NSError * _Nullable error);

// A few bytes of WAV: enough for a stand-in player.
static NSData *TinyWav(void) {
    NSMutableData *wav = [NSMutableData dataWithLength:64];
    memcpy(wav.mutableBytes, "RIFF", 4);
    return wav;
}

// Stands in for DaemonBridge: records the requests and answers from a script. The class
// DaemonBridge is not linked in the driver: the messages are dynamic, the cast below is enough.
// Each answer carries { audio: NSData } or { code: NSString } (the refusal of the daemon), in
// order. With holdAnswers, the completions wait for flushHeld: the test decides when they land.
@interface FakeBridge : NSObject
@property (nonatomic, strong) NSMutableArray<NSString *> *qwenRequests;   // "text|language"
@property (nonatomic, strong) NSMutableArray<NSDictionary *> *script;
@property (nonatomic, assign) BOOL holdAnswers;
@property (nonatomic, strong) NSMutableArray<QwenCompletion> *held;
@property (nonatomic, strong) NSMutableArray<NSString *> *fetchRequests;  // the paths asked
@property (nonatomic, strong, nullable) NSData *fetchAudio;
- (void)synthesizeQwenSpeech:(NSString *)text language:(NSString *)language completion:(QwenCompletion)completion;
- (void)fetchDaemonAudioAtPath:(NSString *)path completion:(void (^)(NSData * _Nullable, NSError * _Nullable))completion;
- (void)flushHeld;
@end

@implementation FakeBridge
- (instancetype)init {
    self = [super init];
    if (self) {
        _qwenRequests = [NSMutableArray array];
        _script = [NSMutableArray array];
        _held = [NSMutableArray array];
        _fetchRequests = [NSMutableArray array];
    }
    return self;
}

- (void)answerNext:(QwenCompletion)completion {
    NSDictionary *answer = self.script.count > 0 ? self.script.firstObject : @{ @"audio": TinyWav() };
    if (self.script.count > 0) {
        [self.script removeObjectAtIndex:0];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        NSData *audio = answer[@"audio"];
        if (audio) {
            completion(audio, nil);
            return;
        }
        NSString *code = answer[@"code"] ?: @"";
        completion(nil, [NSError errorWithDomain:@"ThinnyVoiceError" code:503
                                        userInfo:@{ @"TtsCode": code, NSLocalizedDescriptionKey: code }]);
    });
}

- (void)synthesizeQwenSpeech:(NSString *)text language:(NSString *)language completion:(QwenCompletion)completion {
    [self.qwenRequests addObject:[NSString stringWithFormat:@"%@|%@", text, language]];
    if (self.holdAnswers) {
        [self.held addObject:completion];
        return;
    }
    [self answerNext:completion];
}

- (void)fetchDaemonAudioAtPath:(NSString *)path completion:(void (^)(NSData * _Nullable, NSError * _Nullable))completion {
    [self.fetchRequests addObject:path];
    NSData *audio = self.fetchAudio;
    dispatch_async(dispatch_get_main_queue(), ^{
        completion(audio, audio ? nil : [NSError errorWithDomain:@"ThinnyVoiceError" code:404 userInfo:@{ NSLocalizedDescriptionKey: @"no audio" }]);
    });
}

- (void)flushHeld {
    NSArray<QwenCompletion> *waiting = [self.held copy];
    [self.held removeAllObjects];
    for (QwenCompletion completion in waiting) {
        [self answerNext:completion];
    }
}
@end

#pragma mark - Checking the controller

// Methods the controller keeps to itself, reached by name.
@interface VoiceController (Checking)
- (void)startOrderRecognition;
- (void)startStandbyRecognition;
- (void)renewRecognition;
- (void)wakeUpWithTranscript:(NSString *)heard;
- (void)updateState:(NSString *)newState;
- (void)processAudioBuffer:(AVAudioPCMBuffer *)buffer;
- (void)rememberPreRoll:(AVAudioPCMBuffer *)buffer;
- (void)deliverOrder:(NSString *)transcript;
- (void)speechSynthesizer:(AVSpeechSynthesizer *)synthesizer didFinishSpeechUtterance:(AVSpeechUtterance *)utterance;
- (void)audioPlayerDidFinishPlaying:(AVAudioPlayer *)player successfully:(BOOL)flag;
@end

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

// Waits for the controller to start another recogniser, as it does after an error.
static FakeTask *WaitForAnotherTask(NSUInteger recognizerCount) {
    NSDate *limit = [NSDate dateWithTimeIntervalSinceNow:2.0];
    while (recognizers.count == recognizerCount && [limit timeIntervalSinceNow] > 0) {
        Spin(0.02);
    }
    return recognizers.lastObject.task;
}

static FakeRequest *Held(VoiceController *controller) {
    id request = [controller valueForKey:@"recognitionRequest"];
    return [request isKindOfClass:[FakeRequest class]] ? request : nil;
}

static void Report(NSString *name, NSString *problem) {
    printf("%s\t%s\n", name.UTF8String, (problem ?: @"ok").UTF8String);
}

// The request the task was started with is still the controller's, was never ended, and takes
// the audio of the microphone. `given` counts the buffers the request had before this check.
static NSString *OpenProblem(VoiceController *controller, FakeTask *task, NSUInteger given) {
    FakeRequest *request = task.request;
    if (request.ends > 0) {
        return [NSString stringWithFormat:@"request ended %lu time(s) before any audio", (unsigned long)request.ends];
    }
    FakeRequest *held = Held(controller);
    if (!held) {
        return @"the controller holds no request: the microphone feeds nothing";
    }
    if (held != request) {
        return @"the controller holds another request than the one the task started with";
    }
    [held appendAudioPCMBuffer:Buffer(0.1f)];
    if (request.appended != given + 1) {
        return [NSString stringWithFormat:@"audio given to the controller reached the request %lu time(s) instead of %lu", (unsigned long)request.appended, (unsigned long)(given + 1)];
    }
    return nil;
}

// The levels the controller sends its delegate, and the orders it delivers.
@interface LevelDelegate : NSObject <VoiceControllerDelegate>
@property (nonatomic, assign) NSUInteger count;
@property (nonatomic, assign) float last;
@property (nonatomic, assign) NSUInteger orders;
@property (nonatomic, copy) NSString *order;
@end

@implementation LevelDelegate
- (void)voiceController:(VoiceController *)controller didUpdateAudioLevel:(float)level {
    self.count += 1;
    self.last = level;
}

- (void)voiceController:(VoiceController *)controller didFinalTranscript:(NSString *)transcript {
    self.orders += 1;
    self.order = transcript;
}
@end

int main(void) {
    @autoreleasepool {
        recognizers = [NSMutableArray array];
        requests = [NSMutableArray array];
        players = [NSMutableArray array];
        StandIn([SFSpeechRecognizer class], (IMP)NewRecognizer);
        StandIn([SFSpeechAudioBufferRecognitionRequest class], (IMP)NewRequest);
        StandIn([AVAudioPlayer class], (IMP)NewPlayer);

        // An order: the request stays open and is fed by the controller.
        VoiceController *order = [[VoiceController alloc] init];
        [order startOrderRecognition];
        Report(@"order request", OpenProblem(order, recognizers.lastObject.task, 0));
        [order stopListeningAndCommit:NO];

        // The wake phrase, on the device: same thing, asked from the device recogniser.
        VoiceController *standby = [[VoiceController alloc] init];
        [standby startStandbyRecognition];
        NSString *standbyProblem = OpenProblem(standby, recognizers.lastObject.task, 0);
        if (!standbyProblem && !recognizers.lastObject.task.request.requiresOnDeviceRecognition) {
            standbyProblem = @"the standby request was not asked from the device recogniser";
        }
        Report(@"standby request", standbyProblem);
        [standby stopListeningAndCommit:NO];

        // A recogniser that ends in error is replaced: the old request is closed once, the new
        // one is open and fed. The controller keeps an engine running meanwhile.
        VoiceController *renewed = [[VoiceController alloc] init];
        [renewed setValue:[[AVAudioEngine alloc] init] forKey:@"audioEngine"];
        [renewed updateState:@"listening"];
        [renewed startOrderRecognition];
        FakeTask *failed = recognizers.lastObject.task;
        NSUInteger before = recognizers.count;
        failed.handler(nil, [NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorCancelled userInfo:nil]);
        FakeTask *replacement = WaitForAnotherTask(before);
        NSString *renewProblem = nil;
        if (!replacement || replacement == failed) {
            renewProblem = @"no recogniser was started again after the error";
        } else if (failed.request.ends != 1) {
            renewProblem = [NSString stringWithFormat:@"the failed request was ended %lu time(s)", (unsigned long)failed.request.ends];
        } else if (failed.cancels != 1) {
            renewProblem = [NSString stringWithFormat:@"the failed task was cancelled %lu time(s)", (unsigned long)failed.cancels];
        } else {
            renewProblem = OpenProblem(renewed, replacement, 0);
        }
        Report(@"after an error", renewProblem);
        [renewed stopListeningAndCommit:NO];

        // The wake phrase is heard: the two buffers kept just before go to the order recogniser,
        // which then goes on taking the microphone.
        VoiceController *wake = [[VoiceController alloc] init];
        wake.ttsEnabled = NO;
        wake.continuousListening = YES;
        wake.wakeWordEnabled = YES;
        [wake setValue:[[AVAudioEngine alloc] init] forKey:@"audioEngine"];
        [wake setValue:@48000.0 forKey:@"inputSampleRate"];
        [wake startStandbyRecognition];
        [wake updateState:@"standby"];
        FakeTask *waiting = recognizers.lastObject.task;
        [wake rememberPreRoll:Buffer(0.25f)];
        [wake rememberPreRoll:Buffer(0.5f)];
        dispatch_sync([wake valueForKey:@"audioDataQueue"], ^{});
        [wake wakeUpWithTranscript:@"hello Jarvis"];
        FakeTask *woken = recognizers.lastObject.task;
        NSString *wakeProblem = nil;
        if (woken == waiting) {
            wakeProblem = @"no order recogniser was started by the wake";
        } else if (waiting.request.ends != 1) {
            wakeProblem = [NSString stringWithFormat:@"the standby request was ended %lu time(s)", (unsigned long)waiting.request.ends];
        } else {
            wakeProblem = OpenProblem(wake, woken, 2);
            if (!wakeProblem && ![wake.state isEqualToString:@"listening"]) {
                wakeProblem = [NSString stringWithFormat:@"state %@ after the wake", wake.state];
            }
        }
        Report(@"wake handover", wakeProblem);
        [wake stopListeningAndCommit:NO];

        // The level of the microphone reaches the delegate while the wake phrase is waited for,
        // and not when the microphone is at rest.
        VoiceController *level = [[VoiceController alloc] init];
        LevelDelegate *delegate = [[LevelDelegate alloc] init];
        level.delegate = delegate;
        [level updateState:@"standby"];
        [level processAudioBuffer:Buffer(0.5f)];
        Spin(0.1);
        printf("level in standby\t%.2f\n", delegate.last);
        NSUInteger count = delegate.count;
        [level updateState:@"idle"];
        [level processAudioBuffer:Buffer(0.5f)];
        Spin(0.1);
        printf("level at rest\t%lu\n", (unsigned long)(delegate.count - count));

        // A reply is spoken sentence by sentence, and the synthesizer is not speaking between two
        // of them: the microphone comes back only once the last one is over, or the assistant
        // hears the rest of its own reply and takes it for an order.
        VoiceController *reply = [[VoiceController alloc] init];
        FakeSynthesizer *synthesizer = [[FakeSynthesizer alloc] init];
        [reply setValue:synthesizer forKey:@"synthesizer"];
        reply.continuousListening = YES;
        reply.wakeWordEnabled = YES;
        [reply speakText:@"Premiere phrase. Deuxieme phrase. Troisieme phrase." language:nil];
        Spin(0.05);
        NSString *replyProblem = nil;
        if (synthesizer.spoken.count != 3) {
            replyProblem = [NSString stringWithFormat:@"%lu sentences given to the synthesizer instead of 3", (unsigned long)synthesizer.spoken.count];
        } else if (![reply.state isEqualToString:@"speaking"]) {
            replyProblem = [NSString stringWithFormat:@"state %@ while the reply starts", reply.state];
        } else {
            [reply speechSynthesizer:synthesizer didFinishSpeechUtterance:synthesizer.spoken[0]];
            [reply speechSynthesizer:synthesizer didFinishSpeechUtterance:synthesizer.spoken[1]];
            // Longer than the guard after which an armed microphone comes back.
            Spin(0.6);
            if (![reply.state isEqualToString:@"speaking"]) {
                replyProblem = [NSString stringWithFormat:@"state %@ after 2 of the 3 sentences: the microphone came back during the reply", reply.state];
            } else {
                [reply speechSynthesizer:synthesizer didFinishSpeechUtterance:synthesizer.spoken[2]];
                Spin(0.05);
                if (![reply.state isEqualToString:@"idle"]) {
                    replyProblem = [NSString stringWithFormat:@"state %@ after the last sentence", reply.state];
                }
            }
        }
        Report(@"reply holds the microphone", replyProblem);

        // A reply cut short (an interruption, or a new reply) stops with the sentence being
        // spoken, between two sentences too, or the rest of it is spoken over what comes next.
        VoiceController *cut = [[VoiceController alloc] init];
        FakeSynthesizer *cutSynthesizer = [[FakeSynthesizer alloc] init];
        [cut setValue:cutSynthesizer forKey:@"synthesizer"];
        [cut speakText:@"Premiere phrase. Deuxieme phrase. Troisieme phrase." language:nil];
        Spin(0.05);
        [cut speechSynthesizer:cutSynthesizer didFinishSpeechUtterance:cutSynthesizer.spoken[0]];
        [cut stopSpeaking];
        Spin(0.05);
        NSString *cutProblem = nil;
        if (cutSynthesizer.stops != 1) {
            cutProblem = [NSString stringWithFormat:@"the synthesizer was asked to stop %lu time(s): the two sentences left would have gone on", (unsigned long)cutSynthesizer.stops];
        } else if (![cut.state isEqualToString:@"idle"]) {
            cutProblem = [NSString stringWithFormat:@"state %@ after the interruption", cut.state];
        }
        Report(@"interrupted reply stops", cutProblem);

        // An emoji never reaches the synthesizer, whatever the text spoken: the synthesizer of
        // macOS reads one as its long name. The signs it reads as words stay.
        VoiceController *pictographs = [[VoiceController alloc] init];
        FakeSynthesizer *pictographSynthesizer = [[FakeSynthesizer alloc] init];
        [pictographs setValue:pictographSynthesizer forKey:@"synthesizer"];
        [pictographs speakText:@"Avec plaisir 😊 et la suite 👍🏽 👨‍👩‍👧 1️⃣ 🇫🇷 © ® ™ 12 #3 → ⌘." language:nil];
        Spin(0.05);
        NSString *given = pictographSynthesizer.spoken.firstObject.speechString;
        NSString *pictographProblem = [given isEqualToString:@"Avec plaisir et la suite © ® ™ 12 #3 → ⌘."]
            ? nil
            : [NSString stringWithFormat:@"the synthesizer was given %@", given ?: @"nothing"];
        Report(@"reply without emoji", pictographProblem);

        // In wake mode the name alone is the assistant called: it is answered, never sent as an order.
        VoiceController *called = [[VoiceController alloc] init];
        LevelDelegate *calledDelegate = [[LevelDelegate alloc] init];
        called.delegate = calledDelegate;
        called.continuousListening = YES;
        called.wakeWordEnabled = YES;
        called.assistantName = @"Thinny";
        [called setValue:[[FakeSynthesizer alloc] init] forKey:@"synthesizer"];
        [called deliverOrder:@"Thinny."];
        Spin(0.05);
        Report(@"called by name", calledDelegate.orders == 0 ? nil : [NSString stringWithFormat:@"the name alone was sent as an order: %@", calledDelegate.order]);

        // A preview of the tab Voix: the audio of a draft or the sample of a kept voice, fetched
        // by the bridge. The path is checked before any request: only the two shapes of the
        // routes pass, nothing else leaves the shell.
        VoiceController *preview = [[VoiceController alloc] init];
        FakeSynthesizer *previewSynthesizer = [[FakeSynthesizer alloc] init];
        [preview setValue:previewSynthesizer forKey:@"synthesizer"];
        FakeBridge *previewBridge = [[FakeBridge alloc] init];
        preview.daemonBridge = (DaemonBridge *)previewBridge;
        [preview playPreviewFromPath:@"/api/settings"];
        [preview playPreviewFromPath:@"/api/tts/drafts/0-fr.wav"];
        [preview playPreviewFromPath:@"/api/tts/drafts/42-xx.wav"];
        [preview playPreviewFromPath:@"/api/tts/voices/../../etc/sample.wav"];
        [preview playPreviewFromPath:@"/api/tts/voices/no/slash.wav"];
        Spin(0.05);
        Report(@"preview path refused", previewBridge.fetchRequests.count == 0
            ? nil
            : [NSString stringWithFormat:@"%lu path(s) reached the bridge that must not", (unsigned long)previewBridge.fetchRequests.count]);

        // A valid path: the audio comes back and plays on the preview player, which a reply or
        // an interruption stops with everything else. The controller speaks (ttsEnabled).
        preview.ttsEnabled = YES;
        previewBridge.fetchAudio = TinyWav();
        [preview playPreviewFromPath:@"/api/tts/drafts/42-fr.wav"];
        Spin(0.05);
        NSString *previewPlayProblem = nil;
        FakePlayer *previewPlayer = (FakePlayer *)[preview valueForKey:@"previewPlayer"];
        if (![previewPlayer isKindOfClass:[FakePlayer class]] || previewPlayer.plays != 1) {
            previewPlayProblem = @"the audio of the draft did not play on the preview player";
        } else if (previewBridge.fetchRequests.count != 1
                   || ![previewBridge.fetchRequests[0] isEqualToString:@"/api/tts/drafts/42-fr.wav"]) {
            previewPlayProblem = @"the valid path was not fetched as it was given";
        } else {
            [preview speakText:@"Une phrase." language:nil];
            Spin(0.05);
            if (previewPlayer.stops != 1) {
                previewPlayProblem = @"the preview went on while a reply started";
            } else {
                // The reply is over, then two clicks in a row before any answer lands: the
                // audio of the first click falls, the second sounds, never two at once.
                [preview speechSynthesizer:previewSynthesizer didFinishSpeechUtterance:previewSynthesizer.spoken[0]];
                Spin(0.05);
                if (![preview.state isEqualToString:@"idle"]) {
                    previewPlayProblem = [NSString stringWithFormat:@"state %@ after the reply", preview.state];
                } else {
                    NSUInteger soundedBefore = players.count;
                    [preview playPreviewFromPath:@"/api/tts/drafts/42-fr.wav"];
                    [preview playPreviewFromPath:@"/api/tts/drafts/42-fr.wav"];
                    Spin(0.1);
                    if (previewBridge.fetchRequests.count != 3) {
                        previewPlayProblem = [NSString stringWithFormat:@"%lu fetch(es) for two clicks", (unsigned long)previewBridge.fetchRequests.count];
                    } else if (players.count != soundedBefore + 1) {
                        previewPlayProblem = @"two preview players were created: the samples would overlap";
                    } else {
                        FakePlayer *renewed = (FakePlayer *)[preview valueForKey:@"previewPlayer"];
                        if (![renewed isKindOfClass:[FakePlayer class]] || renewed.plays != 1) {
                            previewPlayProblem = @"the second click does not sound on the preview player";
                        }
                    }
                }
            }
        }
        Report(@"preview sample plays", previewPlayProblem);

        // A preview never covers a reply being spoken, nor an order being taken: the rule of
        // speakText (the microphone armed without continuous listening: the order wins).
        VoiceController *busy = [[VoiceController alloc] init];
        [busy setValue:[[FakeSynthesizer alloc] init] forKey:@"synthesizer"];
        busy.ttsEnabled = YES;
        busy.continuousListening = NO;
        FakeBridge *busyBridge = [[FakeBridge alloc] init];
        busyBridge.fetchAudio = TinyWav();
        busy.daemonBridge = (DaemonBridge *)busyBridge;
        [busy setValue:@"listening" forKey:@"state"];
        [busy playPreviewFromPath:@"/api/tts/drafts/42-fr.wav"];
        [busy setValue:@"speaking" forKey:@"state"];
        [busy playPreviewFromPath:@"/api/tts/voices/ab12/sample.wav"];
        Spin(0.05);
        NSString *busyProblem = busyBridge.fetchRequests.count == 0
            ? nil
            : [NSString stringWithFormat:@"%lu path(s) reached the bridge under an order or a reply", (unsigned long)busyBridge.fetchRequests.count];
        if (!busyProblem) {
            // The same rule when the answer is late: a reply starts before the fetch of the
            // preview lands, and the audio falls, the reply keeps the speakers and the state.
            [busy setValue:@"idle" forKey:@"state"];
            NSUInteger soundedBefore = players.count;
            [busy playPreviewFromPath:@"/api/tts/drafts/42-fr.wav"];
            [busy speakText:@"Une reponse." language:nil];
            Spin(0.1);
            if (busyBridge.fetchRequests.count != 1) {
                busyProblem = @"the fetch of the preview did not leave";
            } else if (players.count != soundedBefore) {
                busyProblem = @"the audio of a preview played over the reply that started";
            } else if (![busy.state isEqualToString:@"speaking"]) {
                busyProblem = [NSString stringWithFormat:@"state %@ while the reply sounds", busy.state];
            }
        }
        Report(@"preview yields to speech", busyProblem);

        // A reply in Qwen3-TTS mode: the sentences go to the daemon in order, the next one is
        // asked while the current one still sounds, and the microphone comes back after the last.
        // (The bridge holds its answers and the test flushes them one by one: the stand-in
        // answers within the first Spin, so the flushes are what mark the steps of the pipeline.)
        VoiceController *qwen = [[VoiceController alloc] init];
        FakeSynthesizer *qwenSynthesizer = [[FakeSynthesizer alloc] init];
        [qwen setValue:qwenSynthesizer forKey:@"synthesizer"];
        qwen.voiceMode = @"qwen";
        qwen.continuousListening = YES;
        qwen.wakeWordEnabled = YES;
        FakeBridge *qwenBridge = [[FakeBridge alloc] init];
        qwenBridge.holdAnswers = YES;
        qwen.daemonBridge = (DaemonBridge *)qwenBridge;
        [qwen speakText:@"Premiere phrase. Deuxieme phrase. Troisieme phrase." language:nil];
        Spin(0.1);
        NSString *qwenProblem = nil;
        if (qwenBridge.qwenRequests.count != 1) {
            qwenProblem = [NSString stringWithFormat:@"%lu request(s) before any answer, instead of 1", (unsigned long)qwenBridge.qwenRequests.count];
        } else if (![qwenBridge.qwenRequests[0] isEqualToString:@"Premiere phrase.|fr"]) {
            qwenProblem = [NSString stringWithFormat:@"the first request was %@", qwenBridge.qwenRequests[0]];
        } else {
            [qwenBridge flushHeld];   // sentence 1: it plays, sentence 2 is asked while it sounds
            Spin(0.1);
            FakePlayer *playing = (FakePlayer *)[qwen valueForKey:@"audioPlayer"];
            if (![playing isKindOfClass:[FakePlayer class]] || playing.plays != 1) {
                qwenProblem = @"the first sentence does not play";
            } else if (qwenBridge.qwenRequests.count != 2) {
                qwenProblem = [NSString stringWithFormat:@"%lu request(s) while the first one plays, instead of 2: the next sentence is not fetched in advance", (unsigned long)qwenBridge.qwenRequests.count];
            } else {
                [qwen audioPlayerDidFinishPlaying:playing successfully:YES];
                [qwenBridge flushHeld];   // sentence 2: it plays, sentence 3 is asked
                Spin(0.05);
                FakePlayer *second = (FakePlayer *)[qwen valueForKey:@"audioPlayer"];
                if (second == playing || ![second isKindOfClass:[FakePlayer class]] || second.plays != 1 || qwenBridge.qwenRequests.count != 3) {
                    qwenProblem = @"the second sentence did not follow at once, or the third was not asked";
                } else {
                    [qwen audioPlayerDidFinishPlaying:second successfully:YES];
                    [qwenBridge flushHeld];   // sentence 3: it plays
                    Spin(0.05);
                    FakePlayer *third = (FakePlayer *)[qwen valueForKey:@"audioPlayer"];
                    [qwen audioPlayerDidFinishPlaying:third successfully:YES];
                    Spin(0.05);
                    if (![qwen.state isEqualToString:@"idle"]) {
                        qwenProblem = [NSString stringWithFormat:@"state %@ after the last sentence", qwen.state];
                    }
                }
            }
        }
        Report(@"qwen sentences in order", qwenProblem);

        // The reply is cut between two sentences: what the daemon still owes falls, and nothing
        // that answers late is played.
        VoiceController *fallen = [[VoiceController alloc] init];
        FakeSynthesizer *fallenSynthesizer = [[FakeSynthesizer alloc] init];
        [fallen setValue:fallenSynthesizer forKey:@"synthesizer"];
        fallen.voiceMode = @"qwen";
        FakeBridge *fallenBridge = [[FakeBridge alloc] init];
        fallenBridge.holdAnswers = YES;
        fallen.daemonBridge = (DaemonBridge *)fallenBridge;
        [fallen speakText:@"Premiere phrase. Deuxieme phrase. Troisieme phrase." language:nil];
        Spin(0.05);
        [fallenBridge flushHeld];   // sentence 1: it plays, sentence 2 is asked
        Spin(0.05);
        [fallenBridge flushHeld];   // sentence 2: kept aside while sentence 1 sounds
        FakePlayer *sounding = (FakePlayer *)[fallen valueForKey:@"audioPlayer"];
        [fallen audioPlayerDidFinishPlaying:sounding successfully:YES];   // sentence 2 plays, sentence 3 is asked
        Spin(0.05);
        NSUInteger playsBefore = 0;
        for (FakePlayer *counted in players) playsBefore += counted.plays;
        [fallen stopSpeaking];
        [fallenBridge flushHeld];   // the answer of sentence 3 lands after the stop
        Spin(0.05);
        NSUInteger playsAfter = 0;
        for (FakePlayer *counted in players) playsAfter += counted.plays;
        Report(@"qwen cut reply falls", playsAfter != playsBefore
            ? @"a late answer played after the interruption"
            : ([fallen.state isEqualToString:@"idle"] ? nil
              : [NSString stringWithFormat:@"state %@ after the interruption", fallen.state]));

        // The engine is gone and nothing sounded yet: the whole reply is spoken by the voice of
        // macOS, once, and no second request leaves.
        VoiceController *fallback = [[VoiceController alloc] init];
        FakeSynthesizer *fallbackSynthesizer = [[FakeSynthesizer alloc] init];
        [fallback setValue:fallbackSynthesizer forKey:@"synthesizer"];
        fallback.voiceMode = @"qwen";
        FakeBridge *fallbackBridge = [[FakeBridge alloc] init];
        [fallbackBridge.script addObjectsFromArray:@[
            @{ @"code": @"engine_missing" },
            @{ @"audio": TinyWav() },
            @{ @"audio": TinyWav() },
        ]];
        fallback.daemonBridge = (DaemonBridge *)fallbackBridge;
        [fallback speakText:@"Phrase une. Phrase deux." language:@"fr"];
        Spin(0.1);
        Report(@"qwen fallback to mac voice", fallbackBridge.qwenRequests.count != 1
            ? [NSString stringWithFormat:@"%lu request(s) after the refusal, instead of 1", (unsigned long)fallbackBridge.qwenRequests.count]
            : (fallbackSynthesizer.spoken.count == 2 ? nil
              : [NSString stringWithFormat:@"%lu sentence(s) given to the voice of macOS, instead of the whole reply", (unsigned long)fallbackSynthesizer.spoken.count]));

        // A sentence that fails once the reply has begun is skipped: the others follow, and the
        // reply still ends in idle.
        VoiceController *skip = [[VoiceController alloc] init];
        FakeSynthesizer *skipSynthesizer = [[FakeSynthesizer alloc] init];
        [skip setValue:skipSynthesizer forKey:@"synthesizer"];
        skip.voiceMode = @"qwen";
        FakeBridge *skipBridge = [[FakeBridge alloc] init];
        [skipBridge.script addObjectsFromArray:@[
            @{ @"audio": TinyWav() },
            @{ @"code": @"timeout" },
            @{ @"audio": TinyWav() },
        ]];
        skip.daemonBridge = (DaemonBridge *)skipBridge;
        [skip speakText:@"Une. Deux. Trois." language:nil];
        Spin(0.1);
        NSString *skipProblem = nil;
        if (skipBridge.qwenRequests.count != 3) {
            skipProblem = [NSString stringWithFormat:@"%lu request(s), instead of 3", (unsigned long)skipBridge.qwenRequests.count];
        } else if (skipSynthesizer.spoken.count != 0) {
            skipProblem = @"the voice of macOS took over in the middle of a reply";
        } else {
            for (int i = 0; i < 4; i++) {
                FakePlayer *current = (FakePlayer *)[skip valueForKey:@"audioPlayer"];
                if (![current isKindOfClass:[FakePlayer class]]) break;
                [skip audioPlayerDidFinishPlaying:current successfully:YES];
                Spin(0.05);
            }
            if (![skip.state isEqualToString:@"idle"]) {
                skipProblem = [NSString stringWithFormat:@"state %@ after the reply with one sentence skipped", skip.state];
            }
        }
        Report(@"qwen skips a failed sentence", skipProblem);
    }
    return 0;
}
