#import <Foundation/Foundation.h>
#import "ThinnyModels.h"
#import "ThinnyQuickView.h"

// Drives the pure logic of the quick view line by line: one command per line of stdin, fields
// separated by a tab, one line of stdout per answer. "-" stands for an absent field.

static NSString *ThinnyEscape(NSString *text) {
    if (![text isKindOfClass:[NSString class]]) {
        return @"";
    }
    NSString *out = [text stringByReplacingOccurrencesOfString:@"\n" withString:@"\\n"];
    return [out stringByReplacingOccurrencesOfString:@"\t" withString:@"\\t"];
}

static NSString *ThinnyField(NSString * _Nullable text) {
    return text ? ThinnyEscape(text) : @"-";
}

static NSDictionary *ThinnyJSON(NSString *text) {
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    return [parsed isKindOfClass:[NSDictionary class]] ? parsed : @{};
}

static NSDate *ThinnyDate(NSString *text) {
    static NSISO8601DateFormatter *formatter = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        formatter = [[NSISO8601DateFormatter alloc] init];
    });
    return [formatter dateFromString:text];
}

static NSString *ThinnyLiteral(NSString *text) {
    return [text stringByReplacingOccurrencesOfString:@"\\n" withString:@"\n"];
}

static NSArray<NSString *> *ThinnySplit(NSString *text) {
    return [text componentsSeparatedByString:@"\t"];
}

int main(void) {
    @autoreleasepool {
        ThinnySetInterfaceLanguage(@"fr");
        ThinnySetAssistantName(@"Thinny");

        NSData *all = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        NSString *source = [[NSString alloc] initWithData:all encoding:NSUTF8StringEncoding] ?: @"";
        NSMutableArray<NSString *> *out = [NSMutableArray array];

        for (NSString *line in [source componentsSeparatedByString:@"\n"]) {
            if (line.length == 0) {
                continue;
            }
            NSArray<NSString *> *parts = ThinnySplit(line);
            NSString *command = parts[0];
            NSString *second = parts.count > 1 ? parts[1] : @"";
            NSString *third = parts.count > 2 ? parts[2] : @"";
            NSString *fourth = parts.count > 3 ? parts[3] : @"";

            if ([command isEqualToString:@"lang"]) {
                ThinnySetInterfaceLanguage(second);
            } else if ([command isEqualToString:@"status"]) {
                [out addObject:ThinnyQuickStatusLine([ThinnySlimeState fromDictionary:ThinnyJSON(second)], third, ThinnyDate(fourth))];
            } else if ([command isEqualToString:@"rows"]) {
                ThinnySlimeState *state = [ThinnySlimeState fromDictionary:ThinnyJSON(second)];
                NSDate *now = ThinnyDate(third);
                [out addObject:ThinnyQuickStatusLine(state, fourth.length > 0 ? fourth : @"idle", now)];
                for (ThinnyQuickRow *row in ThinnyQuickRows(state, now)) {
                    [out addObject:[[NSArray arrayWithObjects:row.kind, row.state, row.title, ThinnyField(row.meta),
                                     ThinnyField(row.tailLead), row.tailWord, ThinnyField(row.tailRest), ThinnyField(row.detailLead),
                                     ThinnyField(row.detail), ThinnyField(row.action), ThinnyField(row.sessionId),
                                     ThinnyField(row.approvalId), nil] componentsJoinedByString:@" | "]];
                }
            } else if ([command isEqualToString:@"next"]) {
                [out addObject:ThinnyQuickNextRun([second isEqualToString:@"1"], [third isEqualToString:@"-"] ? nil : third, ThinnyDate(fourth))];
            } else if ([command isEqualToString:@"cadence"]) {
                id timing = ThinnyJSON(second)[@"timing"] ?: ThinnyJSON(second);
                [out addObject:ThinnyQuickCadence([timing isKindOfClass:[NSDictionary class]] ? timing : @{})];
            } else if ([command isEqualToString:@"ago"]) {
                [out addObject:ThinnyQuickAgo([second isEqualToString:@"-"] ? nil : second, ThinnyDate(third))];
            } else if ([command isEqualToString:@"elapsed"]) {
                [out addObject:ThinnyQuickElapsed(second.doubleValue)];
            } else if ([command isEqualToString:@"reason"]) {
                [out addObject:ThinnyQuickReason([second isEqualToString:@"-"] ? nil : second)];
            } else if ([command isEqualToString:@"recap"]) {
                [out addObject:ThinnyEscape(ThinnyQuickRecapExcerpt([second isEqualToString:@"-"] ? nil : ThinnyLiteral(second)))];
            } else if ([command isEqualToString:@"plain"]) {
                [out addObject:ThinnyEscape(ThinnyQuickPlain([second isEqualToString:@"-"] ? nil : ThinnyLiteral(second)))];
            }
        }

        NSString *result = [[out componentsJoinedByString:@"\n"] stringByAppendingString:@"\n"];
        const char *utf8 = result.UTF8String;
        fwrite(utf8, 1, strlen(utf8), stdout);
    }
    return 0;
}
