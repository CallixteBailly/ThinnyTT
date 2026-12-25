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
        // The sheets of a pack, then the gestures its body plays over the sheet of its mood.
        NSArray<NSString *> *packClips = @[@"rest", @"hop", @"leap", @"hurt", @"sleep", @"wiggle", @"peek", @"stretch", @"turn", @"bounce"];
        // At rest a pack walks, attacks and stirs its body. The flying eye has no walk apart from its
        // flight, the sheet it rests on: a clip of it would change nothing.
        NSArray<NSString *> *packIdle = @[@"hop", @"leap", @"wiggle", @"peek", @"stretch", @"turn", @"bounce"];
        NSArray<NSString *> *eyeIdle = @[@"leap", @"wiggle", @"peek", @"stretch", @"turn", @"bounce"];
        NSDictionary<NSString *, NSString *> *packEvents = @{
            @"work": @"hop", @"done": @"leap", @"failed": @"hurt", @"approval": @"hop", @"listening": @"rest",
        };
        ThinnyChibiInfo *slime = ThinnyChibiMake(@"slime", NO, ThinnyChibiGestures(), ThinnyChibiGesturesOfRest(), ThinnyChibiGestureEvents());
        // The five packs of SpriteCanvas (CC0), painted the same way: their five sheets answer the
        // same events.
        ThinnyChibiInfo *sprout = ThinnyChibiMake(@"sprout", YES, packClips, packIdle, packEvents);
        ThinnyChibiInfo *mushroom = ThinnyChibiMake(@"mushroom", YES, packClips, packIdle, packEvents);
        ThinnyChibiInfo *king = ThinnyChibiMake(@"king", YES, packClips, packIdle, packEvents);
        ThinnyChibiInfo *mech = ThinnyChibiMake(@"mech", YES, packClips, packIdle, packEvents);
        ThinnyChibiInfo *golem = ThinnyChibiMake(@"golem", YES, packClips, packIdle, packEvents);
        // The four monsters of LuizMelo (CC0), in pixel art: four or five sheets, the same events.
        ThinnyChibiInfo *pixGoblin = ThinnyChibiMake(@"pix-goblin", YES, packClips, packIdle, packEvents);
        ThinnyChibiInfo *pixMushroom = ThinnyChibiMake(@"pix-mushroom", YES, packClips, packIdle, packEvents);
        ThinnyChibiInfo *pixEye = ThinnyChibiMake(@"pix-eye", YES, packClips, eyeIdle, packEvents);
        ThinnyChibiInfo *pixSkeleton = ThinnyChibiMake(@"pix-skeleton", YES, packClips, packIdle, packEvents);
        ThinnyChibiInfo *cat = ThinnyChibiMake(@"cat", NO, ThinnyChibiGestures(), ThinnyChibiGesturesOfRest(), ThinnyChibiGestureEvents());
        ThinnyChibiInfo *robot = ThinnyChibiMake(@"robot", NO, ThinnyChibiGestures(), ThinnyChibiGesturesOfRest(), ThinnyChibiGestureEvents());
        ThinnyChibiInfo *ghost = ThinnyChibiMake(@"ghost", NO, ThinnyChibiGestures(), ThinnyChibiGesturesOfRest(), ThinnyChibiGestureEvents());
        ThinnyChibiInfo *bunny = ThinnyChibiMake(@"bunny", NO, ThinnyChibiGestures(), ThinnyChibiGesturesOfRest(), ThinnyChibiGestureEvents());
        // The order of the shared package: the Slime first (it is the default), the five packs, the
        // four in pixel art, then the four others drawn in code.
        all = @[ slime, sprout, mushroom, king, mech, golem, pixGoblin, pixMushroom, pixEye, pixSkeleton, cat, robot, ghost, bunny ];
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
        @"mushroom": @[ @"Champignon", @"Mushroom" ],
        @"king": @[ @"Slime Roi", @"King Slime" ],
        @"mech": @[ @"M\u00e9cha", @"Mech" ],
        @"golem": @[ @"Golem", @"Golem" ],
        @"pix-goblin": @[ @"Gobelin (pixel)", @"Goblin (pixel)" ],
        @"pix-mushroom": @[ @"Champignon (pixel)", @"Mushroom (pixel)" ],
        @"pix-eye": @[ @"\u0152il volant (pixel)", @"Flying eye (pixel)" ],
        @"pix-skeleton": @[ @"Squelette (pixel)", @"Skeleton (pixel)" ],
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
        // The sheets of the packs, by their part.
        @"rest": @[ @"Repos", @"Rest" ],
        @"leap": @[ @"Bond", @"Leap" ],
        @"hurt": @[ @"Blessure", @"Hurt" ],
        @"sleep": @[ @"Sommeil", @"Sleep" ],
    };
}

