#import <Cocoa/Cocoa.h>
#import "ThinnyModels.h"

NS_ASSUME_NONNULL_BEGIN

@class SlimePanelController;

@protocol SlimePanelControllerDelegate <NSObject>
@optional
- (void)slimePanelDidRequestToggleVoice:(SlimePanelController *)controller;
- (void)slimePanel:(SlimePanelController *)controller didSubmitAssistantPrompt:(NSString *)prompt;
- (void)slimePanel:(SlimePanelController *)controller didRequestOpenDashboardWithSessionId:(nullable NSString *)sessionId;
- (void)slimePanel:(SlimePanelController *)controller didRequestResolveApproval:(NSString *)approvalId decision:(NSString *)decision;
- (void)slimePanelDidRequestToggleLanguage:(SlimePanelController *)controller;
- (void)slimePanelDidRequestSyncSessions:(SlimePanelController *)controller;
- (void)slimePanelDidRequestHideSlime:(SlimePanelController *)controller;
/// The owner chose the chibi that floats on the desktop: the identifier of one of ThinnyChibiAll().
- (void)slimePanel:(SlimePanelController *)controller didRequestAvatar:(NSString *)avatar;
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
- (void)updateAssistantDisplayText:(NSString *)text isLiveTranscript:(BOOL)isLive;
/// Plays a clip of the chibi shown. A clip it does not have plays nothing.
- (void)playClip:(NSString *)clip;
/// Re-applies every translatable label after the interface language changed (FR / EN).
- (void)refreshLocalizedStrings;

@end

NS_ASSUME_NONNULL_END
