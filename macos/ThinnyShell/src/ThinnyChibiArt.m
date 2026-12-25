#import "ThinnyChibiArt.h"
#include <math.h>

const CGFloat ThinnyChibiSquare = 128.0;
const CGPoint ThinnyChibiCentre = {64.0, 64.0};

#pragma mark - Colours, fills, lines

NSColor *ThinnyChibiArtColor(ThinnySlimeTone tone, CGFloat alpha) {
    return [NSColor colorWithSRGBRed:((tone >> 16) & 0xFF) / 255.0
                                green:((tone >> 8) & 0xFF) / 255.0
                                 blue:(tone & 0xFF) / 255.0
                                alpha:alpha];
}

static void ArtComponents(ThinnySlimeTone tone, CGFloat alpha, CGFloat components[4]) {
    components[0] = ((tone >> 16) & 0xFF) / 255.0;
    components[1] = ((tone >> 8) & 0xFF) / 255.0;
    components[2] = (tone & 0xFF) / 255.0;
    components[3] = alpha;
}

// The lower part of a body rests in a deeper tone of its colour.
static ThinnySlimeTone ArtShade(ThinnySlimeTone tone) {
    uint32_t shade = 0;
    for (NSInteger shift = 0; shift <= 16; shift += 8) {
        uint32_t channel = (uint32_t)lround((CGFloat)((tone >> shift) & 0xFF) * 0.86);
        shade |= MIN(channel, 255u) << shift;
    }
    return shade;
}

static NSColor *ArtInk(void) {
    return ThinnyChibiArtColor(ThinnySlimeToneInk, 1.0);
}

static NSColor *ArtIvory(void) {
    return ThinnyChibiArtColor(ThinnySlimeToneIvory, 1.0);
}

static void ArtFill(CGContextRef ctx, CGPathRef path, NSColor *color) {
    CGContextAddPath(ctx, path);
    CGContextSetFillColorWithColor(ctx, color.CGColor);
    CGContextFillPath(ctx);
}

// A fill closed by the outline of the Slime.
static void ArtFillOutlined(CGContextRef ctx, CGPathRef path, NSColor *color, CGFloat lineWidth) {
    ArtFill(ctx, path, color);
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, path);
    CGContextSetStrokeColorWithColor(ctx, ArtInk().CGColor);
    CGContextSetLineWidth(ctx, lineWidth);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
}

// A line of a colour closed by ink, as a tail: the ink first, wider, then the colour over it.
static void ArtStrokeLined(CGContextRef ctx, CGPathRef path, NSColor *color, CGFloat lineWidth) {
    CGContextSaveGState(ctx);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextAddPath(ctx, path);
    CGContextSetStrokeColorWithColor(ctx, ArtInk().CGColor);
    CGContextSetLineWidth(ctx, lineWidth + 4.0);
    CGContextStrokePath(ctx);
    CGContextAddPath(ctx, path);
    CGContextSetStrokeColorWithColor(ctx, color.CGColor);
    CGContextSetLineWidth(ctx, lineWidth);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
}

static void ArtStrokeInk(CGContextRef ctx, CGPathRef path, CGFloat lineWidth) {
    CGContextSaveGState(ctx);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
    CGContextAddPath(ctx, path);
    CGContextSetStrokeColorWithColor(ctx, ArtInk().CGColor);
    CGContextSetLineWidth(ctx, lineWidth);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
}

