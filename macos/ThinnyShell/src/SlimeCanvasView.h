#import <Cocoa/Cocoa.h>
#import "ThinnyModels.h"

NS_ASSUME_NONNULL_BEGIN

@class SlimeCanvasView;

@protocol SlimeCanvasViewDelegate <NSObject>
@optional
- (void)slimeCanvasViewDidSingleClick:(SlimeCanvasView *)view;
- (void)slimeCanvasViewDidDoubleClick:(SlimeCanvasView *)view;
- (void)slimeCanvasView:(SlimeCanvasView *)view didClickSession:(ThinnySessionItem *)session;
- (void)slimeCanvasViewDidFinishDrag:(SlimeCanvasView *)view;
- (NSMenu *)slimeCanvasViewContextMenu:(SlimeCanvasView *)view;
/// The rectangle, on the screen, that already stands over the chibi and that a phrase of its own
/// must not cover: empty when nothing does.
- (NSRect)slimeCanvasViewSpaceTaken:(SlimeCanvasView *)view;
/// Whether the chibi may say a phrase: its quick view open under the hand, it keeps quiet.
- (BOOL)slimeCanvasViewCanSpeak:(SlimeCanvasView *)view;
@end

@interface SlimeCanvasView : NSView

@property (nonatomic, weak, nullable) id<SlimeCanvasViewDelegate> delegate;
@property (nonatomic, strong) ThinnySlimeState *slimeState;
@property (nonatomic, copy, nullable) NSString *moodOverride; // e.g. "listening", "thinking", "speaking"
@property (nonatomic, assign) float audioLevel;               // 0.0 .. 1.0
/// The chibi drawn: the identifier of one of ThinnyChibiAll(); any other is the Slime.
@property (nonatomic, copy) NSString *chibi;
/// The clip playing, nil at rest.
@property (nonatomic, readonly, nullable) NSString *clip;

- (void)startAnimating;
- (void)stopAnimating;
// Plays a clip of the chibi (ThinnyChibiInfoFor(self.chibi).clips). A clip it does not have plays nothing.
- (void)playClip:(NSString *)clip;
// Ends the phrase being said now, if any.
- (void)hush;
// The language of the interface changed: the words of the Slime follow (its label, the tool tips of its dots).
- (void)refreshLocalization;

@end

NS_ASSUME_NONNULL_END