// The words of the clips of the packs whose sheets say more than a hop; the others read the table above.
static NSDictionary<NSString *, NSDictionary<NSString *, NSArray<NSString *> *> *> *ThinnyChibiPackClipWords(void) {
    return @{
        @"mushroom": @{ @"hop": @[ @"Trot", @"Trot" ], @"leap": @[ @"Attaque", @"Attack" ] },
        @"king": @{ @"hop": @[ @"Bond", @"Hop" ], @"leap": @[ @"Fente", @"Split" ], @"hurt": @[ @"Tape", @"Slam" ] },
        @"mech": @{
            @"hop": @[ @"Marche", @"March" ],
            @"leap": @[ @"Tir", @"Shot" ],
            @"hurt": @[ @"Surchauffe", @"Overheat" ],
            @"sleep": @[ @"Extinction", @"Shutdown" ],
        },
        @"golem": @{ @"hop": @[ @"Marche", @"Walk" ], @"leap": @[ @"Attaque", @"Attack" ] },
        @"pix-goblin": @{ @"hop": @[ @"Course", @"Run" ], @"leap": @[ @"Attaque", @"Attack" ], @"hurt": @[ @"Coup re\u00e7u", @"Take hit" ] },
        @"pix-mushroom": @{ @"hop": @[ @"Course", @"Run" ], @"leap": @[ @"Attaque", @"Attack" ], @"hurt": @[ @"Coup re\u00e7u", @"Take hit" ] },
        @"pix-eye": @{ @"hop": @[ @"Vol", @"Flight" ], @"leap": @[ @"Attaque", @"Attack" ], @"hurt": @[ @"Coup re\u00e7u", @"Take hit" ] },
        @"pix-skeleton": @{ @"hop": @[ @"Marche", @"Walk" ], @"leap": @[ @"Attaque", @"Attack" ], @"hurt": @[ @"Coup re\u00e7u", @"Take hit" ] },
    };
}

NSString *ThinnyChibiName(NSString *identifier) {
    return ThinnyChibiWordIn(ThinnyChibiNames(), ThinnyChibiIdentifier(identifier), ThinnyChibiIdentifier(identifier));
}

