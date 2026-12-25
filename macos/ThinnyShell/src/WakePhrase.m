#import "WakePhrase.h"

// The greetings that wake the assistant when its name follows. Compared as tokens: lowercase,
// without accents, one token per word.
static NSArray<NSArray<NSString *> *> *Greetings(void) {
    return @[
        @[@"hello"], @[@"hallo"], @[@"hella"], @[@"helo"],
        @[@"hey"], @[@"hay"],
        @[@"ok"], @[@"okay"], @[@"okey"],
        @[@"bonjour"], @[@"bonsoir"], @[@"bon", @"jour"],
        @[@"salut"],
    ];
}

// How many words at the end of a transcript are looked at. A standby transcript grows for as
// long as the request lives, so only its tail can hold the phrase being said.
static const NSInteger TAIL_WORDS = 10;
// Words allowed between the greeting and the name ("hello euh Thinny").
static const NSInteger FILLER_WORDS = 1;
// Stray words allowed before the phrase when it is stripped from an order.
static const NSInteger LEAD_WORDS = 2;

#pragma mark - Tokens

static NSString *NormalizeWord(NSString *word) {
    // Decomposed, so that every accent is a mark of its own and can be dropped.
    NSString *decomposed = [word decomposedStringWithCanonicalMapping];
    NSMutableString *out = [NSMutableString string];
    NSUInteger length = decomposed.length;
    NSUInteger index = 0;
    while (index < length) {
        unichar ch = [decomposed characterAtIndex:index];
        if (ch >= 0x0300 && ch <= 0x036F) {
            index++;
            continue;
        }
        if (ch == 0x2019 || ch == 0x2018) {
            ch = '\'';
        }
        [out appendFormat:@"%C", ch];
        index++;
    }
    return out.lowercaseString;
}

// The words of a text, normalised, with their range in the original string.
static void Tokenize(NSString *text, NSArray<NSString *> **outWords, NSArray<NSValue *> **outRanges) {
    NSMutableArray<NSString *> *words = [NSMutableArray array];
    NSMutableArray<NSValue *> *ranges = [NSMutableArray array];
    [text enumerateSubstringsInRange:NSMakeRange(0, text.length)
                             options:NSStringEnumerationByWords
                          usingBlock:^(NSString * _Nullable substring, NSRange substringRange, NSRange enclosingRange, BOOL *stop) {
        (void)enclosingRange;
        (void)stop;
        if (substring.length == 0) {
            return;
        }
        [words addObject:NormalizeWord(substring)];
        [ranges addObject:[NSValue valueWithRange:substringRange]];
    }];
    *outWords = words;
    *outRanges = ranges;
}

#pragma mark - Comparison

static NSInteger EditDistance(NSString *a, NSString *b) {
    NSUInteger n = a.length;
    NSUInteger m = b.length;
    if (n == 0) {
        return (NSInteger)m;
    }
    if (m == 0) {
        return (NSInteger)n;
    }
    NSInteger *previous = calloc(m + 1, sizeof(NSInteger));
    NSInteger *current = calloc(m + 1, sizeof(NSInteger));
    if (previous == NULL || current == NULL) {
        free(previous);
        free(current);
        return (NSInteger)MAX(n, m);
    }
    for (NSUInteger j = 0; j <= m; j++) {
        previous[j] = (NSInteger)j;
    }
    for (NSUInteger i = 1; i <= n; i++) {
        current[0] = (NSInteger)i;
        unichar left = [a characterAtIndex:i - 1];
        for (NSUInteger j = 1; j <= m; j++) {
            NSInteger substitute = previous[j - 1] + (left == [b characterAtIndex:j - 1] ? 0 : 1);
            NSInteger delete = previous[j] + 1;
            NSInteger insert = current[j - 1] + 1;
            current[j] = MIN(substitute, MIN(delete, insert));
        }
        NSInteger *swap = previous;
        previous = current;
        current = swap;
    }
    NSInteger result = previous[m];
    free(previous);
    free(current);
    return result;
}

// Two spellings of the same heard word: the recogniser drops or adds a letter, or cuts a name short.
static BOOL WordAlike(NSString *a, NSString *b) {
    if (a.length == 0 || b.length == 0) {
        return NO;
    }
    if ([a isEqualToString:b]) {
        return YES;
    }
    NSUInteger shortest = MIN(a.length, b.length);
    NSUInteger longest = MAX(a.length, b.length);
    // The same beginning, off by one or two letters at the end ("alfre" for "alfred").
    NSUInteger common = 0;
    while (common < shortest && [a characterAtIndex:common] == [b characterAtIndex:common]) {
        common++;
    }
    if (common >= 4 && longest - common <= 2) {
        return YES;
    }
    NSUInteger allowed = longest >= 8 ? 2 : 1;
    if (shortest >= 4 && longest - shortest <= allowed) {
        return (NSUInteger)EditDistance(a, b) <= allowed;
    }
    return NO;
}

// The length of the greeting heard at `index`, or 0 when there is none.
static NSInteger GreetingAt(NSArray<NSString *> *words, NSInteger index) {
    if (index < 0 || (NSUInteger)index >= words.count) {
        return 0;
    }
    for (NSArray<NSString *> *greeting in Greetings()) {
        if ((NSUInteger)index + greeting.count > words.count) {
            continue;
        }
        BOOL matches = YES;
        for (NSUInteger k = 0; k < greeting.count; k++) {
            if (!WordAlike(words[index + (NSInteger)k], greeting[k])) {
                matches = NO;
                break;
            }
        }
        if (matches) {
            return (NSInteger)greeting.count;
        }
    }
    return 0;
}

