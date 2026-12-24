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
- (void)daemonBridge:(DaemonBridge *)bridge didReceiveJarvisSpeech:(ThinnyJarvisSpeech *)speech;
- (void)daemonBridge:(DaemonBridge *)bridge didReceiveJarvisMessage:(ThinnyJarvisSpeech *)message;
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
- (void)sendVoiceState:(NSString *)state subtitle:(nullable NSString *)subtitle;

- (void)fetchSnapshot:(void (^ _Nullable)(ThinnySlimeState * _Nullable state,
                                          ThinnySettingsState * _Nullable settings,
                                          NSError * _Nullable error))completion;

/// Asks for the state of the Slime alone, as the snapshot carries it, and hands it to the delegate.
- (void)fetchSlimeState;

- (void)sendJarvisMessage:(NSString *)text
                 language:(nullable NSString *)language
                   source:(NSString *)source
               completion:(void (^ _Nullable)(NSDictionary * _Nullable response, NSError * _Nullable error))completion;

- (void)resolveApproval:(NSString *)approvalId
               decision:(NSString *)decision
             completion:(void (^ _Nullable)(BOOL ok, NSError * _Nullable error))completion;

- (void)triggerDiscovery:(void (^ _Nullable)(BOOL ok, NSError * _Nullable error))completion;

- (void)updateSettings:(NSDictionary *)patch
            completion:(void (^ _Nullable)(ThinnySettingsState * _Nullable settings, NSError * _Nullable error))completion;

- (void)transcribeCloudAudio:(NSData *)wavData
                    language:(nullable NSString *)language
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
