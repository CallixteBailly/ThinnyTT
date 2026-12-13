#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Whether a greeting followed by the assistant's name is heard at the end of a transcript:
/// the wake phrase, as the standby recogniser delivers it while it is being said.
BOOL ThinnyWakePhraseHeard(NSString *transcript, NSString *assistantName);

/// The transcript of an order without a leading wake phrase (and whatever came before it).
/// A text that does not start with the phrase is returned unchanged.
NSString *ThinnyStripLeadingWakePhrase(NSString *transcript, NSString *assistantName);

/// The words the standby recogniser is biased with: the name and the wake phrases.
NSArray<NSString *> *ThinnyWakeContextualStrings(NSString *assistantName);

/// "hello <name>": the phrase shown in the interface and used by the self test.
NSString *ThinnyWakePhrase(NSString *assistantName);

NS_ASSUME_NONNULL_END
