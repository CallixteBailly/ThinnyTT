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
@end

@interface SlimeCanvasView : NSView

@property (nonatomic, weak, nullable) id<SlimeCanvasViewDelegate> delegate;
@property (nonatomic, strong) ThinnySlimeState *slimeState;
@property (nonatomic, copy, nullable) NSString *moodOverride; // e.g. "listening", "thinking", "speaking"
@property (nonatomic, assign) float audioLevel;               // 0.0 .. 1.0

- (void)startAnimating;
- (void)stopAnimating;

@end

NS_ASSUME_NONNULL_END
