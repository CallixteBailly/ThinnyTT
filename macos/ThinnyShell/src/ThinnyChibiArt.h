#import <Cocoa/Cocoa.h>
#import "ThinnyChibi.h"

NS_ASSUME_NONNULL_BEGIN

// The drawing of the chibis: five drawn in code (ThinnyChibiShape) and the pack of sheets published
// under CC0 (ThinnyChibiPack). SlimeCanvasView decides what is shown and when; this file only draws.

/// The geometry of the Slime in the square of 128 points.
FOUNDATION_EXPORT const CGFloat ThinnyChibiSquare;
/// The centre of the body in that square.
FOUNDATION_EXPORT const CGPoint ThinnyChibiCentre;

/// A colour of the console, as the chibis and what surrounds them are drawn.
FOUNDATION_EXPORT NSColor *ThinnyChibiArtColor(ThinnySlimeTone tone, CGFloat alpha);

@class ThinnyChibiPack;

/// A path carried by an object. ARC does not carry the objects of Core Graphics (a path a function
/// created is released by hand), and it carries this: the path is released with it.
@interface ThinnyChibiPath : NSObject
@property (nonatomic, readonly) CGPathRef ref;
/// Takes a path a function of Core Graphics created, and the duty to release it.
+ (instancetype)taking:(CGPathRef)path;
@end

/// The paths of a chibi drawn in code, for one frame.
@interface ThinnyChibiShape : NSObject
@property (nonatomic, readonly) NSString *chibi;
/// The outline of the body.
@property (nonatomic, readonly) ThinnyChibiPath *body;
/// What stands on the body: the ears, the antenna with its ball. Nil for the Slime and the Ghost.
@property (nonatomic, readonly, nullable) ThinnyChibiPath *crown;
/// What the ring of the microphone echoes: the body and its crown.
@property (nonatomic, readonly) NSArray<ThinnyChibiPath *> *ring;
/// What is drawn behind the body: the tail of the cat, the cups of the robot. Nil elsewhere.
@property (nonatomic, readonly, nullable) ThinnyChibiPath *behind;
/// Lines in ink: the whiskers of the cat, the stem of the antenna of the robot. Nil elsewhere.
@property (nonatomic, readonly, nullable) ThinnyChibiPath *lines;
/// What is painted inside the crown, in the shade tone: the inner ears.
@property (nonatomic, readonly) NSArray<ThinnyChibiPath *> *insets;
/// What is drawn over the body: the feet, the screen of the robot.
@property (nonatomic, readonly) NSArray<ThinnyChibiPath *> *over;
/// The line the body stands on, and its centre.
@property (nonatomic, readonly) CGFloat baseY;
@property (nonatomic, readonly) CGPoint centre;
/// The body is this much wider at this frame (it breathes, it hears).
@property (nonatomic, readonly) CGFloat breathe;
/// -1 to 1: the parts that follow the body lean with it.
@property (nonatomic, readonly) CGFloat sway;

- (instancetype)initWithChibi:(NSString *)chibi centre:(CGPoint)centre breathe:(CGFloat)breathe sway:(CGFloat)sway;
@end

/// The transform that stands a body in its pose: moved, then turned and scaled about the line it
/// stands on.
FOUNDATION_EXPORT CGAffineTransform ThinnyChibiArtTransform(ThinnyChibiShape *shape, ThinnyChibiPose pose);

/// The tail, behind the body: a line of the tone closed by ink.
FOUNDATION_EXPORT void ThinnyChibiArtDrawBack(CGContextRef ctx, ThinnyChibiShape *shape, ThinnySlimeTone tone);
/// The ears, the antenna: the tone closed by ink, with what is painted inside them.
FOUNDATION_EXPORT void ThinnyChibiArtDrawCrown(CGContextRef ctx, ThinnyChibiShape *shape, ThinnySlimeTone tone);
/// The body: its fill, the shade of its weight, one highlight, its outline, then what is drawn over it.
FOUNDATION_EXPORT void ThinnyChibiArtDrawBody(CGContextRef ctx, ThinnyChibiShape *shape, ThinnySlimeTone tone);

/// The face of a mood, or the face a gesture asks for, over the body.
/// `lid` closes the eyes over the blink (0 open, 1 shut); `blink` is how far the blink closes them;
/// `look` turns them left or right beyond the gaze that follows the pointer; `phase` moves the
/// mouth that speaks or thinks.
FOUNDATION_EXPORT void ThinnyChibiArtDrawFace(CGContextRef ctx,
                                              ThinnyChibiShape *shape,
                                              NSString *mood,
                                              ThinnyChibiFace face,
                                              CGFloat lid,
                                              CGFloat blink,
                                              CGFloat look,
                                              CGPoint gaze,
                                              CGFloat phase,
                                              float audioLevel,
                                              BOOL hears);

/// The same drawing stood in a pose, for one frame: what is behind the body, on it, its face,
/// moved, turned and scaled as the pose says. A body seen edge-on hides its face. It is what the
/// view draws between the ring of the microphone and its dots.
FOUNDATION_EXPORT void ThinnyChibiArtDrawStood(CGContextRef ctx,
                                              ThinnyChibiShape *shape,
                                              ThinnyChibiPose pose,
                                              NSString *mood,
                                              ThinnySlimeTone tone,
                                              CGFloat blink,
                                              CGPoint gaze,
                                              CGFloat phase,
                                              float audioLevel,
                                              BOOL hears);

