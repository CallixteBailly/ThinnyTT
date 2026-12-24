#import "ThinnyQuickView.h"

ThinnyQuickKind const ThinnyQuickKindConversation = @"conversation";
ThinnyQuickKind const ThinnyQuickKindRoutine = @"routine";

ThinnyQuickState const ThinnyQuickStateRunning = @"running";
ThinnyQuickState const ThinnyQuickStateWaiting = @"waiting";
ThinnyQuickState const ThinnyQuickStateFailed = @"failed";
ThinnyQuickState const ThinnyQuickStateDone = @"done";
ThinnyQuickState const ThinnyQuickStateSkipped = @"skipped";
ThinnyQuickState const ThinnyQuickStateMissed = @"missed";
ThinnyQuickState const ThinnyQuickStatePlanning = @"planning";
ThinnyQuickState const ThinnyQuickStatePaused = @"paused";
ThinnyQuickState const ThinnyQuickStateNever = @"never";

ThinnyQuickAction const ThinnyQuickActionOpen = @"open";
ThinnyQuickAction const ThinnyQuickActionReport = @"report";

static const NSTimeInterval kQuickMinute = 60.0;
static const NSTimeInterval kQuickHour = 3600.0;
static const NSTimeInterval kQuickDay = 86400.0;
static const NSUInteger kQuickExcerptLines = 2;

@implementation ThinnyQuickRow
@end

// Fills the "%@" slots of a translated sentence in order. The sentence is never used as a format
// string: a stray "%" in a translation stays a stray "%".
static NSString *ThinnyQuickFill(ThinnyTextKey key, NSArray<NSString *> *values) {
    NSString *text = ThinnyT(key);
    NSMutableString *out = [NSMutableString string];
    NSUInteger index = 0;
    NSUInteger start = 0;
    while (start < text.length) {
        NSRange slot = [text rangeOfString:@"%@" options:0 range:NSMakeRange(start, text.length - start)];
        if (slot.location == NSNotFound) {
            break;
        }
        [out appendString:[text substringWithRange:NSMakeRange(start, slot.location - start)]];
        if (index < values.count) {
            [out appendString:values[index]];
        }
        index += 1;
        start = NSMaxRange(slot);
    }
    [out appendString:[text substringFromIndex:start]];
    return out;
}

// ISO 8601 as the daemon writes it: 2026-12-14T07:26:41.123Z, with or without the fraction.
static NSDate *ThinnyQuickDate(NSString *iso) {
    if (![iso isKindOfClass:[NSString class]] || iso.length == 0) {
        return nil;
    }
    static NSISO8601DateFormatter *plain = nil;
    static NSISO8601DateFormatter *fraction = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        plain = [[NSISO8601DateFormatter alloc] init];
        fraction = [[NSISO8601DateFormatter alloc] init];
        fraction.formatOptions = NSISO8601DateFormatWithInternetDateTime | NSISO8601DateFormatWithFractionalSeconds;
    });
    return [plain dateFromString:iso] ?: [fraction dateFromString:iso];
}

static NSCalendar *ThinnyQuickCalendar(void) {
    static NSCalendar *calendar = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        calendar = [NSCalendar calendarWithIdentifier:NSCalendarIdentifierGregorian];
    });
    return calendar;
}

// A formatter fixed to the language of the interface (fr_FR or en_GB) and to the 24 hour clock,
// so the words of the panel never follow the region of the Mac on their own.
static NSDateFormatter *ThinnyQuickFormatter(NSString *template) {
    static NSMutableDictionary<NSString *, NSDateFormatter *> *cache = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        cache = [NSMutableDictionary dictionary];
    });
    NSString *lang = ThinnyInterfaceLanguage();
    NSString *key = [NSString stringWithFormat:@"%@|%@", lang, template];
    @synchronized (cache) {
        NSDateFormatter *cached = cache[key];
        if (cached) {
            return cached;
        }
        NSLocale *locale = [NSLocale localeWithLocaleIdentifier:[lang isEqualToString:@"en"] ? @"en_GB" : @"fr_FR"];
        NSDateFormatter *formatter = [[NSDateFormatter alloc] init];
        [formatter setLocale:locale];
        [formatter setDateFormat:[NSDateFormatter dateFormatFromTemplate:template options:0 locale:locale]];
        cache[key] = formatter;
        return formatter;
    }
}

static NSString *ThinnyQuickClock(NSDate *date) {
    return [ThinnyQuickFormatter(@"HHmm") stringFromDate:date];
}

static NSString *ThinnyQuickDayMonth(NSDate *date) {
    return [ThinnyQuickFormatter(@"dMMM") stringFromDate:date];
}

static NSString *ThinnyQuickWeekday(NSDate *date) {
    return [ThinnyQuickFormatter(@"EEE") stringFromDate:date];
}

static NSString *ThinnyQuickWeekdayDate(NSDate *date) {
    return [ThinnyQuickFormatter(@"EEEdMMM") stringFromDate:date];
}

static BOOL ThinnyQuickSameDay(NSDate *a, NSDate *b) {
    return [ThinnyQuickCalendar() isDate:a inSameDayAsDate:b];
}

