#import <Foundation/Foundation.h>
#import "ThinnyModels.h"

NS_ASSUME_NONNULL_BEGIN

@class DaemonBridge;

@protocol DaemonBridgeDelegate <NSObject>
@optional
- (void)daemonBridgeDidConnect:(DaemonBridge *)bridge;
- (void)daemonBridgeDidDisconnect:(DaemonBridge *)bridge;
- (void)daemonBridge:(DaemonBridge *)bridge didReceiveSlimeState:(ThinnySlimeState *)state;
- (void)daemonBridge:(DaemonBridge *)bridge didReceiveSettings:(ThinnySettingsState *)settings;
- (void)daemonBridge:(DaemonBridge *)bridge didReceiveAssistantSpeech:(ThinnyAssistantSpeech *)speech;
- (void)daemonBridge:(DaemonBridge *)bridge didReceiveAssistantMessage:(ThinnyAssistantSpeech *)message;
- (void)daemonBridge:(DaemonBridge *)bridge didReceiveApprovalCreated:(ThinnyApprovalItem *)approval;
// The marks of the guide mode: the event of computer_use.ink, read as a dictionary (D12, D14).
- (void)daemonBridge:(DaemonBridge *)bridge didReceiveInk:(NSDictionary *)event;
@end

@interface DaemonBridge : NSObject

@property (nonatomic, weak, nullable) id<DaemonBridgeDelegate> delegate;
@property (nonatomic, readonly) NSInteger daemonPort;
@property (nonatomic, readonly, copy, nullable) NSString *daemonToken;
@property (nonatomic, readonly) BOOL isConnected;

- (void)start;
- (void)stopManagedDaemon;
- (nullable NSURL *)dashboardURLWithSessionId:(nullable NSString *)sessionId;
/** The address of the console with a query naming what it opens (the keys `session`, `project` and `report` of `CONSOLE_QUERY`, in the shared package). A nil key or an empty value is left out. */
- (nullable NSURL *)dashboardURLWithQuery:(nullable NSDictionary<NSString *, NSString *> *)query;
- (void)sendVoiceState:(NSString *)state subtitle:(nullable NSString *)subtitle;

// A partial transcript while the order is being spoken (D2): the daemon matches its shortcuts
// live. Dropped without an error when the socket is down.
- (void)sendVoicePartial:(NSString *)text requestId:(NSString *)requestId seq:(NSInteger)seq;
// A clock of the shell (D4): the only one it alone sees, the feedback. Dropped the same way.
- (void)sendVoiceClock:(NSString *)clock requestId:(NSString *)requestId;
// The readiness of the shell (D7): the microphone, the recognition, the hotkey and the wake
// word. An older daemon answers 404: it is ignored, never retried in a loop.
- (void)postShellReadiness:(NSDictionary *)readiness;

/// The two things the shell keeps of the state of the daemon: the state of the Slime and the
/// settings, read apart on their own routes, handed to the delegate, then to the completion.
- (void)fetchSnapshot:(void (^ _Nullable)(ThinnySlimeState * _Nullable state,
                                          ThinnySettingsState * _Nullable settings,
                                          NSError * _Nullable error))completion;

/// Asks for the state of the Slime alone, as the snapshot carries it, and hands it to the delegate.
- (void)fetchSlimeState;

// The meta of a voice request (D3): requestId, speechEndedAt, committedAt, startedBy, stt,
// wakeWord. Every field is optional for the daemon, and nil keeps the body as it was.
- (void)sendAssistantMessage:(NSString *)text
                 language:(nullable NSString *)language
                   source:(NSString *)source
                     meta:(nullable NSDictionary *)meta
               completion:(void (^ _Nullable)(NSDictionary * _Nullable response, NSError * _Nullable error))completion;

- (void)resolveApproval:(NSString *)approvalId
               decision:(NSString *)decision
             completion:(void (^ _Nullable)(BOOL ok, NSError * _Nullable error))completion;

- (void)triggerDiscovery:(void (^ _Nullable)(BOOL ok, NSError * _Nullable error))completion;

- (void)updateSettings:(NSDictionary *)patch
            completion:(void (^ _Nullable)(ThinnySettingsState * _Nullable settings, NSError * _Nullable error))completion;

- (void)transcribeCloudAudio:(NSData *)wavData
                    language:(nullable NSString *)language
                        meta:(nullable NSDictionary *)meta
                  completion:(void (^)(NSString * _Nullable transcript, NSError * _Nullable error))completion;

- (void)synthesizeCloudSpeech:(NSString *)text
                     language:(nullable NSString *)language
                   completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion;

// Asks the daemon to speak one sentence with the current voice of Qwen3-TTS. The audio comes
// back in memory (the daemon deletes its file once read). On a refusal, the code the daemon
// answered (engine_missing, model_missing, timeout, engine_busy, worker_failed) rides in the
// error under the key TtsCode.
- (void)synthesizeQwenSpeech:(NSString *)text
                    language:(nullable NSString *)language
                  completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion;

// Fetches the audio of a path of the daemon (a draft of the studio, the kept sample of a
// created voice). The caller validated the path; nothing else may be fetched through it.
- (void)fetchDaemonAudioAtPath:(NSString *)path
                    completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion;

@end

NS_ASSUME_NONNULL_END
