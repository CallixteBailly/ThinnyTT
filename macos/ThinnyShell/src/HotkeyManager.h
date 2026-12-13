#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface HotkeyManager : NSObject

@property (nonatomic, copy, nullable) void (^onHotkeyPressed)(void);

- (BOOL)registerOptionSpaceHotkey;
- (void)unregisterHotkey;

@end

NS_ASSUME_NONNULL_END
