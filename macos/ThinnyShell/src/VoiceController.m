#import "VoiceController.h"
#import "DaemonBridge.h"
#import "HotkeyManager.h"
#import "ThinnyModels.h"
#import "VoiceLog.h"
#import "WakePhrase.h"
#import <AVFoundation/AVFoundation.h>
#import <Carbon/Carbon.h>
#import <Speech/Speech.h>
#import <math.h>

// Why an order is being taken. A one-shot capture closes when nothing is said in time; the
// always-on microphone without a wake word never closes; a follow-up waits for a set time.
typedef NS_ENUM(NSInteger, ThinnyCaptureKind) {
    ThinnyCaptureOneShot = 0,
    ThinnyCaptureOpen,
    ThinnyCaptureFollowUp,
};

// Which recogniser the microphone feeds: none, the one waiting for the wake phrase, or the one
// taking an order.
typedef NS_ENUM(NSInteger, ThinnyListenKind) {
    ThinnyListenNone = 0,
    ThinnyListenStandby,
    ThinnyListenOrder,
};

// Seconds of silence after speech that end an order.
static const NSTimeInterval SILENCE_COMMIT = 1.8;
// A request begun by the key ends at this much silence: the owner holds or taps the key to
// pace it, so it can be shorter (D1). The wake word and the always-on microphone keep
// SILENCE_COMMIT: a person may think between two sentences.
static const NSTimeInterval SILENCE_COMMIT_TAP = 1.2;
// A key still down this long (ms) past the press is a hold, not a tap (D1).
static const uint64_t HOTKEY_HOLD_WINDOW_MS = 300;
// The physical state of the key is read this often (s) from the press (D1).
static const NSTimeInterval KEY_POLL_INTERVAL = 0.03;
// A hotkey, button or web capture gives up after this much time without speech.
static const NSTimeInterval ONE_SHOT_WINDOW = 12.0;
// After a wake, the order has this long to begin.
static const NSTimeInterval AFTER_WAKE_WINDOW = 12.0;
// After a reply, a follow-up is accepted for this long without the wake phrase.
static const NSTimeInterval FOLLOW_UP_WINDOW = 20.0;
// The microphone is re-armed this long after the assistant stops speaking, so it never hears its last word.
static const NSTimeInterval REARM_GUARD = 0.35;
// Audio kept before the wake, so that an order started right after the phrase keeps its first words.
static const NSTimeInterval PRE_ROLL = 1.5;
// The standby request is renewed this often, so that its transcript stays short.
static const NSTimeInterval STANDBY_RENEWAL = 120.0;
// A recogniser that fails at once is restarted later and later, up to this, then given up.
static const NSTimeInterval MAX_RESTART_DELAY = 8.0;
static const NSInteger MAX_FAST_FAILURES = 6;
// The chime is loud enough to pass for speech: the level meter is ignored while it plays.
static const NSTimeInterval CHIME_BLIND = 0.7;
static const NSTimeInterval SELF_TEST_TIMEOUT = 8.0;

// dispatch_after counts nanoseconds: a delay in seconds has to be converted, or it fires at once.
static dispatch_time_t AfterSeconds(NSTimeInterval seconds) {
    return dispatch_time(DISPATCH_TIME_NOW, (int64_t)(seconds * NSEC_PER_SEC));
}

// Epoch milliseconds (Unix): the unit the daemon keeps the voice clocks in (D3, D4).
static uint64_t ThinnyEpochMs(void) {
    return (uint64_t)([[NSDate date] timeIntervalSince1970] * 1000.0);
}

// How the state of the Space key is read (D1): the HID system state in production. The tests
// replace this with a block through setKeyStateProvider, so a probe never touches the keyboard.
static BOOL (^keyStateProvider)(void) = nil;

static BOOL SpaceKeyDown(void) {
    if (keyStateProvider) {
        return keyStateProvider();
    }
    return CGEventSourceKeyState(kCGEventSourceStateHIDSystemState, kVK_Space) != 0;
}

// The words of a short text without case or punctuation: what is left of a name once spoken.
static NSString *ThinnyBareWords(NSString *text) {
    NSArray<NSString *> *parts = [text.lowercaseString componentsSeparatedByCharactersInSet:[NSCharacterSet punctuationCharacterSet]];
    return [[parts componentsJoinedByString:@""] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

// The text without its emoji, taken whole with what completes one (skin tone, joiner, keycap,
// selector) and the flags. The synthesizer reads an emoji as its long name: 2.6 s for a smiley
// (measured on macOS 26.3.1). The signs ©, ® and ™ are pictographs too and are read as words:
// they stay. A digit, # or * counts only as the base of a keycap, so a number is never touched.
static NSString *ThinnyWithoutEmoji(NSString *text) {
    static NSRegularExpression *emoji = nil;
    static NSCharacterSet *spokenSigns = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        emoji = [NSRegularExpression regularExpressionWithPattern:@"[0-9#*]\\uFE0F?\\u20E3|[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\p{Regional_Indicator}\\u200D\\u20E3\\uFE0F]+"
                                                           options:0
                                                             error:nil];
        spokenSigns = [NSCharacterSet characterSetWithCharactersInString:@"\u00A9\u00AE\u2122\uFE0F"];
    });
    if (!emoji) {
        return text;
    }
    NSMutableString *out = [NSMutableString string];
    NSUInteger kept = 0;
    for (NSTextCheckingResult *match in [emoji matchesInString:text options:0 range:NSMakeRange(0, text.length)]) {
        if (match.range.location > kept) {
            [out appendString:[text substringWithRange:NSMakeRange(kept, match.range.location - kept)]];
        }
        NSString *found = [text substringWithRange:match.range];
        if ([found rangeOfCharacterFromSet:spokenSigns.invertedSet].location == NSNotFound) {
            [out appendString:[found stringByReplacingOccurrencesOfString:@"\uFE0F" withString:@""]];
        }
        kept = NSMaxRange(match.range);
    }
    [out appendString:[text substringFromIndex:kept]];
    // Where an emoji stood is now a double space.
    while ([out replaceOccurrencesOfString:@"  " withString:@" " options:0 range:NSMakeRange(0, out.length)] > 0) {
    }
    return out;
}

// A WAV file header around 16-bit mono PCM.
static NSData *WAVDataFromPCM(NSData *pcmData, uint32_t sampleRate) {
    uint32_t dataSize = (uint32_t)pcmData.length;
    uint32_t chunkSize = 36 + dataSize;
    uint16_t audioFormat = 1; // PCM
    uint16_t numChannels = 1;
    uint16_t bitsPerSample = 16;
    uint32_t byteRate = sampleRate * numChannels * (bitsPerSample / 8);
    uint16_t blockAlign = numChannels * (bitsPerSample / 8);

    NSMutableData *wav = [NSMutableData dataWithCapacity:44 + dataSize];
    [wav appendBytes:"RIFF" length:4];
    [wav appendBytes:&chunkSize length:4];
    [wav appendBytes:"WAVE" length:4];
    [wav appendBytes:"fmt " length:4];
    uint32_t subchunk1Size = 16;
    [wav appendBytes:&subchunk1Size length:4];
    [wav appendBytes:&audioFormat length:2];
    [wav appendBytes:&numChannels length:2];
    [wav appendBytes:&sampleRate length:4];
    [wav appendBytes:&byteRate length:4];
    [wav appendBytes:&blockAlign length:2];
    [wav appendBytes:&bitsPerSample length:2];
    [wav appendBytes:"data" length:4];
    [wav appendBytes:&dataSize length:4];
    [wav appendData:pcmData];
    return wav;
}

// The test phrase being rendered to memory. It owns the synthesizer until the end: released
// earlier, the synthesizer stops rendering. The end is signalled by an empty buffer, by the
// synthesizer delegate, or by a timeout; whichever comes first ends the job, once.
@interface ThinnyRenderJob : NSObject
@property (nonatomic, strong) AVSpeechSynthesizer *synthesizer;
@property (nonatomic, strong) NSMutableData *pcm;
@property (nonatomic, assign) double sampleRate;
@property (nonatomic, strong) dispatch_queue_t queue;
@property (nonatomic, copy) void (^completion)(NSData * _Nullable wav);
@end

@implementation ThinnyRenderJob {
    BOOL _done;
}

- (void)appendBuffer:(AVAudioPCMBuffer *)pcmBuffer {
    if (pcmBuffer.frameLength == 0 || !pcmBuffer.floatChannelData) {
        [self finish];
        return;
    }
    const float *samples = pcmBuffer.floatChannelData[0];
    AVAudioFrameCount frameLength = pcmBuffer.frameLength;
    double rate = pcmBuffer.format.sampleRate;
    NSMutableData *chunk = [NSMutableData dataWithLength:sizeof(int16_t) * frameLength];
    int16_t *out = (int16_t *)chunk.mutableBytes;
    for (AVAudioFrameCount i = 0; i < frameLength; i++) {
        out[i] = (int16_t)(fmaxf(-1.0f, fminf(1.0f, samples[i])) * 32767.0f);
    }
    dispatch_async(self.queue, ^{
        if (self.sampleRate <= 0) {
            self.sampleRate = rate;
        }
        [self.pcm appendData:chunk];
    });
}

// Every chunk goes through the queue, so the result is built on it, then handed over on the main
// thread where the job is ended.
- (void)finish {
    dispatch_async(self.queue, ^{
        NSData *wav = self.sampleRate > 0 ? WAVDataFromPCM(self.pcm, (uint32_t)self.sampleRate) : nil;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self->_done) {
                return;
            }
            self->_done = YES;
            self.completion(wav);
        });
    });
}
@end

@interface VoiceController () <AVSpeechSynthesizerDelegate, AVAudioPlayerDelegate>
@property (nonatomic, copy, readwrite) NSString *state;
@property (nonatomic, strong, nullable) AVAudioEngine *audioEngine;
@property (nonatomic, assign) double inputSampleRate;
@property (nonatomic, strong, nullable) SFSpeechRecognizer *speechRecognizer;
@property (nonatomic, strong, nullable) SFSpeechAudioBufferRecognitionRequest *recognitionRequest;
@property (nonatomic, strong, nullable) SFSpeechRecognitionTask *recognitionTask;
// Read on the audio thread while the main thread replaces it.
@property (atomic, assign) ThinnyListenKind listeningKind;
@property (nonatomic, assign) NSUInteger listenGeneration;
@property (nonatomic, assign) NSTimeInterval listenStartedAt;
@property (nonatomic, assign) BOOL standbyOnDevice;
@property (nonatomic, assign) NSInteger fastFailures;
@property (nonatomic, assign) ThinnyCaptureKind captureKind;
@property (nonatomic, assign) NSTimeInterval captureDeadline;   // 0: none
@property (nonatomic, assign) NSTimeInterval levelIgnoredUntil; // 0: none