static CGPoint ArtLerp(CGPoint from, CGPoint to, CGFloat t) {
    return CGPointMake(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
}

// A turn about a point, as a transform.
// Quartz applies first the transform written last: here the point is moved away from its pivot,
// turned, then brought back, which turns it about the pivot.
static CGAffineTransform ArtTurnAbout(CGPoint pivot, CGFloat degrees) {
    CGAffineTransform turn = CGAffineTransformMakeTranslation(pivot.x, pivot.y);
    turn = CGAffineTransformRotate(turn, degrees * (CGFloat)(M_PI / 180.0));
    return CGAffineTransformTranslate(turn, -pivot.x, -pivot.y);
}

#pragma mark - The paths of the bodies

// The drop: the body of the Slime, and of the cat and the bunny in other proportions. It rests on a
// slightly hollow foot; `top` is how far its crown rises over the centre.
static CGPathRef ArtCreateDrop(CGPoint centre, CGFloat rx, CGFloat ry, CGFloat top) {
    CGFloat baseY = centre.y - ry + 2.0;
    CGFloat topY = centre.y + top;
    CGFloat cx = centre.x;
    CGMutablePathRef path = CGPathCreateMutable();
    CGPathMoveToPoint(path, NULL, cx - rx * 0.72, baseY);
    CGPathAddCurveToPoint(path, NULL,
                          cx - rx * 1.06, baseY + ry * 0.22,
                          cx - rx * 0.96, topY - ry * 0.12,
                          cx, topY);
    CGPathAddCurveToPoint(path, NULL,
                          cx + rx * 0.96, topY - ry * 0.12,
                          cx + rx * 1.06, baseY + ry * 0.22,
                          cx + rx * 0.72, baseY);
    CGPathAddCurveToPoint(path, NULL,
                          cx + rx * 0.34, baseY - 5.5,
                          cx - rx * 0.34, baseY - 5.5,
                          cx - rx * 0.72, baseY);
    CGPathCloseSubpath(path);
    return path;
}

// An ear with a rounded tip, from its outer corner on the head to its inner one.
static void ArtAddEar(CGMutablePathRef path, CGPoint outer, CGPoint tip, CGPoint inner) {
    CGPoint a = ArtLerp(outer, tip, 0.8);
    CGPoint b = ArtLerp(inner, tip, 0.8);
    CGPathMoveToPoint(path, NULL, outer.x, outer.y);
    CGPathAddLineToPoint(path, NULL, a.x, a.y);
    CGPathAddQuadCurveToPoint(path, NULL, tip.x, tip.y, b.x, b.y);
    CGPathAddLineToPoint(path, NULL, inner.x, inner.y);
    CGPathCloseSubpath(path);
}

// The points of the ears of a cat, turned by their sway about the root of each ear: index 0 is the
// left ear, index 1 the right one; the outer corner, the tip and the inner corner of each.
static void ArtCatEarPoints(CGPoint centre, CGFloat sway, CGPoint ears[2][3]) {
    const CGFloat sides[2] = {-1.0, 1.0};
    for (NSInteger index = 0; index < 2; index += 1) {
        CGFloat side = sides[index];
        CGPoint outer = CGPointMake(centre.x + side * 15.0, centre.y + 26.5);
        CGPoint tip = CGPointMake(centre.x + side * 9.0, centre.y + 44.0);
        CGPoint inner = CGPointMake(centre.x + side * 4.0, centre.y + 29.8);
        CGPoint root = CGPointMake((outer.x + inner.x) / 2.0, (outer.y + inner.y) / 2.0);
        CGAffineTransform lean = ArtTurnAbout(root, side * sway * 9.0);
        ears[index][0] = CGPointApplyAffineTransform(outer, lean);
        ears[index][1] = CGPointApplyAffineTransform(tip, lean);
        ears[index][2] = CGPointApplyAffineTransform(inner, lean);
    }
}

static CGPathRef ArtCreateCatEars(CGPoint centre, CGFloat sway) {
    CGPoint ears[2][3];
    ArtCatEarPoints(centre, sway, ears);
    CGMutablePathRef path = CGPathCreateMutable();
    for (NSInteger index = 0; index < 2; index += 1) {
        ArtAddEar(path, ears[index][0], ears[index][1], ears[index][2]);
    }
    return path;
}

// What is painted inside the ears of a cat: the same ear, smaller, towards its root.
static CGPathRef ArtCreateCatInnerEars(CGPoint centre, CGFloat sway) {
    CGPoint ears[2][3];
    ArtCatEarPoints(centre, sway, ears);
    CGMutablePathRef path = CGPathCreateMutable();
    for (NSInteger index = 0; index < 2; index += 1) {
        CGPoint heart = CGPointMake((ears[index][0].x + ears[index][1].x + ears[index][2].x) / 3.0,
                                    (ears[index][0].y + ears[index][1].y + ears[index][2].y) / 3.0 - 1.5);
        ArtAddEar(path,
                  ArtLerp(heart, ears[index][0], 0.5),
                  ArtLerp(heart, ears[index][1], 0.42),
                  ArtLerp(heart, ears[index][2], 0.5));
    }
    return path;
}

// A long ear of a bunny: a capsule turned about its root (outwards, and with the sway), then set
// on the head, deep enough for its root to stay under the outline of the head.
static CGAffineTransform ArtBunnyEarTransform(CGPoint centre, NSInteger index, CGFloat sway) {
    CGFloat side = index == 0 ? -1.0 : 1.0;
    CGAffineTransform turn = CGAffineTransformMakeTranslation(centre.x + side * 6.5, centre.y + 16.0);
    return CGAffineTransformRotate(turn, side * (-8.0 + sway * 14.0) * (CGFloat)(M_PI / 180.0));
}

static CGPathRef ArtCreateBunnyEars(CGPoint centre, CGFloat sway, CGRect capsule) {
    CGMutablePathRef path = CGPathCreateMutable();
    for (NSInteger index = 0; index < 2; index += 1) {
        CGAffineTransform turn = ArtBunnyEarTransform(centre, index, sway);
        CGPathRef ear = CGPathCreateWithRoundedRect(capsule, capsule.size.width / 2.0, capsule.size.width / 2.0, &turn);
        CGPathAddPath(path, NULL, ear);
        CGPathRelease(ear);
    }
    return path;
}

// The robot: a rounded case that stands on its base, with its cups at the sides.
static CGRect ArtRobotCase(CGPoint centre, CGFloat breathe) {
    CGFloat width = 56.0 + breathe * 0.8;
    CGFloat height = 56.0 - breathe * 0.4;
    return CGRectMake(centre.x - width / 2.0, centre.y - 28.0, width, height);
}

static CGPathRef ArtCreateRobotCups(CGPoint centre, CGFloat breathe) {
    CGRect body = ArtRobotCase(centre, breathe);
    CGMutablePathRef path = CGPathCreateMutable();
    CGPathRef left = CGPathCreateWithRoundedRect(CGRectMake(CGRectGetMinX(body) - 7.0, centre.y - 10.0, 9.0, 20.0), 3.5, 3.5, NULL);
    CGPathRef right = CGPathCreateWithRoundedRect(CGRectMake(CGRectGetMaxX(body) - 2.0, centre.y - 10.0, 9.0, 20.0), 3.5, 3.5, NULL);
    CGPathAddPath(path, NULL, left);
    CGPathAddPath(path, NULL, right);
    CGPathRelease(left);
    CGPathRelease(right);
    return path;
}

// The ghost: a dome that falls straight to a hem of four waves, whose depth turns with the sway.
static CGPathRef ArtCreateGhost(CGPoint centre, CGFloat breathe, CGFloat sway) {
    CGFloat rx = 32.0 + breathe * 0.45;
    CGFloat shoulder = centre.y + 1.0;
    CGFloat top = centre.y + 31.0 - breathe * 0.25;
    CGFloat hemY = centre.y - 25.0;
    CGFloat k = 0.5523;
    CGFloat cx = centre.x;
    CGMutablePathRef path = CGPathCreateMutable();
    CGPathMoveToPoint(path, NULL, cx - rx, hemY);
    CGPathAddLineToPoint(path, NULL, cx - rx, shoulder);
    CGPathAddCurveToPoint(path, NULL, cx - rx, shoulder + (top - shoulder) * k, cx - rx * k, top, cx, top);
    CGPathAddCurveToPoint(path, NULL, cx + rx * k, top, cx + rx, shoulder + (top - shoulder) * k, cx + rx, shoulder);
    CGPathAddLineToPoint(path, NULL, cx + rx, hemY);
    CGFloat step = rx / 2.0;
    for (NSInteger index = 0; index < 4; index += 1) {
        CGFloat from = cx + rx - step * index;
        CGFloat depth = 5.0 + sway * 2.5 * ((index % 2 == 0) ? 1.0 : -1.0);
        CGPathAddQuadCurveToPoint(path, NULL, from - step / 2.0, hemY - depth, from - step, hemY);
    }
    CGPathCloseSubpath(path);
    return path;
}

#pragma mark - ThinnyChibiPath, ThinnyChibiShape

@implementation ThinnyChibiPath

+ (instancetype)taking:(CGPathRef)path {
    ThinnyChibiPath *held = [[ThinnyChibiPath alloc] init];
    held->_ref = path;
    return held;
}

- (void)dealloc {
    if (_ref) {
        CGPathRelease(_ref);
    }
}

@end

@implementation ThinnyChibiShape

- (instancetype)initWithChibi:(NSString *)chibi centre:(CGPoint)centre breathe:(CGFloat)breathe sway:(CGFloat)sway {
    self = [super init];
    if (!self) {
        return self;
    }
    _chibi = [ThinnyChibiIdentifier(chibi) copy];
    _centre = centre;
    _breathe = breathe;
    _sway = sway;
    _insets = @[];
    _over = @[];
    CGFloat b = breathe;

    if ([_chibi isEqualToString:@"cat"]) {
        CGFloat rx = 33.0 + b * 0.45;
        CGFloat ry = 30.0 - b * 0.25;
        _body = [ThinnyChibiPath taking:ArtCreateDrop(centre, rx, ry, ry + 1.0)];
        _baseY = centre.y - ry + 2.0;
        _crown = [ThinnyChibiPath taking:ArtCreateCatEars(centre, sway)];
        _insets = @[[ThinnyChibiPath taking:ArtCreateCatInnerEars(centre, sway)]];
        // The tail starts under the body, so that its root stays hidden.
        CGMutablePathRef tail = CGPathCreateMutable();
        CGPathMoveToPoint(tail, NULL, centre.x + 16.0, _baseY + 6.0);
        CGPathAddQuadCurveToPoint(tail, NULL,
                                  centre.x + 44.0 + sway * 3.0, _baseY - 2.0,
                                  centre.x + 40.0 + sway * 4.0, _baseY + 15.0 + sway * 7.0);
        _behind = [ThinnyChibiPath taking:tail];
        CGMutablePathRef whiskers = CGPathCreateMutable();
        for (NSInteger side = 0; side < 2; side += 1) {
            CGFloat sign = side == 0 ? -1.0 : 1.0;
            CGPathMoveToPoint(whiskers, NULL, centre.x + sign * 24.0, centre.y - 4.0);
            CGPathAddLineToPoint(whiskers, NULL, centre.x + sign * 38.0, centre.y - 7.0);
            CGPathMoveToPoint(whiskers, NULL, centre.x + sign * 24.0, centre.y - 1.0);
            CGPathAddLineToPoint(whiskers, NULL, centre.x + sign * 38.0, centre.y + 1.0);
        }
        _lines = [ThinnyChibiPath taking:whiskers];
        _over = @[
            [ThinnyChibiPath taking:CGPathCreateWithEllipseInRect(CGRectMake(centre.x - 14.0 - 7.5, _baseY - 3.5, 15.0, 7.0), NULL)],
            [ThinnyChibiPath taking:CGPathCreateWithEllipseInRect(CGRectMake(centre.x + 14.0 - 7.5, _baseY - 3.5, 15.0, 7.0), NULL)],
        ];
    } else if ([_chibi isEqualToString:@"bunny"]) {
        CGPoint body = CGPointMake(centre.x, centre.y - 2.0);
        CGFloat rx = 30.0 + b * 0.4;
        CGFloat ry = 27.0 - b * 0.25;
        _body = [ThinnyChibiPath taking:ArtCreateDrop(body, rx, ry, ry + 2.0)];
        _baseY = body.y - ry + 2.0;
        _crown = [ThinnyChibiPath taking:ArtCreateBunnyEars(centre, sway, CGRectMake(-4.5, 0.0, 9.0, 30.0))];
        _insets = @[[ThinnyChibiPath taking:ArtCreateBunnyEars(centre, sway, CGRectMake(-2.0, 5.0, 4.0, 21.0))]];
        _over = @[
            [ThinnyChibiPath taking:CGPathCreateWithEllipseInRect(CGRectMake(centre.x - 13.0 - 7.0, _baseY - 3.5, 14.0, 7.0), NULL)],
            [ThinnyChibiPath taking:CGPathCreateWithEllipseInRect(CGRectMake(centre.x + 13.0 - 7.0, _baseY - 3.5, 14.0, 7.0), NULL)],
        ];
    } else if ([_chibi isEqualToString:@"robot"]) {
        CGRect body = ArtRobotCase(centre, b);
        _body = [ThinnyChibiPath taking:CGPathCreateWithRoundedRect(body, 15.0, 15.0, NULL)];
        _baseY = centre.y - 28.0;
        _behind = [ThinnyChibiPath taking:ArtCreateRobotCups(centre, b)];
        // The antenna leans with the sway; its ball is the crown the ring echoes.
        CGFloat ballX = centre.x + sway * 4.0;
        CGFloat ballY = CGRectGetMaxY(body) + 12.0;
        _crown = [ThinnyChibiPath taking:CGPathCreateWithEllipseInRect(CGRectMake(ballX - 4.0, ballY - 4.0, 8.0, 8.0), NULL)];
        CGMutablePathRef antenna = CGPathCreateMutable();
        CGPathMoveToPoint(antenna, NULL, centre.x, CGRectGetMaxY(body) - 2.0);
        CGPathAddLineToPoint(antenna, NULL, ballX, ballY);
        _lines = [ThinnyChibiPath taking:antenna];
        _over = @[[ThinnyChibiPath taking:CGPathCreateWithRoundedRect(CGRectMake(centre.x - 21.0, centre.y - 14.0, 42.0, 30.0), 8.0, 8.0, NULL)]];
    } else if ([_chibi isEqualToString:@"ghost"]) {
        _body = [ThinnyChibiPath taking:ArtCreateGhost(centre, b, sway)];
        _baseY = centre.y - 27.5;
    } else {
        CGFloat rx = 35.0 + b * 0.45;
        CGFloat ry = 30.0 - b * 0.25;
        _body = [ThinnyChibiPath taking:ArtCreateDrop(centre, rx, ry, ry + 3.0)];
        _baseY = centre.y - ry + 2.0;
    }
    NSMutableArray<ThinnyChibiPath *> *ring = [NSMutableArray arrayWithObject:_body];
    if (_crown) {
        [ring addObject:_crown];
    }
    _ring = [ring copy];
    return self;
}

@end

CGAffineTransform ThinnyChibiArtTransform(ThinnyChibiShape *shape, ThinnyChibiPose pose) {
    CGAffineTransform stand = CGAffineTransformMakeTranslation(shape.centre.x + pose.dx, shape.baseY + pose.dy);
    stand = CGAffineTransformRotate(stand, pose.rotate * (CGFloat)(M_PI / 180.0));
    stand = CGAffineTransformScale(stand, MAX(0.02, pose.sx), pose.sy);
    return CGAffineTransformTranslate(stand, -shape.centre.x, -shape.baseY);
}

#pragma mark - Drawing a chibi drawn in code

void ThinnyChibiArtDrawBack(CGContextRef ctx, ThinnyChibiShape *shape, ThinnySlimeTone tone) {
    CGPathRef behind = shape.behind.ref;
    if (!behind) {
        return;
    }
    if ([shape.chibi isEqualToString:@"cat"]) {
        ArtStrokeLined(ctx, behind, ThinnyChibiArtColor(tone, 1.0), 4.5);
    } else {
        ArtFillOutlined(ctx, behind, ThinnyChibiArtColor(ArtShade(tone), 1.0), 2.0);
    }
}

void ThinnyChibiArtDrawCrown(CGContextRef ctx, ThinnyChibiShape *shape, ThinnySlimeTone tone) {
    CGPathRef crown = shape.crown.ref;
    if (!crown) {
        return;
    }
    if ([shape.chibi isEqualToString:@"robot"]) {
        ArtStrokeInk(ctx, shape.lines.ref, 2.5);
        ArtFillOutlined(ctx, crown, ThinnyChibiArtColor(tone, 1.0), 2.0);
        return;
    }
    // The ears wear the tone, and the line of the head they stand on at their root.
    ArtFill(ctx, crown, ThinnyChibiArtColor(tone, 1.0));
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, crown);
    CGContextClip(ctx);
    CGContextSetFillColorWithColor(ctx, ThinnyChibiArtColor(ArtShade(tone), 1.0).CGColor);
    CGContextFillRect(ctx, CGRectMake(shape.centre.x - ThinnyChibiSquare / 2.0, shape.baseY - ThinnyChibiSquare,
                                      ThinnyChibiSquare, shape.centre.y + 30.0 - (shape.baseY - ThinnyChibiSquare)));
    CGContextRestoreGState(ctx);
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, crown);
    CGContextSetStrokeColorWithColor(ctx, ArtInk().CGColor);
    CGContextSetLineWidth(ctx, 2.0);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
    for (ThinnyChibiPath *inset in shape.insets) {
        ArtFill(ctx, inset.ref, ThinnyChibiArtColor(ArtShade(tone), 1.0));
    }
}

