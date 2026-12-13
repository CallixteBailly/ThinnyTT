#import "VoiceLog.h"

// The log is short on purpose: it is started again once it passes this size.
static const unsigned long long kVoiceLogMaxBytes = 512 * 1024;

void ThinnyVoiceLog(NSString *format, ...) {
    @autoreleasepool {
        static NSString *directory = nil;
        static NSDateFormatter *formatter = nil;
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            directory = [NSHomeDirectory() stringByAppendingPathComponent:@".thinnytt/logs"];
            formatter = [[NSDateFormatter alloc] init];
            formatter.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
            formatter.dateFormat = @"yyyy-MM-dd HH:mm:ss.SSS";
        });
        NSString *path = [directory stringByAppendingPathComponent:@"voice.log"];
        NSFileManager *manager = [NSFileManager defaultManager];
        if (![manager fileExistsAtPath:directory]) {
            [manager createDirectoryAtPath:directory withIntermediateDirectories:YES attributes:nil error:nil];
        }
        unsigned long long size = [[manager attributesOfItemAtPath:path error:nil] fileSize];
        if (size > kVoiceLogMaxBytes) {
            [manager removeItemAtPath:path error:nil];
        }
        if (![manager fileExistsAtPath:path]) {
            [manager createFileAtPath:path contents:nil attributes:nil];
        }
        NSFileHandle *handle = [NSFileHandle fileHandleForWritingAtPath:path];
        if (!handle) {
            return;
        }

        va_list args;
        va_start(args, format);
        NSString *message = [[NSString alloc] initWithFormat:format arguments:args];
        va_end(args);
        NSString *line = [NSString stringWithFormat:@"%@ %@\n", [formatter stringFromDate:[NSDate date]], message];
        [handle seekToEndOfFile];
        [handle writeData:[line dataUsingEncoding:NSUTF8StringEncoding]];
        [handle closeFile];
    }
}
