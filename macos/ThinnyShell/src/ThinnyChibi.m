#import "ThinnyChibi.h"
#include <math.h>

@implementation ThinnyChibiInfo

@end

#pragma mark - The registry

// The registry, the same as AVATARS of the shared package (packages/shared/src/index.ts). A test of
// the repository reads that the two agree, id by id and clip by clip.
static NSArray<NSString *> *ThinnyChibiGestures(void) {
    return @[@"hop", @"cheer", @"shake", @"startle", @"nod", @"wiggle", @"peek", @"stretch", @"turn", @"bounce"];
}

static NSArray<NSString *> *ThinnyChibiGesturesOfRest(void) {
    return @[@"wiggle", @"peek", @"stretch", @"turn", @"bounce"];
}

static NSDictionary<NSString *, NSString *> *ThinnyChibiGestureEvents(void) {
    return @{ @"work": @"hop", @"done": @"cheer", @"failed": @"shake", @"approval": @"startle", @"listening": @"nod" };
}

static ThinnyChibiInfo *ThinnyChibiMake(NSString *identifier,
                                        BOOL sheets,
                                        NSArray<NSString *> *clips,
                                        NSArray<NSString *> *idleClips,
                                        NSDictionary<NSString *, NSString *> *eventClips) {
    ThinnyChibiInfo *info = [[ThinnyChibiInfo alloc] init];
    info.identifier = identifier;
    info.sheets = sheets;
    info.clips = clips;
    info.idleClips = idleClips;
    info.eventClips = eventClips;
    return info;
}

NSArray<ThinnyChibiInfo *> *ThinnyChibiAll(void) {
    static NSArray<ThinnyChibiInfo *> *all = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSMutableArray<ThinnyChibiInfo *> *list = [NSMutableArray array];
        // The Slime first: it is the default.
        for (NSString *identifier in @[@"slime", @"cat", @"robot", @"ghost", @"bunny"]) {
            [list addObject:ThinnyChibiMake(identifier, NO, ThinnyChibiGestures(), ThinnyChibiGesturesOfRest(),
                                            ThinnyChibiGestureEvents())];
        }
        // The pack of SpriteCanvas (CC0): its five sheets answer the same events.
        [list addObject:ThinnyChibiMake(@"sprout", YES, @[@"rest", @"hop", @"leap", @"hurt", @"sleep"], @[@"rest", @"hop"],
                                        @{ @"work": @"hop", @"done": @"leap", @"failed": @"hurt", @"approval": @"hop",
                                           @"listening": @"rest" })];
        // The order of the shared package: the two slimes, then the four drawn in code.
        all = @[list[0], list[5], list[1], list[2], list[3], list[4]];
    });
    return all;
}

ThinnyChibiInfo *ThinnyChibiInfoFor(NSString *identifier) {
    for (ThinnyChibiInfo *info in ThinnyChibiAll()) {
        if ([info.identifier isEqualToString:identifier ?: @""]) {
            return info;
        }
    }
    return ThinnyChibiAll().firstObject;
}

NSString *ThinnyChibiIdentifier(NSString *identifier) {
    return ThinnyChibiInfoFor(identifier).identifier;
}

// A word in French and in English; the language of the interface chooses.
static NSString *ThinnyChibiWordIn(NSDictionary<NSString *, NSArray<NSString *> *> *table, NSString *key, NSString *fallback) {
    NSArray<NSString *> *words = table[key];
    if (words.count < 2) {
        return fallback;
    }
    return [ThinnyInterfaceLanguage() isEqualToString:@"en"] ? words[1] : words[0];
}

static NSDictionary<NSString *, NSArray<NSString *> *> *ThinnyChibiNames(void) {
    return @{
        @"slime": @[ @"Slime", @"Slime" ],
        @"sprout": @[ @"Slime Pousse", @"Sprout Slime" ],
        @"cat": @[ @"Chat", @"Cat" ],
        @"robot": @[ @"Robot", @"Robot" ],
        @"ghost": @[ @"Fant\u00f4me", @"Ghost" ],
        @"bunny": @[ @"Lapin", @"Bunny" ],
    };
}