void ThinnyChibiArtDrawBody(CGContextRef ctx, ThinnyChibiShape *shape, ThinnySlimeTone tone) {
    CGPathRef body = shape.body.ref;
    CGPoint centre = shape.centre;
    BOOL robot = [shape.chibi isEqualToString:@"robot"];
    BOOL ghost = [shape.chibi isEqualToString:@"ghost"];

    ArtFill(ctx, body, ThinnyChibiArtColor(tone, 1.0));

    // The lower part of the body rests in a deeper tone of its colour, over a soft edge.
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, body);
    CGContextClip(ctx);
    ThinnySlimeTone shade = ArtShade(tone);
    CGFloat edge = shape.baseY + (ghost ? 14.0 : 9.0);
    CGContextSetFillColorWithColor(ctx, ThinnyChibiArtColor(shade, 1.0).CGColor);
    CGContextFillRect(ctx, CGRectMake(centre.x - ThinnyChibiSquare, shape.baseY - ThinnyChibiSquare,
                                      2.0 * ThinnyChibiSquare, ThinnyChibiSquare + 3.0));
    CGFloat components[8];
    ArtComponents(shade, 1.0, components);
    ArtComponents(shade, 0.0, components + 4);
    CGFloat stops[2] = {0.0, 1.0};
    CGGradientRef fade = CGGradientCreateWithColorComponents([NSColorSpace sRGBColorSpace].CGColorSpace, components, stops, 2);
    CGContextDrawLinearGradient(ctx, fade, CGPointMake(0.0, edge - 6.0), CGPointMake(0.0, edge + 6.0), 0);
    CGGradientRelease(fade);
    CGContextRestoreGState(ctx);

    // One ivory highlight: on the left shoulder, or at the upper left corner of a case.
    CGContextSaveGState(ctx);
    CGContextTranslateCTM(ctx, centre.x - (robot ? 17.0 : 13.0), centre.y + (robot ? 20.0 : 15.0));
    CGContextRotateCTM(ctx, 0.35);
    CGContextSetFillColorWithColor(ctx, ThinnyChibiArtColor(ThinnySlimeToneIvory, 0.26).CGColor);
    CGContextFillEllipseInRect(ctx, CGRectMake(-7.5, -3.0, 15.0, 6.0));
    CGContextRestoreGState(ctx);

    // The outline keeps the body off any wallpaper.
    CGContextSaveGState(ctx);
    CGContextAddPath(ctx, body);
    CGContextSetStrokeColorWithColor(ctx, ArtInk().CGColor);
    CGContextSetLineWidth(ctx, 2.0);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);

    // Over the body: the screen of the robot, where its face is drawn; the feet of the others.
    for (ThinnyChibiPath *over in shape.over) {
        if (robot) {
            ArtFill(ctx, over.ref, ThinnyChibiArtColor(ArtShade(ArtShade(tone)), 1.0));
        } else {
            ArtFillOutlined(ctx, over.ref, ThinnyChibiArtColor(tone, 1.0), 1.6);
        }
    }
    if ([shape.chibi isEqualToString:@"cat"]) {
        // Two whiskers on each cheek, and the nose over the mouth.
        ArtStrokeInk(ctx, shape.lines.ref, 1.3);
        CGMutablePathRef nose = CGPathCreateMutable();
        CGPathMoveToPoint(nose, NULL, centre.x - 2.6, centre.y - 2.6);
        CGPathAddLineToPoint(nose, NULL, centre.x + 2.6, centre.y - 2.6);
        CGPathAddLineToPoint(nose, NULL, centre.x, centre.y - 5.2);
        CGPathCloseSubpath(nose);
        ArtFill(ctx, nose, ArtInk());
        CGPathRelease(nose);
    }
}