@property (nonatomic, strong, nullable) AVSpeechSynthesizer *synthesizer;
// The sentences of the reply being spoken that are not over yet. The synthesizer says it is not
// speaking between two of them (measured on macOS 26.3.1), so they are counted here.
@property (nonatomic, copy) NSArray<AVSpeechUtterance *> *replyUtterances;
// The reply being spoken through Qwen3-TTS in the daemon, sentence by sentence. The next
// sentence is asked while the current one sounds, so the first sound comes after one sentence
// and the rest follows without a gap.
@property (nonatomic, copy) NSArray<NSString *> *qwenSentences;   // the sentences not asked yet
@property (nonatomic, copy) NSString *qwenWholeText;              // the reply, for the fallback
@property (nonatomic, copy) NSString *qwenSpeechLanguage;         // "fr" or "en"
@property (nonatomic, assign) BOOL qwenActive;                    // a Qwen reply is under way
@property (nonatomic, assign) BOOL qwenInFlight;                  // one request at the daemon
@property (nonatomic, assign) BOOL qwenPlayedSomething;           // a sentence already sounded
@property (nonatomic, strong, nullable) NSData *qwenPending;      // the sentence fetched, not playing yet
@property (nonatomic, assign) NSInteger qwenGeneration;           // bumped by stopSpeaking: a late answer falls
@property (nonatomic, strong, nullable) AVAudioPlayer *audioPlayer;
@property (nonatomic, strong, nullable) AVAudioPlayer *chimePlayer;
// A preview of the tab Voix (a draft, the sample of a kept voice). It follows the rule of
// speakText towards the microphone and holds the state "speaking" while it sounds, so a
// re-arm of the microphone already scheduled is held back.
@property (nonatomic, strong, nullable) AVAudioPlayer *previewPlayer;
@property (nonatomic, strong, nullable) AVAudioPlayer *selfTestPlayer;
// Bumped every time the preview slot is torn down (endPreview): a fetch that lands after a
// stop, a teardown or a newer click carries an older number and its audio falls.
@property (nonatomic, assign) NSInteger previewGeneration;

// The preview keeps its player and its end to itself.
- (void)playPreviewAudio:(NSData *)audio;
- (void)endPreview;
// The Qwen pipeline keeps its steps to itself (see the pragma mark of the same name).
- (void)speakWithQwen:(NSString *)text language:(nullable NSString *)language;
- (void)pumpQwen;
- (void)playQwenAudio:(NSData *)audio;
- (void)qwenContinueAfterPlayback;
- (void)giveUpQwenPipeline;
- (void)finishQwenIfDone;
- (NSString *)resolvedSpeechLanguageCode:(nullable NSString *)language;

@property (nonatomic, strong, nullable) NSMutableData *recordedPCM;
@property (nonatomic, assign) uint32_t recordedSampleRate;
@property (nonatomic, strong) dispatch_queue_t audioDataQueue;
// The last seconds of audio before the wake: int16 mono chunks and when each was heard.
@property (nonatomic, strong) NSMutableArray<NSData *> *preRoll;
@property (nonatomic, strong) NSMutableArray<NSNumber *> *preRollTimes;

@property (nonatomic, copy) NSString *latestTranscript;
@property (nonatomic, assign) BOOL detectedSpeechAudio;
@property (nonatomic, assign) NSTimeInterval lastSpeechActivityTime;
@property (nonatomic, strong, nullable) NSTimer *silenceTimer;
@property (nonatomic, assign) BOOL didCommitCurrentSession;

// The request being taken (D3): its id, when it began and ended, how it was started, and the
// sequence of its partial transcripts. The meta outlives the capture: a cloud transcription
// lands after the microphone closed and still carries it, so only a new request replaces it.
@property (nonatomic, copy, nullable) NSString *requestId;
@property (nonatomic, assign) uint64_t startedAtMs;
@property (nonatomic, assign) uint64_t speechEndedAtMs;
@property (nonatomic, assign) uint64_t committedAtMs;
@property (nonatomic, copy, nullable) NSString *startedBy;
@property (nonatomic, assign) NSInteger partialSeq;
@property (nonatomic, assign) BOOL feedbackClockSent;
@property (nonatomic, copy, readwrite, nullable) NSDictionary *lastRequestMeta;

// The tap and the hold (D1): a request begun with the key watches the physical state of Space.
// hotkeyPressPending is set at the press and consumed by beginCapture, which runs after the
// permissions (async): a press that never opened keeps nothing behind it.
@property (nonatomic, assign) BOOL hotkeyPressPending;
@property (nonatomic, assign) BOOL hotkeyRequest;
@property (nonatomic, assign) BOOL holdDecided;
@property (nonatomic, assign) BOOL isHold;
@property (nonatomic, assign) uint64_t pressDownAtMs;
@property (nonatomic, assign) NSInteger keyPollCount;
@property (nonatomic, strong, nullable) NSTimer *keyPollTimer;

// The self test waits for the wake it provokes.
@property (nonatomic, assign) BOOL selfTestActive;
@property (nonatomic, assign) BOOL selfTestWoke;
@property (nonatomic, assign) BOOL selfTestArmed;
@property (nonatomic, copy) NSString *selfTestHeard;
// The test phrase being rendered to memory, kept until the render is done.
@property (nonatomic, strong, nullable) ThinnyRenderJob *renderJob;
// YES from the top of dealloc: the teardown paths (stopSpeaking now ends the preview) must
// not re-arm the microphone, which would form a weak self on a deallocating object.
@property (nonatomic, assign) BOOL isTearingDown;
@end

@implementation VoiceController

- (instancetype)init {
    self = [super init];
    if (self) {
        _language = @"fr";
        _voiceMode = @"local";
        _ttsEnabled = YES;
        _assistantName = @"Thinny";
        _wakeWordEnabled = YES;
        _state = @"idle";
        _latestTranscript = @"";
        _selfTestHeard = @"";
        _audioDataQueue = dispatch_queue_create("com.thinnytt.voice.pcm", DISPATCH_QUEUE_SERIAL);
        _preRoll = [NSMutableArray array];
        _preRollTimes = [NSMutableArray array];
    }
    return self;
}

- (void)dealloc {
    self.isTearingDown = YES;
    [self stopListeningAndCommit:NO];
    [self stopSpeaking];
}

+ (void)setKeyStateProvider:(nullable BOOL (^)(void))provider {
    keyStateProvider = [provider copy];
}

- (void)updateState:(NSString *)newState {
    if ([self.state isEqualToString:newState]) {
        return;
    }
    BOOL leftListening = [self.state isEqualToString:@"listening"] && ![newState isEqualToString:@"listening"];
    self.state = newState;
    ThinnyVoiceLog(@"state %@", newState);
    if (leftListening && !self.feedbackClockSent && self.requestId.length > 0) {
        // The first visible change for this request (D4): the Slime left listening, and only
        // the shell sees the Slime. Once by request, whatever ended it.
        self.feedbackClockSent = YES;
        NSString *requestId = self.requestId;
        dispatch_async(dispatch_get_main_queue(), ^{
            if ([self.delegate respondsToSelector:@selector(voiceController:didClock:requestId:)]) {
                [self.delegate voiceController:self didClock:@"feedback" requestId:requestId];
            }
        });
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([self.delegate respondsToSelector:@selector(voiceController:didChangeState:)]) {
            [self.delegate voiceController:self didChangeState:newState];
        }
    });
}

// The always-on microphone that waits for "hello <name>" before it takes an order.
- (BOOL)wakeMode {
    return self.continuousListening && self.wakeWordEnabled;
}

- (NSString *)resolvedLocaleIdentifierForLanguage:(nullable NSString *)lang {
    NSString *target = (lang.length > 0 ? lang : self.language).lowercaseString;
    if ([target isEqualToString:@"en"] || [target hasPrefix:@"en-"] || [target hasPrefix:@"en_"]) {
        return @"en-US";
    }
    if ([target isEqualToString:@"fr"] || [target hasPrefix:@"fr-"] || [target hasPrefix:@"fr_"]) {
        return @"fr-FR";
    }
    // "auto": inspect preferred language
    NSString *preferred = [[NSLocale preferredLanguages] firstObject].lowercaseString ?: @"fr";
    if ([preferred hasPrefix:@"en"]) {
        return @"en-US";
    }
    return @"fr-FR";
}

#pragma mark - Orders

- (void)toggleListening {
    if ([self.state isEqualToString:@"listening"]) {
        [self stopListeningAndCommit:YES];
    } else {
        [self startListening];
    }
}

// One order, from the hotkey, a button or the web page. In wake mode this is the way past the
// wake phrase: the order is taken at once, the standby comes back when the reply is over.
- (void)startListening {
    // Instant barge-in: stop any ongoing speech before opening the mic
    [self stopSpeaking];

    if ([self.state isEqualToString:@"listening"]) {
        return;
    }

    __weak typeof(self) weakSelf = self;
    [self ensurePermissionsWithCompletion:^(BOOL micOK, BOOL speechOK, NSString *errorMessage) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        if (!micOK) {
            strongSelf.hotkeyPressPending = NO;
            [strongSelf emitError:errorMessage ?: ThinnyT(ThinnyTextMicDenied)];
            return;
        }
        BOOL useCloud = [strongSelf.voiceMode isEqualToString:@"cloud"];
        if (!useCloud && !speechOK) {
            strongSelf.hotkeyPressPending = NO;
            [strongSelf emitError:errorMessage ?: ThinnyT(ThinnyTextSpeechDenied)];
            return;
        }
        [strongSelf beginCapture:ThinnyCaptureOneShot window:ONE_SHOT_WINDOW];
    }];
}

- (void)ensurePermissionsWithCompletion:(void (^)(BOOL micOK, BOOL speechOK, NSString * _Nullable errorMessage))completion {
    AVAuthorizationStatus micStatus = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    SFSpeechRecognizerAuthorizationStatus speechStatus = [SFSpeechRecognizer authorizationStatus];
    ThinnyVoiceLog(@"permissions mic=%ld speech=%ld (0 not asked, 3 allowed)", (long)micStatus, (long)speechStatus);
    void (^checkSpeech)(BOOL) = ^(BOOL micGranted) {
        if (!micGranted) {
            dispatch_async(dispatch_get_main_queue(), ^{
                completion(NO, NO, ThinnyT(ThinnyTextMicRequired));
            });
            return;
        }

        SFSpeechRecognizerAuthorizationStatus speechStatus = [SFSpeechRecognizer authorizationStatus];
        if (speechStatus == SFSpeechRecognizerAuthorizationStatusAuthorized) {
            dispatch_async(dispatch_get_main_queue(), ^{
                completion(YES, YES, nil);
            });
        } else if (speechStatus == SFSpeechRecognizerAuthorizationStatusNotDetermined) {
            [SFSpeechRecognizer requestAuthorization:^(SFSpeechRecognizerAuthorizationStatus status) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    BOOL ok = (status == SFSpeechRecognizerAuthorizationStatusAuthorized);
                    completion(YES, ok, ok ? nil : ThinnyT(ThinnyTextSpeechDenied));
                });
            }];
        } else {
            dispatch_async(dispatch_get_main_queue(), ^{
                completion(YES, NO, ThinnyT(ThinnyTextSpeechDisabled));
            });
        }
    };

    if (micStatus == AVAuthorizationStatusAuthorized) {
        checkSpeech(YES);
    } else if (micStatus == AVAuthorizationStatusNotDetermined) {
        [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted) {
            checkSpeech(granted);
        }];
    } else {
        checkSpeech(NO);
    }
}

