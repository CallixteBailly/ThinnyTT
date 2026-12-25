#import <Foundation/Foundation.h>
#import "ThinnyModels.h"
#import "ThinnySlime.h"

NS_ASSUME_NONNULL_BEGIN

// The chibis: what there is to choose, the gestures they play and the sheets of the pack published
// under CC0, decided without drawing. SlimeCanvasView draws what is decided here (ThinnyChibiArt
// holds the drawing); tests drive it without a window.
//
// The console reads the same registry from the shared package (AVATARS): a test reads that the two
// agree, so a chibi added here is added there too.

/// A chibi of the desktop and of the window.
@interface ThinnyChibiInfo : NSObject
@property (nonatomic, copy) NSString *identifier;
/// YES when the chibi is drawn from image sheets rather than in code.
@property (nonatomic, assign) BOOL sheets;
/// Its animations, in the order the menu of the desktop lists them.
@property (nonatomic, copy) NSArray<NSString *> *clips;
/// Those it plays on its own, from time to time, while it rests.
@property (nonatomic, copy) NSArray<NSString *> *idleClips;
/// The clip that answers an event: work, done, failed, approval, listening.
@property (nonatomic, copy) NSDictionary<NSString *, NSString *> *eventClips;
@end

/// Every chibi, the Slime first.
FOUNDATION_EXPORT NSArray<ThinnyChibiInfo *> *ThinnyChibiAll(void);
/// The chibi of an identifier; an unknown one is the Slime.
FOUNDATION_EXPORT ThinnyChibiInfo *ThinnyChibiInfoFor(NSString * _Nullable identifier);
/// The identifier the shell keeps: a known one, else the Slime.
FOUNDATION_EXPORT NSString *ThinnyChibiIdentifier(NSString * _Nullable identifier);
/// What happens around the chibi and makes it answer with one of its clips.
typedef NSString *ThinnyChibiEvent NS_TYPED_ENUM;
/// A session started to run.
FOUNDATION_EXPORT ThinnyChibiEvent const ThinnyChibiEventWork;
/// The last running session ended without a new failure.
FOUNDATION_EXPORT ThinnyChibiEvent const ThinnyChibiEventDone;
/// A session failed.
FOUNDATION_EXPORT ThinnyChibiEvent const ThinnyChibiEventFailed;
/// A tool waits for the approval of the owner.
FOUNDATION_EXPORT ThinnyChibiEvent const ThinnyChibiEventApproval;
/// The assistant started to listen.
FOUNDATION_EXPORT ThinnyChibiEvent const ThinnyChibiEventListening;

/// The event that separates two states of the daemon, nil when nothing happened that a chibi
/// answers. A failure outranks an approval, which outranks the end of a work, which outranks its start.
FOUNDATION_EXPORT ThinnyChibiEvent _Nullable ThinnyChibiEventBetween(ThinnySlimeState * _Nullable before, ThinnySlimeState *after);

/// The names of a chibi and of a clip, in the language of the interface.
FOUNDATION_EXPORT NSString *ThinnyChibiName(NSString *identifier);
/// The name of a clip of a chibi in the language of the interface: those of its own pack when its
/// sheets say more than a hop. A clip without a name of its own is named by its identifier.
FOUNDATION_EXPORT NSString *ThinnyChibiClipName(NSString *chibi, NSString *clip);
/// The word of the menu that chooses the chibi, and the one that plays its clips.
FOUNDATION_EXPORT NSString *ThinnyChibiWord(void);
FOUNDATION_EXPORT NSString *ThinnyChibiAnimationWord(void);

#pragma mark - Gestures

/// The face a gesture asks for, over the face of the mood.
typedef NS_ENUM(NSInteger, ThinnyChibiFace) {
    /// The face of the mood.
    ThinnyChibiFaceMood = 0,
    /// Eyes closed in two arcs and a wide smile.
    ThinnyChibiFaceHappy,
    /// Eyes wide open and an O for a mouth.
    ThinnyChibiFaceWide,
    /// Eyes squeezed shut.
    ThinnyChibiFaceSquint,
};