#pragma mark - The face

// An arc the shape of a rainbow over an eye: the eye of a happy face, shut.
static void ArtHappyEye(CGContextRef ctx, CGFloat x, CGFloat y) {
    CGContextAddArc(ctx, x, y - 2.0, 4.2, 0.0, (CGFloat)M_PI, NO);
    CGContextStrokePath(ctx);
}

// An eye squeezed shut: a chevron turned outwards.
static void ArtSquintEye(CGContextRef ctx, CGFloat x, CGFloat y, CGFloat side) {
    CGContextMoveToPoint(ctx, x - side * 4.0, y + 3.5);
    CGContextAddLineToPoint(ctx, x + side * 2.6, y);
    CGContextAddLineToPoint(ctx, x - side * 4.0, y - 3.5);
    CGContextStrokePath(ctx);
}

void ThinnyChibiArtDrawFace(CGContextRef ctx,
                            ThinnyChibiShape *shape,
                            NSString *mood,
                            ThinnyChibiFace face,
                            CGFloat lid,
                            CGFloat blink,
                            CGFloat look,
                            CGPoint gaze,
                            CGFloat phase,
                            float audioLevel,
                            BOOL hears) {
    CGPoint centre = shape.centre;
    // On the screen of the robot the face is drawn in ivory; elsewhere in ink.
    BOOL robot = [shape.chibi isEqualToString:@"robot"];
    NSColor *ink = robot ? ArtIvory() : ArtInk();
    NSColor *spark = robot ? ArtInk() : ArtIvory();
    CGFloat eyeW = face == ThinnyChibiFaceWide ? 8.6 : 6.8;
    CGFloat eyeH = face == ThinnyChibiFaceWide ? 10.6 : ([mood isEqualToString:@"working"] ? 6.4 : 8.2);
    CGFloat turn = gaze.x + look * 3.5;
    CGFloat eyeY = centre.y + 4.0 + gaze.y;
    CGFloat eyes[2] = {centre.x - 11.5 + turn, centre.x + 11.5 + turn};
    // The eye is shut by the blink or by the gesture, whichever closes it more.
    CGFloat shut = MAX(MIN(1.0, MAX(0.0, blink)), MIN(1.0, MAX(0.0, lid)));
    CGFloat open = 1.0 - shut;
    BOOL moodFace = (face == ThinnyChibiFaceMood);

    CGContextSaveGState(ctx);
    CGContextSetFillColorWithColor(ctx, ink.CGColor);
    CGContextSetStrokeColorWithColor(ctx, ink.CGColor);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
    CGContextSetLineWidth(ctx, 2.2);

    for (NSUInteger index = 0; index < 2; index += 1) {
        CGFloat side = index == 0 ? -1.0 : 1.0;
        if (face == ThinnyChibiFaceHappy) {
            ArtHappyEye(ctx, eyes[index], eyeY);
            continue;
        }
        if (face == ThinnyChibiFaceSquint) {
            ArtSquintEye(ctx, eyes[index], eyeY, side);
            continue;
        }
        if (open <= 0.16) {
            CGContextMoveToPoint(ctx, eyes[index] - 4.0, eyeY);
            CGContextAddLineToPoint(ctx, eyes[index] + 4.0, eyeY);
            CGContextStrokePath(ctx);
            continue;
        }
        CGRect eye = CGRectMake(eyes[index] - eyeW / 2.0, eyeY - eyeH * open / 2.0, eyeW, eyeH * open);
        if (robot) {
            // The eyes of the robot are bars of light on its screen.
            CGPathRef bar = CGPathCreateWithRoundedRect(eye, 2.6, 2.6, NULL);
            CGContextAddPath(ctx, bar);
            CGContextFillPath(ctx);
            CGPathRelease(bar);
            continue;
        }
        BOOL sleepy = moodFace && [mood isEqualToString:@"standby"] && shut <= 0.0;
        if (sleepy) {
            // The upper half of the eye alone: the lid is down, the ear stays open.
            CGContextSaveGState(ctx);
            CGContextAddEllipseInRect(ctx, eye);
            CGContextClip(ctx);
            CGContextFillRect(ctx, CGRectMake(CGRectGetMinX(eye) - 1.0, CGRectGetMidY(eye), eyeW + 2.0, eyeH));
            CGContextRestoreGState(ctx);
            continue;
        }
        CGContextFillEllipseInRect(ctx, eye);
        if (open > 0.5) {
            CGContextSetFillColorWithColor(ctx, spark.CGColor);
            CGContextFillEllipseInRect(ctx, CGRectMake(eyes[index] - 1.6, eyeY + 1.0, 2.2, 2.2));
            CGContextSetFillColorWithColor(ctx, ink.CGColor);
        }
    }

    // Eyebrows for alert / error states
    CGContextSetLineWidth(ctx, 2.0);
    if (moodFace && [mood isEqualToString:@"needs_approval"]) {
        // Raised alert brows
        CGContextMoveToPoint(ctx, eyes[0] - 4.5, eyeY + 7.5);
        CGContextAddLineToPoint(ctx, eyes[0] + 3.5, eyeY + 9.0);
        CGContextMoveToPoint(ctx, eyes[1] - 3.5, eyeY + 9.0);
        CGContextAddLineToPoint(ctx, eyes[1] + 4.5, eyeY + 7.5);
        CGContextStrokePath(ctx);
    } else if (moodFace && [mood isEqualToString:@"error"]) {
        // Worried angled brows
        CGContextMoveToPoint(ctx, eyes[0] - 4.5, eyeY + 6.5);
        CGContextAddLineToPoint(ctx, eyes[0] + 4.0, eyeY + 9.0);
        CGContextMoveToPoint(ctx, eyes[1] - 4.0, eyeY + 9.0);
        CGContextAddLineToPoint(ctx, eyes[1] + 4.5, eyeY + 6.5);
        CGContextStrokePath(ctx);
    }

    // Mouth / state indicator
    CGFloat mouthX = centre.x + turn;
    CGFloat mouthY = centre.y - 9.0 + gaze.y;
    CGContextSetLineWidth(ctx, 2.2);

    if (face == ThinnyChibiFaceHappy) {
        // An open smile: the lower half of a disc.
        CGContextMoveToPoint(ctx, mouthX - 6.5, mouthY + 1.5);
        CGContextAddArc(ctx, mouthX, mouthY + 1.5, 6.5, (CGFloat)M_PI, 0.0, YES);
        CGContextClosePath(ctx);
        CGContextFillPath(ctx);
    } else if (face == ThinnyChibiFaceWide) {
        CGContextStrokeEllipseInRect(ctx, CGRectMake(mouthX - 4.6, mouthY - 4.6, 9.2, 9.2));
    } else if (face == ThinnyChibiFaceSquint) {
        CGContextFillEllipseInRect(ctx, CGRectMake(mouthX - 4.0, mouthY - 2.2, 8.0, 4.4));
    } else if (hears) {
        CGFloat openH = 5.0 + audioLevel * 7.0;
        CGFloat openW = 7.5 + audioLevel * 3.0;
        CGContextFillEllipseInRect(ctx, CGRectMake(mouthX - openW * 0.5, mouthY - openH * 0.5, openW, openH));
    } else if ([mood isEqualToString:@"speaking"]) {
        // 3 animated vertical flat speech bars
        for (int i = -1; i <= 1; i++) {
            CGFloat barH = 4.0 + fabs(sin(phase * 1.9 + i * 1.1)) * 7.5;
            CGFloat bx = mouthX + i * 5.2 - 1.3;
            CGContextFillRect(ctx, CGRectMake(bx, mouthY - barH * 0.5, 2.6, barH));
        }
    } else if ([mood isEqualToString:@"thinking"]) {
        // 3 thinking dots
        for (int i = -1; i <= 1; i++) {
            CGFloat dy = (CGFloat)sin(phase * 1.6 - i * 0.9) * 2.0;
            CGContextFillEllipseInRect(ctx, CGRectMake(mouthX + i * 6.0 - 1.8, mouthY + dy - 1.8, 3.6, 3.6));
        }
    } else if ([mood isEqualToString:@"working"]) {
        // A focused line, and under it the dots that say the work moves on.
        CGContextMoveToPoint(ctx, mouthX - 5.5, mouthY);
        CGContextAddLineToPoint(ctx, mouthX + 5.5, mouthY);
        CGContextStrokePath(ctx);

        CGFloat dotPhase = fmod(phase, (CGFloat)(M_PI * 2.0));
        int activeIdx = (int)((dotPhase / (CGFloat)(M_PI * 2.0)) * 3.0) % 3;
        for (int i = 0; i < 3; i++) {
            CGContextSetFillColorWithColor(ctx, ThinnyChibiArtColor(robot ? ThinnySlimeToneIvory : ThinnySlimeToneInk, (i == activeIdx) ? 0.9 : 0.28).CGColor);
            CGContextFillEllipseInRect(ctx, CGRectMake(mouthX - 7.0 + i * 6.0, mouthY - 11.3, 2.8, 2.8));
        }
    } else if ([mood isEqualToString:@"needs_approval"]) {
        // Alert compact O mouth
        CGContextStrokeEllipseInRect(ctx, CGRectMake(mouthX - 3.5, mouthY - 3.5, 7.0, 7.0));
    } else if ([mood isEqualToString:@"error"]) {
        // Downward worried arc
        CGContextMoveToPoint(ctx, mouthX - 6.0, mouthY - 2.0);
        CGContextAddQuadCurveToPoint(ctx, mouthX, mouthY + 4.0, mouthX + 6.0, mouthY - 2.0);
        CGContextStrokePath(ctx);
    } else {
        // Calm idle smile
        CGContextMoveToPoint(ctx, mouthX - 6.5, mouthY + 1.5);
        CGContextAddQuadCurveToPoint(ctx, mouthX, mouthY - 4.5, mouthX + 6.5, mouthY + 1.5);
        CGContextStrokePath(ctx);
    }

    CGContextRestoreGState(ctx);
}

