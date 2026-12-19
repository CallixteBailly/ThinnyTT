#import <AppKit/AppKit.h>
#import "ThinnyConsolePalette.h"

// Drives the console palette line by line, like the other mains of the tests: one command per line
// of stdin, fields separated by a tab, one line of stdout per answer. "-" stands for an absent
// value. Every run opens with a reset, so the keys the palette keeps in the standard defaults start
// empty, whatever a previous run left there.

static NSString *PaletteHex(NSColor *color) {
    NSColor *srgb = [color colorUsingColorSpace:[NSColorSpace sRGBColorSpace]];
    if (!srgb) {
        return @"-";
    }
    return [NSString stringWithFormat:@"#%02lx%02lx%02lx",
            (unsigned long)lround(srgb.redComponent * 255.0),
            (unsigned long)lround(srgb.greenComponent * 255.0),
            (unsigned long)lround(srgb.blueComponent * 255.0)];
}

static NSDictionary *PaletteJSON(NSString *text) {
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding];
    id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    return [parsed isKindOfClass:[NSDictionary class]] ? parsed : nil;
}

static void PaletteRemoveStoredKeys(void) {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    for (NSString *key in [defaults.dictionaryRepresentation allKeys]) {
        if ([key hasPrefix:@"consoleTheme."]) {
            [defaults removeObjectForKey:key];
        }
    }
}

int main(void) {
    @autoreleasepool {
        __block NSInteger notifications = 0;
        [[NSNotificationCenter defaultCenter]
            addObserverForName:ThinnyConsolePaletteDidChangeNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *note) {
                        notifications += 1;
                    }];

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

            if ([command isEqualToString:@"reset"]) {
                PaletteRemoveStoredKeys();
                notifications = 0;
                [out addObject:@"ok"];
            } else if ([command isEqualToString:@"apply"]) {
                NSDictionary *message = PaletteJSON(second);
                [out addObject:ThinnyConsolePaletteApplyMessage(message) ? @"1" : @"0"];
            } else if ([command isEqualToString:@"get"]) {
                NSString *stored = [[NSUserDefaults standardUserDefaults]
                    stringForKey:[NSString stringWithFormat:@"consoleTheme.%@", second]];
                [out addObject:stored ?: @"-"];
            } else if ([command isEqualToString:@"color"]) {
                [out addObject:PaletteHex(ThinnyConsoleColor(second))];
            } else if ([command isEqualToString:@"mode"]) {
                [out addObject:ThinnyConsoleThemeIsDark() ? @"dark" : @"light"];
            } else if ([command isEqualToString:@"themeid"]) {
                NSString *stored = [[NSUserDefaults standardUserDefaults] stringForKey:@"consoleTheme.id"];
                [out addObject:stored ?: @"-"];
            } else if ([command isEqualToString:@"appearance"]) {
                NSDictionary *appearance = ThinnyConsoleStoredAppearance();
                [out addObject:appearance
                    ? [NSString stringWithFormat:@"%@ | %@ | %@",
                                                 appearance[@"scheme"] ?: @"-",
                                                 appearance[@"light"] ?: @"-",
                                                 appearance[@"dark"] ?: @"-"]
                    : @"-"];
            } else if ([command isEqualToString:@"sysdark"]) {
                [out addObject:ThinnySystemLooksDark() ? @"1" : @"0"];
            } else if ([command isEqualToString:@"drain"]) {
                [[NSRunLoop mainRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.3]];
                [out addObject:[NSString stringWithFormat:@"%ld", (long)notifications]];
                notifications = 0;
            }
        }

        PaletteRemoveStoredKeys();
        NSString *result = [[out componentsJoinedByString:@"\n"] stringByAppendingString:@"\n"];
        const char *utf8 = result.UTF8String;
        fwrite(utf8, 1, strlen(utf8), stdout);
    }
    return 0;
}
