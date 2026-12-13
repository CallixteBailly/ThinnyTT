// Test driver for WakePhrase.m: one order per line on stdin, one result per line on stdout.
//   heard<TAB>name<TAB>transcript   -> 1 or 0
//   strip<TAB>name<TAB>transcript   -> the order without a leading wake phrase
//   ctx<TAB>name                    -> the contextual strings, joined with " | "
//   phrase<TAB>name                 -> "hello <name>"
#import <Foundation/Foundation.h>
#import "WakePhrase.h"

int main(void) {
    @autoreleasepool {
        NSFileHandle *input = [NSFileHandle fileHandleWithStandardInput];
        NSData *data = [input readDataToEndOfFile];
        NSString *text = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
        [text enumerateLinesUsingBlock:^(NSString *line, BOOL *stop) {
            (void)stop;
            NSArray<NSString *> *parts = [line componentsSeparatedByString:@"\t"];
            if (parts.count < 2) {
                printf("?\n");
                return;
            }
            NSString *operation = parts[0];
            NSString *name = parts[1];
            NSString *transcript = parts.count > 2 ? parts[2] : @"";
            if ([operation isEqualToString:@"heard"]) {
                printf("%d\n", ThinnyWakePhraseHeard(transcript, name) ? 1 : 0);
            } else if ([operation isEqualToString:@"strip"]) {
                printf("%s\n", ThinnyStripLeadingWakePhrase(transcript, name).UTF8String);
            } else if ([operation isEqualToString:@"ctx"]) {
                printf("%s\n", [ThinnyWakeContextualStrings(name) componentsJoinedByString:@" | "].UTF8String);
            } else if ([operation isEqualToString:@"phrase"]) {
                printf("%s\n", ThinnyWakePhrase(name).UTF8String);
            } else {
                printf("?\n");
            }
        }];
    }
    return 0;
}