#pragma mark - A figure for the menus

void ThinnyChibiArtDrawStood(CGContextRef ctx,
                             ThinnyChibiShape *shape,
                             ThinnyChibiPose pose,
                             NSString *mood,
                             ThinnySlimeTone tone,
                             CGFloat blink,
                             CGPoint gaze,
                             CGFloat phase,
                             float audioLevel,
                             BOOL hears) {
    CGContextSaveGState(ctx);
    CGContextConcatCTM(ctx, ThinnyChibiArtTransform(shape, pose));
    ThinnyChibiArtDrawBack(ctx, shape, tone);
    ThinnyChibiArtDrawCrown(ctx, shape, tone);
    ThinnyChibiArtDrawBody(ctx, shape, tone);
    // Seen edge-on (a turn), a body hides its face.
    if (!ThinnyChibiPoseHidesFace(pose)) {
        ThinnyChibiArtDrawFace(ctx, shape, mood, pose.face, pose.lid, blink, pose.look, gaze, phase, audioLevel, hears);
    }
    CGContextRestoreGState(ctx);
}

void ThinnyChibiArtDrawFigure(CGContextRef ctx, NSString *chibi, NSString *mood, ThinnySlimeTone tone) {
    NSString *identifier = ThinnyChibiIdentifier(chibi);
    ThinnyChibiInfo *info = ThinnyChibiInfoFor(identifier);
    ThinnyChibiPack *pack = [ThinnyChibiPack packForIdentifier:identifier];
    NSString *rest = ThinnyChibiSheetOfRole(identifier, ThinnyChibiSheetRoleRest);
    if (info.sheets && [pack frameCountOfSheet:rest] > 0) {
        [pack drawSheet:rest frame:0 inContext:ctx tone:tone];
        return;
    }
    ThinnyChibiShape *shape = [[ThinnyChibiShape alloc] initWithChibi:(info.sheets ? @"slime" : identifier)
                                                               centre:ThinnyChibiCentre
                                                               breathe:0.0
                                                                  sway:0.0];
    ThinnyChibiArtDrawStood(ctx, shape, ThinnyChibiRest(), mood, tone, 0.0, CGPointZero, 0.0, 0.0, NO);
}

// An image of `points` on each side, sharp on a Retina screen, with a chibi drawn in the square of
// 128 points: the whole square, or framed on the figure for a small image.
static NSImage *ArtImage(NSString *chibi, NSString *mood, CGFloat points, BOOL framed) {
    ThinnySlimeTone tone = ThinnySlimeLookForMood(mood).body;
    NSImage *image = [[NSImage alloc] initWithSize:NSMakeSize(points, points)];
    for (NSNumber *scale in @[@1, @2]) {
        CGFloat side = points * scale.doubleValue;
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
                                                                          pixelsWide:(NSInteger)side
                                                                          pixelsHigh:(NSInteger)side
                                                                       bitsPerSample:8
                                                                     samplesPerPixel:4
                                                                            hasAlpha:YES
                                                                            isPlanar:NO
                                                                      colorSpaceName:NSCalibratedRGBColorSpace
                                                                         bitmapFormat:0
                                                                          bytesPerRow:0
                                                                         bitsPerPixel:0];
        NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
        if (!context) {
            continue;
        }
        rep.size = NSMakeSize(points, points);
        [NSGraphicsContext saveGraphicsState];
        [NSGraphicsContext setCurrentContext:context];
        CGContextRef ctx = context.CGContext;
        if (framed) {
            // The figure fills the image (96 points of the square, from 24 to 120), its centre at the centre of the image.
            CGFloat zoom = side / 96.0;
            CGContextTranslateCTM(ctx, side / 2.0, side / 2.0);
            CGContextScaleCTM(ctx, zoom, zoom);
            CGContextTranslateCTM(ctx, -ThinnyChibiCentre.x, -(ThinnyChibiCentre.y + 8.0));
        } else {
            CGContextScaleCTM(ctx, side / ThinnyChibiSquare, side / ThinnyChibiSquare);
        }
        ThinnyChibiArtDrawFigure(ctx, chibi, mood, tone);
        [NSGraphicsContext restoreGraphicsState];
        [image addRepresentation:rep];
    }
    return image;
}