static NSDate *ThinnyQuickDayShifted(NSDate *date, NSInteger days) {
    return [ThinnyQuickCalendar() dateByAddingUnit:NSCalendarUnitDay value:days toDate:date options:0];
}

// 5 January 2026 is a Monday: the name of an ISO weekday (1 is Monday) comes from that week.
static NSString *ThinnyQuickWeekdayName(NSInteger isoWeekday) {
    NSDateComponents *parts = [[NSDateComponents alloc] init];
    parts.year = 2026;
    parts.month = 1;
    parts.day = 4 + isoWeekday;
    NSDate *date = [ThinnyQuickCalendar() dateFromComponents:parts];
    return date ? ThinnyQuickWeekday(date) : @"";
}

static NSString *ThinnyQuickCount(NSInteger value) {
    return [@((long)value) stringValue];
}

// The marks the agent writes around its words: bold, underline, strike, code.
static NSArray<NSString *> *ThinnyQuickMarks(void) {
    return @[@"**", @"__", @"~~", @"`"];
}

// No emoji in the panel: the Slime shows the icons of the console and the words of the agents. The
// ranges are those of the pictographs of Unicode, with what completes one (a selector, a joiner,
// the cap of a key) and the indicators of a flag. In the symbols and the dingbats the pictographs
// alone: a tick, a star or a bullet is a word and stays.
typedef struct {
    uint32_t from;
    uint32_t count;
} ThinnyQuickRange;

static const ThinnyQuickRange kQuickEmojiRanges[] = {
    {0x203C, 1}, {0x2049, 1}, {0x2139, 1}, {0x2194, 6}, {0x21A9, 2}, {0x231A, 2}, {0x2328, 1}, {0x23CF, 1},
    {0x23E9, 11}, {0x23F8, 3}, {0x24C2, 1}, {0x25AA, 2}, {0x25B6, 1}, {0x25C0, 1}, {0x25FB, 4},
    {0x2600, 5}, {0x260E, 1}, {0x2611, 1}, {0x2614, 2}, {0x2618, 1}, {0x261D, 1}, {0x2620, 1}, {0x2622, 2},
    {0x2626, 1}, {0x262A, 1}, {0x262E, 2}, {0x2638, 3}, {0x2640, 1}, {0x2642, 1}, {0x2648, 12}, {0x265F, 2},
    {0x2663, 1}, {0x2665, 2}, {0x2668, 1}, {0x267B, 1}, {0x267E, 2}, {0x2692, 6}, {0x2699, 1}, {0x269B, 2},
    {0x26A0, 2}, {0x26A7, 1}, {0x26AA, 2}, {0x26B0, 2}, {0x26BD, 2}, {0x26C4, 2}, {0x26C8, 1}, {0x26CE, 2},
    {0x26D1, 1}, {0x26D3, 2}, {0x26E9, 2}, {0x26F0, 6}, {0x26F7, 4}, {0x26FD, 1}, {0x2702, 1}, {0x2705, 1},
    {0x2708, 6}, {0x270F, 1}, {0x2712, 1}, {0x2714, 1}, {0x2716, 1}, {0x271D, 1}, {0x2721, 1}, {0x2728, 1},
    {0x2733, 2}, {0x2744, 1}, {0x2747, 1}, {0x274C, 1}, {0x274E, 1}, {0x2753, 3}, {0x2757, 1}, {0x2763, 2},
    {0x2795, 3}, {0x27A1, 1}, {0x27B0, 1}, {0x27BF, 1}, {0x2934, 2}, {0x2B05, 3}, {0x2B1B, 2}, {0x2B50, 1},
    {0x2B55, 1}, {0x3030, 1}, {0x303D, 1}, {0x3297, 1}, {0x3299, 1}, {0x200D, 1}, {0x20E3, 1}, {0xFE0F, 1},
};

static BOOL ThinnyQuickIsEmoji(uint32_t c) {
    if (c >= 0x1F000 && c <= 0x1FAFF) {
        return YES;
    }
    const NSUInteger count = sizeof(kQuickEmojiRanges) / sizeof(kQuickEmojiRanges[0]);
    for (NSUInteger i = 0; i < count; i++) {
        if (c >= kQuickEmojiRanges[i].from && c < kQuickEmojiRanges[i].from + kQuickEmojiRanges[i].count) {
            return YES;
        }
    }
    return NO;
}

// The text without its emojis, read scalar by scalar: a digit keeps its place under the cap of a
// key, and where an emoji stood between two spaces one remains.
static NSString *ThinnyQuickWithoutEmoji(NSString *text) {
    const NSUInteger length = text.length;
    NSMutableString *out = [NSMutableString stringWithCapacity:length];
    NSUInteger at = 0;
    while (at < length) {
        UniChar unit = [text characterAtIndex:at];
        NSUInteger width = 1;
        uint32_t c = unit;
        if (unit >= 0xD800 && unit <= 0xDBFF && at + 1 < length) {
            UniChar low = [text characterAtIndex:at + 1];
            if (low >= 0xDC00 && low <= 0xDFFF) {
                c = 0x10000 + ((uint32_t)(unit - 0xD800) << 10) + (low - 0xDC00);
                width = 2;
            }
        }
        if (!ThinnyQuickIsEmoji(c)) {
            [out appendString:[text substringWithRange:NSMakeRange(at, width)]];
        }
        at += width;
    }
    while ([out containsString:@"  "]) {
        [out replaceOccurrencesOfString:@"  " withString:@" " options:0 range:NSMakeRange(0, out.length)];
    }
    return out;
}

