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

- (void)sendJarvisMessage:(NSString *)text
                 language:(nullable NSString *)language
                   source:(NSString *)source
               completion:(void (^ _Nullable)(NSDictionary * _Nullable response, NSError * _Nullable error))completion;

- (void)resolveApproval:(NSString *)approvalId
               decision:(NSString *)decision
             completion:(void (^ _Nullable)(BOOL ok, NSError * _Nullable error))completion;

- (void)closeSession:(NSString *)sessionId
          completion:(void (^ _Nullable)(BOOL ok, NSError * _Nullable error))completion;

- (void)archiveSession:(NSString *)sessionId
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

@end

NS_ASSUME_NONNULL_END