NSImage *ThinnyChibiArtImage(NSString *chibi, NSString *mood, CGFloat points) {
    return ArtImage(chibi, mood, points, NO);
}

NSImage *ThinnyChibiArtThumbnail(NSString *chibi, NSString *mood, CGFloat points) {
    return ArtImage(chibi, mood, points, YES);
}

#pragma mark - The menus of the chibi

NSMenu *ThinnyChibiChooseMenu(NSString *chosen, id target, SEL action) {
    NSString *current = ThinnyChibiIdentifier(chosen);
    NSMenu *menu = [[NSMenu alloc] initWithTitle:ThinnyChibiWord()];
    for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
        BOOL selected = [info.identifier isEqualToString:current];
        NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:ThinnyChibiName(info.identifier) action:action keyEquivalent:@""];
        item.target = target;
        item.representedObject = info.identifier;
        // A line of a menu shows either its figure or its mark: the chosen chibi wears the mark.
        item.state = selected ? NSControlStateValueOn : NSControlStateValueOff;
        item.image = selected ? nil : ThinnyChibiArtThumbnail(info.identifier, @"idle", 20.0);
        [menu addItem:item];
    }
    return menu;
}

NSMenu *ThinnyChibiClipMenu(NSString *chibi, id target, SEL action) {
    NSMenu *menu = [[NSMenu alloc] initWithTitle:ThinnyChibiAnimationWord()];
    for (NSString *clip in ThinnyChibiInfoFor(chibi).clips) {
        NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:ThinnyChibiClipName(chibi, clip) action:action keyEquivalent:@""];
        item.target = target;
        item.representedObject = clip;
        [menu addItem:item];
    }
    return menu;
}

#pragma mark - The marks

// A line of a colour, closed where it turns: the caller leaves the colour of the context alone.
static void ArtStrokeColour(CGContextRef ctx, CGPathRef path, NSColor *color, CGFloat lineWidth) {
    CGContextSaveGState(ctx);
    CGContextSetLineCap(ctx, kCGLineCapRound);
    CGContextSetLineJoin(ctx, kCGLineJoinRound);
    CGContextAddPath(ctx, path);
    CGContextSetStrokeColorWithColor(ctx, color.CGColor);
    CGContextSetLineWidth(ctx, lineWidth);
    CGContextStrokePath(ctx);
    CGContextRestoreGState(ctx);
}

static CGFloat ArtRadians(CGFloat degrees) {
    return (CGFloat)(degrees * M_PI / 180.0);
}

// A Z of sleep as one line: its top bar, its slant, its bottom bar. The caller releases the path.
static CGPathRef ArtCreateLetterZ(CGPoint centre, CGFloat size) {
    CGFloat half = size * ThinnyChibiMarkSleepWidth / 2.0;
    CGFloat top = centre.y + size / 2.0;
    CGFloat bottom = centre.y - size / 2.0;
    CGMutablePathRef path = CGPathCreateMutable();
    CGPathMoveToPoint(path, NULL, centre.x - half, top);
    CGPathAddLineToPoint(path, NULL, centre.x + half, top);
    CGPathAddLineToPoint(path, NULL, centre.x - half, bottom);
    CGPathAddLineToPoint(path, NULL, centre.x + half, bottom);
    return path;
}

// A bubble of a word and its tail as one outline: from one side of the tail, round the bubble, to
// its tip. The caller releases the path.
static CGPathRef ArtCreateBubbleWithTail(CGPoint centre) {
    // The arc is a unit circle, stretched to the bubble and moved to its centre.
    CGAffineTransform place = CGAffineTransformMake(ThinnyChibiMarkBubble.width, 0.0, 0.0, ThinnyChibiMarkBubble.height, centre.x, centre.y);
    CGFloat from = ArtRadians(ThinnyChibiMarkTailFrom);
    CGFloat to = ArtRadians(ThinnyChibiMarkTailTo);
    CGMutablePathRef path = CGPathCreateMutable();
    CGPathMoveToPoint(path, &place, (CGFloat)cos(from), (CGFloat)sin(from));
    // The long way round: the angles grow from the one to the other and a whole turn more.
    CGPathAddArc(path, &place, 0.0, 0.0, 1.0, from, to + 2.0 * (CGFloat)M_PI, NO);
    CGPathAddLineToPoint(path, NULL, centre.x + ThinnyChibiMarkTailTip.x, centre.y + ThinnyChibiMarkTailTip.y);
    CGPathCloseSubpath(path);
    return path;
}