// Opens the microphone for an order. Permissions were verified by the caller; the hard check below
// runs again all the same.
- (void)beginCapture:(ThinnyCaptureKind)kind window:(NSTimeInterval)window {
    [self teardownAudioPipeline];

    // A request begun with the key is marked here: the capture runs after the permissions
    // (async), so the press left a pending mark. A capture of another kind consumes the mark
    // without using it (D1).
    BOOL fromHotkey = self.hotkeyPressPending;
    self.hotkeyPressPending = NO;
    if (fromHotkey && kind == ThinnyCaptureOneShot) {
        self.hotkeyRequest = YES;
    }
    NSString *origin = nil;
    if (fromHotkey && kind == ThinnyCaptureOneShot) {
        origin = @"hotkey_tap";
    } else if (kind == ThinnyCaptureFollowUp) {
        origin = @"wake_word";
    } else if (kind == ThinnyCaptureOpen) {
        origin = @"always_on";
    }
    [self beginRequestMetaWithStartedBy:origin];

    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    self.latestTranscript = @"";
    self.detectedSpeechAudio = NO;
    self.didCommitCurrentSession = NO;
    self.lastSpeechActivityTime = now;
    self.levelIgnoredUntil = 0;
    self.fastFailures = 0;
    self.captureKind = kind;
    self.captureDeadline = window > 0 ? now + window : 0;

    dispatch_sync(self.audioDataQueue, ^{
        self.recordedPCM = [NSMutableData data];
    });

    BOOL cloud = [self.voiceMode isEqualToString:@"cloud"];
    if (![self startEngineWithLocalSTT:!cloud]) {
        return;
    }

    [self updateState:@"listening"];
    [self startSilenceTimer];
    if (fromHotkey && kind == ThinnyCaptureOneShot) {
        [self startKeyStatePoll];
    }
    if (!cloud) {
        [self startOrderRecognition];
    }
}

#pragma mark - Tap and hold (D1)

// A new request begins (D3): its id and its start time, and how it was started. The meta of
// the previous request stays until here, so a cloud transcription that lands after the
// microphone closed still carries its own request.
- (void)beginRequestMetaWithStartedBy:(nullable NSString *)startedBy {
    self.requestId = [[NSUUID UUID] UUIDString];
    self.startedAtMs = ThinnyEpochMs();
    self.speechEndedAtMs = 0;
    self.committedAtMs = 0;
    self.startedBy = startedBy ?: @"";
    self.partialSeq = 0;
    self.feedbackClockSent = NO;
    self.lastRequestMeta = nil;
}

// What the daemon keeps of a request (D3). Every field is optional on the wire: the ones that
// do not apply stay out, wakeWord says whether the wake phrase opened this request.
- (NSDictionary *)requestMetaWithStt:(NSString *)stt {
    NSMutableDictionary *meta = [NSMutableDictionary dictionary];
    if (self.requestId.length > 0) {
        meta[@"requestId"] = self.requestId;
    }
    if (self.startedAtMs > 0) {
        meta[@"startedAt"] = @(self.startedAtMs);
    }
    if (self.speechEndedAtMs > 0) {
        meta[@"speechEndedAt"] = @(self.speechEndedAtMs);
    }
    if (self.committedAtMs > 0) {
        meta[@"committedAt"] = @(self.committedAtMs);
    }
    if (self.startedBy.length > 0) {
        meta[@"startedBy"] = self.startedBy;
    }
    if (stt.length > 0) {
        meta[@"stt"] = stt;
    }
    meta[@"wakeWord"] = [self.startedBy isEqualToString:@"wake_word"] ? @YES : @NO;
    return meta;
}

// The hotkey begins an order (D1). With no request open, the listening starts the way
// startListening does and the physical state of the Space key is watched from the press: a
// release under 300 ms was a tap, a key still down at 300 ms is a hold. A press while a
// request is open is the echo of the press that began it before its first 300 ms; after, it
// commits at once, as the toggle did.
- (void)beginHotkeyRequest {
    if ([self.state isEqualToString:@"listening"]) {
        if (self.hotkeyRequest && self.pressDownAtMs > 0) {
            uint64_t elapsedMs = ThinnyEpochMs() - self.pressDownAtMs;
            if (elapsedMs < HOTKEY_HOLD_WINDOW_MS) {
                ThinnyVoiceLog(@"hotkey echo ignored (%llu ms)", (unsigned long long)elapsedMs);
                return;
            }
        }
        [self stopListeningAndCommit:YES];
        return;
    }
    self.hotkeyPressPending = YES;
    self.pressDownAtMs = ThinnyEpochMs();
    [self startListening];
}

// The state of the key is read from the press and every 30 ms. The first readings say up: the
// state cannot be read, or the keyboard reports nothing, and the request is a tap, the poll
// stops, nothing is lost. A key still down past 300 ms is a hold: the silence never commits
// again, the release alone ends the request.
- (void)startKeyStatePoll {
    if (self.keyPollTimer) {
        return;
    }
    self.keyPollCount = 0;
    NSTimer *timer = [NSTimer timerWithTimeInterval:KEY_POLL_INTERVAL
                                             target:self
                                           selector:@selector(readKeyState)
                                           userInfo:nil
                                            repeats:YES];
    [[NSRunLoop mainRunLoop] addTimer:timer forMode:NSRunLoopCommonModes];
    self.keyPollTimer = timer;
}

- (void)stopKeyStatePoll {
    if (self.keyPollTimer) {
        [self.keyPollTimer invalidate];
        self.keyPollTimer = nil;
    }
}

- (void)readKeyState {
    if (!self.hotkeyRequest || ![self.state isEqualToString:@"listening"]) {
        [self stopKeyStatePoll];
        return;
    }
    BOOL down = SpaceKeyDown();
    uint64_t elapsedMs = ThinnyEpochMs() - self.pressDownAtMs;
    if (self.holdDecided) {
        if (self.isHold && !down) {
            // The release of a hold ends the request at once (D1).
            ThinnyVoiceLog(@"hotkey hold released");
            [self stopKeyStatePoll];
            [self stopListeningAndCommit:YES];
        }
        return;
    }
    self.keyPollCount += 1;
    if (down) {
        if (elapsedMs >= HOTKEY_HOLD_WINDOW_MS) {
            ThinnyVoiceLog(@"hotkey hold (%llu ms)", (unsigned long long)elapsedMs);
            self.isHold = YES;
            self.holdDecided = YES;
            self.startedBy = @"hotkey_hold";
        }
        return;
    }
    // The key reads up.
    if (self.keyPollCount <= 3) {
        // The first three readings say up: the state cannot be read, or the keyboard reports
        // nothing. The request is a tap and the poll stops.
        if (self.keyPollCount >= 3) {
            ThinnyVoiceLog(@"hotkey key state never reads down, treated as a tap");
            self.holdDecided = YES;
            [self stopKeyStatePoll];
        }
        return;
    }
    if (elapsedMs < HOTKEY_HOLD_WINDOW_MS) {
        // A tap: the request goes on, the poll has nothing more to watch.
        ThinnyVoiceLog(@"hotkey tap (%llu ms)", (unsigned long long)elapsedMs);
        self.holdDecided = YES;
        [self stopKeyStatePoll];
        return;
    }
    // Up past 300 ms without a down reading at a 300 ms tick: the release of a hold that beat
    // its own tick. The request ends now.
    self.isHold = YES;
    self.holdDecided = YES;
    self.startedBy = @"hotkey_hold";
    ThinnyVoiceLog(@"hotkey hold released (%llu ms)", (unsigned long long)elapsedMs);
    [self stopKeyStatePoll];
    [self stopListeningAndCommit:YES];
}

#pragma mark - Readiness of the shell (D7)

// What this process alone can answer. The microphone and the recognition from their
// authorization status, the hotkey from its manager, the wake word from the setting the
// delegate keeps here. The daemon completes the report with what the helper and its own
// settings say.
- (NSDictionary *)readiness {
    AVAuthorizationStatus mic = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
    SFSpeechRecognizerAuthorizationStatus speech = [SFSpeechRecognizer authorizationStatus];
    BOOL hotkey = self.hotkeyManager ? [self.hotkeyManager isRegistered] : NO;
    return @{
        @"microphone": @(mic == AVAuthorizationStatusAuthorized),
        @"speechRecognition": @(speech == SFSpeechRecognizerAuthorizationStatusAuthorized),
        @"hotkey": @(hotkey),
        @"wakeWord": @(self.wakeWordEnabled),
    };
}

// Opens the microphone for the wake phrase, dropping whatever capture was going on.
- (void)restartStandby {
    if (![self wakeMode]) {
        return;
    }
    [self teardownAudioPipeline];
    [self updateState:@"idle"];
    [self armStandby];
}

- (void)enterStandby {
    if (![self wakeMode]) {
        return;
    }
    if ([self.state isEqualToString:@"standby"]) {
        // Already armed: the request is renewed so that a new name is heard.
        [self renewRecognition];
        return;
    }
    if ([self.state isEqualToString:@"listening"] || [self.state isEqualToString:@"speaking"]) {
        // An order is being taken or a reply is spoken: the reply re-arms the microphone by itself.
        return;
    }
    [self armStandby];
}

- (void)armStandby {
    [self stopSpeaking];

    if ([self.state isEqualToString:@"standby"]) {
        return;
    }

    __weak typeof(self) weakSelf = self;
    [self ensurePermissionsWithCompletion:^(BOOL micOK, BOOL speechOK, NSString *errorMessage) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        if (!micOK) {
            [strongSelf emitError:errorMessage ?: ThinnyT(ThinnyTextMicDenied)];
            return;
        }
        if (!speechOK) {
            [strongSelf emitError:errorMessage ?: ThinnyT(ThinnyTextSpeechDenied)];
            return;
        }
        if (![strongSelf wakeMode] || ![strongSelf.state isEqualToString:@"idle"]) {
            return;
        }
        [strongSelf beginStandby];
    }];
}

- (void)beginStandby {
    self.captureKind = ThinnyCaptureOneShot;
    self.captureDeadline = 0;
    self.didCommitCurrentSession = NO;
    self.fastFailures = 0;
    if (![self startEngineWithLocalSTT:YES]) {
        return;
    }
    if (self.selfTestActive) {
        self.selfTestArmed = YES;
    }
    [self updateState:@"standby"];
    [self startSilenceTimer];
    [self startStandbyRecognition];
}

- (BOOL)startEngineWithLocalSTT:(BOOL)enableLocalSTT {
    // Hard guard before touching ANY privacy-sensitive API. On macOS 26 creating an
    // SFSpeechRecognizer or starting the mic while TCC has no valid grant for this process
    // does not just fail: TCC aborts the whole app (EXC_CRASH, namespace TCC). This path can
    // also run long after launch (always-on mic re-arming after the assistant speaks), so the grant
    // is re-checked here every time instead of trusting a check done once at startup.
    if (enableLocalSTT && [SFSpeechRecognizer authorizationStatus] != SFSpeechRecognizerAuthorizationStatusAuthorized) {
        [self teardownAudioPipeline];
        [self updateState:@"idle"];
        [self emitError:ThinnyT(ThinnyTextPermissionSpeech)];
        return NO;
    }
    if ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio] != AVAuthorizationStatusAuthorized) {
        [self teardownAudioPipeline];
        [self updateState:@"idle"];
        [self emitError:ThinnyT(ThinnyTextPermissionMic)];
        return NO;
    }

    AVAudioEngine *engine = [[AVAudioEngine alloc] init];
    self.audioEngine = engine;
    AVAudioInputNode *inputNode = engine.inputNode;
    AVAudioFormat *inputFormat = [inputNode outputFormatForBus:0];
    if (!inputFormat || inputFormat.sampleRate <= 0) {
        [self teardownAudioPipeline];
        [self updateState:@"idle"];
        [self emitError:ThinnyT(ThinnyTextNoAudioInput)];
        return NO;
    }

    self.inputSampleRate = inputFormat.sampleRate;
    uint32_t sampleRate = (uint32_t)inputFormat.sampleRate;
    dispatch_sync(self.audioDataQueue, ^{
        self.recordedSampleRate = sampleRate;
        [self.preRoll removeAllObjects];
        [self.preRollTimes removeAllObjects];
    });

    __weak typeof(self) weakSelf = self;
    [inputNode installTapOnBus:0 bufferSize:1024 format:inputFormat block:^(AVAudioPCMBuffer * _Nonnull buffer, AVAudioTime * _Nonnull when) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        SFSpeechAudioBufferRecognitionRequest *request = strongSelf.recognitionRequest;
        if (request && strongSelf.listeningKind != ThinnyListenNone) {
            [request appendAudioPCMBuffer:buffer];
        }
        if (strongSelf.listeningKind == ThinnyListenStandby) {
            [strongSelf rememberPreRoll:buffer];
        }
        [strongSelf processAudioBuffer:buffer];
    }];

    NSError *startError = nil;
    [engine prepare];
    if (![engine startAndReturnError:&startError]) {
        [self teardownAudioPipeline];
        [self updateState:@"idle"];
        [self emitError:ThinnyTF(ThinnyTextAudioCaptureFailed, startError.localizedDescription ?: @"unknown error")];
        return NO;
    }
    return YES;
}