// The words of an agent as the interface writes them: no emoji, and the em dash of its prose is
// a hyphen here.
static NSString *ThinnyQuickWords(NSString *text) {
    NSCharacterSet *space = [NSCharacterSet whitespaceAndNewlineCharacterSet];
    NSString *clean = [ThinnyQuickWithoutEmoji(text) stringByTrimmingCharactersInSet:space];
    return [clean stringByReplacingOccurrencesOfString:@"\u2014" withString:@"-"];
}

static NSString *ThinnyQuickNonEmpty(NSString *text) {
    if (![text isKindOfClass:[NSString class]] || text.length == 0) {
        return nil;
    }
    NSString *trimmed = [ThinnyQuickWithoutEmoji(text) stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    return trimmed.length > 0 ? trimmed : nil;
}

static NSString *ThinnyQuickLead(NSString *project, NSString *agent) {
    return [NSString stringWithFormat:@"%@ · %@", project, agent];
}

static NSString *ThinnyQuickSinceWords(NSDate *since, NSDate *now) {
    if (!since) {
        return nil;
    }
    return ThinnyQuickFill(ThinnyTextQuickSince, @[ThinnyQuickElapsed(MAX(0.0, [now timeIntervalSinceDate:since]))]);
}

// What follows a state word for a past moment: a space and the words of that moment.
static NSString *ThinnyQuickPast(NSString *iso, NSDate *now) {
    NSString *ago = ThinnyQuickAgo(iso, now);
    return ago.length > 0 ? [@" " stringByAppendingString:ago] : nil;
}

static NSDate *ThinnyQuickSinceOf(ThinnySessionItem *session) {
    return ThinnyQuickDate(session.statusSince) ?: ThinnyQuickDate(session.lastActivityAt) ?: ThinnyQuickDate(session.updatedAt);
}

// At most this many failures are read in the column; the count on the status line says them all.
static const NSInteger kQuickFailedRows = 3;

// The failures worth a glance: a conversation the daemon launched that failed in the last hour,
// the newest first. A session only found on the disk, or an older failure, is read in the window:
// the agents leave dozens of theirs open in error, which would push the tasks out of the view.
static NSArray<ThinnySessionItem *> *ThinnyQuickFailures(ThinnySlimeState *state, NSDate *now) {
    NSMutableArray<ThinnySessionItem *> *failed = [NSMutableArray array];
    NSDate *limit = [now dateByAddingTimeInterval:-kQuickHour];
    for (ThinnySessionItem *session in state.activeSessions ?: @[]) {
        if (![session.status isEqualToString:@"error"] || ![session.origin isEqualToString:@"managed"]) {
            continue;
        }
        NSDate *since = ThinnyQuickDate(session.statusSince) ?: ThinnyQuickDate(session.lastActivityAt);
        if (since && [since compare:limit] == NSOrderedAscending) {
            continue;
        }
        [failed addObject:session];
    }
    [failed sortUsingComparator:^NSComparisonResult(ThinnySessionItem *a, ThinnySessionItem *b) {
        return [ThinnyQuickSinceOf(b) compare:ThinnyQuickSinceOf(a)];
    }];
    return failed;
}

// How a run ended, as a plain number the row builder can branch on.
typedef NS_ENUM(NSInteger, ThinnyQuickOutcome) {
    ThinnyQuickOutcomeDone,
    ThinnyQuickOutcomeRunning,
    ThinnyQuickOutcomeWaiting,
    ThinnyQuickOutcomeFailed,
    ThinnyQuickOutcomeSkipped,
    ThinnyQuickOutcomeMissed,
    ThinnyQuickOutcomeNever,
};

static ThinnyQuickOutcome ThinnyQuickOutcomeOf(NSString *outcome) {
    if ([outcome isEqualToString:@"running"]) return ThinnyQuickOutcomeRunning;
    if ([outcome isEqualToString:@"waiting"]) return ThinnyQuickOutcomeWaiting;
    if ([outcome isEqualToString:@"failed"]) return ThinnyQuickOutcomeFailed;
    if ([outcome isEqualToString:@"skipped"]) return ThinnyQuickOutcomeSkipped;
    if ([outcome isEqualToString:@"missed"]) return ThinnyQuickOutcomeMissed;
    if ([outcome isEqualToString:@"never"]) return ThinnyQuickOutcomeNever;
    return ThinnyQuickOutcomeDone;
}

static ThinnyQuickState ThinnyQuickStateOfOutcome(ThinnyQuickOutcome outcome) {
    switch (outcome) {
        case ThinnyQuickOutcomeRunning: return ThinnyQuickStateRunning;
        case ThinnyQuickOutcomeWaiting: return ThinnyQuickStateWaiting;
        case ThinnyQuickOutcomeFailed: return ThinnyQuickStateFailed;
        case ThinnyQuickOutcomeSkipped: return ThinnyQuickStateSkipped;
        case ThinnyQuickOutcomeMissed: return ThinnyQuickStateMissed;
        case ThinnyQuickOutcomeNever: return ThinnyQuickStateNever;
        case ThinnyQuickOutcomeDone: return ThinnyQuickStateDone;
    }
    return ThinnyQuickStateDone;
}

NSString *ThinnyQuickAgentName(NSString *agentType) {
    NSString *lower = agentType.lowercaseString ?: @"";
    if ([lower isEqualToString:@"thinny"]) return @"ThinnyTT";
    if ([lower isEqualToString:@"claude"]) return @"Claude";
    if ([lower isEqualToString:@"zcode"]) return @"ZCode";
    if ([lower isEqualToString:@"hermes"]) return @"Hermes";
    if ([lower isEqualToString:@"acp"]) return @"ACP";
    if ([lower isEqualToString:@"codex"]) return @"Codex";
    return agentType.length > 0 ? agentType : ThinnyT(ThinnyTextAgent);
}

NSString *ThinnyQuickElapsed(NSTimeInterval seconds) {
    if (seconds < kQuickMinute) {
        return [NSString stringWithFormat:@"%d s", (int)MAX(0.0, round(seconds))];
    }
    if (seconds < kQuickHour) {
        return [NSString stringWithFormat:@"%d min", (int)floor(seconds / kQuickMinute)];
    }
    if (seconds < kQuickDay) {
        NSInteger hours = (NSInteger)floor(seconds / kQuickHour);
        NSInteger minutes = ((NSInteger)floor(seconds / kQuickMinute)) % 60;
        return [NSString stringWithFormat:@"%ld h %02ld", (long)hours, (long)minutes];
    }
    return [NSString stringWithFormat:@"%ld %@", (long)floor(seconds / kQuickDay), ThinnyT(ThinnyTextQuickDayUnit)];
}

NSString *ThinnyQuickAgo(NSString *iso, NSDate *now) {
    NSDate *date = ThinnyQuickDate(iso);
    if (!date) {
        return @"";
    }
    NSTimeInterval delta = [now timeIntervalSinceDate:date];
    if (delta < kQuickMinute) {
        return ThinnyT(ThinnyTextQuickJustNow);
    }
    if (delta < kQuickHour) {
        return ThinnyQuickFill(ThinnyTextQuickAgoMinutes, @[ThinnyQuickCount((NSInteger)floor(delta / kQuickMinute))]);
    }
    NSString *clock = ThinnyQuickClock(date);
    if (ThinnyQuickSameDay(date, now)) {
        return ThinnyQuickFill(ThinnyTextQuickTodayAt, @[clock]);
    }
    if (ThinnyQuickSameDay(date, ThinnyQuickDayShifted(now, -1))) {
        return ThinnyQuickFill(ThinnyTextQuickYesterdayAt, @[clock]);
    }
    if (delta < 7.0 * kQuickDay) {
        return [NSString stringWithFormat:@"%@ %@", ThinnyQuickWeekday(date), clock];
    }
    return ThinnyQuickDayMonth(date);
}

// How late a run is, in short words: "11 min", "2 h 05", then the day and the hour.
static NSString *ThinnyQuickLate(NSString *iso, NSDate *now) {
    NSDate *planned = ThinnyQuickDate(iso);
    if (!planned) {
        return @"";
    }
    NSTimeInterval delta = [now timeIntervalSinceDate:planned];
    return delta < kQuickDay ? ThinnyQuickElapsed(delta) : ThinnyQuickAgo(iso, now);
}

NSString *ThinnyQuickNextRun(BOOL enabled, NSString *nextRunAt, NSDate *now) {
    if (!enabled) {
        return ThinnyT(ThinnyTextQuickPaused);
    }
    NSDate *planned = ThinnyQuickDate(nextRunAt);
    if (!planned) {
        return ThinnyT(ThinnyTextQuickFinished);
    }
    NSTimeInterval late = [now timeIntervalSinceDate:planned];
    if (late >= 0.0) {
        return late < kQuickMinute ? ThinnyT(ThinnyTextQuickNow) : ThinnyQuickFill(ThinnyTextQuickOverdue, @[ThinnyQuickLate(nextRunAt, now)]);
    }
    NSString *clock = ThinnyQuickClock(planned);
    if (ThinnyQuickSameDay(planned, now)) {
        return ThinnyQuickFill(ThinnyTextQuickNextToday, @[clock]);
    }
    if (ThinnyQuickSameDay(planned, ThinnyQuickDayShifted(now, 1))) {
        return ThinnyQuickFill(ThinnyTextQuickNextTomorrow, @[clock]);
    }
    return ThinnyQuickFill(ThinnyTextQuickNextOn, @[ThinnyQuickWeekdayDate(planned), clock]);
}

static NSString *ThinnyQuickJoinNames(NSArray<NSString *> *names) {
    if (names.count <= 1) {
        return [names firstObject] ?: @"";
    }
    NSArray<NSString *> *head = [names subarrayWithRange:NSMakeRange(0, names.count - 1)];
    return [NSString stringWithFormat:@"%@ %@ %@", [head componentsJoinedByString:@", "], ThinnyT(ThinnyTextQuickAnd), names.lastObject];
}

NSString *ThinnyQuickCadence(NSDictionary *timing) {
    if (![timing isKindOfClass:[NSDictionary class]]) {
        return @"";
    }
    NSString *kind = ThinnySafeString(timing[@"kind"], @"");
    NSString *time = ThinnySafeString(timing[@"time"], @"");
    if ([kind isEqualToString:@"once"]) {
        NSDate *at = ThinnyQuickDate(ThinnySafeString(timing[@"at"], @""));
        return at ? ThinnyQuickFill(ThinnyTextQuickOnceAt, @[ThinnyQuickDayMonth(at), ThinnyQuickClock(at)]) : @"";
    }
    if ([kind isEqualToString:@"every"]) {
        NSInteger minutes = MAX((NSInteger)0, ThinnySafeInteger(timing[@"everyMinutes"], 0));
        if (minutes >= 1440 && minutes % 1440 == 0) {
            NSInteger days = minutes / 1440;
            return days == 1 ? ThinnyT(ThinnyTextQuickEveryDay) : ThinnyQuickFill(ThinnyTextQuickEveryDays, @[ThinnyQuickCount(days)]);
        }
        if (minutes >= 60 && minutes % 60 == 0) {
            NSInteger hours = minutes / 60;
            return hours == 1 ? ThinnyT(ThinnyTextQuickEveryHour) : ThinnyQuickFill(ThinnyTextQuickEveryHours, @[ThinnyQuickCount(hours)]);
        }
        return minutes == 1 ? ThinnyT(ThinnyTextQuickEveryMinute) : ThinnyQuickFill(ThinnyTextQuickEveryMinutes, @[ThinnyQuickCount(minutes)]);
    }
    if ([kind isEqualToString:@"daily"]) {
        return ThinnyQuickFill(ThinnyTextQuickDailyAt, @[time]);
    }
    if ([kind isEqualToString:@"weekly"]) {
        NSMutableArray<NSNumber *> *days = [NSMutableArray array];
        for (id entry in (NSArray *)timing[@"weekdays"]) {
            if ([entry isKindOfClass:[NSNumber class]] && [(NSNumber *)entry integerValue] >= 1 && [(NSNumber *)entry integerValue] <= 7) {
                [days addObject:entry];
            }
        }
        [days sortUsingSelector:@selector(compare:)];
        if (days.count == 0) {
            return ThinnyQuickFill(ThinnyTextQuickDailyAt, @[time]);
        }
        NSMutableArray<NSString *> *names = [NSMutableArray array];
        for (NSNumber *day in days) {
            [names addObject:ThinnyQuickWeekdayName([day integerValue])];
        }
        return ThinnyQuickFill(ThinnyTextQuickWeeklyAt, @[ThinnyQuickJoinNames(names), time]);
    }
    return @"";
}

NSString *ThinnyQuickReason(NSString *error) {
    NSString *text = [error isKindOfClass:[NSString class]] ? error : @"";
    // The sentences the daemon writes for a run it did not launch, in its own words.
    static NSDictionary<NSString *, NSString *> *known = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        known = @{
            @"Monthly spending limit reached.": ThinnyTextQuickReasonBudget,
            @"Deferred during quiet hours.": ThinnyTextQuickReasonQuiet,
            @"The folder of the task no longer exists.": ThinnyTextQuickReasonFolder,
            @"The session of the task is archived.": ThinnyTextQuickReasonArchived,
            @"The session of the task is still working on its previous order.": ThinnyTextQuickReasonBusy,
        };
    });
    NSString *trimmed = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSString *key = known[trimmed];
    return key ? ThinnyT(key) : ThinnyQuickWords(text);
}