void ThinnyChibiArtDrawMark(CGContextRef ctx, ThinnyChibiMark mark, ThinnyChibiMarkFrame frame, CGPoint anchor) {
    if (mark == ThinnyChibiMarkNone || !frame.shown) {
        return;
    }
    CGContextSaveGState(ctx);
    NSColor *ink = ArtInk();
    NSColor *ivory = ArtIvory();
    CGFloat rx = ThinnyChibiMarkBubble.width;
    CGFloat ry = ThinnyChibiMarkBubble.height;

    if (mark == ThinnyChibiMarkSleep) {
        // The letters sit on the anchor itself; they do not hop.
        for (NSInteger index = 0; index < frame.letterCount; index += 1) {
            // A letter not yet come, or gone, is not drawn at all.
            if (frame.letters[index].alpha <= 0.01) {
                continue;
            }
            CGPathRef letter = ArtCreateLetterZ(CGPointMake(anchor.x + frame.letters[index].x, anchor.y + frame.letters[index].y),
                                                frame.letters[index].size);
            CGContextSetAlpha(ctx, frame.letters[index].alpha);
            // A halo of ivory under the letter: it reads on a surface of any theme.
            ArtStrokeColour(ctx, letter, ivory, frame.letters[index].size * ThinnyChibiMarkSleepStroke + 2.4);
            ArtStrokeColour(ctx, letter, ink, frame.letters[index].size * ThinnyChibiMarkSleepStroke);
            CGPathRelease(letter);
        }
        CGContextRestoreGState(ctx);
        return;
    }

    CGPoint centre = CGPointMake(anchor.x, anchor.y + frame.lift);
    if (mark == ThinnyChibiMarkThink) {
        CGPathRef bubble = CGPathCreateWithEllipseInRect(CGRectMake(centre.x - rx, centre.y - ry, 2.0 * rx, 2.0 * ry), NULL);
        ArtFillOutlined(ctx, bubble, ivory, ThinnyChibiMarkBubbleStroke);
        CGPathRelease(bubble);
        // The circles that trail from a thought towards the head.
        for (NSInteger index = 0; index < 2; index += 1) {
            CGFloat radius = ThinnyChibiMarkTrailRadius[index];
            CGPoint seat = ThinnyChibiMarkTrail[index];
            CGPathRef circle = CGPathCreateWithEllipseInRect(CGRectMake(centre.x + seat.x - radius, centre.y + seat.y - radius, 2.0 * radius, 2.0 * radius), NULL);
            ArtFillOutlined(ctx, circle, ivory, ThinnyChibiMarkTrailStroke);
            CGPathRelease(circle);
        }
        // The dots light one after the other and go out together.
        for (NSInteger index = 0; index < 3; index += 1) {
            CGContextSaveGState(ctx);
            CGContextSetAlpha(ctx, frame.dots[index]);
            CGContextSetFillColorWithColor(ctx, ink.CGColor);
            CGFloat radius = ThinnyChibiMarkDotRadius;
            CGFloat dotX = centre.x + (index - 1) * ThinnyChibiMarkDotSpan;
            CGContextFillEllipseInRect(ctx, CGRectMake(dotX - radius, centre.y - radius, 2.0 * radius, 2.0 * radius));
            CGContextRestoreGState(ctx);
        }
    } else {
        CGPathRef bubble = ArtCreateBubbleWithTail(centre);
        ArtFillOutlined(ctx, bubble, ivory, ThinnyChibiMarkBubbleStroke);
        CGPathRelease(bubble);
    }

    if (mark == ThinnyChibiMarkSpeak) {
        CGContextSetFillColorWithColor(ctx, ink.CGColor);
        for (NSInteger index = 0; index < frame.barCount; index += 1) {
            CGFloat height = frame.bars[index];
            CGFloat barX = centre.x + (index - 1) * ThinnyChibiMarkBarSpan - ThinnyChibiMarkBarWidth / 2.0;
            CGPathRef bar = CGPathCreateWithRoundedRect(CGRectMake(barX, centre.y - height / 2.0, ThinnyChibiMarkBarWidth, height), 1.2, 1.2, NULL);
            ArtFill(ctx, bar, ink);
            CGPathRelease(bar);
        }
    } else if (mark == ThinnyChibiMarkAsk) {
        // The hook: an arc over the top and down the right side, curling back to the stem.
        CGFloat radius = ThinnyChibiMarkAskRadius;
        CGFloat from = ArtRadians(ThinnyChibiMarkAskFrom);
        CGFloat to = ArtRadians(ThinnyChibiMarkAskTo);
        CGPoint arc = CGPointMake(centre.x + ThinnyChibiMarkAskArc.x, centre.y + ThinnyChibiMarkAskArc.y);
        CGMutablePathRef hook = CGPathCreateMutable();
        CGPathMoveToPoint(hook, NULL, arc.x + radius * (CGFloat)cos(from), arc.y + radius * (CGFloat)sin(from));
        CGPathAddArc(hook, NULL, arc.x, arc.y, radius, from, to, YES);
        CGPathAddLineToPoint(hook, NULL, centre.x + ThinnyChibiMarkAskStem.x, centre.y + ThinnyChibiMarkAskStem.y);
        ArtStrokeColour(ctx, hook, ink, ThinnyChibiMarkSignStroke);
        CGPathRelease(hook);
        CGContextSetFillColorWithColor(ctx, ink.CGColor);
        CGFloat dotRadius = ThinnyChibiMarkSignRadius;
        CGContextFillEllipseInRect(ctx, CGRectMake(centre.x + ThinnyChibiMarkAskDot.x - dotRadius, centre.y + ThinnyChibiMarkAskDot.y - dotRadius, 2.0 * dotRadius, 2.0 * dotRadius));
    } else if (mark == ThinnyChibiMarkError) {
        CGMutablePathRef stem = CGPathCreateMutable();
        CGPathMoveToPoint(stem, NULL, centre.x + ThinnyChibiMarkErrorStem[0].x, centre.y + ThinnyChibiMarkErrorStem[0].y);
        CGPathAddLineToPoint(stem, NULL, centre.x + ThinnyChibiMarkErrorStem[1].x, centre.y + ThinnyChibiMarkErrorStem[1].y);
        ArtStrokeColour(ctx, stem, ink, ThinnyChibiMarkSignStroke);
        CGPathRelease(stem);
        CGContextSetFillColorWithColor(ctx, ink.CGColor);
        CGFloat dotRadius = ThinnyChibiMarkSignRadius;
        CGContextFillEllipseInRect(ctx, CGRectMake(centre.x + ThinnyChibiMarkErrorDot.x - dotRadius, centre.y + ThinnyChibiMarkErrorDot.y - dotRadius, 2.0 * dotRadius, 2.0 * dotRadius));
    }
    CGContextRestoreGState(ctx);
}

#pragma mark - The pack

CGPathRef ThinnyChibiArtCreatePackRing(void) {
    // The body of the slime of the sheets at the scale of rest, without its leaf: as wide as the
    // one drawn in code, a little lower.
    return CGPathCreateWithEllipseInRect(CGRectMake(ThinnyChibiCentre.x - 30.0, ThinnyChibiSheetFoot.y, 60.0, 58.0), NULL);
}

// The pixels of a sheet, as the app reads them: red, green, blue and alpha premultiplied, four bytes
// a pixel, the first row of the image first.
@interface ThinnyChibiSheetPixels : NSObject
@property (nonatomic, assign) CGSize size;
@property (nonatomic, assign) uint8_t *pixels;
@end

@implementation ThinnyChibiSheetPixels
- (void)dealloc {
    free(_pixels);
}
@end

// The packs read from the bundle, a chibi each: read once, shared by all who draw it.
static NSMutableDictionary<NSString *, id> *PackRegistry(void) {
    static NSMutableDictionary<NSString *, id> *registry;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        registry = [NSMutableDictionary dictionary];
    });
    return registry;
}

@implementation ThinnyChibiPack {
    NSString *_identifier;
    // The first word of the files of the pack.
    NSString *_file;
    NSString *_folder;
    NSMutableDictionary<NSString *, ThinnyChibiSheetPixels *> *_loaded;
    NSMutableSet<NSString *> *_missing;
    // The frame recoloured, written again at each draw; its size is that of the largest cell drawn.
    uint8_t *_cell;
    size_t _cellSize;
}

+ (nullable NSString *)bundledFolderForIdentifier:(NSString *)chibi {
    NSString *identifier = ThinnyChibiIdentifier(chibi);
    NSString *file = ThinnyChibiPackFile(identifier);
    if (file.length == 0) {
        return nil;
    }
    NSString *folder = [[[NSBundle mainBundle] resourcePath] stringByAppendingPathComponent:[NSString stringWithFormat:@"ui/chibis/%@", identifier]];
    NSString *rest = [folder stringByAppendingPathComponent:[NSString stringWithFormat:@"%@-%@.png", file, ThinnyChibiSheetOfRole(identifier, ThinnyChibiSheetRoleRest)]];
    return [[NSFileManager defaultManager] fileExistsAtPath:rest] ? folder : nil;
}

+ (nullable instancetype)packForIdentifier:(NSString *)chibi {
    NSString *identifier = ThinnyChibiIdentifier(chibi);
    if (!ThinnyChibiInfoFor(identifier).sheets || ThinnyChibiPackFile(identifier).length == 0) {
        return nil;
    }
    @synchronized (PackRegistry()) {
        ThinnyChibiPack *pack = PackRegistry()[identifier];
        if (![pack isKindOfClass:[ThinnyChibiPack class]]) {
            NSString *folder = [self bundledFolderForIdentifier:identifier];
            // A folder without its sheets is not looked for again at each frame: the lack is remembered.
            pack = folder ? [[ThinnyChibiPack alloc] initWithIdentifier:identifier folder:folder] : nil;
            PackRegistry()[identifier] = pack ? : [NSNull null];
        }
        return [pack isKindOfClass:[ThinnyChibiPack class]] ? pack : nil;
    }
}

+ (void)registerPack:(ThinnyChibiPack *)pack {
    @synchronized (PackRegistry()) {
        PackRegistry()[pack.identifier] = pack;
    }
}

- (nullable instancetype)initWithIdentifier:(NSString *)identifier folder:(NSString *)folder {
    self = [super init];
    if (self) {
        _identifier = [ThinnyChibiIdentifier(identifier) copy];
        _file = ThinnyChibiPackFile(_identifier);
        _folder = [folder copy];
        _loaded = [NSMutableDictionary dictionary];
        _missing = [NSMutableSet set];
        if ([self frameCountOfSheet:ThinnyChibiSheetOfRole(_identifier, ThinnyChibiSheetRoleRest)] == 0) {
            return nil;
        }
    }
    return self;
}

- (void)dealloc {
    free(_cell);
}