static NSDictionary<NSString *, NSArray<NSString *> *> *ThinnyChibiClipWords(void) {
    return @{
        // The gestures of the chibis drawn in code.
        @"hop": @[ @"Saut", @"Hop" ],
        @"cheer": @[ @"Joie", @"Cheer" ],
        @"shake": @[ @"Tremble", @"Shake" ],
        @"startle": @[ @"Sursaut", @"Startle" ],
        @"nod": @[ @"Acquiesce", @"Nod" ],
        @"wiggle": @[ @"Ondule", @"Wiggle" ],
        @"peek": @[ @"Regarde autour", @"Look around" ],
        @"stretch": @[ @"S'\u00e9tire", @"Stretch" ],
        @"turn": @[ @"Tourne", @"Turn" ],
        @"bounce": @[ @"Rebond", @"Bounce" ],
        // The sheets of the pack.
        @"rest": @[ @"Repos", @"Rest" ],
        @"leap": @[ @"Bond", @"Leap" ],
        @"hurt": @[ @"Blessure", @"Hurt" ],
        @"sleep": @[ @"Sommeil", @"Sleep" ],
    };
}

NSString *ThinnyChibiName(NSString *identifier) {
    return ThinnyChibiWordIn(ThinnyChibiNames(), ThinnyChibiIdentifier(identifier), ThinnyChibiIdentifier(identifier));
}

NSString *ThinnyChibiClipName(NSString *clip) {
    return ThinnyChibiWordIn(ThinnyChibiClipWords(), clip, clip);
}

NSString *ThinnyChibiWord(void) {
    return @"Chibi";
}

NSString *ThinnyChibiAnimationWord(void) {
    return @"Animation";
}

#pragma mark - Events

ThinnyChibiEvent const ThinnyChibiEventWork = @"work";
ThinnyChibiEvent const ThinnyChibiEventDone = @"done";
ThinnyChibiEvent const ThinnyChibiEventFailed = @"failed";
ThinnyChibiEvent const ThinnyChibiEventApproval = @"approval";
ThinnyChibiEvent const ThinnyChibiEventListening = @"listening";

static NSInteger ThinnyChibiCountStatus(NSArray<ThinnySessionItem *> *sessions, NSString *status) {
    NSInteger count = 0;
    for (ThinnySessionItem *session in sessions) {
        if ([session.status isEqualToString:status]) {
            count += 1;
        }
    }
    return count;
}

// A daemon that counts nothing still lists them: its list is not contradicted.
static NSInteger ThinnyChibiRunning(ThinnySlimeState *state) {
    return MAX(state.runningCount, ThinnyChibiCountStatus(state.activeSessions, @"running"));
}

static NSInteger ThinnyChibiFailed(ThinnySlimeState *state) {
    return MAX(state.errorCount, ThinnyChibiCountStatus(state.activeSessions, @"error"));
}

static NSInteger ThinnyChibiApprovals(ThinnySlimeState *state) {
    return MAX(state.pendingApprovalCount, (NSInteger)state.pendingApprovals.count);
}

ThinnyChibiEvent ThinnyChibiEventBetween(ThinnySlimeState *before, ThinnySlimeState *after) {
    if (!before || !after) {
        return nil;
    }
    if (ThinnyChibiFailed(after) > ThinnyChibiFailed(before)) {
        return ThinnyChibiEventFailed;
    }
    if (ThinnyChibiApprovals(after) > ThinnyChibiApprovals(before)) {
        return ThinnyChibiEventApproval;
    }
    // The last work ended, and nothing failed meanwhile.
    if (ThinnyChibiRunning(before) > 0 && ThinnyChibiRunning(after) == 0) {
        return ThinnyChibiEventDone;
    }
    if (ThinnyChibiRunning(after) > ThinnyChibiRunning(before)) {
        return ThinnyChibiEventWork;
    }
    return nil;
}

#pragma mark - Gestures

// A gesture is a line of keys. Each key says where the body stands at a moment of the gesture, as a
// share of its length; between two keys every value follows the curve of the console. A move from one
// key to the next lasts 200 ms at the most (a test holds it), and the line starts and ends at rest,
// so a gesture can follow or cut another. Up is positive for dy; the scales are about the line the
// body stands on; sway carries the parts that follow the body (the ears, the tail, the antenna, the
// hem), from -1 to 1. The view is the square of 128 points and the tallest chibi is the bunny, 75
// points from its foot to the tip of its ears: every key keeps sy * 75 + dy under 89, so nothing is
// cut by the top of the view. The tables are the same as GESTURE_KEYS of the shared package.
#define THINNY_KEY(t, dx, dy, sx, sy, rot, sway, lid, look) { t, dx, dy, sx, sy, rot, sway, lid, look }