NSString *ThinnyQuickRecapExcerpt(NSString *recap) {
    if (![recap isKindOfClass:[NSString class]] || recap.length == 0) {
        return @"";
    }
    // A bullet at the start of a line: a dash, a star, a plus, or a number.
    static NSRegularExpression *bullet = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        bullet = [NSRegularExpression regularExpressionWithPattern:@"^[ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+" options:0 error:nil];
    });
    NSCharacterSet *space = [NSCharacterSet whitespaceAndNewlineCharacterSet];
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    for (NSString *raw in [recap componentsSeparatedByString:@"\n"]) {
        NSMutableString *line = [[raw stringByTrimmingCharactersInSet:space] mutableCopy];
        if (line.length == 0) {
            continue;
        }
        [bullet replaceMatchesInString:line options:0 range:NSMakeRange(0, line.length) withTemplate:@""];
        for (NSString *mark in ThinnyQuickMarks()) {
            [line replaceOccurrencesOfString:mark withString:@"" options:0 range:NSMakeRange(0, line.length)];
        }
        NSString *clean = ThinnyQuickWords([line stringByTrimmingCharactersInSet:space]);
        if (clean.length > 0) {
            [lines addObject:clean];
        }
        if (lines.count == kQuickExcerptLines) {
            break;
        }
    }
    return [lines componentsJoinedByString:@"\n"];
}