- (void)loadSheet:(NSString *)sheet {
    if (_file.length == 0 || _loaded[sheet] || [_missing containsObject:sheet]) {
        return;
    }
    NSString *path = [_folder stringByAppendingPathComponent:[NSString stringWithFormat:@"%@-%@.png", _file, sheet]];
    ThinnyChibiSheetPixels *pixels = nil;
    NSImageRep *loaded = [NSImageRep imageRepWithContentsOfFile:path];
    // A PNG comes as a bitmap; anything else is not a sheet of the pack.
    NSBitmapImageRep *rep = [loaded isKindOfClass:[NSBitmapImageRep class]] ? (NSBitmapImageRep *)loaded : nil;
    CGImageRef image = rep.CGImage;
    if (image) {
        size_t width = CGImageGetWidth(image);
        size_t height = CGImageGetHeight(image);
        uint8_t *data = calloc(width * height, 4);
        CGBitmapInfo info = kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big;
        CGContextRef ctx = CGBitmapContextCreate(data, width, height, 8, width * 4, [NSColorSpace sRGBColorSpace].CGColorSpace, info);
        if (ctx) {
            CGContextSetInterpolationQuality(ctx, kCGInterpolationNone);
            CGContextDrawImage(ctx, CGRectMake(0.0, 0.0, (CGFloat)width, (CGFloat)height), image);
            CGContextRelease(ctx);
            pixels = [[ThinnyChibiSheetPixels alloc] init];
            pixels.size = CGSizeMake((CGFloat)width, (CGFloat)height);
            pixels.pixels = data;
        } else {
            free(data);
        }
    }
    if (pixels) {
        _loaded[sheet] = pixels;
    } else {
        [_missing addObject:sheet];
    }
}

- (nullable ThinnyChibiSheetPixels *)sheet:(NSString *)sheet {
    [self loadSheet:sheet];
    return _loaded[sheet];
}

- (NSInteger)frameCountOfSheet:(NSString *)sheet {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(_identifier, sheet);
    ThinnyChibiSheetPixels *pixels = [self sheet:sheet];
    if (!pixels || info.frames <= 0 || pixels.size.width != info.sheet.width || pixels.size.height != info.sheet.height) {
        return 0;
    }
    return info.frames;
}

- (CGRect)drawnBoundsOfSheet:(NSString *)sheet frame:(NSInteger)index {
    if ([self frameCountOfSheet:sheet] <= 0) {
        return CGRectNull;
    }
    ThinnyChibiSheetPixels *pixels = [self sheet:sheet];
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(_identifier, sheet);
    CGRect frame = ThinnyChibiSheetFrameRect(_identifier, sheet, index);
    NSInteger minX = INT_MAX, minY = INT_MAX, maxX = -1, maxY = -1;
    NSInteger stride = (NSInteger)pixels.size.width * 4;
    for (NSInteger row = 0; row < (NSInteger)info.cell.height; row += 1) {
        const uint8_t *line = pixels.pixels + ((NSInteger)frame.origin.y + row) * stride + (NSInteger)frame.origin.x * 4;
        for (NSInteger column = 0; column < (NSInteger)info.cell.width; column += 1) {
            if (line[column * 4 + 3] > 40) {
                minX = MIN(minX, column);
                maxX = MAX(maxX, column);
                minY = MIN(minY, row);
                maxY = MAX(maxY, row);
            }
        }
    }
    if (maxX < 0) {
        return CGRectNull;
    }
    // The rows of a cell are counted from its top; the view counts from its bottom.
    return CGRectMake((CGFloat)minX, (CGFloat)minY, (CGFloat)(maxX - minX + 1), (CGFloat)(maxY - minY + 1));
}

- (void)drawSheet:(NSString *)sheet frame:(NSInteger)index inContext:(CGContextRef)ctx tone:(ThinnySlimeTone)tone {
    [self drawSheet:sheet frame:index scale:ThinnyChibiSheetInfoFor(_identifier, sheet).scale inContext:ctx tone:tone];
}

- (void)drawSheet:(NSString *)sheet frame:(NSInteger)index scale:(CGFloat)scale inContext:(CGContextRef)ctx tone:(ThinnySlimeTone)tone {
    if ([self frameCountOfSheet:sheet] <= 0) {
        return;
    }
    ThinnyChibiSheetPixels *pixels = [self sheet:sheet];
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(_identifier, sheet);
    CGRect frame = ThinnyChibiSheetFrameRect(_identifier, sheet, index);
    NSInteger width = (NSInteger)info.cell.width;
    NSInteger height = (NSInteger)info.cell.height;
    NSInteger stride = (NSInteger)pixels.size.width * 4;
    // The cells differ from a sheet to the other: the buffer grows to the largest one drawn.
    size_t cellSize = (size_t)(width * height * 4);
    if (!_cell || _cellSize < cellSize) {
        free(_cell);
        _cell = malloc(cellSize);
        _cellSize = _cell ? cellSize : 0;
    }
    if (!_cell) {
        return;
    }
    ThinnyChibiTint tint = ThinnyChibiTintFor(tone);
    for (NSInteger row = 0; row < height; row += 1) {
        const uint8_t *source = pixels.pixels + ((NSInteger)frame.origin.y + row) * stride + (NSInteger)frame.origin.x * 4;
        uint8_t *target = _cell + row * width * 4;
        for (NSInteger column = 0; column < width; column += 1) {
            uint32_t alpha = source[3];
            if (alpha == 0) {
                *(uint32_t *)(void *)target = 0;
            } else {
                // The luminance of the pixel, its colour unpremultiplied, picks its new colour.
                CGFloat light = (0.2126 * source[0] + 0.7152 * source[1] + 0.0722 * source[2]) / (CGFloat)alpha;
                NSInteger level = (NSInteger)lrint(MIN(1.0, MAX(0.0, light)) * 255.0);
                for (NSInteger channel = 0; channel < 3; channel += 1) {
                    target[channel] = (uint8_t)((tint.rgb[level][channel] * alpha + 127) / 255);
                }
                target[3] = (uint8_t)alpha;
            }
            source += 4;
            target += 4;
        }
    }
    CGDataProviderRef provider = CGDataProviderCreateWithData(NULL, _cell, (size_t)(width * height * 4), NULL);
    CGImageRef image = CGImageCreate((size_t)width, (size_t)height, 8, 32, (size_t)width * 4,
                                     [NSColorSpace sRGBColorSpace].CGColorSpace,
                                     kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big,
                                     provider, NULL, NO, kCGRenderingIntentDefault);
    if (image) {
        CGContextSaveGState(ctx);
        CGRect rect = ThinnyChibiSheetCellRectInViewAt(_identifier, sheet, scale);
        CGAffineTransform ctm = CGContextGetCTM(ctx);
        // A pack in pixel art is drawn without smoothing while a pixel of its sheet covers a whole
        // pixel of the screen at the least, so that its pixels stay square; a small image, the menu,
        // keeps the smoothing. Its cell is then set on whole pixels of the screen: on a half one,
        // the pixels along an edge of the art would come out uneven. Under a pose that scales it,
        // only a pixel that still covers a whole number of them is drawn so: the moment of a stretch
        // is smoothed, and the square pixels of the rest are back with the rest.
        CGFloat across = scale * fabs(ctm.a);
        CGFloat down = scale * fabs(ctm.d);
        BOOL whole = fabs(across - round(across)) < 0.01 && fabs(down - round(down)) < 0.01;
        if (ThinnyChibiPackIsCrisp(_identifier) && ctm.b == 0.0 && ctm.c == 0.0 && across >= 1.0 && down >= 1.0 &&
            (!_stoodScaled || whole)) {
            CGContextSetInterpolationQuality(ctx, kCGInterpolationNone);
            rect.origin.x = (round(rect.origin.x * ctm.a + ctm.tx) - ctm.tx) / ctm.a;
            rect.origin.y = (round(rect.origin.y * ctm.d + ctm.ty) - ctm.ty) / ctm.d;
        } else {
            CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
        }
        CGContextDrawImage(ctx, rect, image);
        CGContextRestoreGState(ctx);
        CGImageRelease(image);
    }
    CGDataProviderRelease(provider);
}

@end