- (void)startSilenceTimer {
    self.silenceTimer = [NSTimer scheduledTimerWithTimeInterval:0.15
                                                         target:self
                                                       selector:@selector(checkSilenceTimeout)
                                                       userInfo:nil
                                                        repeats:YES];
}

#pragma mark - Recognition

// Closes the recogniser request being fed and opens a new listening period. The number returned
// tells the callbacks of the next request apart from those of the one it replaces. It comes
// before the next request is kept, always: closing means ending the request that is kept.
- (NSUInteger)beginListening:(ThinnyListenKind)kind {
    [self teardownRecognition];
    self.listeningKind = kind;
    self.listenStartedAt = [NSDate timeIntervalSinceReferenceDate];
    return self.listenGeneration;
}

- (void)startOrderRecognition {
    NSString *localeId = [self resolvedLocaleIdentifierForLanguage:self.language];
    NSLocale *locale = [NSLocale localeWithLocaleIdentifier:localeId];
    SFSpeechRecognizer *recognizer = [[SFSpeechRecognizer alloc] initWithLocale:locale];
    // Never fall back to a second recognizer: permission was already verified above, and the
    // default-locale instance can only be unavailable for unrelated reasons.
    if (!recognizer || !recognizer.isAvailable) {
        [self teardownAudioPipeline];
        [self updateState:@"idle"];
        [self emitError:ThinnyTF(ThinnyTextSpeechUnavailable, localeId)];
        return;
    }
    NSUInteger generation = [self beginListening:ThinnyListenOrder];
    self.speechRecognizer = recognizer;
    ThinnyVoiceLog(@"order recogniser %@ available", localeId);

    SFSpeechAudioBufferRecognitionRequest *request = [[SFSpeechAudioBufferRecognitionRequest alloc] init];
    request.shouldReportPartialResults = YES;
    request.contextualStrings = [self recognitionHints];
    self.recognitionRequest = request;

    __weak typeof(self) weakSelf = self;
    self.recognitionTask = [recognizer recognitionTaskWithRequest:request
                                                     resultHandler:^(SFSpeechRecognitionResult * _Nullable result, NSError * _Nullable error) {
        [weakSelf handleOrderResult:result error:error generation:generation];
    }];
}

// The standby recogniser hears "hello <name>". Only one language model lives on most Macs (en-US,
// measured on macOS 26): it is used when it is there, so that nothing leaves the machine while
// nobody calls; otherwise the order language recognises the phrase, servers included.
- (void)startStandbyRecognition {
    NSString *localeId = @"en-US";
    SFSpeechRecognizer *recognizer = [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:localeId]];
    BOOL onDevice = recognizer != nil && recognizer.supportsOnDeviceRecognition;
    if (!recognizer || !recognizer.isAvailable) {
        localeId = [self resolvedLocaleIdentifierForLanguage:self.language];
        recognizer = [[SFSpeechRecognizer alloc] initWithLocale:[NSLocale localeWithLocaleIdentifier:localeId]];
        onDevice = NO;
    }
    if (!recognizer || !recognizer.isAvailable) {
        ThinnyVoiceLog(@"standby recogniser %@ unavailable", localeId);
        [self teardownAudioPipeline];
        [self updateState:@"idle"];
        [self emitError:ThinnyTF(ThinnyTextSpeechUnavailable, localeId)];
        return;
    }
    NSUInteger generation = [self beginListening:ThinnyListenStandby];
    self.standbyOnDevice = onDevice;
    self.speechRecognizer = recognizer;
    ThinnyVoiceLog(@"standby recogniser %@ on device=%d", localeId, onDevice);

    SFSpeechAudioBufferRecognitionRequest *request = [[SFSpeechAudioBufferRecognitionRequest alloc] init];
    request.shouldReportPartialResults = YES;
    request.requiresOnDeviceRecognition = onDevice;
    request.taskHint = SFSpeechRecognitionTaskHintDictation;
    request.contextualStrings = [ThinnyWakeContextualStrings(self.assistantName) arrayByAddingObjectsFromArray:[self recognitionHints]];
    self.recognitionRequest = request;

    __weak typeof(self) weakSelf = self;
    self.recognitionTask = [recognizer recognitionTaskWithRequest:request
                                                     resultHandler:^(SFSpeechRecognitionResult * _Nullable result, NSError * _Nullable error) {
        [weakSelf handleStandbyResult:result error:error generation:generation];
    }];
}

- (NSMutableArray<NSString *> *)recognitionHints {
    NSMutableArray<NSString *> *hints = [NSMutableArray arrayWithArray:@[
        @"ThinnyTT", @"Thinny TT", @"Thinny",
        @"Claude", @"Claude Code", @"ZCode", @"Hermes", @"ACP",
        @"SNCF Connect", @"Google Chrome", @"git diff",
        @"anyDash", @"deskpat", @"pick-colors", @"Rennes", @"Paris"
    ]];
    if (self.assistantName.length > 0 && ![hints containsObject:self.assistantName]) {
        [hints addObject:self.assistantName];
    }
    if (self.contextualHints.count > 0) {
        [hints addObjectsFromArray:self.contextualHints];
    }
    return hints;
}

- (void)handleOrderResult:(SFSpeechRecognitionResult *)result error:(NSError *)error generation:(NSUInteger)generation {
    if (generation != self.listenGeneration) {
        return;
    }
    if (result) {
        NSString *rawText = result.bestTranscription.formattedString ?: @"";
        NSString *text = [self normalizeDomainTranscript:rawText];
        BOOL final = result.isFinal;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (generation != self.listenGeneration) {
                return;
            }
            if (text.length > 0) {
                self.latestTranscript = text;
                self.detectedSpeechAudio = YES;
                self.lastSpeechActivityTime = [NSDate timeIntervalSinceReferenceDate];
                if ([self.delegate respondsToSelector:@selector(voiceController:didPartialTranscript:)]) {
                    [self.delegate voiceController:self didPartialTranscript:text];
                }
                // The partial with the request it belongs to (D2): the daemon matches the
                // shortcuts while the order is still being spoken. The sequence starts at 1.
                self.partialSeq += 1;
                if ([self.delegate respondsToSelector:@selector(voiceController:didPartialTranscript:requestId:seq:)]) {
                    [self.delegate voiceController:self didPartialTranscript:text requestId:self.requestId seq:self.partialSeq];
                }
            }
            if (final && [self.state isEqualToString:@"listening"]) {
                [self stopListeningAndCommit:YES];
            }
        });
        return;
    }
    if (!error) {
        return;
    }
    ThinnyVoiceLog(@"order recogniser ended: %s %ld, heard %lu characters",
                   error.domain.UTF8String, (long)error.code, (unsigned long)self.latestTranscript.length);
    // The recogniser ends by itself after a silence or about a minute of audio. What was heard
    // so far is an order; otherwise the request is renewed and the microphone stays open.
    dispatch_async(dispatch_get_main_queue(), ^{
        if (generation != self.listenGeneration) {
            return;
        }
        if (![self.state isEqualToString:@"listening"]) {
            return;
        }
        if (self.latestTranscript.length > 0) {
            [self stopListeningAndCommit:YES];
        } else {
            [self renewRecognition];
        }
    });
}

- (void)handleStandbyResult:(SFSpeechRecognitionResult *)result error:(NSError *)error generation:(NSUInteger)generation {
    if (generation != self.listenGeneration) {
        return;
    }
    if (result) {
        NSString *raw = result.bestTranscription.formattedString ?: @"";
        // During the self test the standby keeps what it makes of the phrase, so that a wake that
        // does not come can be read: this is the phrase the speakers played, not someone talking.
        if (self.selfTestActive && raw.length > 0 && !self.selfTestWoke) {
            self.selfTestHeard = raw;
        }
        if (ThinnyWakePhraseHeard(raw, self.assistantName)) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (generation != self.listenGeneration) {
                    return;
                }
                [self wakeUpWithTranscript:raw];
            });
            return;
        }
        if (!result.isFinal) {
            return;
        }
        ThinnyVoiceLog(@"standby recogniser finished its request");
    } else if (!error) {
        return;
    }
    if (error) {
        ThinnyVoiceLog(@"standby recogniser ended: %s %ld", error.domain.UTF8String, (long)error.code);
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        if (generation != self.listenGeneration) {
            return;
        }
        if (![self.state isEqualToString:@"standby"]) {
            return;
        }
        [self renewRecognition];
    });
}

// Replaces the recogniser request, the engine keeps running. One that fails at once is restarted
// later and later; after a few in a row the microphone is released and the failure is said.
- (void)renewRecognition {
    ThinnyListenKind kind = self.listeningKind;
    if (kind == ThinnyListenNone) {
        return;
    }
    BOOL fast = ([NSDate timeIntervalSinceReferenceDate] - self.listenStartedAt) < 1.0;
    self.fastFailures = fast ? self.fastFailures + 1 : 0;
    if (self.fastFailures >= MAX_FAST_FAILURES) {
        ThinnyVoiceLog(@"recogniser given up after %d failures at once", (int)MAX_FAST_FAILURES);
        [self teardownAudioPipeline];
        [self updateState:@"idle"];
        [self emitError:ThinnyT(kind == ThinnyListenStandby ? ThinnyTextWakeUnavailable : ThinnyTextSpeechStopped)];
        return;
    }
    [self teardownRecognition];
    NSTimeInterval delay = self.fastFailures > 0 ? MIN(0.5 * (1 << (self.fastFailures - 1)), MAX_RESTART_DELAY) : 0;
    ThinnyVoiceLog(@"recogniser renewed in %.1f s (failures at once: %d)", delay, (int)self.fastFailures);
    __weak typeof(self) weakSelf = self;
    dispatch_after(AfterSeconds(delay), dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || strongSelf.listeningKind != ThinnyListenNone || !strongSelf.audioEngine) {
            return;
        }
        if (kind == ThinnyListenStandby && [strongSelf.state isEqualToString:@"standby"]) {
            [strongSelf startStandbyRecognition];
        } else if (kind == ThinnyListenOrder && [strongSelf.state isEqualToString:@"listening"]) {
            [strongSelf startOrderRecognition];
        }
    });
}

