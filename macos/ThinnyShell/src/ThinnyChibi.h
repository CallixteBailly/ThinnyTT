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
/// The name of a clip in the language of the interface.
FOUNDATION_EXPORT NSString *ThinnyChibiClipName(NSString *clip);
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
    /// the sheet stands inside the square, the foot on ThinnyChibiSheetFoot.
    CGFloat scale;
} ThinnyChibiSheetInfo;

/// Where the foot of the character stands in the view of 128 points.
FOUNDATION_EXPORT const CGPoint ThinnyChibiSheetFoot;

/// The five sheets of the pack.
FOUNDATION_EXPORT NSArray<NSString *> *ThinnyChibiSheets(void);
/// What a sheet holds. The name is one of ThinnyChibiSheets().
FOUNDATION_EXPORT ThinnyChibiSheetInfo ThinnyChibiSheetInfoFor(NSString *sheet);
/// The sheet a clip of the pack plays; nil for any other clip.
FOUNDATION_EXPORT NSString * _Nullable ThinnyChibiSheetForClip(NSString *clip);
/// The rectangle of a frame in its sheet, in pixels from the top left corner of the sheet.
FOUNDATION_EXPORT CGRect ThinnyChibiSheetFrameRect(NSString *sheet, NSInteger index);
/// Where every frame of a sheet is drawn in the view of 128 points, origin at the bottom left
/// corner: the sheet at its scale, the foot of the character on ThinnyChibiSheetFoot. A frame is
/// drawn there, with the pixels of its rectangle in its sheet.
FOUNDATION_EXPORT CGRect ThinnyChibiSheetCellRectInView(NSString *sheet);
/// The same at another scale: the foot stays where it is.
FOUNDATION_EXPORT CGRect ThinnyChibiSheetCellRectInViewAt(NSString *sheet, CGFloat scale);

/// The scale of rest of the pack: that of its idle sheet.
FOUNDATION_EXPORT CGFloat ThinnyChibiRestScale(void);
/// The scale of a sheet `elapsed` seconds into a clip `duration` long. The sheets where the slime
/// jumps or lunges are drawn smaller than the rest: theirs is reached from the scale of rest over
/// the motion of the console at the start of the clip, and left the same way at its end, so that
/// the chibi does not pop from one size to the other.
FOUNDATION_EXPORT CGFloat ThinnyChibiSheetScaleAt(NSString *sheet, NSTimeInterval elapsed, NSTimeInterval duration);
/// The frame a sheet shows elapsed seconds into a clip. Held on the last frame when it does not loop.
FOUNDATION_EXPORT NSInteger ThinnyChibiSheetFrame(NSString *sheet, NSTimeInterval elapsed, BOOL loop);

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
