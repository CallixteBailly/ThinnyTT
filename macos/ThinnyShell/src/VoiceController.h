#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@class DaemonBridge;
@class VoiceController;

@protocol VoiceControllerDelegate <NSObject>
@optional
- (void)voiceController:(VoiceController *)controller didChangeState:(NSString *)state;
- (void)voiceController:(VoiceController *)controller didUpdateAudioLevel:(float)level;
- (void)voiceController:(VoiceController *)controller didPartialTranscript:(NSString *)transcript;
- (void)voiceController:(VoiceController *)controller didFinalTranscript:(NSString *)transcript;
- (void)voiceController:(VoiceController *)controller didFailWithError:(NSString *)message;
@end

@interface VoiceController : NSObject

@property (nonatomic, weak, nullable) id<VoiceControllerDelegate> delegate;
@property (nonatomic, weak, nullable) DaemonBridge *daemonBridge;
@property (nonatomic, copy) NSString *language;   // "fr", "en", "auto"
@property (nonatomic, copy) NSString *voiceMode;  // "local", "cloud"
@property (nonatomic, copy) NSArray<NSString *> *contextualHints;
@property (nonatomic, copy) NSString *assistantName;  // what the wake phrase calls
@property (nonatomic, assign) BOOL ttsEnabled;
// When YES the microphone stays armed between orders: the safety timeout does not stop listening.
// The controller still cuts the mic while Jarvis speaks, so it never hears itself.
@property (nonatomic, assign) BOOL continuousListening;
// When YES, the always-on microphone waits for "hello <assistantName>" before it takes an order.
@property (nonatomic, assign) BOOL wakeWordEnabled;
// True when the standby recogniser runs on this machine (nothing leaves it while nobody calls).
@property (nonatomic, readonly, assign) BOOL standbyOnDevice;
@property (nonatomic, readonly, copy) NSString *state; // "idle", "standby", "listening", "speaking"

- (void)toggleListening;
- (void)startListening;
- (void)stopListeningAndCommit:(BOOL)commit;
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
