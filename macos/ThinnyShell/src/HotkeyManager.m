#import "HotkeyManager.h"
#import <Carbon/Carbon.h>

static const OSType kThinnyHotkeySignature = 'THNY';
static const UInt32 kThinnyHotkeyID = 1;

@interface HotkeyManager () {
    EventHotKeyRef _hotKeyRef;
    EventHandlerRef _eventHandlerRef;
}
- (void)handleCarbonHotkey;
@end

static OSStatus ThinnyCarbonHotKeyHandler(EventHandlerCallRef nextHandler, EventRef theEvent, void *userData) {
    if (!userData) {
        return noErr;
    }
    EventHotKeyID hkId;
    OSStatus status = GetEventParameter(theEvent,
                                        kEventParamDirectObject,
                                        typeEventHotKeyID,
                                        NULL,
                                        sizeof(hkId),
                                        NULL,
                                        &hkId);
    if (status == noErr && hkId.signature == kThinnyHotkeySignature && hkId.id == kThinnyHotkeyID) {
        HotkeyManager *manager = (__bridge HotkeyManager *)userData;
        [manager handleCarbonHotkey];
    }
    return noErr;
}

@implementation HotkeyManager

- (void)dealloc {
    [self unregisterHotkey];
}

- (BOOL)registerOptionSpaceHotkey {
    [self unregisterHotkey];

    EventTypeSpec eventSpec;
    eventSpec.eventClass = kEventClassKeyboard;
    eventSpec.eventKind = kEventHotKeyPressed;

    OSStatus installStatus = InstallApplicationEventHandler(&ThinnyCarbonHotKeyHandler,
                                                            1,
                                                            &eventSpec,
                                                            (__bridge void *)self,
                                                            &_eventHandlerRef);
    if (installStatus != noErr) {
        NSLog(@"[ThinnyShell] Failed to install Carbon hotkey handler (status %d)", (int)installStatus);
        return NO;
    }

    EventHotKeyID hotKeyID;
    hotKeyID.signature = kThinnyHotkeySignature;
    hotKeyID.id = kThinnyHotkeyID;

    OSStatus regStatus = RegisterEventHotKey((UInt32)kVK_Space,
                                             (UInt32)optionKey,
                                             hotKeyID,
                                             GetApplicationEventTarget(),
                                             0,
                                             &_hotKeyRef);
    if (regStatus != noErr) {
        NSLog(@"[ThinnyShell] Failed to register Option+Space hotkey (status %d)", (int)regStatus);
        [self unregisterHotkey];
        return NO;
    }
    return YES;
}

- (void)unregisterHotkey {
    if (_hotKeyRef != NULL) {
        UnregisterEventHotKey(_hotKeyRef);
        _hotKeyRef = NULL;
    }
    if (_eventHandlerRef != NULL) {
        RemoveEventHandler(_eventHandlerRef);
        _eventHandlerRef = NULL;
    }
}

- (BOOL)isRegistered {
    return _hotKeyRef != NULL;
}

- (void)handleCarbonHotkey {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self.onHotkeyPressed) {
            self.onHotkeyPressed();
        }
    });
}

@end