// How many transcript words the name takes at `index`, or 0 when it is not there.
static NSInteger NameAt(NSArray<NSString *> *words, NSInteger index, NSArray<NSString *> *nameWords) {
    NSInteger count = (NSInteger)words.count;
    if (index < 0 || nameWords.count == 0) {
        return 0;
    }
    NSInteger span = (NSInteger)nameWords.count;
    if (index + span <= count) {
        BOOL matches = YES;
        for (NSInteger k = 0; k < span; k++) {
            if (!WordAlike(words[index + k], nameWords[k])) {
                matches = NO;
                break;
            }
        }
        if (matches) {
            return span;
        }
    }
    // Two words of the name heard as one ("misterbean"), or one heard as two ("thin ny"): the
    // first piece has to open the name, so that "b thinny" is not taken for a cut "thinny".
    if (span == 2 && index < count) {
        if (WordAlike(words[index], [nameWords componentsJoinedByString:@""])) {
            return 1;
        }
    } else if (span == 1 && index + 1 < count && [nameWords[0] hasPrefix:words[index]]) {
        if (WordAlike([NSString stringWithFormat:@"%@%@", words[index], words[index + 1]], nameWords[0])) {
            return 2;
        }
    }
    return 0;
}

// The index just after a "greeting, name" sequence starting at `index`, or -1 when there is none.
static NSInteger WakeEndingAt(NSArray<NSString *> *words, NSInteger index, NSArray<NSString *> *nameWords) {
    NSInteger greetingLength = GreetingAt(words, index);
    if (greetingLength == 0) {
        return -1;
    }
    NSInteger afterGreeting = index + greetingLength;
    for (NSInteger filler = 0; filler <= FILLER_WORDS; filler++) {
        NSInteger used = NameAt(words, afterGreeting + filler, nameWords);
        if (used > 0) {
            return afterGreeting + filler + used;
        }
    }
    return -1;
}

static NSCharacterSet *LeadTrimSet(void) {
    static NSCharacterSet *set = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSMutableCharacterSet *trim = [[NSCharacterSet whitespaceAndNewlineCharacterSet] mutableCopy];
        [trim formUnionWithCharacterSet:[NSCharacterSet punctuationCharacterSet]];
        set = [trim copy];
    });
    return set;
}

// The text without its leading spaces and punctuation. The end is kept as it was dictated.
static NSString *TrimLead(NSString *text) {
    NSRange first = [text rangeOfCharacterFromSet:[LeadTrimSet() invertedSet]];
    if (first.location == NSNotFound) {
        return @"";
    }
    return [text substringFromIndex:first.location];
}

#pragma mark - Public

BOOL ThinnyWakePhraseHeard(NSString *transcript, NSString *assistantName) {
    NSArray<NSString *> *words = nil;
    NSArray<NSValue *> *wordRanges = nil;
    Tokenize(transcript, &words, &wordRanges);
    NSArray<NSString *> *nameWords = nil;
    NSArray<NSValue *> *nameRanges = nil;
    Tokenize(assistantName, &nameWords, &nameRanges);
    if (words.count == 0 || nameWords.count == 0) {
        return NO;
    }
    NSInteger first = MAX((NSInteger)0, (NSInteger)words.count - TAIL_WORDS);
    for (NSInteger index = first; index < (NSInteger)words.count; index++) {
        if (WakeEndingAt(words, index, nameWords) > 0) {
            return YES;
        }
    }
    return NO;
}

NSString *ThinnyStripLeadingWakePhrase(NSString *transcript, NSString *assistantName) {
    NSArray<NSString *> *words = nil;
    NSArray<NSValue *> *wordRanges = nil;
    Tokenize(transcript, &words, &wordRanges);
    NSArray<NSString *> *nameWords = nil;
    NSArray<NSValue *> *nameRanges = nil;
    Tokenize(assistantName, &nameWords, &nameRanges);
    if (words.count == 0 || nameWords.count == 0) {
        return transcript;
    }
    NSInteger lastStart = MIN((NSInteger)words.count - 1, LEAD_WORDS);
    for (NSInteger index = 0; index <= lastStart; index++) {
        NSInteger end = WakeEndingAt(words, index, nameWords);
        if (end > 0) {
            NSRange lastWord = [wordRanges[end - 1] rangeValue];
            return TrimLead([transcript substringFromIndex:NSMaxRange(lastWord)]);
        }
    }
    return transcript;
}

NSArray<NSString *> *ThinnyWakeContextualStrings(NSString *assistantName) {
    NSString *name = [assistantName stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (name.length == 0) {
        return @[];
    }
    return @[
        name,
        [NSString stringWithFormat:@"hello %@", name],
        [NSString stringWithFormat:@"hey %@", name],
        [NSString stringWithFormat:@"okay %@", name],
        [NSString stringWithFormat:@"bonjour %@", name],
        [NSString stringWithFormat:@"salut %@", name],
    ];
}

NSString *ThinnyWakePhrase(NSString *assistantName) {
    return [NSString stringWithFormat:@"hello %@", assistantName];
}
