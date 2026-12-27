#import <Cocoa/Cocoa.h>

NS_ASSUME_NONNULL_BEGIN

@class DaemonBridge;
@class MainWindowController;

@protocol MainWindowControllerDelegate <NSObject>
@optional
- (void)mainWindowDidOpen:(MainWindowController *)controller;
- (void)mainWindowDidClose:(MainWindowController *)controller;
- (void)mainWindowDidRequestToggleVoice:(MainWindowController *)controller;
- (void)mainWindow:(MainWindowController *)controller didRequestStartVoiceWithLanguage:(nullable NSString *)language;
- (void)mainWindowDidRequestStopVoice:(MainWindowController *)controller;
- (void)mainWindowDidRequestStopSpeaking:(MainWindowController *)controller;
- (void)mainWindow:(MainWindowController *)controller didRequestSpeakText:(NSString *)text language:(nullable NSString *)language;
- (void)mainWindow:(MainWindowController *)controller didRequestPlayAudioAtPath:(NSString *)path;
- (void)mainWindow:(MainWindowController *)controller didRequestSetLanguage:(NSString *)language;
@end

@interface MainWindowController : NSObject

@property (nonatomic, weak, nullable) id<MainWindowControllerDelegate> delegate;
@property (nonatomic, weak, nullable) DaemonBridge *daemonBridge;
@property (nonatomic, readonly) BOOL isWindowOpen;

- (void)showWindowWithSessionId:(nullable NSString *)sessionId;
/** Opens the console, on the page its query names (`session`, `project` or `report`): the window is created, or the page is loaded again. Nil or empty: the console as it is. */
- (void)showWindowAtQuery:(nullable NSDictionary<NSString *, NSString *> *)query;
- (void)closeWindow;
- (void)notifyWebVoiceState:(NSString *)state transcript:(nullable NSString *)transcript;
- (void)notifyWebVoiceEventType:(NSString *)type text:(nullable NSString *)text error:(nullable NSString *)error;

@end

NS_ASSUME_NONNULL_END
