#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@class DaemonBridge;
@class HotkeyManager;
@class VoiceController;

@protocol VoiceControllerDelegate <NSObject>
@optional
- (void)voiceController:(VoiceController *)controller didChangeState:(NSString *)state;
- (void)voiceController:(VoiceController *)controller didUpdateAudioLevel:(float)level;
- (void)voiceController:(VoiceController *)controller didPartialTranscript:(NSString *)transcript;
// The partial with the request it belongs to and its place in it (D2). The old method above
// keeps being called with it.
- (void)voiceController:(VoiceController *)controller
 didPartialTranscript:(NSString *)transcript
             requestId:(NSString *)requestId
                    seq:(NSInteger)seq;
- (void)voiceController:(VoiceController *)controller didFinalTranscript:(NSString *)transcript;
// The one clock the shell alone sees: the state left listening for this request (D4).
- (void)voiceController:(VoiceController *)controller
               didClock:(NSString *)clock
              requestId:(NSString *)requestId;
- (void)voiceController:(VoiceController *)controller didFailWithError:(NSString *)message;
@end

@interface VoiceController : NSObject

@property (nonatomic, weak, nullable) id<VoiceControllerDelegate> delegate;
@property (nonatomic, weak, nullable) DaemonBridge *daemonBridge;
// Asked for the readiness of the shell (D7): whether the hotkey is registered.
@property (nonatomic, weak, nullable) HotkeyManager *hotkeyManager;
@property (nonatomic, copy) NSString *language;   // "fr", "en", "auto"
@property (nonatomic, copy) NSString *voiceMode;  // "local", "cloud"
@property (nonatomic, copy) NSArray<NSString *> *contextualHints;
@property (nonatomic, copy) NSString *assistantName;  // what the wake phrase calls
@property (nonatomic, assign) BOOL ttsEnabled;
// When YES the microphone stays armed between orders: the safety timeout does not stop listening.
// The controller still cuts the mic while the assistant speaks, so it never hears itself.
@property (nonatomic, assign) BOOL continuousListening;
// When YES, the always-on microphone waits for "hello <assistantName>" before it takes an order.
@property (nonatomic, assign) BOOL wakeWordEnabled;
// True when the standby recogniser runs on this machine (nothing leaves it while nobody calls).
@property (nonatomic, readonly, assign) BOOL standbyOnDevice;
@property (nonatomic, readonly, copy) NSString *state; // "idle", "standby", "listening", "speaking"
// The meta of the request that just ended (D3): requestId, startedAt, speechEndedAt,
// committedAt, startedBy, stt, wakeWord. It stays until the next request begins, so a cloud
// transcription that lands after the microphone closed still carries it.
@property (nonatomic, readonly, copy, nullable) NSDictionary *lastRequestMeta;

- (void)toggleListening;
- (void)startListening;
// The hotkey begins an order (D1). With no request open the listening starts at once and the
// physical state of the Space key is watched: released under 300 ms it was a tap and the
// request ends at 1.2 s of silence; still down at 300 ms it is a hold and its release alone
// ends the request. A press while a request is open is the echo of the press that began it
// before the first 300 ms, and commits at once after.
- (void)beginHotkeyRequest;
- (void)stopListeningAndCommit:(BOOL)commit;
// The readiness of the shell (D7): what this process alone can answer. The microphone and the
// recognition from their authorization status, the hotkey from its manager, the wake word from
// the setting the delegate keeps here.
- (NSDictionary *)readiness;
// Replaces how the state of the Space key is read (D1). nil puts the real read back
// (CGEventSourceKeyState on the HID system state). The tests use it, so a probe never touches
// the physical keyboard.
+ (void)setKeyStateProvider:(nullable BOOL (^)(void))provider;
// Arms the wake word. Does nothing unless the always-on microphone and the wake word are both on,
// or while an order is being taken or spoken: a reply re-arms the microphone by itself.
- (void)enterStandby;
// Arms the wake word again, dropping any order being taken without sending it.
- (void)restartStandby;
- (void)speakText:(NSString *)text language:(nullable NSString *)language;
- (void)stopSpeaking;
// Plays the audio the daemon serves at `path` (a draft, the sample of a kept voice), fetched by
// the bridge with the token in a header. The path is checked here, before any request.
- (void)playPreviewFromPath:(NSString *)path;
- (void)primeSynthesizerForLanguage:(nullable NSString *)language;
// Says the wake phrase through the speakers and waits for the controller to hear itself.
// `heard` is what the standby recogniser made of the phrase; `woke` tells whether it triggered.
- (void)runWakeSelfTestWithCompletion:(void (^)(BOOL woke, NSString *heard))completion;

@end

NS_ASSUME_NONNULL_END
