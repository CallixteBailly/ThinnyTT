#import "ThinnySlime.h"

// The tones of the console (DESIGN.md). The Slime is the one surface that leaves the window, so it
// wears the signals of the console and nothing else: grey is quiet, yellow is at work or waits for
// the owner, red has failed, green is done.
ThinnySlimeTone const ThinnySlimeToneInk = 0x1b1d21;
ThinnySlimeTone const ThinnySlimeToneIvory = 0xf3f1ea;
ThinnySlimeTone const ThinnySlimeToneLine = 0x4a4943;
ThinnySlimeTone const ThinnySlimeToneYellow = 0xf2b705;
ThinnySlimeTone const ThinnySlimeToneYellowText = 0xf2d27a;
ThinnySlimeTone const ThinnySlimeToneGreen = 0x4cc38a;
ThinnySlimeTone const ThinnySlimeToneRed = 0xf06a6f;
ThinnySlimeTone const ThinnySlimeToneGrey = 0x827f76;

const NSInteger ThinnySlimeMaxNodes = 10;
const CGFloat ThinnySlimeNodeRadius = 5.5;
const CGFloat ThinnySlimeNodeBacking = 1.5;
const CGFloat ThinnySlimeNodeHitRadius = 10.5;

// The geometry is written for the 128 x 128 view of the Slime; the view moves it to its own centre.
static const CGFloat kViewSize = 128.0;
// No point of the body, outline included, is further than this from the centre of the view.
static const CGFloat kBodyRadius = 35.0;
// The arc of the sessions: 117 degrees sits above the left shoulder, then it runs down the left
// side, under the body and up the right side. It ends at 366 degrees: higher, a dot would meet the
// badge of the corner, which is what hid the last session before.
static const CGFloat kArcStart = (CGFloat)(M_PI * 117.0 / 180.0);
static const CGFloat kArcEnd = (CGFloat)(M_PI * 366.0 / 180.0);
static const CGFloat kOrbitRadius = 52.0;
// The ring of the microphone: the outline of the body echoed 4 to kHearingEcho points further out.
static const CGFloat kHearingEcho = 7.0;
static const CGFloat kBadgeHeight = 22.0;
static const CGFloat kBadgeCentreX = 97.0;
static const CGFloat kBadgeCentreY = 94.0;

const CGFloat ThinnySlimeHearingStroke = 2.6;

ThinnySlimeLook ThinnySlimeLookForMood(NSString *mood) {
    if ([mood isEqualToString:@"error"]) {
        return (ThinnySlimeLook){ThinnySlimeToneRed, YES};
    }
    if ([mood isEqualToString:@"needs_approval"]) {
        return (ThinnySlimeLook){ThinnySlimeToneYellow, YES};
    }
    // The pale yellow is the one the console gives to a reasoning in progress.
    if ([mood isEqualToString:@"thinking"]) {
        return (ThinnySlimeLook){ThinnySlimeToneYellowText, NO};
    }
    if ([mood isEqualToString:@"working"] || [mood isEqualToString:@"listening"] || [mood isEqualToString:@"speaking"]) {
        return (ThinnySlimeLook){ThinnySlimeToneYellow, NO};
    }
    // Idle and standby rest in the same grey: neither asks anything of the owner. The face tells them apart.
    return (ThinnySlimeLook){ThinnySlimeToneGrey, NO};
}

ThinnySlimeNodeStyle ThinnySlimeNodeStyleForStatus(NSString *status) {
    if ([status isEqualToString:@"waiting_approval"]) {
        return (ThinnySlimeNodeStyle){ThinnySlimeToneYellow, YES};
    }
    if ([status isEqualToString:@"running"]) {
        return (ThinnySlimeNodeStyle){ThinnySlimeToneYellow, NO};
    }
    if ([status isEqualToString:@"error"]) {
        return (ThinnySlimeNodeStyle){ThinnySlimeToneRed, NO};
    }
    if ([status isEqualToString:@"completed"]) {
        return (ThinnySlimeNodeStyle){ThinnySlimeToneGreen, NO};
    }
    return (ThinnySlimeNodeStyle){ThinnySlimeToneGrey, NO};
}

