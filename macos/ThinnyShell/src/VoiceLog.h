#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// Appends a line to the voice log of the shell (~/.thinnytt/logs/voice.log): state changes,
// errors and the steps of the wake word, never what the microphone heard. It tells why the
// voice pipeline stopped on a machine nobody can look at.
void ThinnyVoiceLog(NSString *format, ...);

NS_ASSUME_NONNULL_END