/// How a chibi stands at one moment of a gesture.
typedef struct {
    /// Where the body is moved, in points. Up is positive.
    CGFloat dx;
    CGFloat dy;
    /// The body scaled about the line it stands on: wide and low, or narrow and tall.
    CGFloat sx;
    CGFloat sy;
    /// Degrees, counter-clockwise, about the centre of the body.
    CGFloat rotate;
    /// -1 to 1: the ears, the tail, the antenna and the hem follow the body with a delay.
    CGFloat sway;
    /// 0 for an open eye, 1 for a closed one. Negative leaves the blink alone.
    CGFloat lid;
    /// -1 to 1: the eyes turn left or right, beyond what they do for the pointer.
    CGFloat look;
    ThinnyChibiFace face;
} ThinnyChibiPose;

/// The pose of rest.
FOUNDATION_EXPORT ThinnyChibiPose ThinnyChibiRest(void);

/// The length of a clip, in seconds. 0 for a clip the chibi does not have.
FOUNDATION_EXPORT NSTimeInterval ThinnyChibiClipDuration(NSString *chibi, NSString *clip);

/// The pose of a gesture of the chibis drawn in code, elapsed seconds into it. The first and the
/// last moment are the pose of rest. The pose of rest for any other clip.
FOUNDATION_EXPORT ThinnyChibiPose ThinnyChibiGesturePose(NSString *clip, NSTimeInterval elapsed);

/// A moment of a gesture drawn in code, and the pose held there.
typedef struct {
    /// Seconds since the gesture started.
    NSTimeInterval time;
    ThinnyChibiPose pose;
} ThinnyChibiKey;

/// The keys of a gesture drawn in code, by increasing time: the first and the last are at rest, and
/// a move from one key to the next lasts 200 ms at the most unless the pose is held. Empty for any
/// other clip.
FOUNDATION_EXPORT NSArray<NSValue *> *ThinnyChibiGestureKeys(NSString *clip);

/// YES when the body seen edge-on (a turn) hides its face.
FOUNDATION_EXPORT BOOL ThinnyChibiPoseHidesFace(ThinnyChibiPose pose);

/// YES when a chibi left alone plays a clip of its own in that mood: at rest, at work, in thought.
FOUNDATION_EXPORT BOOL ThinnyChibiFidgetsIn(NSString *mood);
/// The clips a chibi plays on its own in a mood: every clip of its rest at rest; while it works or
/// thinks, those that are no sheet, for a pack keeps walking on the sheet of its mood while its
/// body leans; nothing in any other mood. The same reading as avatarFidgetClips of the page.
FOUNDATION_EXPORT NSArray<NSString *> *ThinnyChibiFidgetClips(NSString *chibi, NSString *mood);
/// YES when a clip of a chibi plays one of the sheets of its pack.
FOUNDATION_EXPORT BOOL ThinnyChibiClipIsSheet(NSString *chibi, NSString *clip);
/// The transform that stands the sheet of a pack in a pose, in the square of 128 points (y up):
/// the body moved, turned about its foot, then scaled about the line its foot stands on. The same
/// reading as avatarSheetStand of the page.
FOUNDATION_EXPORT CGAffineTransform ThinnyChibiSheetStand(ThinnyChibiPose pose);

#pragma mark - Sheets

/// One sheet of the pack: its frames, their rate, the cell they share and the point of the foot.
typedef struct {
    /// The frames of the sheet.
    NSInteger frames;
    /// Frames a second.
    CGFloat fps;
    /// A cell, in pixels.
    CGSize cell;
    /// The frames on a row of the sheet.
    NSInteger perRow;
    /// The whole sheet, in pixels.
    CGSize sheet;
    /// The foot of the character in its cell, in pixels from the top left corner.
    CGPoint pivot;
    /// The scale of this sheet in the view, in points a pixel: the largest at which every frame of
    /// the sheet stands inside the frame of the console, the foot on ThinnyChibiSheetFoot. The sheet
    /// of the attack alone may pass that frame.
    CGFloat scale;
} ThinnyChibiSheetInfo;

/// The part a sheet of a pack plays: its five sheets stand in that order.
typedef NS_ENUM(NSInteger, ThinnyChibiSheetRole) {
    ThinnyChibiSheetRoleRest = 0,
    ThinnyChibiSheetRoleMove,
    ThinnyChibiSheetRoleAct,
    ThinnyChibiSheetRolePain,
    ThinnyChibiSheetRoleEnd,
};

/// Where the foot of the character stands in the view of 128 points.
FOUNDATION_EXPORT const CGPoint ThinnyChibiSheetFoot;