// The wake phrase was heard: a chime says so, and the order recogniser takes over with the audio
// just before the phrase ended, so that an order started right after it keeps its first words.
- (void)wakeUpWithTranscript:(NSString *)heard {
    if (![self.state isEqualToString:@"standby"]) {
        return;
    }
    ThinnyVoiceLog(@"wake phrase heard (test=%d)", self.selfTestActive);
    if (self.selfTestActive) {
        self.selfTestWoke = YES;
        self.selfTestHeard = heard ?: @"";
    }
    NSArray<AVAudioPCMBuffer *> *kept = [self preRollBuffers];
    [self playWakeChime];
    [self teardownRecognition];

    // A request begun by the wake phrase (D3), opened with the audio kept just before it.
    [self beginRequestMetaWithStartedBy:@"wake_word"];

    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    self.captureKind = ThinnyCaptureFollowUp;
    self.captureDeadline = now + AFTER_WAKE_WINDOW;
    self.latestTranscript = @"";
    self.detectedSpeechAudio = NO;
    self.didCommitCurrentSession = NO;
    self.lastSpeechActivityTime = now;
    self.levelIgnoredUntil = now + CHIME_BLIND;
    self.fastFailures = 0;

    [self updateState:@"listening"];
    [self startOrderRecognition];
    for (AVAudioPCMBuffer *buffer in kept) {
        [self.recognitionRequest appendAudioPCMBuffer:buffer];
    }
}

#pragma mark - Audio before the wake

// Audio thread: the last seconds before the wake, as int16 mono.
- (void)rememberPreRoll:(AVAudioPCMBuffer *)buffer {
    AVAudioFrameCount frameLength = buffer.frameLength;
    if (frameLength == 0 || !buffer.floatChannelData) {
        return;
    }
    const float *samples = buffer.floatChannelData[0];
    NSMutableData *chunk = [NSMutableData dataWithLength:sizeof(int16_t) * frameLength];
    int16_t *out = (int16_t *)chunk.mutableBytes;
    for (AVAudioFrameCount i = 0; i < frameLength; i++) {
        out[i] = (int16_t)(fmaxf(-1.0f, fminf(1.0f, samples[i])) * 32767.0f);
    }
    NSTimeInterval when = [NSDate timeIntervalSinceReferenceDate];
    dispatch_async(self.audioDataQueue, ^{
        [self.preRoll addObject:chunk];
        [self.preRollTimes addObject:@(when)];
        NSTimeInterval limit = when - PRE_ROLL - 0.2;
        while (self.preRollTimes.count > 0 && self.preRollTimes.firstObject.doubleValue < limit) {
            [self.preRoll removeObjectAtIndex:0];
            [self.preRollTimes removeObjectAtIndex:0];
        }
    });
}

// Main thread: the last PRE_ROLL seconds as buffers the order recogniser accepts.
- (NSArray<AVAudioPCMBuffer *> *)preRollBuffers {
    NSTimeInterval limit = [NSDate timeIntervalSinceReferenceDate] - PRE_ROLL;
    __block NSArray<NSData *> *chunks = @[];
    dispatch_sync(self.audioDataQueue, ^{
        NSUInteger first = 0;
        while (first < self.preRollTimes.count && self.preRollTimes[first].doubleValue < limit) {
            first++;
        }
        chunks = [self.preRoll subarrayWithRange:NSMakeRange(first, self.preRoll.count - first)];
    });

    AVAudioFormat *format = [[AVAudioFormat alloc] initStandardFormatWithSampleRate:self.inputSampleRate channels:1];
    NSMutableArray<AVAudioPCMBuffer *> *buffers = [NSMutableArray array];
    for (NSData *chunk in chunks) {
        const int16_t *samples = (const int16_t *)chunk.bytes;
        AVAudioFrameCount frames = (AVAudioFrameCount)(chunk.length / sizeof(int16_t));
        AVAudioPCMBuffer *buffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:format frameCapacity:frames];
        if (!buffer) {
            continue;
        }
        buffer.frameLength = frames;
        float *out = buffer.floatChannelData[0];
        for (AVAudioFrameCount i = 0; i < frames; i++) {
            out[i] = (float)samples[i] / 32767.0f;
        }
        [buffers addObject:buffer];
    }
    return buffers;
}

#pragma mark - End of an order

- (NSString *)normalizeDomainTranscript:(NSString *)raw {
    if (raw.length == 0) return @"";
    NSString *out = raw;
    NSArray<NSArray<NSString *> *> *rules = @[
        @[@"(?i)\\b(thinny\\s*t[ée]?|thiny\\s*tt?|tiny\\s*tt?|tini\\s*tt?|tinit[ée]|tinity)\\b", @"ThinnyTT"],
        @[@"(?i)\\b(projet\\s+)(dignit[ée]|trinit[ée]|finit[ée]|fini\\s*tt?)\\b", @"$1ThinnyTT"],
        @[@"(?i)\\b(project\\s+)(dignit[ée]|trinit[ée]|tinity|tiny\\s*tt?)\\b", @"$1ThinnyTT"],
    ];
    for (NSArray<NSString *> *pair in rules) {
        NSRegularExpression *rx = [NSRegularExpression regularExpressionWithPattern:pair[0] options:0 error:nil];
        if (rx) {
            out = [rx stringByReplacingMatchesInString:out options:0 range:NSMakeRange(0, out.length) withTemplate:pair[1]];
        }
    }
    return out;
}

- (void)processAudioBuffer:(AVAudioPCMBuffer *)buffer {
    AVAudioFrameCount frameLength = buffer.frameLength;
    if (frameLength == 0 || !buffer.floatChannelData) {
        return;
    }
    const float *samples = buffer.floatChannelData[0];
    double sumSquares = 0.0;

    // Also collect 16-bit PCM mono samples when cloud mode is enabled
    BOOL capturePCM = [self.voiceMode isEqualToString:@"cloud"];
    int16_t *pcmScratch = NULL;
    if (capturePCM) {
        pcmScratch = (int16_t *)malloc(sizeof(int16_t) * frameLength);
    }

    for (AVAudioFrameCount i = 0; i < frameLength; i++) {
        float s = samples[i];
        sumSquares += (double)s * (double)s;
        if (pcmScratch) {
            float clamped = fmaxf(-1.0f, fminf(1.0f, s));
            pcmScratch[i] = (int16_t)(clamped * 32767.0f);
        }
    }

    if (pcmScratch) {
        NSData *chunk = [NSData dataWithBytesNoCopy:pcmScratch length:sizeof(int16_t) * frameLength freeWhenDone:YES];
        dispatch_async(self.audioDataQueue, ^{
            // Cap in-memory recording to ~60s (~6 MB at 48kHz mono)
            if (self.recordedPCM.length < 6 * 1024 * 1024) {
                [self.recordedPCM appendData:chunk];
            }
        });
    }

    float rms = (float)sqrt(sumSquares / (double)frameLength);
    float normalized = fminf(1.0f, fmaxf(0.0f, rms * 6.5f));

    if (rms > 0.022f) {
        NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
        dispatch_async(dispatch_get_main_queue(), ^{
            if (now < self.levelIgnoredUntil) {
                return;
            }
            self.detectedSpeechAudio = YES;
            self.lastSpeechActivityTime = now;
        });
    }

    // The level is passed on whenever the microphone is open: during an order, and during the
    // standby too, so that the assistant is seen hearing.
    dispatch_async(dispatch_get_main_queue(), ^{
        BOOL open = [self.state isEqualToString:@"listening"] || [self.state isEqualToString:@"standby"];
        if (open && [self.delegate respondsToSelector:@selector(voiceController:didUpdateAudioLevel:)]) {
            [self.delegate voiceController:self didUpdateAudioLevel:normalized];
        }
    });
}

- (void)checkSilenceTimeout {
    NSTimeInterval now = [NSDate timeIntervalSinceReferenceDate];
    if ([self.state isEqualToString:@"standby"]) {
        // A request that lives too long sees its transcript grow: it is renewed.
        if (self.listeningKind == ThinnyListenStandby && (now - self.listenStartedAt) >= STANDBY_RENEWAL) {
            [self renewRecognition];
        }
        return;
    }
    if (![self.state isEqualToString:@"listening"]) {
        return;
    }
    if (self.isHold) {
        // The key is held (D1): the release alone ends the request. The window that gives up
        // when nothing was said stays.
    } else {
        NSTimeInterval silence = self.hotkeyRequest ? SILENCE_COMMIT_TAP : SILENCE_COMMIT;
        if (self.detectedSpeechAudio && (now - self.lastSpeechActivityTime) >= silence) {
            [self stopListeningAndCommit:YES];
            return;
        }
    }
    if (self.detectedSpeechAudio || self.captureDeadline <= 0 || now < self.captureDeadline) {
        return;
    }
    // Nothing was said in time. An always-on microphone stays armed; a one-shot capture closes.
    ThinnyVoiceLog(@"nothing said in time");
    if ([self wakeMode]) {
        [self restartStandby];
    } else if (self.continuousListening) {
        [self beginCapture:ThinnyCaptureOpen window:0];
    } else {
        [self stopListeningAndCommit:NO];
    }
}

- (void)teardownRecognition {
    self.listenGeneration += 1;
    self.listeningKind = ThinnyListenNone;
    if (self.recognitionRequest) {
        [self.recognitionRequest endAudio];
        self.recognitionRequest = nil;
    }
    if (self.recognitionTask) {
        [self.recognitionTask cancel];
        self.recognitionTask = nil;
    }
    self.speechRecognizer = nil;
}

- (void)teardownAudioPipeline {
    [self stopKeyStatePoll];
    self.hotkeyRequest = NO;
    self.holdDecided = NO;
    self.isHold = NO;
    if (self.silenceTimer) {
        [self.silenceTimer invalidate];
        self.silenceTimer = nil;
    }
    [self teardownRecognition];
    if (self.audioEngine) {
        [self.audioEngine.inputNode removeTapOnBus:0];
        if (self.audioEngine.isRunning) {
            [self.audioEngine stop];
        }
        self.audioEngine = nil;
    }
    dispatch_sync(self.audioDataQueue, ^{
        self.recordedPCM = nil;
        [self.preRoll removeAllObjects];
        [self.preRollTimes removeAllObjects];
    });
}

- (NSData *)buildWAVDataFromPCM:(NSData *)pcmData sampleRate:(uint32_t)sampleRate {
    return WAVDataFromPCM(pcmData, sampleRate);
}

