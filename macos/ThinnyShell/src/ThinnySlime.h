#import <Foundation/Foundation.h>
#import "ThinnyModels.h"

NS_ASSUME_NONNULL_BEGIN

// What the Slime shows, decided without drawing: the tone of its body, the sessions around it and
// the badge of its corner. SlimeCanvasView draws what is decided here; tests drive it without a window.

/// A colour of the console worn by the Slime, as 0xRRGGBB.
typedef uint32_t ThinnySlimeTone;

/// What the body wears for a mood.
typedef struct {
    /// The fill of the body.
    ThinnySlimeTone body;
    /// YES when something waits for the owner.
    BOOL alert;
} ThinnySlimeLook;

/// How a session is told around the Slime.
typedef struct {
    /// The colour of its dot: the colour of its state in the console.
    ThinnySlimeTone fill;
    /// YES for an open ring: the session waits for the owner.
    BOOL open;
} ThinnySlimeNodeStyle;

/// The badge of the top right corner.
typedef struct {
    /// What it counts. 0 hides the badge.
    NSInteger count;
    /// YES when the count is that of the approvals that wait: the badge is Signal Yellow.
    BOOL approvals;
} ThinnySlimeBadge;

/// The tones of DESIGN.md, as the Slime wears them.
FOUNDATION_EXPORT ThinnySlimeTone const ThinnySlimeToneInk;
FOUNDATION_EXPORT ThinnySlimeTone const ThinnySlimeToneIvory;
FOUNDATION_EXPORT ThinnySlimeTone const ThinnySlimeToneLine;
FOUNDATION_EXPORT ThinnySlimeTone const ThinnySlimeToneYellow;
FOUNDATION_EXPORT ThinnySlimeTone const ThinnySlimeToneYellowText;
FOUNDATION_EXPORT ThinnySlimeTone const ThinnySlimeToneGreen;
FOUNDATION_EXPORT ThinnySlimeTone const ThinnySlimeToneRed;
FOUNDATION_EXPORT ThinnySlimeTone const ThinnySlimeToneGrey;

/// The sessions drawn around the Slime, at the most.
FOUNDATION_EXPORT const NSInteger ThinnySlimeMaxNodes;
/// The radius of a session dot, of its backing, and of the area that answers a click.
FOUNDATION_EXPORT const CGFloat ThinnySlimeNodeRadius;
FOUNDATION_EXPORT const CGFloat ThinnySlimeNodeBacking;
FOUNDATION_EXPORT const CGFloat ThinnySlimeNodeHitRadius;
/// The width of the ring of the microphone, hairline of ink included.
FOUNDATION_EXPORT const CGFloat ThinnySlimeHearingStroke;

/// The tones of the body for a mood, or for nil: the quiet ones when the mood is unknown.
ThinnySlimeLook ThinnySlimeLookForMood(NSString * _Nullable mood);

/// The dot of a session for its status.
ThinnySlimeNodeStyle ThinnySlimeNodeStyleForStatus(NSString * _Nullable status);

/// The state word of a session, in the language of the interface.
ThinnyTextKey ThinnySlimeNodeWord(NSString * _Nullable status);

/// The sessions shown around the Slime, in the order they take the arc: what waits for the owner,
/// what runs, what failed, then the rest. Beyond ThinnySlimeMaxNodes the least urgent are left out.
NSArray<ThinnySessionItem *> *ThinnySlimeOrbitSessions(ThinnySlimeState *state);

/// Where a session sits among count, in a 128 x 128 view whose origin is the bottom left corner.
/// The arc starts above the left shoulder, goes down the left side, under the body and up the right
/// side, and ends below the badge.
CGPoint ThinnySlimeNodeCenter(NSUInteger index, NSUInteger count);

/// The scale of the ring of the microphone around the centre of the body for a level from 0 to 1:
/// the outline of the body echoed 4 to 7 points further out as the sound is louder.
CGFloat ThinnySlimeHearingSpread(float level);

/// YES when the ring of the microphone, at its loudest, stays inside the dots of count sessions.
BOOL ThinnySlimeHearingClearsNodes(NSUInteger count);

/// What the badge counts: the approvals that wait when there are, else the open sessions.
ThinnySlimeBadge ThinnySlimeBadgeForState(ThinnySlimeState *state);

/// The rectangle of the badge in the same 128 x 128 view.
CGRect ThinnySlimeBadgeRect(ThinnySlimeBadge badge);

/// The figure of the badge, capped at 99.
NSString *ThinnySlimeBadgeLabel(ThinnySlimeBadge badge);

NS_ASSUME_NONNULL_END