/// The first word of the files of the pack of a chibi (`<file>-<sheet>.png`); empty for a chibi
/// drawn in code.
FOUNDATION_EXPORT NSString *ThinnyChibiPackFile(NSString *chibi);
/// True for a pack drawn in pixel art, to be drawn without smoothing while its pixels are enlarged.
FOUNDATION_EXPORT BOOL ThinnyChibiPackIsCrisp(NSString *chibi);
/// The five sheets of the pack of a chibi, in the order of its parts; empty for a chibi drawn in code.
FOUNDATION_EXPORT NSArray<NSString *> *ThinnyChibiSheets(NSString *chibi);
/// What a sheet of the pack of a chibi holds. The name is one of ThinnyChibiSheets(), else the first.
FOUNDATION_EXPORT ThinnyChibiSheetInfo ThinnyChibiSheetInfoFor(NSString *chibi, NSString *sheet);
/// The name of the sheet that plays a part in the pack of a chibi; empty outside the packs.
FOUNDATION_EXPORT NSString *ThinnyChibiSheetOfRole(NSString *chibi, ThinnyChibiSheetRole role);
/// The sheet a clip of the pack of a chibi plays; nil for any other clip.
FOUNDATION_EXPORT NSString * _Nullable ThinnyChibiSheetForClip(NSString *chibi, NSString *clip);
/// The rectangle of a frame in its sheet, in pixels from the top left corner of the sheet.
FOUNDATION_EXPORT CGRect ThinnyChibiSheetFrameRect(NSString *chibi, NSString *sheet, NSInteger index);
/// Where every frame of a sheet is drawn in the view of 128 points, origin at the bottom left
/// corner: the sheet at its scale, the foot of the character on ThinnyChibiSheetFoot. A frame is
/// drawn there, with the pixels of its rectangle in its sheet.
FOUNDATION_EXPORT CGRect ThinnyChibiSheetCellRectInView(NSString *chibi, NSString *sheet);
/// The same at another scale: the foot stays where it is.
FOUNDATION_EXPORT CGRect ThinnyChibiSheetCellRectInViewAt(NSString *chibi, NSString *sheet, CGFloat scale);

/// The scale of rest of the pack of a chibi: that of the sheet it rests on.
FOUNDATION_EXPORT CGFloat ThinnyChibiRestScale(NSString *chibi);
/// The scale of a sheet `elapsed` seconds after it began while `from` was shown (a clip, or the sheet
/// of a mood that begins): the size shown gives way to the sheet's own over the motion of the
/// console, then holds. The sheets where a character jumps are drawn smaller than the rest, so a
/// chibi never passes from one size to another at once.
FOUNDATION_EXPORT CGFloat ThinnyChibiSheetScaleAt(NSString *chibi, NSString *sheet, NSTimeInterval elapsed, CGFloat from);
/// The frame a sheet shows elapsed seconds into a clip. Held on the last frame when it does not loop.
FOUNDATION_EXPORT NSInteger ThinnyChibiSheetFrame(NSString *chibi, NSString *sheet, NSTimeInterval elapsed, BOOL loop);

#pragma mark - The states

/// What is drawn over a chibi of the packs to say its state. A chibi drawn in code says most of it
/// with its face.
typedef NS_ENUM(NSInteger, ThinnyChibiMark) {
    ThinnyChibiMarkNone = 0,
    /// A bubble with three dots that light one after the other.
    ThinnyChibiMarkThink,
    /// A bubble with three bars that change height.
    ThinnyChibiMarkSpeak,
    /// A bubble with a question that hops.
    ThinnyChibiMarkAsk,
    /// A bubble with an exclamation that blinks.
    ThinnyChibiMarkError,
    /// Three letters of sleep that come one after the other.
    ThinnyChibiMarkSleep,
};

/// What a mood shows in the packs: the sheet that plays, how fast (a share of the rate of the
/// sheet), how long it waits before it plays again when it plays once (0: it holds its last frame),
/// and the mark drawn over it. The sheet of rest and the sheet of a move loop; the three others
/// play once.
typedef struct {
    ThinnyChibiSheetRole role;
    CGFloat rate;
    NSTimeInterval replay;
    ThinnyChibiMark mark;
} ThinnyChibiState;