NSString *ThinnyQuickPlain(NSString *text) {
    if (![text isKindOfClass:[NSString class]] || text.length == 0) {
        return @"";
    }
    NSCharacterSet *space = [NSCharacterSet whitespaceAndNewlineCharacterSet];
    NSCharacterSet *ruleMarks = [NSCharacterSet characterSetWithCharactersInString:@"-*_="];
    NSArray<NSString *> *bullets = @[@"- ", @"* ", @"+ ", @"• "];
    // *italic* and _italic_: a star or an underscore that opens a word and closes the same one.
    static NSRegularExpression *emphasis = nil;
    static dispatch_once_t emphasisOnce;
    dispatch_once(&emphasisOnce, ^{
        emphasis = [NSRegularExpression regularExpressionWithPattern:@"(^|[\\s(])[_*]([^*_\\n]+?)[*_](?=$|[\\s).,;:!?,])"
                                                             options:0 error:nil];
    });
    NSMutableArray<NSString *> *lines = [NSMutableArray array];
    for (NSString *raw in [text componentsSeparatedByString:@"\n"]) {
        NSMutableString *line = [[raw stringByTrimmingCharactersInSet:space] mutableCopy];
        while ([line hasPrefix:@"#"] || [line hasPrefix:@">"]) {
            [line deleteCharactersInRange:NSMakeRange(0, 1)];
        }
        for (NSString *mark in ThinnyQuickMarks()) {
            [line replaceOccurrencesOfString:mark withString:@"" options:0 range:NSMakeRange(0, line.length)];
        }
        // The emphasis is looked for once the bold is gone, so **bold** never reads as two italics.
        [emphasis replaceMatchesInString:line options:0 range:NSMakeRange(0, line.length) withTemplate:@"$1$2"];
        for (NSString *bullet in bullets) {
            if ([line hasPrefix:bullet]) {
                [line deleteCharactersInRange:NSMakeRange(0, bullet.length)];
                break;
            }
        }
        NSString *clean = ThinnyQuickWords([line stringByTrimmingCharactersInSet:space]);
        // A rule made of dashes or stars is layout, not words.
        if (clean.length == 0 || [clean rangeOfCharacterFromSet:[ruleMarks invertedSet]].location == NSNotFound) {
            continue;
        }
        [lines addObject:clean];
    }
    return [lines componentsJoinedByString:@" "];
}