- (void)stopListeningAndCommit:(BOOL)commit {
    if (self.didCommitCurrentSession && ![self.state isEqualToString:@"listening"]) {
        return;
    }
    self.didCommitCurrentSession = YES;

    NSString *localTranscript = [self.latestTranscript stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    BOOL useCloud = [self.voiceMode isEqualToString:@"cloud"];

    __block NSData *pcmSnapshot = nil;
    __block uint32_t sampleRateSnapshot = 16000;
    ThinnyVoiceLog(@"capture closed, send=%d, heard %lu characters", commit, (unsigned long)localTranscript.length);
    dispatch_sync(self.audioDataQueue, ^{
        if (self.recordedPCM.length > 0) {
            pcmSnapshot = [self.recordedPCM copy];
            sampleRateSnapshot = self.recordedSampleRate;
        }
        self.recordedPCM = nil;
    });

    // The meta of the request, fixed here (D3): the last voiced sample, the end, and whether
    // the recording goes to the daemon for its transcription. lastSpeechActivityTime is kept
    // in reference time: the epoch of 1970 is added for the wire.
    double speechEndedAt = self.detectedSpeechAudio ? self.lastSpeechActivityTime + NSTimeIntervalSince1970 : 0.0;
    self.speechEndedAtMs = speechEndedAt > 0.0 ? (uint64_t)(speechEndedAt * 1000.0) : 0;
    self.committedAtMs = ThinnyEpochMs();
    BOOL goesToCloud = useCloud && self.daemonBridge && pcmSnapshot.length > 1600;
    self.lastRequestMeta = [self requestMetaWithStt:(goesToCloud ? @"cloud" : @"local")];

    [self teardownAudioPipeline];

    if ([self.delegate respondsToSelector:@selector(voiceController:didUpdateAudioLevel:)]) {
        [self.delegate voiceController:self didUpdateAudioLevel:0.0f];
    }

    [self updateState:@"idle"];

    if (!commit) {
        return;
    }

    if (goesToCloud) {
        NSData *wav = [self buildWAVDataFromPCM:pcmSnapshot sampleRate:sampleRateSnapshot];
        __weak typeof(self) weakSelf = self;
        NSDictionary *meta = self.lastRequestMeta;
        [self.daemonBridge transcribeCloudAudio:wav language:self.language meta:meta completion:^(NSString * _Nullable transcript, NSError * _Nullable error) {
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf) {
                return;
            }
            NSString *cleanCloud = [transcript stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            if (cleanCloud.length > 0) {
                [strongSelf deliverOrder:cleanCloud];
            } else if (localTranscript.length > 0) {
                // Automatic fallback to local SFSpeechRecognizer transcript
                [strongSelf deliverOrder:localTranscript];
            } else {
                [strongSelf emitError:error.localizedDescription ?: ThinnyT(ThinnyTextNoSpeechRecognized)];
            }
        }];
        return;
    }

    if (localTranscript.length > 0) {
        [self deliverOrder:localTranscript];
    }
}

// An order leaves here without its wake phrase. In wake mode the audio kept before the wake opens
// many orders with the phrase itself; a phrase with nothing after it is the assistant called by
// name, which answers and goes on listening.
- (void)deliverOrder:(NSString *)transcript {
    if (self.selfTestActive) {
        return;
    }
    NSString *order = transcript;
    if ([self wakeMode]) {
        order = ThinnyStripLeadingWakePhrase(transcript, self.assistantName);
        // The recogniser sometimes keeps the name and drops the greeting: the name alone is the
        // assistant called, never an order.
        BOOL nameOnly = [ThinnyBareWords(order) isEqualToString:ThinnyBareWords(self.assistantName)];
        if (order.length == 0 || nameOnly) {
            ThinnyVoiceLog(@"called by name without an order");
            ThinnyVoiceLog(@"called by name without an order");
            if (self.ttsEnabled) {
                [self speakText:ThinnyT(ThinnyTextWakePrompt) language:nil];
            }
            return;
        }
    }
    [self emitFinalTranscript:order];
}

- (void)emitFinalTranscript:(NSString *)transcript {
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([self.delegate respondsToSelector:@selector(voiceController:didFinalTranscript:)]) {
            [self.delegate voiceController:self didFinalTranscript:transcript];
        }
    });
}

- (void)emitError:(NSString *)message {
    ThinnyVoiceLog(@"error: %@", message);
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([self.delegate respondsToSelector:@selector(voiceController:didFailWithError:)]) {
            [self.delegate voiceController:self didFailWithError:message];
        }
    });
}

#pragma mark - TTS (Local & Cloud with Barge-in)

- (void)speakText:(NSString *)text language:(nullable NSString *)language {
    if (!self.ttsEnabled) {
        return;
    }
    // An emoji never reaches the synthesizer, whatever the text: a reply kept before the daemon
    // left them out is read again from its button.
    NSString *trimmed = [ThinnyWithoutEmoji(text) stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (trimmed.length == 0) {
        return;
    }

    // The assistant must never hear itself. In continuous mode the mic is armed between orders, so
    // pause it while speaking and re-arm it when the utterance is done (see resumeListeningIfContinuous).
    if ([self.state isEqualToString:@"listening"] || [self.state isEqualToString:@"standby"]) {
        if (!self.continuousListening) {
            return;
        }
        [self pauseListeningForSpeech];
    }

    [self stopSpeaking];

    if ([self.voiceMode isEqualToString:@"cloud"] && self.daemonBridge) {
        __weak typeof(self) weakSelf = self;
        [self.daemonBridge synthesizeCloudSpeech:trimmed language:(language ?: self.language) completion:^(NSData * _Nullable audioData, NSError * _Nullable error) {
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf || [strongSelf.state isEqualToString:@"listening"]) {
                return;
            }
            if (audioData.length > 0) {
                NSError *playErr = nil;
                AVAudioPlayer *player = [[AVAudioPlayer alloc] initWithData:audioData error:&playErr];
                if (player && !playErr) {
                    player.delegate = strongSelf;
                    strongSelf.audioPlayer = player;
                    [strongSelf updateState:@"speaking"];
                    [player play];
                    return;
                }
            }
            // Fallback to local AVSpeechSynthesizer
            [strongSelf speakLocally:trimmed language:language];
        }];
        return;
    }

    if ([self.voiceMode isEqualToString:@"qwen"] && self.daemonBridge) {
        [self speakWithQwen:trimmed language:(language ?: self.language)];
        return;
    }

    [self speakLocally:trimmed language:language];
}

#pragma mark - Qwen3-TTS (the engine of the daemon, sentence by sentence)

// "auto" and anything unknown are resolved here: the route of the daemon takes "fr" or "en",
// and answers with its own language when nothing valid comes.
- (NSString *)resolvedSpeechLanguageCode:(nullable NSString *)language {
    NSString *target = (language.length > 0 ? language : self.language).lowercaseString;
    if ([target hasPrefix:@"en"]) return @"en";
    return @"fr";
}

- (void)speakWithQwen:(NSString *)text language:(nullable NSString *)language {
    NSArray<NSString *> *sentences = [self splitIntoSpeakableSentences:text];
    if (sentences.count == 0) {
        return;
    }
    self.qwenSentences = sentences;
    self.qwenWholeText = text;
    self.qwenSpeechLanguage = [self resolvedSpeechLanguageCode:language];
    self.qwenActive = YES;
    self.qwenInFlight = NO;
    self.qwenPlayedSomething = NO;
    self.qwenPending = nil;
    self.qwenGeneration += 1;
    // The state is "speaking" from the first request to the last note, so an armed microphone
    // stays down while a request waits, not only while audio sounds.
    [self updateState:@"speaking"];
    [self pumpQwen];
}

// One request to the daemon at a time. Called when a reply starts, when a sentence starts
// playing (the next one is then fetched while this one sounds), and after a sentence skipped.
- (void)pumpQwen {
    if (!self.qwenActive || self.qwenInFlight) {
        return;
    }
    if (self.qwenSentences.count == 0) {
        [self finishQwenIfDone];
        return;
    }
    NSString *sentence = self.qwenSentences.firstObject;
    NSMutableArray<NSString *> *rest = [self.qwenSentences mutableCopy];
    [rest removeObjectAtIndex:0];
    self.qwenSentences = rest;
    NSInteger generation = self.qwenGeneration;
    self.qwenInFlight = YES;
    __weak typeof(self) weakSelf = self;
    [self.daemonBridge synthesizeQwenSpeech:sentence language:self.qwenSpeechLanguage completion:^(NSData * _Nullable audioData, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        strongSelf.qwenInFlight = NO;
        if (generation != strongSelf.qwenGeneration) {
            return;   // stopSpeaking came by: the answer falls
        }
        if (audioData.length > 0) {
            if (strongSelf.audioPlayer == nil) {
                [strongSelf playQwenAudio:audioData];
                [strongSelf pumpQwen];   // the next one is fetched while this one sounds
            } else {
                strongSelf.qwenPending = audioData;
            }
            return;
        }
        if (!strongSelf.qwenPlayedSomething) {
            // Nothing sounded yet and the first sentence failed, whatever the code (the engine
            // or its model gone, a worker that failed, a timeout, a queue full): a reply that
            // stays silent is the worst outcome, so the whole reply is spoken with the voice
            // of macOS, once per reply. The generation is bumped so a request already out
            // cannot come back into the pipeline. The text and the language are read before
            // giveUpQwenPipeline, which clears them.
            strongSelf.qwenGeneration += 1;
            NSString *whole = strongSelf.qwenWholeText ?: @"";
            NSString *language = strongSelf.qwenSpeechLanguage;
            [strongSelf giveUpQwenPipeline];
            [strongSelf speakLocally:whole language:language];
            return;
        }
        (void)error;
        [strongSelf pumpQwen];   // the sentence is skipped, the reply goes on
    }];
}

- (void)playQwenAudio:(NSData *)audio {
    NSError *error = nil;
    AVAudioPlayer *player = [[AVAudioPlayer alloc] initWithData:audio error:&error];
    if (!player || error) {
        [self pumpQwen];   // a sentence the player cannot decode is skipped
        return;
    }
    player.delegate = self;
    self.audioPlayer = player;
    self.qwenPlayedSomething = YES;
    [self updateState:@"speaking"];
    [player play];
}

// A sentence is over. The one fetched while it played goes out at once; otherwise the next one
// is asked; with nothing left, the reply ends and the microphone comes back. The state stays
// "speaking" while a request waits, so the armed microphone stays down to the last note.
- (void)qwenContinueAfterPlayback {
    if (!self.qwenActive) {
        return;   // the single audio of the cloud path closes its own state in the delegate
    }
    NSData *pending = self.qwenPending;
    self.qwenPending = nil;
    if (pending.length > 0) {
        [self playQwenAudio:pending];
        [self pumpQwen];
        return;
    }
    if (self.qwenSentences.count > 0 || self.qwenInFlight) {
        [self pumpQwen];
        return;
    }
    [self finishQwenIfDone];
}

// The reply leaves the Qwen pipeline (a fallback, or the reply is over). What is still out
// falls: a completion that answers later carries a generation the pipeline no longer has.
// It only moves flags and slots: no weak self is formed and no block is scheduled, so the
// teardown of a deallocating controller can call it.
- (void)giveUpQwenPipeline {
    self.qwenGeneration += 1;
    self.qwenActive = NO;
    self.qwenInFlight = NO;
    self.qwenPlayedSomething = NO;
    self.qwenPending = nil;
    self.qwenSentences = @[];
    self.qwenWholeText = nil;
    self.qwenSpeechLanguage = nil;
}

- (void)finishQwenIfDone {
    if (self.qwenInFlight || self.audioPlayer || self.qwenPending.length > 0 || self.qwenSentences.count > 0) {
        return;
    }
    [self giveUpQwenPipeline];
    if ([self.state isEqualToString:@"speaking"]) {
        [self updateState:@"idle"];
    }
    [self resumeListeningIfContinuous];
}