NSString *ThinnyChibiClipName(NSString *chibi, NSString *clip) {
    NSDictionary *own = ThinnyChibiPackClipWords()[ThinnyChibiIdentifier(chibi)];
    NSArray<NSString *> *words = own[clip ?: @""] ?: ThinnyChibiClipWords()[clip ?: @""];
    // A clip without a name of its own is named by its identifier.
    if (words.count < 2) {
        return clip;
    }
    return [ThinnyInterfaceLanguage() isEqualToString:@"en"] ? words[1] : words[0];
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

// The curve of the console, cubic-bezier(0.2, 0, 0, 1): the time of the point whose x is t, read on y.
static CGFloat ThinnyChibiEase(CGFloat t);

NSTimeInterval ThinnyChibiClipDuration(NSString *chibi, NSString *clip) {
    ThinnyChibiInfo *info = ThinnyChibiInfoFor(chibi);
    if (![info.clips containsObject:clip ?: @""]) {
        return 0;
    }
    // A clip of the pack lasts as long as its sheet, even when a gesture drawn in code has the same
    // name (the hop of the pack walks, the hop of the others jumps). A gesture of its body, played
    // over the sheet of its mood, lasts as the gesture drawn in code.
    if (info.sheets) {
        NSString *sheet = ThinnyChibiSheetForClip(info.identifier, clip);
        if (sheet.length == 0) {
            const ThinnyGesture *over = ThinnyGestureFor(clip);
            return over ? over->seconds : 0;
        }
        ThinnyChibiSheetInfo infoOfSheet = ThinnyChibiSheetInfoFor(info.identifier, sheet);
        return infoOfSheet.frames / infoOfSheet.fps;
    }
    const ThinnyGesture *gesture = ThinnyGestureFor(clip);
    return gesture ? gesture->seconds : 0;
}

// The curve of the console, cubic-bezier(0.2, 0, 0, 1): the time of the point whose x is t, read on y.
// Forty halvings, as the page halves (consoleEase): past them the ends come out exact to the double,
// and a size read here is the size read there.
static CGFloat ThinnyChibiEase(CGFloat t) {
    if (t <= 0.0) {
        return 0.0;
    }
    if (t >= 1.0) {
        return 1.0;
    }
    CGFloat low = 0.0;
    CGFloat high = 1.0;
    for (NSInteger step = 0; step < 40; step += 1) {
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

#pragma mark - The life of a chibi left alone

BOOL ThinnyChibiFidgetsIn(NSString *mood) {
    return [mood isEqualToString:@"idle"] || [mood isEqualToString:@"working"] || [mood isEqualToString:@"thinking"];
}

NSArray<NSString *> *ThinnyChibiFidgetClips(NSString *chibi, NSString *mood) {
    if (!ThinnyChibiFidgetsIn(mood)) {
        return @[];
    }
    NSArray<NSString *> *idle = ThinnyChibiInfoFor(chibi).idleClips;
    if ([mood isEqualToString:@"idle"]) {
        return idle;
    }
    // While it works or thinks, a pack keeps the sheet of its mood: only the gestures of its body come.
    NSMutableArray<NSString *> *over = [NSMutableArray array];
    for (NSString *clip in idle) {
        if (ThinnyChibiSheetForClip(chibi, clip) == nil) {
            [over addObject:clip];
        }
    }
    return over;
}

BOOL ThinnyChibiClipIsSheet(NSString *chibi, NSString *clip) {
    return ThinnyChibiSheetForClip(chibi, clip) != nil;
}

CGAffineTransform ThinnyChibiSheetStand(ThinnyChibiPose pose) {
    // About the foot, in a square where y goes up: the body is brought to its foot, scaled there,
    // turned, then set back with its offset. Core Graphics applies the first transform of a
    // concatenation first.
    CGAffineTransform stand = CGAffineTransformMakeTranslation(-ThinnyChibiSheetFoot.x, -ThinnyChibiSheetFoot.y);
    stand = CGAffineTransformConcat(stand, CGAffineTransformMakeScale(pose.sx, pose.sy));
    stand = CGAffineTransformConcat(stand, CGAffineTransformMakeRotation(pose.rotate * (CGFloat)M_PI / 180.0));
    stand = CGAffineTransformConcat(stand, CGAffineTransformMakeTranslation(ThinnyChibiSheetFoot.x + pose.dx, ThinnyChibiSheetFoot.y + pose.dy));
    return stand;
}

#pragma mark - Sheets

// The packs of SpriteCanvas (https://spritecanvas.com/free-sprite-sheets/), published under CC0 1.0:
// five characters painted the same way, five sheets each (a rest, a move, an attack, a pain, an
// end), eight cells on a row. Then the four monsters of LuizMelo
// (https://luizmelo.itch.io/monsters-creatures-fantasy), under CC0 1.0 too: drawn in pixel art, to
// the pixel, in cells of 150 x 150, four to eight frames on a single row, and drawn without
// smoothing (ThinnyChibiPackIsCrisp). The files live with the interface of the console
// (packages/ui/public/chibis/<id>/<file>-<sheet>.png), which the bundle carries once for the two.
// The page holds the same table (PACKS, in @thinnytt/shared), and a test reads that the two agree.
static const NSInteger kSheetPerRow = 8;

// The foot of the drawn Slime: the base of its body, two points under its centre.
const CGPoint ThinnyChibiSheetFoot = {64.0, 36.0};
// The length of the zoom that reaches the scale of a sheet, at the start of a clip, at its end, and
// at the start of a mood.
static const NSTimeInterval kSheetZoom = 0.15;

static NSDictionary *SheetEntry(NSString *name, NSInteger frames, CGFloat fps,
                                CGFloat cellWidth, CGFloat cellHeight, CGFloat pivotX, CGFloat pivotY, CGFloat scale) {
    return @{
        @"name": name,
        @"frames": @(frames),
        @"fps": @(fps),
        @"cell": [NSValue valueWithSize:CGSizeMake(cellWidth, cellHeight)],
        @"pivot": [NSValue valueWithPoint:CGPointMake(pivotX, pivotY)],
        @"scale": @(scale),
    };
}

static NSArray<NSDictionary *> *SlimePousseSheets(void) {
    // The Slime Pousse: a slime with a leaf, facing left, cells of 178 x 164.
    return @[
        SheetEntry(@"idle", 35, 8, 178, 164, 104, 153, 0.65),
        SheetEntry(@"walk", 12, 12, 178, 164, 104, 153, 0.52),
        SheetEntry(@"attack", 21, 16, 178, 164, 104, 153, 0.52),
        SheetEntry(@"hurt", 8, 16, 178, 164, 104, 153, 0.65),
        SheetEntry(@"death", 21, 14, 178, 164, 104, 153, 0.65),
    ];
}

static NSArray<NSDictionary *> *MushroomSheets(void) {
    // The Mushroom: a grumpy red cap, facing left, cells of 221 x 156. Its cap falls to the right
    // when it ends: that sheet is drawn smaller, and it wilts away.
    return @[
        SheetEntry(@"idle", 21, 5, 221, 156, 102, 143, 0.55),
        SheetEntry(@"walk", 12, 12, 221, 156, 102, 143, 0.55),
        SheetEntry(@"attack", 19, 16, 221, 156, 102, 143, 0.55),
        SheetEntry(@"hurt", 11, 18, 221, 156, 102, 143, 0.55),
        SheetEntry(@"death", 17, 16, 221, 156, 102, 143, 0.42),
    ];
}

static NSArray<NSDictionary *> *KingSheets(void) {
    // The King Slime: an emerald slime with a crown and an angry face, cells of 256 x 256.
    return @[
        SheetEntry(@"idle", 10, 8, 256, 256, 128, 224, 0.32),
        SheetEntry(@"hop", 8, 12, 256, 256, 128, 224, 0.32),
        SheetEntry(@"split", 8, 12, 256, 256, 128, 224, 0.32),
        SheetEntry(@"slam", 10, 14, 256, 256, 128, 224, 0.32),
        SheetEntry(@"death", 10, 12, 256, 256, 128, 224, 0.32),
    ];
}

static NSArray<NSDictionary *> *MechSheets(void) {
    // The Mech: a scout mech in yellow and black, facing right, cells of 256 x 256.
    return @[
        SheetEntry(@"idle", 10, 8, 256, 256, 128, 224, 0.39),
        SheetEntry(@"march", 8, 10, 256, 256, 128, 224, 0.38),
        SheetEntry(@"laser", 10, 14, 256, 256, 128, 224, 0.38),
        SheetEntry(@"overheat", 8, 12, 256, 256, 128, 224, 0.39),
        SheetEntry(@"shutdown", 10, 12, 256, 256, 128, 224, 0.38),
    ];
}

static NSArray<NSDictionary *> *GolemSheets(void) {
    // The Golem: mossy stone around an amber core, cells of 288 x 301. Its fall spreads to the left:
    // that sheet is drawn smaller, and its rubble stays inside the frame of the console.
    return @[
        SheetEntry(@"idle", 21, 5, 288, 301, 149, 271, 0.35),
        SheetEntry(@"walk", 20, 10, 288, 301, 149, 271, 0.31),
        SheetEntry(@"attack", 28, 15, 288, 301, 149, 271, 0.25),
        SheetEntry(@"hurt", 8, 15, 288, 301, 149, 271, 0.33),
        SheetEntry(@"death", 24, 15, 288, 301, 149, 271, 0.27),
    ];
}

// The four monsters of LuizMelo, in cells of 150 x 150 and drawn to the pixel. They take no other
// rates than 1.5 and 1: a pixel of a sheet covers then exactly three and two pixels of a Retina
// screen, and stays square.

static NSArray<NSDictionary *> *PixGoblinSheets(void) {
    // The Goblin: its slash runs from one edge of the square to the other, and it falls to the right
    // when it ends. Those two sheets are drawn at 1, or the window would cut them.
    return @[
        SheetEntry(@"idle", 4, 6, 150, 150, 75, 101, 1.5),
        SheetEntry(@"run", 8, 12, 150, 150, 75, 101, 1.5),
        SheetEntry(@"attack", 8, 12, 150, 150, 75, 101, 1.0),
        SheetEntry(@"takehit", 4, 12, 150, 150, 75, 101, 1.5),
        SheetEntry(@"death", 4, 8, 150, 150, 75, 101, 1.0),
    ];
}

static NSArray<NSDictionary *> *PixMushroomSheets(void) {
    // The Mushroom: it is knocked down to the left when it is hit. That sheet is drawn at 1, or it
    // would pass the frame of the console.
    return @[
        SheetEntry(@"idle", 4, 6, 150, 150, 76, 101, 1.5),
        SheetEntry(@"run", 8, 12, 150, 150, 76, 101, 1.5),
        SheetEntry(@"attack", 8, 12, 150, 150, 76, 101, 1.5),
        SheetEntry(@"takehit", 4, 12, 150, 150, 76, 101, 1.0),
        SheetEntry(@"death", 4, 8, 150, 150, 76, 101, 1.5),
    ];
}

static NSArray<NSDictionary *> *PixEyeSheets(void) {
    // The Flying Eye: no walk, it flies at rest as at work, eight pixels above the floor. Its four
    // sheets are drawn at the same rate: it never changes size.
    return @[
        SheetEntry(@"flight", 8, 10, 150, 150, 76.5, 101, 1.5),
        SheetEntry(@"attack", 8, 12, 150, 150, 76.5, 101, 1.5),
        SheetEntry(@"takehit", 4, 12, 150, 150, 76.5, 101, 1.5),
        SheetEntry(@"death", 4, 8, 150, 150, 76.5, 101, 1.5),
    ];
}

static NSArray<NSDictionary *> *PixSkeletonSheets(void) {
    // The Skeleton: the tallest of the four; drawn at 1.5, its raised sword reaches the top of the
    // frame. Its foot stands two pixels right of the middle of its figure, so that the whole of it,
    // the sword included, sits at the centre. Its slash is long, and it is knocked down and falls
    // wide: those three sheets are drawn at 1, or the window would cut them.
    return @[
        SheetEntry(@"idle", 4, 6, 150, 150, 84, 101, 1.5),
        SheetEntry(@"walk", 4, 8, 150, 150, 84, 101, 1.5),
        SheetEntry(@"attack", 8, 12, 150, 150, 84, 101, 1.0),
        SheetEntry(@"takehit", 4, 12, 150, 150, 84, 101, 1.0),
        SheetEntry(@"death", 4, 8, 150, 150, 84, 101, 1.0),
    ];
}

// The table of the packs: the first word of their files, their sheets in the order of the parts (a
// rest, a move, an attack, a pain, an end), the name each part plays, the centre of their mark in
// the square of 128 points, on the upper right of the head and clear of the face, and whether they
// are drawn in pixel art. The scale of each sheet is the largest round rate that keeps every frame
// inside the frame the console draws around a figure (24 to 112 across, 30 to 114 up, the foot on
// ThinnyChibiSheetFoot), read on the pixels of the sheets: the sheet of the attack alone may pass
// that frame, never the square. The sheets where a character jumps, strikes wide or falls are drawn
// smaller than the others, and reached through a zoom.
static NSDictionary *PackTable(void) {
    static NSDictionary *table = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        table = @{
            @"sprout": @{
                @"file": @"slime",
                @"sheets": SlimePousseSheets(),
                @"roles": @[ @"idle", @"walk", @"attack", @"hurt", @"death" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(88.0, 104.0)],
                @"crisp": @NO,
            },
            @"mushroom": @{
                @"file": @"mushroom",
                @"sheets": MushroomSheets(),
                @"roles": @[ @"idle", @"walk", @"attack", @"hurt", @"death" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(90.0, 106.0)],
                @"crisp": @NO,
            },
            @"king": @{
                @"file": @"slime-boss",
                @"sheets": KingSheets(),
                @"roles": @[ @"idle", @"hop", @"split", @"slam", @"death" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(92.0, 106.0)],
                @"crisp": @NO,
            },
            @"mech": @{
                @"file": @"mech-bot",
                @"sheets": MechSheets(),
                @"roles": @[ @"idle", @"march", @"laser", @"overheat", @"shutdown" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(98.0, 107.0)],
                @"crisp": @NO,
            },
            @"golem": @{
                @"file": @"golem",
                @"sheets": GolemSheets(),
                @"roles": @[ @"idle", @"walk", @"attack", @"hurt", @"death" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(92.0, 107.0)],
                @"crisp": @NO,
            },
            @"pix-goblin": @{
                @"file": @"goblin",
                @"sheets": PixGoblinSheets(),
                @"roles": @[ @"idle", @"run", @"attack", @"takehit", @"death" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(91.0, 100.0)],
                @"crisp": @YES,
            },
            @"pix-mushroom": @{
                @"file": @"mushroom",
                @"sheets": PixMushroomSheets(),
                @"roles": @[ @"idle", @"run", @"attack", @"takehit", @"death" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(84.0, 102.0)],
                @"crisp": @YES,
            },
            @"pix-eye": @{
                @"file": @"eye",
                @"sheets": PixEyeSheets(),
                @"roles": @[ @"flight", @"flight", @"attack", @"takehit", @"death" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(99.0, 106.0)],
                @"crisp": @YES,
            },
            @"pix-skeleton": @{
                @"file": @"skeleton",
                @"sheets": PixSkeletonSheets(),
                @"roles": @[ @"idle", @"walk", @"attack", @"takehit", @"death" ],
                @"mark": [NSValue valueWithPoint:CGPointMake(97.0, 80.0)],
                @"crisp": @YES,
            },
        };
    });
    return table;
}

static NSDictionary *PackOf(NSString *identifier) {
    return PackTable()[ThinnyChibiIdentifier(identifier)] ?: @{};
}

static NSArray<NSDictionary *> *SheetsOf(NSString *identifier) {
    return PackOf(identifier)[@"sheets"] ?: @[];
}

/// The first word of the files of the pack of a chibi; empty for a chibi drawn in code.
NSString *ThinnyChibiPackFile(NSString *identifier) {
    return PackOf(identifier)[@"file"] ?: @"";
}

BOOL ThinnyChibiPackIsCrisp(NSString *identifier) {
    return [PackOf(identifier)[@"crisp"] boolValue];
}

NSArray<NSString *> *ThinnyChibiSheets(NSString *identifier) {
    NSMutableArray<NSString *> *names = [NSMutableArray array];
    for (NSDictionary *entry in SheetsOf(identifier)) {
        [names addObject:entry[@"name"]];
    }
    return names;
}

static NSDictionary *SheetEntryOf(NSString *identifier, NSString *sheet) {
    NSArray<NSDictionary *> *sheets = SheetsOf(identifier);
    NSDictionary *found = nil;
    for (NSDictionary *entry in sheets) {
        if ([entry[@"name"] isEqualToString:sheet ?: @""]) {
            found = entry;
            break;
        }
    }
    // A sheet a chibi does not have is its first one.
    return found ?: sheets.firstObject;
}

ThinnyChibiSheetInfo ThinnyChibiSheetInfoFor(NSString *identifier, NSString *sheet) {
    ThinnyChibiSheetInfo info = {0, 0, CGSizeZero, kSheetPerRow, CGSizeZero, CGPointZero, 0.0};
    NSDictionary *entry = SheetEntryOf(identifier, sheet);
    if (!entry) {
        return info;
    }
    info.frames = [entry[@"frames"] integerValue];
    info.fps = [entry[@"fps"] doubleValue];
    info.cell = [entry[@"cell"] sizeValue];
    info.pivot = [entry[@"pivot"] pointValue];
    info.scale = [entry[@"scale"] doubleValue];
    NSInteger columns = MIN(info.frames, kSheetPerRow);
    NSInteger rows = (NSInteger)ceil((CGFloat)MAX(1, info.frames) / (CGFloat)kSheetPerRow);
    info.sheet = CGSizeMake(columns * info.cell.width, rows * info.cell.height);
    return info;
}

// The part each clip of the packs plays, in the order of the sheets.
NSString *ThinnyChibiSheetOfRole(NSString *identifier, ThinnyChibiSheetRole role) {
    NSArray<NSString *> *roles = PackOf(identifier)[@"roles"];
    NSInteger index = (NSInteger)role;
    return (index >= 0 && index < (NSInteger)roles.count) ? roles[index] : @"";
}

NSString *ThinnyChibiSheetForClip(NSString *identifier, NSString *clip) {
    NSDictionary *roles = @{
        @"rest": @(ThinnyChibiSheetRoleRest), @"hop": @(ThinnyChibiSheetRoleMove), @"leap": @(ThinnyChibiSheetRoleAct),
        @"hurt": @(ThinnyChibiSheetRolePain), @"sleep": @(ThinnyChibiSheetRoleEnd),
    };
    NSNumber *role = roles[clip ?: @""];
    if (!role || !ThinnyChibiInfoFor(identifier).sheets) {
        return nil;
    }
    NSString *sheet = ThinnyChibiSheetOfRole(identifier, (ThinnyChibiSheetRole)role.integerValue);
    return sheet.length > 0 ? sheet : nil;
}

CGRect ThinnyChibiSheetFrameRect(NSString *identifier, NSString *sheet, NSInteger index) {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(identifier, sheet);
    NSInteger frame = MAX((NSInteger)0, MIN(info.frames - 1, index));
    return CGRectMake((frame % kSheetPerRow) * info.cell.width, (frame / kSheetPerRow) * info.cell.height,
                      info.cell.width, info.cell.height);
}

// Where every frame of a sheet is drawn in the view of 128 points: one place for all of them, the
// foot of the character on ThinnyChibiSheetFoot. A frame carries there the pixels of its rectangle
// in its sheet.
CGRect ThinnyChibiSheetCellRectInViewAt(NSString *identifier, NSString *sheet, CGFloat scale) {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(identifier, sheet);
    return CGRectMake(ThinnyChibiSheetFoot.x - info.pivot.x * scale,
                      ThinnyChibiSheetFoot.y - (info.cell.height - info.pivot.y) * scale,
                      info.cell.width * scale,
                      info.cell.height * scale);
}

CGRect ThinnyChibiSheetCellRectInView(NSString *identifier, NSString *sheet) {
    return ThinnyChibiSheetCellRectInViewAt(identifier, sheet, ThinnyChibiSheetInfoFor(identifier, sheet).scale);
}

CGFloat ThinnyChibiRestScale(NSString *identifier) {
    return ThinnyChibiSheetInfoFor(identifier, ThinnyChibiSheetOfRole(identifier, ThinnyChibiSheetRoleRest)).scale;
}

// The scale of a sheet reached from `from`, the size shown just before, over the motion of the
// console, and held after: the reading of a clip or of a mood that begins.
static CGFloat SheetScaleFrom(NSString *identifier, NSString *sheet, CGFloat from, NSTimeInterval elapsed) {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(identifier, sheet);
    CGFloat place = elapsed >= kSheetZoom ? 1.0 : ThinnyChibiEase((CGFloat)(MAX(0.0, elapsed) / kSheetZoom));
    return info.scale + (from - info.scale) * (1.0 - place);
}

CGFloat ThinnyChibiSheetScaleAt(NSString *identifier, NSString *sheet, NSTimeInterval elapsed, CGFloat from) {
    return SheetScaleFrom(identifier, sheet, from, elapsed);
}

NSInteger ThinnyChibiSheetFrame(NSString *identifier, NSString *sheet, NSTimeInterval elapsed, BOOL loop) {
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(identifier, sheet);
    if (info.frames <= 0 || elapsed < 0) {
        return 0;
    }
    NSInteger frame = (NSInteger)floor(elapsed * info.fps);
    if (!loop) {
        return MIN(info.frames - 1, frame);
    }
    return frame % info.frames;
}

CGPoint ThinnyChibiMarkAnchor(NSString *identifier) {
    NSValue *mark = PackOf(identifier)[@"mark"];
    return mark ? mark.pointValue : CGPointMake(88.0, 104.0);
}

// Above the head, between the first dot of the sessions (117 degrees on the orbit: its right edge at
// 47) and the badge of the top right corner (its ring from 84), under the top of the square: a bubble
// of 12 by 7 with its stroke, lifted by the hop of the question, ends at 126.4.
const CGPoint ThinnyChibiMarkAbove = {66.0, 117.0};

CGPoint ThinnyChibiMarkSeat(NSString *identifier, ThinnyChibiMark mark) {
    // Standby has no session running: nothing sits at the upper right of the head then.
    return mark == ThinnyChibiMarkSleep ? ThinnyChibiMarkAnchor(identifier) : ThinnyChibiMarkAbove;
}

#pragma mark - The states

static ThinnyChibiState const kChibiStates[] = {
    /* idle */ { ThinnyChibiSheetRoleRest, 1.0, 0.0, ThinnyChibiMarkNone },
    /* working */ { ThinnyChibiSheetRoleMove, 1.0, 0.0, ThinnyChibiMarkNone },
    /* thinking */ { ThinnyChibiSheetRoleRest, 0.5, 0.0, ThinnyChibiMarkThink },
    /* speaking */ { ThinnyChibiSheetRoleRest, 1.0, 0.0, ThinnyChibiMarkSpeak },
    /* needs_approval */ { ThinnyChibiSheetRoleRest, 1.0, 0.0, ThinnyChibiMarkAsk },
    /* error */ { ThinnyChibiSheetRolePain, 1.0, 1.4, ThinnyChibiMarkError },
    /* standby */ { ThinnyChibiSheetRoleEnd, 1.0, 0.0, ThinnyChibiMarkSleep },
    /* listening */ { ThinnyChibiSheetRoleRest, 1.0, 0.0, ThinnyChibiMarkNone },
};

ThinnyChibiState ThinnyChibiStateFor(NSString *mood) {
    NSArray<NSString *> *moods = @[ @"idle", @"working", @"thinking", @"speaking", @"needs_approval", @"error", @"standby", @"listening" ];
    NSUInteger index = [moods indexOfObject:mood ?: @""];
    return index == NSNotFound ? kChibiStates[0] : kChibiStates[index];
}

ThinnyChibiMark ThinnyChibiMarkFor(NSString *identifier, NSString *mood) {
    ThinnyChibiMark mark = ThinnyChibiStateFor(mood).mark;
    // A chibi drawn in code says its state with its face: only the letters of sleep are drawn over it.
    if (!ThinnyChibiInfoFor(identifier).sheets && mark != ThinnyChibiMarkSleep) {
        return ThinnyChibiMarkNone;
    }
    return mark;
}

// The frame a chibi of the packs shows `since` the mood began, or since the clip that led to it
// ended: the sheet of its state from its first frame, looping, playing again after its wait, or
// holding its last frame. The scale of that sheet is reached from `from` over the first moments, and
// kept when the sheet plays again.
ThinnyChibiStateFrame ThinnyChibiStateFrameAt(NSString *identifier, NSString *mood, NSTimeInterval since, NSTimeInterval now, CGFloat from) {
    ThinnyChibiState state = ThinnyChibiStateFor(mood);
    ThinnyChibiSheetInfo info = ThinnyChibiSheetInfoFor(identifier, ThinnyChibiSheetOfRole(identifier, state.role));
    NSTimeInterval elapsed = MAX(0.0, now - since);
    CGFloat fps = info.fps * state.rate;
    NSTimeInterval played = fps > 0 ? (NSTimeInterval)info.frames / fps : 0;
    BOOL looping = state.role == ThinnyChibiSheetRoleRest || state.role == ThinnyChibiSheetRoleMove;
    ThinnyChibiStateFrame frame = { ThinnyChibiSheetRoleRest, info.frames > 0 ? info.frames - 1 : 0, info.scale };
    if (looping) {
        frame.frame = (NSInteger)floor(elapsed * fps) % info.frames;
    } else if (state.replay > 0) {
        NSTimeInterval at = fmod(elapsed, played + state.replay);
        frame.frame = at < played ? (NSInteger)floor(at * fps) % info.frames : info.frames - 1;
    } else {
        frame.frame = MIN(info.frames - 1, (NSInteger)floor(elapsed * fps));
    }
    frame.role = state.role;
    frame.scale = SheetScaleFrom(identifier, ThinnyChibiSheetOfRole(identifier, state.role), from, elapsed);
    return frame;
}

#pragma mark - The marks

// The geometry of the marks, around the centre each pack gives them, in points counted from that
// centre, y up. The page holds the same numbers (AVATAR_MARK, in @thinnytt/shared).
const CGSize ThinnyChibiMarkBubble = {12.0, 7.0};
const CGFloat ThinnyChibiMarkBubbleStroke = 1.5;
const CGFloat ThinnyChibiMarkTailFrom = 250.0;
const CGFloat ThinnyChibiMarkTailTo = 195.0;
const CGPoint ThinnyChibiMarkTailTip = {-14.0, -11.0};
const CGPoint ThinnyChibiMarkTrail[2] = {{-10.5, -8.0}, {-14.5, -12.5}};
const CGFloat ThinnyChibiMarkTrailRadius[2] = {2.3, 1.4};
const CGFloat ThinnyChibiMarkTrailStroke = 1.3;
const CGFloat ThinnyChibiMarkDotSpan = 5.5;
const CGFloat ThinnyChibiMarkDotRadius = 1.8;
const CGFloat ThinnyChibiMarkBarSpan = 4.8;
const CGFloat ThinnyChibiMarkBarWidth = 2.4;
const CGFloat ThinnyChibiMarkBarLeast = 3.0;
const CGFloat ThinnyChibiMarkBarMost = 9.0;
const CGPoint ThinnyChibiMarkAskArc = {-0.3, 1.9};
const CGFloat ThinnyChibiMarkAskRadius = 2.7;
const CGFloat ThinnyChibiMarkAskFrom = 165.0;
const CGFloat ThinnyChibiMarkAskTo = -75.0;
const CGPoint ThinnyChibiMarkAskStem = {-0.4, -2.3};
const CGPoint ThinnyChibiMarkAskDot = {-0.5, -4.9};
const CGFloat ThinnyChibiMarkSignRadius = 1.15;
const CGFloat ThinnyChibiMarkSignStroke = 1.9;
const CGPoint ThinnyChibiMarkErrorStem[2] = {{0.0, 3.6}, {0.0, -1.8}};
const CGPoint ThinnyChibiMarkErrorDot = {0.0, -4.8};
const CGPoint ThinnyChibiMarkSleepSeats[3] = {{-10.0, -8.0}, {-1.5, -2.0}, {7.0, 4.0}};
const CGFloat ThinnyChibiMarkSleepSize = 3.2;
const CGFloat ThinnyChibiMarkSleepGrow = 1.2;
const CGFloat ThinnyChibiMarkSleepWidth = 0.62;
const CGFloat ThinnyChibiMarkSleepStroke = 0.36;
// The length of one move of a mark, and the laps on which the signs rest between two.
const NSTimeInterval ThinnyChibiMarkMove = 0.15;
static const NSTimeInterval kSpeakStep = 0.3;
static const NSTimeInterval kThinkLap = 1.4;
static const NSTimeInterval kAskLap = 1.4;
static const NSTimeInterval kSleepLap = 1.9;
// The heights of the three bars of a word, as a share of their range: one line a step.
static const CGFloat kSpeakSteps[8][3] = {
    {0.9, 0.3, 0.6}, {0.4, 0.8, 0.3}, {0.7, 0.3, 0.9}, {0.3, 0.6, 0.5},
    {0.8, 0.9, 0.2}, {0.5, 0.2, 0.8}, {1.0, 0.5, 0.4}, {0.2, 0.7, 1.0},
};

// A move of a mark `seconds` in: 0 before it starts, 1 once it is over, the curve of the console between.
static CGFloat MarkMoved(NSTimeInterval seconds) {
    return ThinnyChibiEase((CGFloat)(seconds / ThinnyChibiMarkMove));
}

ThinnyChibiMarkFrame ThinnyChibiMarkFrameAt(ThinnyChibiMark mark, NSTimeInterval seconds) {
    ThinnyChibiMarkFrame frame = {0};
    if (mark == ThinnyChibiMarkNone) {
        return frame;
    }
    if (seconds < 0) {
        // The mark at rest, whole, for Reduce Motion.
        frame.shown = YES;
        if (mark == ThinnyChibiMarkThink) {
            for (NSInteger index = 0; index < 3; index += 1) {
                frame.dots[index] = 1.0;
            }
        } else if (mark == ThinnyChibiMarkSpeak) {
            static const CGFloat shares[3] = {0.8, 0.4, 0.65};
            frame.barCount = 3;
            for (NSInteger index = 0; index < 3; index += 1) {
                frame.bars[index] = ThinnyChibiMarkBarLeast + (ThinnyChibiMarkBarMost - ThinnyChibiMarkBarLeast) * shares[index];
            }
        } else if (mark == ThinnyChibiMarkSleep) {
            frame.letterCount = 3;
            for (NSInteger index = 0; index < 3; index += 1) {
                frame.letters[index].x = ThinnyChibiMarkSleepSeats[index].x;
                frame.letters[index].y = ThinnyChibiMarkSleepSeats[index].y;
                frame.letters[index].size = ThinnyChibiMarkSleepSize + ThinnyChibiMarkSleepGrow * index;
                frame.letters[index].alpha = 1.0;
            }
        }
        return frame;
    }
    NSTimeInterval at = seconds;
    if (mark == ThinnyChibiMarkThink) {
        NSTimeInterval lap = fmod(at, kThinkLap);
        frame.shown = YES;
        for (NSInteger index = 0; index < 3; index += 1) {
            CGFloat lit = MarkMoved(lap - 0.2 * index) * (1.0 - MarkMoved(lap - 1.0));
            frame.dots[index] = 0.2 + 0.8 * lit;
        }
        return frame;
    }
    if (mark == ThinnyChibiMarkSpeak) {
        frame.shown = YES;
        frame.barCount = 3;
        for (NSInteger index = 0; index < 3; index += 1) {
            NSTimeInterval local = MAX(0.0, at - 0.1 * index);
            NSInteger step = (NSInteger)floor(local / kSpeakStep);
            NSInteger count = sizeof(kSpeakSteps) / sizeof(kSpeakSteps[0]);
            CGFloat from = kSpeakSteps[step % count][index];
            CGFloat to = kSpeakSteps[(step + 1) % count][index];
            frame.bars[index] = ThinnyChibiMarkBarLeast +
                                (ThinnyChibiMarkBarMost - ThinnyChibiMarkBarLeast) * (from + (to - from) * MarkMoved(fmod(local, kSpeakStep)));
        }
        return frame;
    }
    if (mark == ThinnyChibiMarkAsk) {
        NSTimeInterval lap = fmod(at, kAskLap);
        frame.shown = YES;
        frame.lift = lap < ThinnyChibiMarkMove ? 1.6 * (CGFloat)sin(M_PI * lap / ThinnyChibiMarkMove) : 0.0;
        return frame;
    }
    if (mark == ThinnyChibiMarkError) {
        frame.shown = ((NSInteger)floor(at * 2) % 2) == 0;
        return frame;
    }
    // The letters of sleep.
    NSTimeInterval lap = fmod(at, kSleepLap);
    frame.shown = YES;
    frame.letterCount = 3;
    for (NSInteger index = 0; index < 3; index += 1) {
        CGFloat seen = MarkMoved(lap - 0.25 * index) * (1.0 - MarkMoved(lap - 1.5));
        frame.letters[index].x = ThinnyChibiMarkSleepSeats[index].x;
        frame.letters[index].y = ThinnyChibiMarkSleepSeats[index].y;
        frame.letters[index].size = ThinnyChibiMarkSleepSize + ThinnyChibiMarkSleepGrow * index;
        frame.letters[index].alpha = seen;
    }
    return frame;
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