typedef struct {
    CGFloat t;
    CGFloat dx;
    CGFloat dy;
    CGFloat sx;
    CGFloat sy;
    CGFloat rotate;
    CGFloat sway;
    CGFloat lid;
    CGFloat look;
} ThinnyGestureKey;

typedef struct {
    __unsafe_unretained NSString *identifier;
    /// The length of the gesture, in seconds: the same as GESTURE_SECONDS of the shared package.
    NSTimeInterval seconds;
    ThinnyChibiFace face;
    const ThinnyGestureKey *keys;
    NSInteger count;
} ThinnyGesture;

static const ThinnyGestureKey kKeysHop[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.14, 0, 0, 1.12, 0.86, 0, -0.85, 0, 0),   // it crouches
    THINNY_KEY(0.36, 0, 8, 0.92, 1.06, 0, 1.0, 0, 0),     // it rises, drawn out
    THINNY_KEY(0.57, 0, 9, 1.00, 1.01, 0, 0.4, 0, 0),     // the top of the jump
    THINNY_KEY(0.74, 0, 0, 1.16, 0.84, 0, -0.75, 0, 0),   // it lands, wide and low
    THINNY_KEY(0.93, 0, 0, 0.96, 1.04, 0, 0.3, 0, 0),     // it springs back
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysCheer[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.10, 0, 0, 1.10, 0.88, 0, -0.75, 0, 0),
    THINNY_KEY(0.27, 0, 8, 0.93, 1.06, -6, 0.9, 0, 0),
    THINNY_KEY(0.44, 0, 0, 1.12, 0.88, 0, -0.6, 0, 0),
    THINNY_KEY(0.56, 0, 0, 0.96, 1.05, 0, 0.5, 0, 0),
    THINNY_KEY(0.71, 0, 6, 0.96, 1.07, 6, 0.75, 0, 0),    // a second jump, to the other side
    THINNY_KEY(0.88, 0, 0, 1.10, 0.90, 0, -0.5, 0, 0),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysShake[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.12, -5, 0, 0.97, 1.03, -6, 0.6, 0, 0),
    THINNY_KEY(0.28, 5, 0, 0.97, 1.03, 6, -0.6, 0, 0),
    THINNY_KEY(0.44, -4, 0, 0.97, 1.03, -5, 0.5, 0, 0),
    THINNY_KEY(0.60, 4, 0, 0.97, 1.03, 4, -0.5, 0, 0),
    THINNY_KEY(0.76, -2, 0, 0.99, 1.01, -2, 0.25, 0, 0),
    THINNY_KEY(0.88, 1, 0, 1.00, 1.00, 1, -0.1, 0, 0),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysStartle[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.14, 0, 0, 1.14, 0.84, 0, -1.0, 0, 0),
    THINNY_KEY(0.43, 0, 10, 0.90, 1.04, 0, 1.0, 0, 0),    // higher than a hop: it jumps
    THINNY_KEY(0.71, 0, 0, 1.18, 0.82, 0, -0.85, 0, 0),
    THINNY_KEY(0.86, 0, 0, 0.96, 1.04, 0, 0.4, 0, 0),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysNod[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.18, 0, -2, 1.06, 0.94, 0, 0.5, 0, 0),    // it dips forward
    THINNY_KEY(0.36, 0, 1, 0.98, 1.02, 0, -0.35, 0, 0),
    THINNY_KEY(0.54, 0, -2, 1.06, 0.94, 0, 0.5, 0, 0),
    THINNY_KEY(0.75, 0, 0, 0.98, 1.02, 0, -0.25, 0, 0),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysWiggle[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.16, 0, 0, 1.00, 1.00, -9, -1.0, 0, 0),
    THINNY_KEY(0.38, 0, 0, 1.00, 1.00, 9, 1.0, 0, 0),
    THINNY_KEY(0.60, 0, 0, 1.00, 1.00, -7, -0.75, 0, 0),
    THINNY_KEY(0.80, 0, 0, 1.00, 1.00, 5, 0.55, 0, 0),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysPeek[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.12, -1, 0, 1.00, 1.00, -5, -0.5, 0, -1), // it looks to its left
    THINNY_KEY(0.42, -1, 0, 1.00, 1.00, -5, -0.5, 0, -1),
    THINNY_KEY(0.56, 1, 0, 1.00, 1.00, 5, 0.5, 0, 1),     // then to its right
    THINNY_KEY(0.90, 1, 0, 1.00, 1.00, 5, 0.5, 0, 1),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysStretch[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.16, 0, 0, 1.10, 0.90, 0, -0.75, 0.2, 0),
    THINNY_KEY(0.31, 0, 2, 0.99, 1.02, 0, 0, 0.6, 0),
    THINNY_KEY(0.46, 0, 3, 0.90, 1.12, 0, 0.85, 1, 0),    // drawn out, eyes shut
    THINNY_KEY(0.66, 0, 3, 0.92, 1.10, 0, 0.6, 1, 0),
    THINNY_KEY(0.84, 0, 0, 1.06, 0.95, 0, -0.35, 0, 0),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysTurn[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.12, 0, 0, 0.86, 1.03, -5, -0.5, 0, 0),
    THINNY_KEY(0.25, 0, 0, 0.72, 1.05, -10, -0.85, 0, 0),
    THINNY_KEY(0.37, 0, 0, 0.38, 1.07, -5, -0.45, 0, 0),
    THINNY_KEY(0.50, 0, 0, 0.06, 1.08, 0, 0, 0, 0),       // seen edge-on: it has turned
    THINNY_KEY(0.62, 0, 0, 0.38, 1.07, 5, 0.45, 0, 0),
    THINNY_KEY(0.75, 0, 0, 0.72, 1.05, 10, 0.85, 0, 0),
    THINNY_KEY(0.87, 0, 0, 0.86, 1.03, 5, 0.5, 0, 0),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

