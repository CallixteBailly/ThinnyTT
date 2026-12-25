// Test driver for WidgetGlance.m: one order per line on stdin, one result per line on stdout.
//   ev<TAB>running<TAB>waiting<TAB>failed<TAB>lastStatus<TAB>lastId<TAB>subtitle<TAB>now
//     -> 1 when the gate asks WidgetKit to reload, 0 otherwise
// The state is built as the daemon sends it on slime.state; the subtitle rides along to prove
// it never takes part in the signature.
#import <Foundation/Foundation.h>
#import "WidgetGlance.h"

static NSString *Clean(NSString *value) {
    if (value.length == 0 || [value isEqualToString:@"-"]) {
        return nil;
    }
    return value;
}

int main(void) {
    @autoreleasepool {
        ThinnyWidgetReloadGate *gate = [[ThinnyWidgetReloadGate alloc] initWithMinimumInterval:15.0];
        NSFileHandle *input = [NSFileHandle fileHandleWithStandardInput];
        NSData *data = [input readDataToEndOfFile];
        NSString *text = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
        [text enumerateLinesUsingBlock:^(NSString *line, BOOL *stop) {
            (void)stop;
            NSArray<NSString *> *parts = [line componentsSeparatedByString:@"\t"];
            if (parts.count < 8 || ![parts[0] isEqualToString:@"ev"]) {
                printf("?\n");
                return;
            }
            NSInteger running = parts[1].integerValue;
            NSInteger waiting = parts[2].integerValue;
            NSInteger failed = parts[3].integerValue;
            NSString *lastStatus = Clean(parts[4]);
            NSString *lastId = Clean(parts[5]);
            NSString *subtitle = Clean(parts[6]) ?: @"";
            NSTimeInterval now = parts[7].doubleValue;

            NSMutableArray<NSDictionary *> *sessions = [NSMutableArray array];
            if (lastStatus && lastId) {
                [sessions addObject:@{
                    @"sessionId": lastId,
                    @"title": @"Last result",
                    @"status": lastStatus,
                    @"updatedAt": @"2026-12-25T12:00:00Z",
                }];
            }
            NSDictionary *payload = @{
                @"mood": @"working",
                @"subtitle": subtitle,
                @"runningCount": @(running),
                @"pendingApprovalCount": @(waiting),
                @"errorCount": @(failed),
                @"activeSessions": sessions,
            };
            ThinnySlimeState *state = [ThinnySlimeState fromDictionary:payload];
            NSString *signature = ThinnyWidgetGlanceSignature(state);
            printf("%d\n", [gate shouldReloadForSignature:signature atTime:now] ? 1 : 0);
        }];
    }
    return 0;
}