- (nullable AVSpeechSynthesisVoice *)bestVoiceForLocale:(NSString *)localeId {
    NSString *prefix = [[localeId componentsSeparatedByString:@"-"].firstObject lowercaseString] ?: @"fr";
    NSArray<AVSpeechSynthesisVoice *> *voices = [AVSpeechSynthesisVoice speechVoices];

    // Natural reference voices per language: the ones Apple tunes for dictation-like speech.
    // Novelty voices (Bells, Bubbles, Zarvox, Jester, Organ, Whisper, ...) are never selected.
    NSDictionary<NSString *, NSArray<NSString *> *> *preferredNames = @{
        @"fr": @[ @"Thomas", @"Aurelie", @"Amelie", @"Audrey" ],
        @"en": @[ @"Samantha", @"Daniel", @"Alex", @"Karen", @"Moira", @"Tessa" ],
    };
    NSArray<NSString *> *excludedNames = @[
        @"Bad News", @"Bahh", @"Bells", @"Boing", @"Bubbles", @"Cellos", @"Jester", @"Organ",
        @"Superstar", @"Trinoids", @"Whisper", @"Wobble", @"Zarvox", @"Good News", @"Albert",
        @"Fred", @"Junior", @"Kathy", @"Ralph", @"Grandma", @"Grandpa", @"Rocko", @"Shelley",
    ];

    AVSpeechSynthesisVoice *best = nil;
    NSInteger bestScore = -1000;
    NSArray<NSString *> *preferred = preferredNames[prefix] ?: @[];

    for (AVSpeechSynthesisVoice *voice in voices) {
        NSString *vLang = voice.language.lowercaseString;
        if (![vLang hasPrefix:prefix]) {
            continue;
        }
        if ([excludedNames containsObject:voice.name]) {
            continue;
        }
        NSInteger score = 0;
        if ([vLang isEqualToString:localeId.lowercaseString]) {
            score += 20;
        }
        // Quality first: Premium/Enhanced voices are far more natural than the default compact ones
        if (voice.quality == AVSpeechSynthesisVoiceQualityEnhanced) {
            score += 50;
        }
        if (@available(macOS 13.0, *)) {
            if (voice.quality == AVSpeechSynthesisVoiceQualityPremium) {
                score += 100;
            }
        }
        NSUInteger prefIndex = [preferred indexOfObject:voice.name];
        if (prefIndex != NSNotFound) {
            score += (NSInteger)(30 - prefIndex * 4);
        }
        if (score > bestScore) {
            bestScore = score;
            best = voice;
        }
    }
    return best ?: [AVSpeechSynthesisVoice voiceWithLanguage:localeId];
}

// Warms up the synthesizer with the chosen voice so the first sentence of a reply
// does not wait for the voice assets to load (removes the audible start-up hiccup).
- (void)primeSynthesizerForLanguage:(nullable NSString *)language {
    if (!self.synthesizer) {
        self.synthesizer = [[AVSpeechSynthesizer alloc] init];
        self.synthesizer.delegate = self;
    }
    NSString *localeId = [self resolvedLocaleIdentifierForLanguage:language];
    AVSpeechSynthesisVoice *voice = [self bestVoiceForLocale:localeId];
    // Touching the voice and synthesizer forces AVFoundation to load its assets now
    (void)voice;
    [self.synthesizer pauseSpeakingAtBoundary:AVSpeechBoundaryWord];
    [self.synthesizer continueSpeaking];
}

- (void)speakLocally:(NSString *)text language:(nullable NSString *)language {
    if (!self.synthesizer) {
        self.synthesizer = [[AVSpeechSynthesizer alloc] init];
        self.synthesizer.delegate = self;
    }
    NSString *localeId = [self resolvedLocaleIdentifierForLanguage:language];
    // Speak by sentences: one short utterance per sentence is synthesized ahead by the engine,
    // which removes the mid-sentence hiccups of a single long utterance.
    NSArray<NSString *> *sentences = [self splitIntoSpeakableSentences:text];
    if (sentences.count == 0) {
        return;
    }
    [self updateState:@"speaking"];
    NSMutableArray<AVSpeechUtterance *> *queued = [NSMutableArray array];
    for (NSString *sentence in sentences) {
        AVSpeechUtterance *utterance = [AVSpeechUtterance speechUtteranceWithString:sentence];
        utterance.voice = [self bestVoiceForLocale:localeId];
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * 1.04f;
        utterance.pitchMultiplier = 1.0f;
        utterance.preUtteranceDelay = 0.0;
        utterance.postUtteranceDelay = 0.08;
        [queued addObject:utterance];
    }
    self.replyUtterances = queued;
    for (AVSpeechUtterance *utterance in queued) {
        [self.synthesizer speakUtterance:utterance];
    }
}

- (NSArray<NSString *> *)splitIntoSpeakableSentences:(NSString *)text {
    NSMutableArray<NSString *> *result = [NSMutableArray array];
    NSMutableString *current = [NSMutableString string];
    NSUInteger length = text.length;
    NSUInteger index = 0;
    while (index < length) {
        unichar ch = [text characterAtIndex:index];
        [current appendFormat:@"%C", ch];
        index++;
        BOOL isBoundary = (ch == '.' || ch == '!' || ch == '?' || ch == ';' || ch == '\n');
        // French guillemets and closing punctuation right after a sentence mark stay attached
        if (isBoundary) {
            while (index < length) {
                unichar next = [text characterAtIndex:index];
                if (next == '"' || next == ')' || next == ']' || next == '*' || next == '_' || next == '\'' || next == 0x00AB || next == 0x00BB) {
                    [current appendFormat:@"%C", next];
                    index++;
                } else {
                    break;
                }
            }
            NSString *trimmed = [current stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
            if (trimmed.length > 0) {
                [result addObject:trimmed];
            }
            [current setString:@""];
        } else if (current.length >= 180) {
            // Very long clause without punctuation: cut at the last space to keep synthesis smooth
            NSRange lastSpace = [current rangeOfString:@" " options:NSBackwardsSearch];
            if (lastSpace.location != NSNotFound && lastSpace.location > 40) {
                NSString *head = [current substringToIndex:lastSpace.location];
                NSString *tail = [current substringFromIndex:lastSpace.location + 1];
                NSString *trimmedHead = [head stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
                if (trimmedHead.length > 0) {
                    [result addObject:trimmedHead];
                }
                [current setString:[tail mutableCopy]];
            }
        }
    }
    NSString *tailTrimmed = [current stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (tailTrimmed.length > 0) {
        [result addObject:tailTrimmed];
    }
    return result;
}

// Pauses the microphone without committing (no transcript submitted) while the assistant speaks.
- (void)pauseListeningForSpeech {
    if (![self.state isEqualToString:@"listening"] && ![self.state isEqualToString:@"standby"]) {
        return;
    }
    [self teardownAudioPipeline];
    if ([self.delegate respondsToSelector:@selector(voiceController:didUpdateAudioLevel:)]) {
        [self.delegate voiceController:self didUpdateAudioLevel:0.0f];
    }
    self.state = @"idle";
}

// Re-arms the microphone after the assistant finished speaking, only when it stays armed. In wake mode
// a follow-up is taken for a while, then the standby comes back; otherwise the mic stays open.
- (void)resumeListeningIfContinuous {
    if (self.isTearingDown) {
        return;
    }
    if (!self.continuousListening || ![self.state isEqualToString:@"idle"]) {
        return;
    }
    if (self.selfTestActive) {
        return;
    }
    __weak typeof(self) weakSelf = self;
    dispatch_after(AfterSeconds(REARM_GUARD), dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || !strongSelf.continuousListening || ![strongSelf.state isEqualToString:@"idle"]) {
            return;
        }
        if (strongSelf.selfTestActive) {
            return;
        }
        if ([strongSelf wakeMode]) {
            [strongSelf beginCapture:ThinnyCaptureFollowUp window:FOLLOW_UP_WINDOW];
        } else {
            [strongSelf beginCapture:ThinnyCaptureOpen window:0];
        }
    });
}

- (void)stopSpeaking {
    // A Qwen reply under way leaves the pipeline first: the generation moves, so every
    // completion already out falls and nothing answers into a reply that is over.
    BOOL qwenWasActive = self.qwenActive;
    [self giveUpQwenPipeline];
    // The preview of the tab Voix ends here as well: a stop tells no delegate, so the
    // microphone paused for the preview comes back in endPreview and nowhere else.
    [self endPreview];
    if (self.audioPlayer) {
        [self.audioPlayer stop];
        self.audioPlayer.delegate = nil;
        self.audioPlayer = nil;
    }
    // The reply is over by decision: what is still queued is forgotten, and stopped even if the
    // synthesizer is between two sentences, where it does not say it is speaking.
    BOOL sentencesLeft = self.replyUtterances.count > 0;
    self.replyUtterances = @[];
    if (sentencesLeft || self.synthesizer.isSpeaking || self.synthesizer.paused) {
        [self.synthesizer stopSpeakingAtBoundary:AVSpeechBoundaryImmediate];
    }
    if ([self.state isEqualToString:@"speaking"]) {
        [self updateState:@"idle"];
    }
    // A cut reply re-arms the microphone as a finished one does: a stop tells the player no
    // delegate, nothing else would call it. resumeListeningIfContinuous stands down when the
    // controller is being deallocated (isTearingDown) or the microphone is not to come back.
    if (qwenWasActive) {
        [self resumeListeningIfContinuous];
    }
}

// Two short notes through the speakers: the wake word was heard, the order can start.
- (void)playWakeChime {
    if (!self.ttsEnabled) {
        return;
    }
    static NSData *chime = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        const double rate = 44100.0;
        const NSUInteger first = (NSUInteger)(rate * 0.07);
        const NSUInteger second = (NSUInteger)(rate * 0.11);
        const NSUInteger fade = (NSUInteger)(rate * 0.008);
        NSMutableData *pcm = [NSMutableData dataWithCapacity:sizeof(int16_t) * (first + second)];
        [pcm increaseLengthBy:sizeof(int16_t) * (first + second)];
        int16_t *samples = (int16_t *)pcm.mutableBytes;
        for (NSUInteger i = 0; i < first + second; i++) {
            double frequency = i < first ? 660.0 : 880.0;
            NSUInteger index = i < first ? i : i - first;
            NSUInteger length = i < first ? first : second;
            double envelope = 1.0;
            if (index < fade) {
                envelope = (double)index / (double)fade;
            } else if (index > length - fade) {
                envelope = (double)(length - index) / (double)fade;
            }
            samples[i] = (int16_t)(sinf((float)(2.0 * M_PI * frequency * index / rate)) * envelope * 0.5 * 32767.0);
        }
        chime = pcm;
    });
    NSError *error = nil;
    AVAudioPlayer *player = [[AVAudioPlayer alloc] initWithData:[self buildWAVDataFromPCM:chime sampleRate:44100] error:&error];
    if (!player) {
        return;
    }
    player.volume = 0.35f;
    self.chimePlayer = player;
    [player play];
}

#pragma mark - Self test

// The phrase, rendered by the synthesizer into memory: what the speakers will play.
- (void)renderSpeech:(NSString *)text completion:(void (^)(NSData * _Nullable wav))completion {
    ThinnyRenderJob *job = [[ThinnyRenderJob alloc] init];
    job.queue = dispatch_queue_create("com.thinnytt.voice.render", DISPATCH_QUEUE_SERIAL);
    job.pcm = [NSMutableData data];
    job.synthesizer = [[AVSpeechSynthesizer alloc] init];
    job.synthesizer.delegate = self;
    __weak typeof(self) weakSelf = self;
    job.completion = ^(NSData * _Nullable wav) {
        ThinnyVoiceLog(@"self test: phrase rendered, %lu bytes", (unsigned long)wav.length);
        weakSelf.renderJob = nil;
        completion(wav);
    };
    self.renderJob = job;

    AVSpeechUtterance *utterance = [AVSpeechUtterance speechUtteranceWithString:text];
    utterance.voice = [AVSpeechSynthesisVoice voiceWithLanguage:@"en-US"];
    [job.synthesizer writeUtterance:utterance toBufferCallback:^(AVAudioBuffer *buffer) {
        [job appendBuffer:(AVAudioPCMBuffer *)buffer];
    }];
    // Nothing would be reported if the synthesizer stayed silent: the render gives up by itself.
    dispatch_after(AfterSeconds(SELF_TEST_TIMEOUT), dispatch_get_main_queue(), ^{
        // A render that is over is no longer the current one: nothing is said of it.
        if (self.renderJob != job) {
            return;
        }
        ThinnyVoiceLog(@"self test: the synthesizer gave nothing");
        [job finish];
    });
}

