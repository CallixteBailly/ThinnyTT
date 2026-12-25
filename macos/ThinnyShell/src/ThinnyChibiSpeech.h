#import <Cocoa/Cocoa.h>
#import "ThinnyChibi.h"

NS_ASSUME_NONNULL_BEGIN

// What a chibi says, and the bubble it says it in. The words are decided here, without drawing.
// The page holds the same lists (AVATAR_PHRASES, in @thinnytt/shared) and the same clock, and a
// test reads that the two agree, phrase by phrase.

/// What a phrase speaks of: a mood, or the end of a work (the other events speak as the mood they
/// bring).
typedef NSString *ThinnyChibiOccasion NS_TYPED_ENUM;
FOUNDATION_EXPORT ThinnyChibiOccasion const ThinnyChibiOccasionIdle;
FOUNDATION_EXPORT ThinnyChibiOccasion const ThinnyChibiOccasionWorking;
FOUNDATION_EXPORT ThinnyChibiOccasion const ThinnyChibiOccasionThinking;
FOUNDATION_EXPORT ThinnyChibiOccasion const ThinnyChibiOccasionNeedsApproval;
FOUNDATION_EXPORT ThinnyChibiOccasion const ThinnyChibiOccasionError;
FOUNDATION_EXPORT ThinnyChibiOccasion const ThinnyChibiOccasionStandby;
FOUNDATION_EXPORT ThinnyChibiOccasion const ThinnyChibiOccasionListening;
FOUNDATION_EXPORT ThinnyChibiOccasion const ThinnyChibiOccasionDone;

/// Every occasion, in the order of AVATAR_PHRASES of the shared package.
FOUNDATION_EXPORT NSArray<ThinnyChibiOccasion> *ThinnyChibiOccasions(void);
/// The phrases of an occasion in a language ("fr" or "en"); empty for an unknown occasion or language.
FOUNDATION_EXPORT NSArray<NSString *> *ThinnyChibiPhrases(ThinnyChibiOccasion occasion, NSString *language);
/// The phrase at an index of an occasion, in the language of the interface; the first one beyond
/// the end.
FOUNDATION_EXPORT NSString *ThinnyChibiPhraseAt(ThinnyChibiOccasion occasion, NSInteger index);
/// A phrase of the occasion in the language of the interface, another one than the last said when
/// there are several.
FOUNDATION_EXPORT NSString *ThinnyChibiPhrase(ThinnyChibiOccasion occasion, NSString * _Nullable last);
/// The occasion a mood speaks of on its own; nil when the mood keeps quiet, the assistant being the
/// one speaking.
FOUNDATION_EXPORT ThinnyChibiOccasion _Nullable ThinnyChibiOccasionOfMood(NSString *mood);
/// The occasion an event speaks of: a work that starts speaks as a work, a failure as an error, a
/// decision asked as the wait for it.
FOUNDATION_EXPORT ThinnyChibiOccasion ThinnyChibiOccasionOfEvent(ThinnyChibiEvent event);
/// How long a phrase is said, in seconds: long enough to be read at a glance, never more than five.
FOUNDATION_EXPORT const NSTimeInterval ThinnyChibiSayLeast;
FOUNDATION_EXPORT const NSTimeInterval ThinnyChibiSayMost;
FOUNDATION_EXPORT NSTimeInterval ThinnyChibiSaySeconds(NSString *phrase);

/// Left alone, a chibi says a phrase every ThinnyChibiSaySoonest to ThinnyChibiSaySoonest +
/// ThinnyChibiSaySpread seconds.
FOUNDATION_EXPORT const NSTimeInterval ThinnyChibiSaySoonest;
FOUNDATION_EXPORT const NSTimeInterval ThinnyChibiSaySpread;
/// In standby the chibi speaks on every that many calls of its clock.
FOUNDATION_EXPORT const NSInteger ThinnyChibiSaySleepEvery;
/// Two phrases that answer an event are never nearer than this, in seconds: many sessions must not
/// make a chatterbox.
FOUNDATION_EXPORT const NSTimeInterval ThinnyChibiSayEventLeast;

/// The bubble a phrase is said in: a panel without border that stands over the chibi, ivory closed
/// by ink as the marks of its states are, and lets every click through to what is under it.
@interface ThinnyChibiSpeechPanel : NSPanel
/// The phrase being said; empty when none is.
@property (nonatomic, readonly) NSString *phrase;
/// The size of the bubble for a phrase, in points: its text wrapped at 150 points, the padding and the tail.
+ (CGSize)sizeForPhrase:(NSString *)phrase;
/// Writes the bubble of a phrase as a PNG of twice its size (the pixels of a Retina screen): for eyes and for tests.
+ (BOOL)writePhrase:(NSString *)phrase tailDown:(BOOL)tailDown toURL:(NSURL *)url;
/// Says a phrase. The bubble takes its place over the figure, above what already stands there
/// (`taken`, empty when nothing does), or under the figure where the screen has no room above; it
/// leaves by itself once the phrase is said. Under Reduce Motion it comes and goes at once.
- (void)say:(NSString *)phrase reduced:(BOOL)reduced above:(NSRect)figure taken:(NSRect)taken;
/// Ends the phrase now.
- (void)hush;
@end

NS_ASSUME_NONNULL_END