/// A chibi at rest in the square of 128 points, wearing the tone of a mood and its face: what the
/// menus show beside a name. A chibi of the packs shows the first frame of its rest, read from its
/// pack (ThinnyChibiPack packForIdentifier:); without its sheets it is drawn as the Slime.
FOUNDATION_EXPORT void ThinnyChibiArtDrawFigure(CGContextRef ctx, NSString *chibi, NSString *mood, ThinnySlimeTone tone);

/// The same as an image of `points` on each side, sharp on a Retina screen.
FOUNDATION_EXPORT NSImage *ThinnyChibiArtImage(NSString *chibi, NSString *mood, CGFloat points);

/// The same, framed for a small image (a line of a menu): the figure fills the image, its centre at
/// the centre of the image.
FOUNDATION_EXPORT NSImage *ThinnyChibiArtThumbnail(NSString *chibi, NSString *mood, CGFloat points);

/// The menu that chooses the chibi: a line a chibi, with its figure, or its mark when it is the
/// chosen one, and its name in the language of the interface. A line sends `action` to `target`
/// with the identifier of the chibi as its represented object.
FOUNDATION_EXPORT NSMenu *ThinnyChibiChooseMenu(NSString *chosen, id _Nullable target, SEL _Nullable action);

/// The menu that plays the clips of a chibi: a line a clip, in the order of the registry, named in
/// the language of the interface. A line sends `action` to `target` with the clip as its
/// represented object.
FOUNDATION_EXPORT NSMenu *ThinnyChibiClipMenu(NSString *chibi, id _Nullable target, SEL _Nullable action);

#pragma mark - The pack

/// The outline the ring of the microphone echoes around the pack: the slime of the sheets is about
/// as wide and as tall as the one drawn in code, a little lower. The caller releases the path.
FOUNDATION_EXPORT CGPathRef ThinnyChibiArtCreatePackRing(void);

/// What a mark draws, in the square of 128 points counted from its bottom left corner: a bubble of
/// ivory closed by ink with the trailing circles of a thought or the tail of a word, and what it
/// holds, or the letters of sleep on a halo of ivory. `anchor` is the centre of the marks of the
/// chibi (ThinnyChibiMarkAnchor). The context is left as it was.
FOUNDATION_EXPORT void ThinnyChibiArtDrawMark(CGContextRef ctx, ThinnyChibiMark mark, ThinnyChibiMarkFrame frame, CGPoint anchor);

/// The five sheets of a pack, loaded once. A frame is recoloured as it is drawn.
@interface ThinnyChibiPack : NSObject
/// The chibi of the pack: one of the five drawn from images.
@property (nonatomic, readonly) NSString *identifier;
/// The folder of a pack inside the bundle, where its images live with the interface of the console
/// (`ui/chibis/<id>`). Nil outside a bundle, or for a chibi drawn in code.
+ (nullable NSString *)bundledFolderForIdentifier:(NSString *)chibi;
/// The pack of a chibi, read once and shared by all who draw it: the view, the menus. It comes from
/// the bundle, unless a probe registered one (registerPack:). Nil for a chibi drawn in code.
+ (nullable instancetype)packForIdentifier:(NSString *)chibi;
/// Gives the pack of a chibi read from a folder of one's choosing (a probe): packForIdentifier:
/// returns it from then on.
+ (void)registerPack:(ThinnyChibiPack *)pack;
/// Nil when the folder holds no sheet.
- (nullable instancetype)initWithIdentifier:(NSString *)identifier folder:(NSString *)folder;
@property (nonatomic, readonly) NSString *folder;
/// YES while a sheet is drawn under a pose that scales it (a stretch, a turn, a bounce). A pack in
/// pixel art is then drawn without smoothing only where a pixel of its sheet still covers a whole
/// number of pixels of the screen: elsewhere the pixels of the art would come out uneven, so it is
/// smoothed for the moment of the gesture.
@property (nonatomic, assign) BOOL stoodScaled;
/// The frames a sheet holds in the folder; 0 when the sheet is missing or not of the pack's size.
- (NSInteger)frameCountOfSheet:(NSString *)sheet;
/// The bounds of the drawn pixels of a frame, in the pixels of its cell from its top left corner.
/// CGRectNull when the sheet or the frame is missing, or the frame is empty.
- (CGRect)drawnBoundsOfSheet:(NSString *)sheet frame:(NSInteger)index;
/// Draws a frame recoloured in a tone, where the view of 128 points puts it
/// (ThinnyChibiSheetCellRectInView). The context is left as it was.
- (void)drawSheet:(NSString *)sheet frame:(NSInteger)index inContext:(CGContextRef)ctx tone:(ThinnySlimeTone)tone;
/// The same at another scale (ThinnyChibiSheetScaleAt): the foot of the character stays where it is.
- (void)drawSheet:(NSString *)sheet frame:(NSInteger)index scale:(CGFloat)scale inContext:(CGContextRef)ctx tone:(ThinnySlimeTone)tone;
@end

NS_ASSUME_NONNULL_END
