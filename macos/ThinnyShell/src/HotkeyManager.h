#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface HotkeyManager : NSObject

@property (nonatomic, copy, nullable) void (^onHotkeyPressed)(void);

- (BOOL)registerOptionSpaceHotkey;
- (void)unregisterHotkey;
// YES while the Option+Space hotkey is registered: what the readiness of the shell reports (D7).
- (BOOL)isRegistered;

@end

NS_ASSUME_NONNULL_END
