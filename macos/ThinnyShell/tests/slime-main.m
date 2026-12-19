#import <Foundation/Foundation.h>
#import "ThinnyModels.h"
#import "ThinnySlime.h"
#include <math.h>

// Drives what the Slime shows, line by line: one command per line of stdin, fields separated by a
// tab, one line of stdout per answer. The geometric checks are written here, on the geometry the
// Slime really draws, so a test reads their verdict and not the constants.

static NSDictionary *ThinnyJSON(NSString *text) {
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    return [parsed isKindOfClass:[NSDictionary class]] ? parsed : @{};
}

static NSString *ThinnyHex(ThinnySlimeTone tone) {
    return [NSString stringWithFormat:@"%06x", (unsigned int)tone];
}

// The dot of a session with its backing.
static CGRect ThinnyDotRect(NSUInteger index, NSUInteger count) {
    CGPoint centre = ThinnySlimeNodeCenter(index, count);
    CGFloat r = ThinnySlimeNodeRadius + ThinnySlimeNodeBacking;
    return CGRectMake(centre.x - r, centre.y - r, 2.0 * r, 2.0 * r);
}

// The badge with the ring of ink that keeps it off the body.
static CGRect ThinnyBadgeRect(NSInteger count) {
    ThinnySlimeBadge badge = {count, NO};
    return CGRectInset(ThinnySlimeBadgeRect(badge), -2.0, -2.0);
}

static BOOL ThinnyCircleMeetsRect(CGRect circle, CGRect rect) {
    CGFloat x = MIN(CGRectGetMaxX(rect), MAX(CGRectGetMinX(rect), CGRectGetMidX(circle)));
    CGFloat y = MIN(CGRectGetMaxY(rect), MAX(CGRectGetMinY(rect), CGRectGetMidY(circle)));
    CGFloat dx = x - CGRectGetMidX(circle);
    CGFloat dy = y - CGRectGetMidY(circle);
    return hypot(dx, dy) < CGRectGetWidth(circle) / 2.0;
}

// Whether the dots of count sessions stay clear of the badge, of one another and of the edge of
// the view, with a badge that counts badgeCount.
static NSString *ThinnyFree(NSUInteger count, NSInteger badgeCount) {
    CGRect badge = ThinnyBadgeRect(badgeCount);
    CGRect view = CGRectMake(0.0, 0.0, 128.0, 128.0);
    NSMutableArray<NSString *> *faults = [NSMutableArray array];
    for (NSUInteger i = 0; i < count; i += 1) {
        CGRect dot = ThinnyDotRect(i, count);
        if (!CGRectContainsRect(view, dot)) {
            [faults addObject:[NSString stringWithFormat:@"edge %lu", (unsigned long)i]];
        }
        if (ThinnyCircleMeetsRect(dot, badge)) {
            [faults addObject:[NSString stringWithFormat:@"dot %lu badge", (unsigned long)i]];
        }
        for (NSUInteger j = 0; j < i; j += 1) {
            CGRect other = ThinnyDotRect(j, count);
            if (hypot(CGRectGetMidX(dot) - CGRectGetMidX(other), CGRectGetMidY(dot) - CGRectGetMidY(other)) <
                (CGRectGetWidth(dot) + CGRectGetWidth(other)) / 2.0) {
                [faults addObject:[NSString stringWithFormat:@"dots %lu %lu", (unsigned long)j, (unsigned long)i]];
            }
        }
    }
    return faults.count == 0 ? @"ok" : [faults componentsJoinedByString:@" "];
}

int main(void) {
    @autoreleasepool {
        ThinnySetInterfaceLanguage(@"fr");
        ThinnySetAssistantName(@"Jarvis");

        NSData *all = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        NSString *source = [[NSString alloc] initWithData:all encoding:NSUTF8StringEncoding] ?: @"";
        NSMutableArray<NSString *> *out = [NSMutableArray array];

        for (NSString *line in [source componentsSeparatedByString:@"\n"]) {
            if (line.length == 0) {
                continue;
            }
            NSArray<NSString *> *parts = [line componentsSeparatedByString:@"\t"];
            NSString *command = parts[0];
            NSString *second = parts.count > 1 ? parts[1] : @"";
            NSString *third = parts.count > 2 ? parts[2] : @"";

            if ([command isEqualToString:@"lang"]) {
                ThinnySetInterfaceLanguage(second);
            } else if ([command isEqualToString:@"look"]) {
                ThinnySlimeLook look = ThinnySlimeLookForMood([second isEqualToString:@"-"] ? nil : second);
                [out addObject:[NSString stringWithFormat:@"%@ %d", ThinnyHex(look.body), look.alert]];
            } else if ([command isEqualToString:@"style"]) {
                ThinnySlimeNodeStyle style = ThinnySlimeNodeStyleForStatus([second isEqualToString:@"-"] ? nil : second);
                [out addObject:[NSString stringWithFormat:@"%@ %d", ThinnyHex(style.fill), style.open]];
            } else if ([command isEqualToString:@"word"]) {
                [out addObject:ThinnyT(ThinnySlimeNodeWord([second isEqualToString:@"-"] ? nil : second))];
            } else if ([command isEqualToString:@"orbit"]) {
                ThinnySlimeState *state = [ThinnySlimeState fromDictionary:ThinnyJSON(second)];
                NSMutableArray<NSString *> *ids = [NSMutableArray array];
                for (ThinnySessionItem *session in ThinnySlimeOrbitSessions(state)) {
                    [ids addObject:session.sessionId];
                }
                [out addObject:[ids componentsJoinedByString:@" "]];
            } else if ([command isEqualToString:@"nodes"]) {
                NSUInteger count = (NSUInteger)second.integerValue;
                NSMutableArray<NSString *> *points = [NSMutableArray array];
                for (NSUInteger index = 0; index < count; index += 1) {
                    CGPoint centre = ThinnySlimeNodeCenter(index, count);
                    [points addObject:[NSString stringWithFormat:@"%.2f %.2f", centre.x, centre.y]];
                }
                [out addObject:[points componentsJoinedByString:@";"]];
            } else if ([command isEqualToString:@"badge"]) {
                ThinnySlimeBadge badge = ThinnySlimeBadgeForState([ThinnySlimeState fromDictionary:ThinnyJSON(second)]);
                CGRect rect = ThinnySlimeBadgeRect(badge);
                [out addObject:[NSString stringWithFormat:@"%ld %d %@ %.0f %.0f %.0f %.0f",
                                (long)badge.count, badge.approvals, ThinnySlimeBadgeLabel(badge),
                                rect.origin.x, rect.origin.y, rect.size.width, rect.size.height]];
            } else if ([command isEqualToString:@"free"]) {
                [out addObject:ThinnyFree((NSUInteger)second.integerValue, third.integerValue)];
            } else if ([command isEqualToString:@"clear"]) {
                [out addObject:ThinnySlimeHearingClearsNodes((NSUInteger)second.integerValue) ? @"ok" : @"meets"];
            } else if ([command isEqualToString:@"spread"]) {
                [out addObject:[NSString stringWithFormat:@"%.4f", ThinnySlimeHearingSpread(second.floatValue)]];
            }
        }

        NSString *result = [[out componentsJoinedByString:@"\n"] stringByAppendingString:@"\n"];
        const char *utf8 = result.UTF8String;
        fwrite(utf8, 1, strlen(utf8), stdout);
    }
    return 0;
}