static const ThinnyGestureKey kKeysBounce[] = {
    THINNY_KEY(0.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
    THINNY_KEY(0.12, 0, 0, 1.08, 0.90, 0, -0.6, 0, 0),
    THINNY_KEY(0.30, 0, 5, 0.96, 1.05, 0, 0.5, 0, 0),     // each bounce is lower
    THINNY_KEY(0.42, 0, 0, 1.08, 0.90, 0, -0.5, 0, 0),
    THINNY_KEY(0.56, 0, 3, 0.98, 1.03, 0, 0.35, 0, 0),
    THINNY_KEY(0.66, 0, 0, 1.06, 0.93, 0, -0.35, 0, 0),
    THINNY_KEY(0.78, 0, 1.5, 1.00, 1.01, 0, 0.2, 0, 0),
    THINNY_KEY(0.88, 0, 0, 1.03, 0.97, 0, -0.1, 0, 0),
    THINNY_KEY(1.00, 0, 0, 1.00, 1.00, 0, 0, 0, 0),
};

#define THINNY_GESTURE(identifier, seconds, face, keys) \
    { identifier, seconds, face, keys, (NSInteger)(sizeof(keys) / sizeof(keys[0])) }

static const ThinnyGesture kGestures[] = {
    THINNY_GESTURE(@"hop", 0.84, ThinnyChibiFaceMood, kKeysHop),
    THINNY_GESTURE(@"cheer", 0.96, ThinnyChibiFaceHappy, kKeysCheer),
    THINNY_GESTURE(@"shake", 0.60, ThinnyChibiFaceSquint, kKeysShake),
    THINNY_GESTURE(@"startle", 0.56, ThinnyChibiFaceWide, kKeysStartle),
    THINNY_GESTURE(@"nod", 0.56, ThinnyChibiFaceMood, kKeysNod),
    THINNY_GESTURE(@"wiggle", 0.80, ThinnyChibiFaceMood, kKeysWiggle),
    THINNY_GESTURE(@"peek", 1.04, ThinnyChibiFaceMood, kKeysPeek),
    THINNY_GESTURE(@"stretch", 0.96, ThinnyChibiFaceMood, kKeysStretch),
    THINNY_GESTURE(@"turn", 0.80, ThinnyChibiFaceMood, kKeysTurn),
    THINNY_GESTURE(@"bounce", 0.64, ThinnyChibiFaceMood, kKeysBounce),
};

static const ThinnyGesture *ThinnyGestureFor(NSString *clip) {
    for (NSUInteger index = 0; index < sizeof(kGestures) / sizeof(kGestures[0]); index += 1) {
        if ([kGestures[index].identifier isEqualToString:clip ?: @""]) {
            return &kGestures[index];
        }
    }
    return NULL;
}

ThinnyChibiPose ThinnyChibiRest(void) {
    return (ThinnyChibiPose){0, 0, 1, 1, 0, 0, 0, 0, ThinnyChibiFaceMood};
}

NSTimeInterval ThinnyChibiClipDuration(NSString *chibi, NSString *clip) {
    ThinnyChibiInfo *info = ThinnyChibiInfoFor(chibi);
    if (![info.clips containsObject:clip ?: @""]) {
        return 0;
    }
    // A clip of the pack lasts as long as its sheet, even when a gesture drawn in code has the same
    // name (the hop of the pack walks, the hop of the others jumps).
    if (info.sheets) {
        ThinnyChibiSheetInfo sheet = ThinnyChibiSheetInfoFor(ThinnyChibiSheetForClip(clip) ?: @"");
        return sheet.frames / sheet.fps;
    }
    const ThinnyGesture *gesture = ThinnyGestureFor(clip);
    return gesture ? gesture->seconds : 0;
}

// The curve of the console, cubic-bezier(0.2, 0, 0, 1): the time of the point whose x is t, read on y.
static CGFloat ThinnyChibiEase(CGFloat t) {
    t = MIN(1.0, MAX(0.0, t));
    CGFloat low = 0.0;
    CGFloat high = 1.0;
    for (NSInteger step = 0; step < 18; step += 1) {
        CGFloat u = (low + high) / 2.0;
        CGFloat x = 0.6 * u * (1.0 - u) * (1.0 - u) + u * u * u;
        if (x < t) {
            low = u;
        } else {
            high = u;
        }
    }
    CGFloat u = (low + high) / 2.0;
    return 3.0 * (1.0 - u) * u * u + u * u * u;
}

ThinnyChibiPose ThinnyChibiGesturePose(NSString *clip, NSTimeInterval elapsed) {
    const ThinnyGesture *gesture = ThinnyGestureFor(clip);
    if (!gesture || elapsed <= 0 || elapsed >= gesture->seconds) {
        return ThinnyChibiRest();
    }
    CGFloat moment = (CGFloat)(elapsed / gesture->seconds);
    const ThinnyGestureKey *from = &gesture->keys[0];
    const ThinnyGestureKey *to = &gesture->keys[gesture->count - 1];
    for (NSInteger index = 1; index < gesture->count; index += 1) {
        if (gesture->keys[index].t >= moment) {
            from = &gesture->keys[index - 1];
            to = &gesture->keys[index];
            break;
        }
    }
    CGFloat span = to->t - from->t;
    CGFloat u = span > 0.00001 ? ThinnyChibiEase((moment - from->t) / span) : 1.0;
    ThinnyChibiPose pose;
    pose.dx = from->dx + (to->dx - from->dx) * u;
    pose.dy = from->dy + (to->dy - from->dy) * u;
    pose.sx = from->sx + (to->sx - from->sx) * u;
    pose.sy = from->sy + (to->sy - from->sy) * u;
    pose.rotate = from->rotate + (to->rotate - from->rotate) * u;
    pose.sway = from->sway + (to->sway - from->sway) * u;
    pose.lid = from->lid + (to->lid - from->lid) * u;
    pose.look = from->look + (to->look - from->look) * u;
    pose.face = gesture->face;
    return pose;
}

NSArray<NSValue *> *ThinnyChibiGestureKeys(NSString *clip) {
    const ThinnyGesture *gesture = ThinnyGestureFor(clip);
    if (!gesture) {
        return @[];
    }
    NSMutableArray<NSValue *> *keys = [NSMutableArray arrayWithCapacity:(NSUInteger)gesture->count];
    for (NSInteger index = 0; index < gesture->count; index += 1) {
        const ThinnyGestureKey *held = &gesture->keys[index];
        ThinnyChibiKey key;
        key.time = (CGFloat)gesture->seconds * held->t;
        key.pose = (ThinnyChibiPose){held->dx, held->dy, held->sx, held->sy, held->rotate, held->sway, held->lid, held->look,
                                     gesture->face};
        [keys addObject:[NSValue value:&key withObjCType:@encode(ThinnyChibiKey)]];
    }
    return keys;
}

BOOL ThinnyChibiPoseHidesFace(ThinnyChibiPose pose) {
    return pose.sx < 0.35;
}

#pragma mark - Sheets

// The pack of SpriteCanvas (https://spritecanvas.com/free-sprite-sheets/), published under CC0 1.0:
// a green slime with a leaf, facing left, five sheets of cells of 178 x 164 pixels, eight on a row,
// the foot of the character at 104, 153 in its cell. The files live with the interface of the console
// (packages/ui/public/chibis/sprout), which the bundle carries once for the two.
static const CGFloat kSheetCellWidth = 178.0;
static const CGFloat kSheetCellHeight = 164.0;
static const NSInteger kSheetPerRow = 8;
static const CGPoint kSheetPivot = {104.0, 153.0};

// The foot of the drawn Slime: the base of its body, two points under its centre.
const CGPoint ThinnyChibiSheetFoot = {64.0, 36.0};
// The scale of each sheet in the view, in points a pixel: the largest at which every frame of the
// sheet stands inside the frame the console draws around a figure (24 to 112 across, 30 to 114 up,
// of the square, the foot on ThinnyChibiSheetFoot), so that the Slime Pousse fills its place in the
// window as the chibis drawn in code do. The sheets where the slime jumps or lunges are drawn
// smaller than the others, and reached through a zoom (ThinnyChibiSheetScaleAt). The page holds the
// same rates (AVATAR_SHEETS, in @thinnytt/shared), and a test reads that the two agree.
static const CGFloat kSheetScaleCalm = 0.65;
static const CGFloat kSheetScaleJump = 0.52;
// The length of that zoom, at the start of a clip and at its end.
static const NSTimeInterval kSheetZoom = 0.15;

static CGFloat ThinnyChibiEase(CGFloat t);

NSArray<NSString *> *ThinnyChibiSheets(void) {
    return @[@"idle", @"walk", @"attack", @"hurt", @"death"];
}

ThinnyChibiSheetInfo ThinnyChibiSheetInfoFor(NSString *sheet) {
    ThinnyChibiSheetInfo info = {0, 0, CGSizeMake(kSheetCellWidth, kSheetCellHeight), kSheetPerRow, CGSizeZero, kSheetPivot, kSheetScaleCalm};
    if ([sheet isEqualToString:@"idle"]) {
        info.frames = 35;
        info.fps = 8;
    } else if ([sheet isEqualToString:@"walk"]) {
        info.frames = 12;
        info.fps = 12;
        info.scale = kSheetScaleJump;
    } else if ([sheet isEqualToString:@"attack"]) {
        info.frames = 21;
        info.fps = 16;
        info.scale = kSheetScaleJump;
    } else if ([sheet isEqualToString:@"hurt"]) {
        info.frames = 8;
        info.fps = 16;
    } else if ([sheet isEqualToString:@"death"]) {
        info.frames = 21;
        info.fps = 14;
    }
    NSInteger columns = MIN(info.frames, kSheetPerRow);
    NSInteger rows = (NSInteger)ceil((CGFloat)MAX(1, info.frames) / (CGFloat)kSheetPerRow);
    info.sheet = CGSizeMake(columns * kSheetCellWidth, rows * kSheetCellHeight);
    return info;
}

NSString *ThinnyChibiSheetForClip(NSString *clip) {
    NSDictionary<NSString *, NSString *> *sheets = @{
        @"rest": @"idle", @"hop": @"walk", @"leap": @"attack", @"hurt": @"hurt", @"sleep": @"death",
    };
    return sheets[clip ?: @""];
}

CGRect ThinnyChibiSheetFrameRect(NSString *sheet, NSInteger index) {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(sheet);
    NSInteger frame = MAX((NSInteger)0, MIN(info.frames - 1, index));
    return CGRectMake((frame % kSheetPerRow) * kSheetCellWidth, (frame / kSheetPerRow) * kSheetCellHeight,
                      kSheetCellWidth, kSheetCellHeight);
}

// Where every frame of a sheet is drawn in the view of 128 points: one place for all of them, the
// foot of the character on ThinnyChibiSheetFoot. A frame carries there the pixels of its rectangle
// in its sheet.
CGRect ThinnyChibiSheetCellRectInViewAt(NSString *sheet, CGFloat scale) {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(sheet);
    return CGRectMake(ThinnyChibiSheetFoot.x - info.pivot.x * scale,
                      ThinnyChibiSheetFoot.y - (info.cell.height - info.pivot.y) * scale,
                      info.cell.width * scale,
                      info.cell.height * scale);
}

CGRect ThinnyChibiSheetCellRectInView(NSString *sheet) {
    return ThinnyChibiSheetCellRectInViewAt(sheet, ThinnyChibiSheetInfoFor(sheet).scale);
}

CGFloat ThinnyChibiRestScale(void) {
    return ThinnyChibiSheetInfoFor(@"idle").scale;
}

CGFloat ThinnyChibiSheetScaleAt(NSString *sheet, NSTimeInterval elapsed, NSTimeInterval duration) {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(sheet);
    CGFloat rest = ThinnyChibiRestScale();
    if (info.scale == rest || duration <= 0) {
        return info.scale > 0 ? info.scale : rest;
    }
    // The sheet's scale is reached from the scale of rest over the first moments of the clip, and
    // left the same way over the last ones.
    CGFloat place = 1.0;
    if (elapsed < kSheetZoom) {
        place = ThinnyChibiEase((CGFloat)(elapsed / kSheetZoom));
    } else if (duration - elapsed < kSheetZoom) {
        place = ThinnyChibiEase((CGFloat)(MAX(0.0, duration - elapsed) / kSheetZoom));
    }
    return rest + (info.scale - rest) * place;
}

NSInteger ThinnyChibiSheetFrame(NSString *sheet, NSTimeInterval elapsed, BOOL loop) {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(sheet);
    if (info.frames <= 0 || elapsed < 0) {
        return 0;
    }
    NSInteger frame = (NSInteger)floor(elapsed * info.fps);
    if (!loop) {
        return MIN(info.frames - 1, frame);
    }
    return frame % info.frames;
}

#pragma mark - The tone of the pack

static CGFloat ThinnyChibiChannel(ThinnySlimeTone tone, NSInteger channel) {
    return (CGFloat)((tone >> ((2 - channel) * 8)) & 0xFF) / 255.0;
}

static CGFloat ThinnyChibiLuminance(ThinnySlimeTone tone) {
    return 0.2126 * ThinnyChibiChannel(tone, 0) + 0.7152 * ThinnyChibiChannel(tone, 1) + 0.0722 * ThinnyChibiChannel(tone, 2);
}

ThinnyChibiTint ThinnyChibiTintFor(ThinnySlimeTone tone) {
    ThinnyChibiTint tint;
    CGFloat mid = ThinnyChibiLuminance(tone);
    for (NSInteger level = 0; level < 256; level += 1) {
        CGFloat luminance = (CGFloat)level / 255.0;
        for (NSInteger channel = 0; channel < 3; channel += 1) {
            CGFloat ink = ThinnyChibiChannel(ThinnySlimeToneInk, channel);
            CGFloat colour = ThinnyChibiChannel(tone, channel);
            CGFloat ivory = ThinnyChibiChannel(ThinnySlimeToneIvory, channel);
            CGFloat value;
            if (mid < 0.02) {
                // A tone without light: ink to ivory in one straight step.
                value = ink + (ivory - ink) * luminance;
            } else if (luminance <= mid) {
                value = ink + (colour - ink) * (luminance / mid);
            } else {
                value = colour + (ivory - colour) * ((luminance - mid) / (1.0 - mid));
            }
            tint.rgb[level][channel] = (uint8_t)lrint(MIN(1.0, MAX(0.0, value)) * 255.0);
        }
    }
    return tint;
}
