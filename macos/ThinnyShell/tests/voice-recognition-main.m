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
        StandIn([SFSpeechRecognizer class], (IMP)NewRecognizer);
        StandIn([SFSpeechAudioBufferRecognitionRequest class], (IMP)NewRequest);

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
    }
    return 0;
}