ThinnyTextKey ThinnySlimeNodeWord(NSString *status) {
    if ([status isEqualToString:@"waiting_approval"]) {
        return ThinnyTextQuickWordApproval;
    }
    if ([status isEqualToString:@"running"]) {
        return ThinnyTextQuickWordRunning;
    }
    if ([status isEqualToString:@"error"]) {
        return ThinnyTextQuickWordFailed;
    }
    if ([status isEqualToString:@"completed"]) {
        return ThinnyTextQuickWordDone;
    }
    return ThinnyTextIdle;
}

// What the owner is needed for comes first; the order of the daemon stays inside a rank.
static NSInteger ThinnySlimeRank(ThinnySessionItem *session) {
    NSString *status = session.status;
    if ([status isEqualToString:@"waiting_approval"]) {
        return 0;
    }
    if ([status isEqualToString:@"running"]) {
        return 1;
    }
    if ([status isEqualToString:@"error"]) {
        return 2;
    }
    return 3;
}

NSArray<ThinnySessionItem *> *ThinnySlimeOrbitSessions(ThinnySlimeState *state) {
    NSMutableArray<NSNumber *> *ranks = [NSMutableArray array];
    NSArray<ThinnySessionItem *> *sessions = state.activeSessions ?: @[];
    [sessions enumerateObjectsUsingBlock:^(ThinnySessionItem *session, NSUInteger index, BOOL *stop) {
        [ranks addObject:@(ThinnySlimeRank(session) * 1000000 + index)];
    }];
    [ranks sortUsingSelector:@selector(compare:)];

    NSMutableArray<ThinnySessionItem *> *ordered = [NSMutableArray array];
    for (NSNumber *rank in ranks) {
        if ((NSInteger)ordered.count >= ThinnySlimeMaxNodes) {
            break;
        }
        [ordered addObject:sessions[(NSUInteger)(rank.longLongValue % 1000000)]];
    }
    return [ordered copy];
}

CGPoint ThinnySlimeNodeCenter(NSUInteger index, NSUInteger count) {
    CGFloat t = count <= 1 ? 0.5 : (CGFloat)index / (CGFloat)(count - 1);
    CGFloat angle = kArcStart + t * (kArcEnd - kArcStart);
    return CGPointMake(kViewSize / 2.0 + (CGFloat)cos(angle) * kOrbitRadius,
                       kViewSize / 2.0 + (CGFloat)sin(angle) * kOrbitRadius);
}

CGFloat ThinnySlimeHearingSpread(float level) {
    CGFloat echo = 4.0 + MIN(1.0f, MAX(0.0f, level)) * (kHearingEcho - 4.0);
    return 1.0 + echo / kBodyRadius;
}

BOOL ThinnySlimeHearingClearsNodes(NSUInteger count) {
    // The loudest echo reaches this far; a dot begins one dot further out.
    CGFloat reach = kBodyRadius * ThinnySlimeHearingSpread(1.0) + ThinnySlimeHearingStroke / 2.0 +
                    ThinnySlimeNodeRadius + ThinnySlimeNodeBacking;
    for (NSUInteger index = 0; index < count; index += 1) {
        CGPoint node = ThinnySlimeNodeCenter(index, count);
        if (hypot(node.x - kViewSize / 2.0, node.y - kViewSize / 2.0) < reach) {
            return NO;
        }
    }
    return YES;
}

ThinnySlimeBadge ThinnySlimeBadgeForState(ThinnySlimeState *state) {
    ThinnySlimeBadge badge = {0, NO};
    if (state.pendingApprovalCount > 0) {
        badge.count = state.pendingApprovalCount;
        badge.approvals = YES;
        return badge;
    }
    // A daemon that counts nothing still lists them: its list is not contradicted.
    badge.count = MAX(state.activeSessionCount, (NSInteger)state.activeSessions.count);
    return badge;
}

CGRect ThinnySlimeBadgeRect(ThinnySlimeBadge badge) {
    CGFloat width = badge.count > 99 ? 28.0 : 22.0;
    return CGRectMake(kBadgeCentreX - width / 2.0, kBadgeCentreY - kBadgeHeight / 2.0, width, kBadgeHeight);
}

NSString *ThinnySlimeBadgeLabel(ThinnySlimeBadge badge) {
    NSInteger count = MAX((NSInteger)0, badge.count);
    if (count > 99) {
        return @"99+";
    }
    return [NSString stringWithFormat:@"%ld", (long)count];
}
