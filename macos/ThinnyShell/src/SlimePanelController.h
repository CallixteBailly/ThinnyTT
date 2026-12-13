#import <Cocoa/Cocoa.h>
#import "ThinnyModels.h"

NS_ASSUME_NONNULL_BEGIN

@class SlimePanelController;

@protocol SlimePanelControllerDelegate <NSObject>
@optional
- (void)slimePanelDidRequestToggleVoice:(SlimePanelController *)controller;
- (void)slimePanel:(SlimePanelController *)controller didSubmitJarvisPrompt:(NSString *)prompt;
- (void)slimePanel:(SlimePanelController *)controller didRequestOpenDashboardWithSessionId:(nullable NSString *)sessionId;
- (void)slimePanel:(SlimePanelController *)controller didRequestCloseSession:(NSString *)sessionId;
- (void)slimePanel:(SlimePanelController *)controller didRequestArchiveSession:(NSString *)sessionId;
- (void)slimePanel:(SlimePanelController *)controller didRequestResolveApproval:(NSString *)approvalId decision:(NSString *)decision;
- (void)slimePanelDidRequestToggleLanguage:(SlimePanelController *)controller;
- (void)slimePanelDidRequestSyncSessions:(SlimePanelController *)controller;
- (void)slimePanelDidRequestHideSlime:(SlimePanelController *)controller;
@end

@interface SlimePanelController : NSObject

@property (nonatomic, weak, nullable) id<SlimePanelControllerDelegate> delegate;
@property (nonatomic, readonly) BOOL isSlimeVisible;
@property (nonatomic, readonly) BOOL isDrawerOpen;

- (void)showSlime;
- (void)hideSlime;
- (void)toggleSlimeVisibility;
- (void)openDrawer;
- (void)closeDrawer;
- (void)toggleDrawer;

- (void)updateSlimeState:(ThinnySlimeState *)state;
- (void)updateSettings:(ThinnySettingsState *)settings;
- (void)updateVoiceState:(NSString *)voiceState; // "idle", "listening", "thinking", "speaking"
- (void)updateAudioLevel:(float)level;
- (void)updateJarvisDisplayText:(NSString *)text isLiveTranscript:(BOOL)isLive;
/// Re-applies every translatable label after the interface language changed (FR / EN).
- (void)refreshLocalizedStrings;

@end

NS_ASSUME_NONNULL_END