NSString *ThinnyQuickStatusLine(ThinnySlimeState *state, NSString *voiceState, NSDate *now) {
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    NSString *voice = voiceState ?: @"idle";
    if ([voice isEqualToString:@"listening"]) {
        [parts addObject:ThinnyT(ThinnyTextListening)];
    } else if ([voice isEqualToString:@"thinking"]) {
        [parts addObject:ThinnyT(ThinnyTextThinking)];
    } else if ([voice isEqualToString:@"speaking"]) {
        [parts addObject:ThinnyT(ThinnyTextSpeaking)];
    }

    // As in the window: a mission that waits for an answer is not at work. It is counted apart.
    NSInteger running = 0;
    NSInteger waitingMissions = 0;
    for (ThinnyMissionItem *mission in state.activeMissions ?: @[]) {
        if ([mission.status isEqualToString:@"waiting_human"]) {
            waitingMissions += 1;
        } else {
            running += 1;
        }
    }
    for (ThinnySessionItem *session in state.activeSessions ?: @[]) {
        if ([session.status isEqualToString:@"running"]) {
            running += 1;
        }
    }
    NSInteger failed = (NSInteger)ThinnyQuickFailures(state, now).count;
    NSInteger approvals = (NSInteger)state.pendingApprovals.count;
    if (approvals > 0) {
        [parts addObject:ThinnyQuickFill(approvals == 1 ? ThinnyTextQuickStatusApprovalsOne : ThinnyTextQuickStatusApprovalsMany,
                                         @[ThinnyQuickCount(approvals)])];
    }
    if (waitingMissions > 0) {
        [parts addObject:ThinnyQuickFill(waitingMissions == 1 ? ThinnyTextQuickStatusMissionsOne : ThinnyTextQuickStatusMissionsMany,
                                         @[ThinnyQuickCount(waitingMissions)])];
    }
    if (running > 0) {
        [parts addObject:ThinnyQuickFill(ThinnyTextQuickStatusRunning, @[ThinnyQuickCount(running)])];
    }
    if (failed > 0) {
        [parts addObject:ThinnyQuickFill(ThinnyTextQuickStatusFailed, @[ThinnyQuickCount(failed)])];
    }
    if (parts.count == 0) {
        if ([voice isEqualToString:@"standby"]) {
            [parts addObject:ThinnyT(ThinnyTextStandby)];
            [parts addObject:ThinnyT(ThinnyTextQuickStandbyHint)];
        } else {
            [parts addObject:ThinnyT(ThinnyTextQuickStatusIdle)];
        }
    }
    return [parts componentsJoinedByString:@" · "];
}