/// The state of a mood; that of rest for a mood the table does not know.
FOUNDATION_EXPORT ThinnyChibiState ThinnyChibiStateFor(NSString *mood);
/// The mark a chibi wears in a mood: that of its pack, or the letters of sleep alone when it is
/// drawn in code.
FOUNDATION_EXPORT ThinnyChibiMark ThinnyChibiMarkFor(NSString *chibi, NSString *mood);
/// The centre of the marks of a chibi of the packs in the square of 128 points, on the upper right of
/// its head: where the page draws them (it has no badge and no dot), and where the letters of sleep
/// go on the desktop too.
FOUNDATION_EXPORT CGPoint ThinnyChibiMarkAnchor(NSString *chibi);
/// Where a bubble sits on the desktop: above the head, centred on the foot. The corner of the badge
/// and the first dot of the sessions stay free there, whatever runs.
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkAbove;
/// The centre of a mark of a chibi in the view of the desktop: a bubble (a thought, a word, a
/// question, an exclamation) above the head, the letters of sleep at ThinnyChibiMarkAnchor.
FOUNDATION_EXPORT CGPoint ThinnyChibiMarkSeat(NSString *chibi, ThinnyChibiMark mark);

/// The frame of the sheet of a mood that a chibi of the packs shows.
typedef struct {
    /// The part whose sheet plays.
    ThinnyChibiSheetRole role;
    NSInteger frame;
    CGFloat scale;
} ThinnyChibiStateFrame;

/// The frame a chibi of the packs shows `since` the mood began (or since the clip that led to it
/// ended), `now` on the same clock: its sheet from its first frame, looping, playing again after
/// its wait, or holding its last frame. The scale of that sheet is reached from `from`, the size
/// shown just before, over the motion of the console.
FOUNDATION_EXPORT ThinnyChibiStateFrame ThinnyChibiStateFrameAt(NSString *chibi,
                                                              NSString *mood,
                                                              NSTimeInterval since,
                                                              NSTimeInterval now,
                                                              CGFloat from);

/// What a mark shows at a moment, around its centre.
typedef struct {
    /// The three dots of a thought: their ink, 0 to 1.
    CGFloat dots[3];
    /// How many bars there are, and their height in points.
    NSInteger barCount;
    CGFloat bars[3];
    /// How high the sign is lifted: the question hops.
    CGFloat lift;
    /// Whether the bubble and its sign are shown at all: the exclamation blinks.
    BOOL shown;
    /// How many letters there are, and for each its centre, its size and its ink.
    NSInteger letterCount;
    struct {
        CGFloat x;
        CGFloat y;
        CGFloat size;
        CGFloat alpha;
    } letters[3];
} ThinnyChibiMarkFrame;

/// The length of one move of a mark, in seconds.
FOUNDATION_EXPORT const NSTimeInterval ThinnyChibiMarkMove;
/// What a mark draws `seconds` into the mood. Every move lasts ThinnyChibiMarkMove and rests between
/// two. A negative time is the mark at rest, whole, for Reduce Motion.
FOUNDATION_EXPORT ThinnyChibiMarkFrame ThinnyChibiMarkFrameAt(ThinnyChibiMark mark, NSTimeInterval seconds);

/// The geometry of the marks, around the centre of the marks of a chibi, in points counted from
/// that centre, y up. The page holds the same numbers (AVATAR_MARK, in @thinnytt/shared).
FOUNDATION_EXPORT const CGSize ThinnyChibiMarkBubble;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkBubbleStroke;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkTailFrom;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkTailTo;
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkTailTip;
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkTrail[2];
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkTrailRadius[2];
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkTrailStroke;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkDotSpan;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkDotRadius;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkBarSpan;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkBarWidth;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkBarLeast;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkBarMost;
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkAskArc;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkAskRadius;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkAskFrom;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkAskTo;
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkAskStem;
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkAskDot;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkSignRadius;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkSignStroke;
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkErrorStem[2];
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkErrorDot;
FOUNDATION_EXPORT const CGPoint ThinnyChibiMarkSleepSeats[3];
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkSleepSize;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkSleepGrow;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkSleepWidth;
FOUNDATION_EXPORT const CGFloat ThinnyChibiMarkSleepStroke;

#pragma mark - The tone of the pack

/// A table of 256 colours: the one a pixel of the pack wears for its luminance.
typedef struct {
    uint8_t rgb[256][3];
} ThinnyChibiTint;

/// The table that recolours the pack in a tone of the console: black goes to ink, the luminance of
/// the tone to the tone, white to ivory, in straight steps between. The pack keeps its shading and
/// loses its green, so that the second slime wears the tone of its mood as the first one does.
FOUNDATION_EXPORT ThinnyChibiTint ThinnyChibiTintFor(ThinnySlimeTone tone);

NS_ASSUME_NONNULL_END
