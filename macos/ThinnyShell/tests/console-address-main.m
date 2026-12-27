#import <Foundation/Foundation.h>
#import "DaemonBridge.h"

// Drives the address of the console the shell builds for a link of the app: one command per line
// of stdin, one line of stdout per answer.
//
//   port <n>                  the bridge holds that port from now on, and a token of its own, so
//                             that it never reads the config of the daemon of the real home
//   port                      the port the bridge holds
//   path <url>                the first section of the path of the url, decoded ("-" when none)
//   address <key>=<value>...  the address of the console for that query
//   session [<id>]            the address of the console for a session, as the widget asks it

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        DaemonBridge *bridge = [[DaemonBridge alloc] init];
        NSData *data = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        NSString *text = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"";
        NSMutableArray<NSString *> *out = [NSMutableArray array];
        for (NSString *line in [text componentsSeparatedByString:@"\n"]) {
            NSArray<NSString *> *words = [line componentsSeparatedByString:@" "];
            NSString *command = words.firstObject ?: @"";
            if ([command isEqualToString:@"port"]) {
                if (words.count > 1 && words[1].length > 0) {
                    [bridge setValue:@([words[1] integerValue]) forKey:@"daemonPort"];
                    [bridge setValue:@"probe-token" forKey:@"daemonToken"];
                }
                [out addObject:[NSString stringWithFormat:@"%ld", (long)bridge.daemonPort]];
            } else if ([command isEqualToString:@"path"]) {
                NSString *raw = [[words subarrayWithRange:NSMakeRange(1, (NSUInteger)(words.count - 1))] componentsJoinedByString:@" "];
                NSURL *url = [NSURL URLWithString:raw];
                NSString *section = url ? ThinnyFirstPathSection(url) : @"";
                [out addObject:section.length > 0 ? section : @"-"];
            } else if ([command isEqualToString:@"session"]) {
                NSString *sessionId = words.count > 1 ? words[1] : @"";
                NSURL *url = [bridge dashboardURLWithSessionId:sessionId.length > 0 ? sessionId : nil];
                [out addObject:url.absoluteString ?: @"-"];
            } else if ([command isEqualToString:@"address"]) {
                NSMutableDictionary<NSString *, NSString *> *query = [NSMutableDictionary dictionary];
                for (NSString *word in [words subarrayWithRange:NSMakeRange(1, (NSUInteger)(words.count - 1))]) {
                    NSRange eq = [word rangeOfString:@"="];
                    if (eq.location == NSNotFound) continue;
                    NSString *key = [word substringToIndex:eq.location];
                    NSString *value = [word substringFromIndex:eq.location + 1];
                    if (key.length > 0 && value.length > 0) query[key] = value;
                }
                [out addObject:[bridge dashboardURLWithQuery:query].absoluteString ?: @"-"];
            }
        }
        NSString *joined = [out componentsJoinedByString:@"\n"];
        NSData *answer = [[joined stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding];
        [[NSFileHandle fileHandleWithStandardOutput] writeData:answer ?: [NSData data]];
    }
    return 0;
}