NSArray<ThinnyQuickRow *> *ThinnyQuickRows(ThinnySlimeState *state, NSDate *now) {
    NSMutableArray<ThinnyQuickRow *> *rows = [NSMutableArray array];
    NSMutableDictionary<NSString *, ThinnySessionItem *> *sessionsById = [NSMutableDictionary dictionary];
    NSMutableArray<ThinnySessionItem *> *running = [NSMutableArray array];
    for (ThinnySessionItem *session in state.activeSessions ?: @[]) {
        sessionsById[session.sessionId] = session;
        if ([session.status isEqualToString:@"running"]) {
            [running addObject:session];
        }
    }
    [running sortUsingComparator:^NSComparisonResult(ThinnySessionItem *a, ThinnySessionItem *b) {
        return [ThinnyQuickSinceOf(b) compare:ThinnyQuickSinceOf(a)];
    }];
    NSArray<ThinnySessionItem *> *failures = ThinnyQuickFailures(state, now);
    NSArray<ThinnySessionItem *> *failed = [failures subarrayWithRange:NSMakeRange(0, MIN((NSUInteger)kQuickFailedRows, failures.count))];

    // 1. The permissions: nothing moves in these conversations until the owner answers.
    NSArray<ThinnyApprovalItem *> *approvals = [(state.pendingApprovals ?: @[])
        sortedArrayUsingComparator:^NSComparisonResult(ThinnyApprovalItem *a, ThinnyApprovalItem *b) {
            return [ThinnyQuickDate(b.createdAt) compare:ThinnyQuickDate(a.createdAt)];
        }];
    for (ThinnyApprovalItem *approval in approvals) {
        ThinnySessionItem *session = sessionsById[approval.sessionId];
        ThinnyQuickRow *row = [[ThinnyQuickRow alloc] init];
        row.kind = ThinnyQuickKindConversation;
        row.state = ThinnyQuickStateWaiting;
        row.title = ThinnyQuickNonEmpty(session.title) ?: ThinnyT(ThinnyTextUntitledSession);
        row.tailLead = session ? ThinnyQuickLead(session.projectName, ThinnyQuickAgentName(session.agentType)) : nil;
        row.tailWord = ThinnyT(ThinnyTextQuickWordApproval);
        row.tailRest = session ? ThinnyQuickSinceWords(ThinnyQuickSinceOf(session), now) : nil;
        row.detailLead = ThinnyQuickNonEmpty(approval.toolName);
        row.detail = ThinnyQuickNonEmpty(approval.itemDescription);
        row.sessionId = approval.sessionId.length > 0 ? approval.sessionId : nil;
        row.approvalId = approval.approvalId;
        [rows addObject:row];
    }

    // 2. The conversations at work.
    for (ThinnySessionItem *session in running) {
        ThinnyQuickRow *row = [[ThinnyQuickRow alloc] init];
        row.kind = ThinnyQuickKindConversation;
        row.state = ThinnyQuickStateRunning;
        row.title = ThinnyQuickNonEmpty(session.title) ?: ThinnyT(ThinnyTextUntitledSession);
        row.tailLead = ThinnyQuickLead(session.projectName, ThinnyQuickAgentName(session.agentType));
        row.tailWord = ThinnyT(ThinnyTextQuickWordRunning);
        row.tailRest = ThinnyQuickSinceWords(ThinnyQuickSinceOf(session), now);
        row.detail = ThinnyQuickNonEmpty(session.progressText) ?: ThinnyQuickNonEmpty(session.lastSummary);
        row.action = ThinnyQuickActionOpen;
        row.sessionId = session.sessionId;
        [rows addObject:row];
    }

    // 3. The missions of the assistant.
    for (ThinnyMissionItem *mission in state.activeMissions ?: @[]) {
        ThinnyQuickRow *row = [[ThinnyQuickRow alloc] init];
        row.kind = ThinnyQuickKindConversation;
        row.title = ThinnyQuickNonEmpty(mission.goal) ?: ThinnyT(ThinnyTextQuickMissionRunning);
        NSDate *since = ThinnyQuickDate(mission.updatedAt);
        if ([mission.status isEqualToString:@"waiting_human"]) {
            row.state = ThinnyQuickStateWaiting;
            row.tailWord = ThinnyT(ThinnyTextQuickMissionWaiting);
            row.tailRest = ThinnyQuickSinceWords(since, now);
        } else if ([mission.status isEqualToString:@"planning"]) {
            row.state = ThinnyQuickStatePlanning;
            row.tailWord = ThinnyT(ThinnyTextQuickMissionPlanning);
            row.tailRest = ThinnyQuickSinceWords(since, now);
        } else {
            row.state = ThinnyQuickStateRunning;
            row.tailWord = ThinnyT(ThinnyTextQuickMissionRunning);
            row.tailRest = ThinnyQuickSinceWords(since, now);
        }
        row.detail = ThinnyQuickNonEmpty(mission.summary);
        row.action = ThinnyQuickActionOpen;
        [rows addObject:row];
    }

    // 4. The conversations the daemon launched that failed in the last hour.
    for (ThinnySessionItem *session in failed) {
        ThinnyQuickRow *row = [[ThinnyQuickRow alloc] init];
        row.kind = ThinnyQuickKindConversation;
        row.state = ThinnyQuickStateFailed;
        row.title = ThinnyQuickNonEmpty(session.title) ?: ThinnyT(ThinnyTextUntitledSession);
        row.tailLead = ThinnyQuickLead(session.projectName, ThinnyQuickAgentName(session.agentType));
        row.tailWord = ThinnyT(ThinnyTextQuickWordFailed);
        row.tailRest = ThinnyQuickPast(session.statusSince, now);
        row.detail = ThinnyQuickNonEmpty(session.lastSummary) ?: ThinnyQuickNonEmpty(session.progressText);
        row.action = ThinnyQuickActionOpen;
        row.sessionId = session.sessionId;
        [rows addObject:row];
    }

    // 5. The tasks: those that run first, by next run, then the paused ones by name.
    NSArray<ThinnyRoutineItem *> *routines = [(state.routines ?: @[])
        sortedArrayUsingComparator:^NSComparisonResult(ThinnyRoutineItem *a, ThinnyRoutineItem *b) {
            if (a.enabled != b.enabled) {
                return a.enabled ? NSOrderedAscending : NSOrderedDescending;
            }
            NSDate *da = ThinnyQuickDate(a.nextRunAt);
            NSDate *db = ThinnyQuickDate(b.nextRunAt);
            if (da && db) {
                return [da compare:db];
            }
            if (da) {
                return NSOrderedAscending;
            }
            if (db) {
                return NSOrderedDescending;
            }
            return [a.title compare:b.title];
        }];
    for (ThinnyRoutineItem *routine in routines) {
        ThinnyRoutineRunItem *run = routine.lastRun;
        ThinnyQuickOutcome outcome = run ? ThinnyQuickOutcomeOf(run.outcome) : ThinnyQuickOutcomeNever;
        ThinnyQuickRow *row = [[ThinnyQuickRow alloc] init];
        row.kind = ThinnyQuickKindRoutine;
        row.state = routine.enabled ? ThinnyQuickStateOfOutcome(outcome) : ThinnyQuickStatePaused;
        row.title = ThinnyQuickNonEmpty(routine.title) ?: ThinnyT(ThinnyTextQuickRoutines);
        row.meta = ThinnyQuickNextRun(routine.enabled, routine.nextRunAt, now);
        row.tailLead = ThinnyQuickCadence(routine.timing);
        NSDate *launched = run ? ThinnyQuickDate(run.launchedAt) : nil;
        switch (outcome) {
            case ThinnyQuickOutcomeDone:
            case ThinnyQuickOutcomeFailed:
                row.tailWord = ThinnyT(outcome == ThinnyQuickOutcomeDone ? ThinnyTextQuickWordDone : ThinnyTextQuickWordFailed);
                row.tailRest = ThinnyQuickPast(run.launchedAt, now);
                if (outcome == ThinnyQuickOutcomeDone) {
                    row.detail = ThinnyQuickNonEmpty(ThinnyQuickRecapExcerpt(run.recap)) ?: ThinnyQuickNonEmpty(ThinnyQuickPlain(run.summary));
                } else {
                    row.detail = ThinnyQuickNonEmpty(ThinnyQuickReason(run.error)) ?: ThinnyQuickNonEmpty(ThinnyQuickPlain(run.summary));
                }
                break;
            case ThinnyQuickOutcomeSkipped:
                row.tailWord = ThinnyT(ThinnyTextQuickWordSkipped);
                row.detail = ThinnyQuickNonEmpty(ThinnyQuickReason(run.error));
                break;
            case ThinnyQuickOutcomeMissed: {
                row.tailWord = ThinnyT(ThinnyTextQuickWordMissed);
                // The daemon names the occurrence it missed: "planned for <ISO>."
                NSString *error = run.error ?: @"";
                NSRange marker = [error rangeOfString:@"planned for "];
                if (marker.location != NSNotFound) {
                    NSString *rest = [error substringFromIndex:NSMaxRange(marker)];
                    if ([rest hasSuffix:@"."]) {
                        rest = [rest substringToIndex:rest.length - 1];
                    }
                    NSDate *planned = ThinnyQuickDate(rest);
                    if (planned) {
                        NSString *when = [NSString stringWithFormat:@"%@ %@", ThinnyQuickDayMonth(planned), ThinnyQuickClock(planned)];
                        row.tailRest = ThinnyQuickFill(ThinnyTextQuickMissedDuring, @[when]);
                    }
                }
                break;
            }
            case ThinnyQuickOutcomeRunning:
            case ThinnyQuickOutcomeWaiting:
                row.tailWord = ThinnyT(outcome == ThinnyQuickOutcomeRunning ? ThinnyTextQuickWordRunning : ThinnyTextQuickWordApproval);
                row.tailRest = ThinnyQuickSinceWords(launched, now);
                row.detail = ThinnyQuickNonEmpty(ThinnyQuickPlain(run.summary));
                break;
            default:
                row.tailWord = ThinnyT(ThinnyTextQuickNeverRun);
                break;
        }
        if (run.sessionId.length > 0) {
            row.action = run.hasReport ? ThinnyQuickActionReport : ThinnyQuickActionOpen;
            row.sessionId = run.sessionId;
        }
        [rows addObject:row];
    }
    return [rows copy];
}