- (void)runWakeSelfTestWithCompletion:(void (^)(BOOL woke, NSString *heard))completion {
    if (![self wakeMode]) {
        completion(NO, @"disabled");
        return;
    }
    if (self.selfTestActive) {
        return;
    }
    ThinnyVoiceLog(@"self test: started");
    __weak typeof(self) weakSelf = self;
    [self renderSpeech:ThinnyWakePhrase(self.assistantName) completion:^(NSData * _Nullable wav) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        if (!wav) {
            completion(NO, @"synthesis");
            return;
        }
        [strongSelf runWakeSelfTestWithAudio:wav completion:completion];
    }];
}

- (void)runWakeSelfTestWithAudio:(NSData *)wav completion:(void (^)(BOOL woke, NSString *heard))completion {
    self.selfTestActive = YES;
    self.selfTestWoke = NO;
    self.selfTestArmed = NO;
    self.selfTestHeard = @"";
    [self restartStandby];

    NSError *error = nil;
    AVAudioPlayer *player = [[AVAudioPlayer alloc] initWithData:wav error:&error];
    if (!player) {
        self.selfTestActive = NO;
        completion(NO, @"player");
        return;
    }
    // As loud as a voice at conversational distance, so that the microphone hears a normal level.
    player.volume = 1.0f;
    self.selfTestPlayer = player;

    __weak typeof(self) weakSelf = self;
    // The standby recogniser starts a moment after it is asked for: the phrase is played once it
    // runs, so that its first syllable is not cut.
    dispatch_after(AfterSeconds(0.6), dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) playSelf = weakSelf;
        if (playSelf.selfTestActive) {
            ThinnyVoiceLog(@"self test: phrase playing, armed=%d", playSelf.selfTestArmed);
            [player play];
        }
    });

    dispatch_after(AfterSeconds(SELF_TEST_TIMEOUT), dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        BOOL woke = strongSelf.selfTestWoke;
        // What the standby made of the phrase, whether or not it woke: the caller says it.
        NSString *heard = strongSelf.selfTestHeard ?: @"";
        BOOL armed = strongSelf.selfTestArmed;
        strongSelf.selfTestActive = NO;
        strongSelf.selfTestPlayer = nil;
        ThinnyVoiceLog(@"self test: done, woke=%d", woke);
        // Whatever the wake opened is dropped: the test sends no order.
        [strongSelf stopListeningAndCommit:NO];
        [strongSelf restartStandby];
        if (!woke && !armed) {
            completion(NO, @"not-armed");
            return;
        }
        completion(woke, heard);
    });
}

#pragma mark - Preview (the tab Voix)

// The paths a preview may ask: the audio of an attempt not kept yet, or the kept sample of a
// created voice. Anything else is refused before any request: no path is built from the page
// beyond these two shapes.
static NSRegularExpression *ThinnyPreviewPathRegex(void) {
    static NSRegularExpression *regex = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        regex = [NSRegularExpression regularExpressionWithPattern:
                 @"^/api/tts/(drafts/[1-9][0-9]{0,9}-(fr|en)\\.wav|voices/[A-Za-z0-9-]{1,64}/sample\\.wav)$"
                 options:0 error:nil];
    });
    return regex;
}

- (void)playPreviewFromPath:(NSString *)path {
    NSString *trimmed = [path stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSUInteger matches = [ThinnyPreviewPathRegex() numberOfMatchesInString:trimmed options:0 range:NSMakeRange(0, trimmed.length)];
    if (matches != 1) {
        ThinnyVoiceLog(@"preview: path refused (%@)", trimmed.length > 80 ? [trimmed substringToIndex:80] : trimmed);
        return;
    }
    // A reply being spoken wins: two sounds never mix, and a sample never cuts a reply.
    if ([self.state isEqualToString:@"speaking"]) {
        ThinnyVoiceLog(@"preview: refused, a reply is being spoken");
        return;
    }
    // The rule of speakText: the assistant must never hear a sample. With the microphone armed, a
    // preview is refused when listening is not continuous (the order being taken wins), and
    // pauses it otherwise; the pause is torn down, the state "speaking" holds the re-arms back.
    if ([self.state isEqualToString:@"listening"] || [self.state isEqualToString:@"standby"]) {
        if (!self.continuousListening) {
            ThinnyVoiceLog(@"preview: refused, the microphone is armed");
            return;
        }
        [self pauseListeningForSpeech];
    }
    [self endPreview];
    // The generation of this click: a stop, a teardown or a newer click tears the preview slot
    // down meanwhile (endPreview bumps), and this answer then falls instead of playing late.
    NSInteger generation = self.previewGeneration;
    __weak typeof(self) weakSelf = self;
    [self.daemonBridge fetchDaemonAudioAtPath:trimmed completion:^(NSData * _Nullable audioData, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        if (generation != strongSelf.previewGeneration) {
            return;   // the slot was torn down meanwhile: the audio falls
        }
        if (audioData.length == 0) {
            ThinnyVoiceLog(@"preview: the daemon gave no audio (%@)", error.localizedDescription ?: @"empty");
            [strongSelf endPreview];
            return;
        }
        // The state is read again when the answer lands: a reply that started meanwhile keeps
        // the speakers, the state and the microphone machinery (the slot was torn down by its
        // stopSpeaking, so the generation above already refused this answer).
        if ([strongSelf.state isEqualToString:@"speaking"]) {
            return;
        }
        if ([strongSelf.state isEqualToString:@"listening"] || [strongSelf.state isEqualToString:@"standby"]) {
            ThinnyVoiceLog(@"preview: the answer landed under an order, it falls");
            return;
        }
        [strongSelf playPreviewAudio:audioData];
    }];
}

- (void)playPreviewAudio:(NSData *)audio {
    NSError *error = nil;
    AVAudioPlayer *player = [[AVAudioPlayer alloc] initWithData:audio error:&error];
    if (!player || error) {
        [self endPreview];
        return;
    }
    // A newer preview replaces the one that sounds: two samples never overlap, and the state
    // "speaking" holds from the first note of one to the last note of the other.
    if (self.previewPlayer) {
        [self.previewPlayer stop];
        self.previewPlayer.delegate = nil;
    }
    player.delegate = self;
    player.volume = 1.0f;
    self.previewPlayer = player;
    // The state "speaking" from the first note to the last: a re-arm of the microphone already
    // scheduled (resumeListeningIfContinuous waits a guard) sees it and stands down.
    [self updateState:@"speaking"];
    [player play];
}

// The preview is over, refused or cut: the player goes, the state comes back, and the
// microphone re-arms when it stays armed. A stop tells no delegate: everything ends here.
- (void)endPreview {
    self.previewGeneration += 1;
    if (self.previewPlayer) {
        [self.previewPlayer stop];
        self.previewPlayer.delegate = nil;
        self.previewPlayer = nil;
    }
    if ([self.state isEqualToString:@"speaking"]) {
        [self updateState:@"idle"];
    }
    [self resumeListeningIfContinuous];
}

#pragma mark - AVSpeechSynthesizerDelegate & AVAudioPlayerDelegate

// Called once the whole queue is drained (not after every sentence), so the spoken
// reply stays in the "speaking" state until the last sentence is actually finished.
- (void)finishSpeakingIfQueueEmpty {
    if (![self replyIsOver]) {
        return;
    }
    if ([self.state isEqualToString:@"speaking"]) {
        [self updateState:@"idle"];
    }
    [self resumeListeningIfContinuous];
}

// Between two sentences of a reply the synthesizer says it is not speaking (measured on
// macOS 26.3.1): the sentences not over yet are counted, or the microphone would come back
// during the reply and hear the rest of it as an order.
- (BOOL)replyIsOver {
    return self.replyUtterances.count == 0 && !self.synthesizer.isSpeaking && !self.synthesizer.paused;
}

// One sentence of the reply is over. The others go on being counted.
- (void)replyUtteranceEnded:(AVSpeechUtterance *)utterance {
    if (![self.replyUtterances containsObject:utterance]) {
        return;
    }
    NSMutableArray<AVSpeechUtterance *> *rest = [self.replyUtterances mutableCopy];
    [rest removeObject:utterance];
    self.replyUtterances = rest;
    if (rest.count > 0) {
        [self giveUpIfTheReplyFallsSilent];
    }
}

// A sentence is over, others are queued, and the synthesizer stays silent: they were dropped
// without a word. The reply is closed, so that an armed microphone is not left waiting for ever.
- (void)giveUpIfTheReplyFallsSilent {
    NSArray<AVSpeechUtterance *> *waiting = self.replyUtterances;
    __weak typeof(self) weakSelf = self;
    dispatch_after(AfterSeconds(2.0), dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || strongSelf.replyUtterances.count == 0 || ![strongSelf.replyUtterances isEqual:waiting]) {
            return;
        }
        if (strongSelf.synthesizer.isSpeaking || strongSelf.synthesizer.paused) {
            return;
        }
        ThinnyVoiceLog(@"reply stopped short: %lu sentences were never spoken", (unsigned long)strongSelf.replyUtterances.count);
        strongSelf.replyUtterances = @[];
        [strongSelf finishSpeakingIfQueueEmpty];
    });
}

- (void)speechSynthesizer:(AVSpeechSynthesizer *)synthesizer didFinishSpeechUtterance:(AVSpeechUtterance *)utterance {
    if (synthesizer == self.renderJob.synthesizer) {
        [self.renderJob finish];
        return;
    }
    [self replyUtteranceEnded:utterance];
    [self finishSpeakingIfQueueEmpty];
}

- (void)speechSynthesizer:(AVSpeechSynthesizer *)synthesizer didCancelSpeechUtterance:(AVSpeechUtterance *)utterance {
    if (synthesizer == self.renderJob.synthesizer) {
        [self.renderJob finish];
        return;
    }
    // A cancel happens when the user interrupts (barge-in) or when we stop before a new reply.
    // Only return to idle once nothing else is queued.
    [self replyUtteranceEnded:utterance];
    if ([self replyIsOver] && [self.state isEqualToString:@"speaking"]) {
        [self updateState:@"idle"];
    }
}

- (void)audioPlayerDidFinishPlaying:(AVAudioPlayer *)player successfully:(BOOL)flag {
    if (player == self.audioPlayer) {
        self.audioPlayer = nil;
        // A reply of the pipeline closes its own state and its microphone when it ends
        // (finishQwenIfDone); the single audio of the cloud path closes them here.
        BOOL qwenWasActive = self.qwenActive;
        [self qwenContinueAfterPlayback];
        if (!qwenWasActive) {
            if ([self.state isEqualToString:@"speaking"]) {
                [self updateState:@"idle"];
            }
            [self resumeListeningIfContinuous];
        }
    } else if (player == self.previewPlayer) {
        [self endPreview];
    } else if (player == self.chimePlayer) {
        self.chimePlayer = nil;
    }
}

- (void)audioPlayerDecodeErrorDidOccur:(AVAudioPlayer *)player error:(NSError * _Nullable)error {
    if (player == self.audioPlayer) {
        self.audioPlayer = nil;
        [self qwenContinueAfterPlayback];
        if (!self.qwenActive) {
            if ([self.state isEqualToString:@"speaking"]) {
                [self updateState:@"idle"];
            }
        }
    }
}

@end
