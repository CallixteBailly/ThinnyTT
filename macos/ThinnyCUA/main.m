#import <Cocoa/Cocoa.h>
#import <ApplicationServices/ApplicationServices.h>
#import <CoreGraphics/CoreGraphics.h>
#import <Carbon/Carbon.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import "ScreenSignature.h"

static void printJsonAndExit(NSDictionary *payload, int code) {
    NSError *err = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:&err];
    if (data) {
        NSString *str = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
        fprintf(stdout, "%s\n", str.UTF8String);
    } else {
        fprintf(stdout, "{\"ok\":false,\"error\":\"JSON serialization failed\"}\n");
    }
    fflush(stdout);
    exit(code);
}

static NSString * _Nullable argValue(NSArray<NSString *> *args, NSString *flag) {
    NSUInteger idx = [args indexOfObject:flag];
    if (idx != NSNotFound && idx + 1 < args.count) {
        return args[idx + 1];
    }
    return nil;
}

static BOOL hasFlag(NSArray<NSString *> *args, NSString *flag) {
    return [args indexOfObject:flag] != NSNotFound;
}

/** The rectangle of an element as the helper answers it: whole points, in the global top-left
 *  space the Accessibility bounds already use (D18). */
static NSDictionary *ThinnyElementRect(CGRect frame) {
    return @{
        @"x": @((NSInteger)llround(frame.origin.x)),
        @"y": @((NSInteger)llround(frame.origin.y)),
        @"width": @((NSInteger)llround(frame.size.width)),
        @"height": @((NSInteger)llround(frame.size.height)),
    };
}

static NSDictionary *screenDimensions(void) {
    CGRect bounds = CGDisplayBounds(CGMainDisplayID());
    return @{
        @"screenWidth": @((NSInteger)bounds.size.width),
        @"screenHeight": @((NSInteger)bounds.size.height),
    };
}

static NSRunningApplication * _Nullable findRunningApp(NSString * _Nullable appName, pid_t pid) {
    if (pid > 0) {
        return [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    }
    if (appName.length == 0) {
        return NSWorkspace.sharedWorkspace.frontmostApplication;
    }
    NSString *lower = appName.lowercaseString;
    NSArray<NSRunningApplication *> *apps = NSWorkspace.sharedWorkspace.runningApplications;
    for (NSRunningApplication *app in apps) {
        if (app.localizedName && [app.localizedName.lowercaseString isEqualToString:lower]) {
            return app;
        }
        if (app.bundleIdentifier && [app.bundleIdentifier.lowercaseString isEqualToString:lower]) {
            return app;
        }
    }
    for (NSRunningApplication *app in apps) {
        if (app.activationPolicy != NSApplicationActivationPolicyRegular) continue;
        if (app.localizedName && [app.localizedName.lowercaseString containsString:lower]) {
            return app;
        }
    }
    return nil;
}

static NSURL * _Nullable resolveAppUrl(NSString *appName) {
    if (appName.length == 0) return nil;
    NSURL *appUrl = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:appName];
    if (appUrl) return appUrl;

    NSString *lower = appName.lowercaseString;
    if ([lower isEqualToString:@"chrome"] || [lower isEqualToString:@"google chrome"]) {
        appUrl = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.google.Chrome"];
        if (appUrl) return appUrl;
    } else if ([lower isEqualToString:@"safari"]) {
        appUrl = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.apple.Safari"];
        if (appUrl) return appUrl;
    } else if ([lower isEqualToString:@"arc"]) {
        appUrl = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"company.thebrowser.Browser"];
        if (appUrl) return appUrl;
    } else if ([lower isEqualToString:@"firefox"]) {
        appUrl = [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"org.mozilla.firefox"];
        if (appUrl) return appUrl;
    }

    NSArray<NSString *> *roots = @[@"/Applications", @"/System/Applications", @"/System/Applications/Utilities"];
    NSString *withExt = [appName hasSuffix:@".app"] ? appName : [appName stringByAppendingString:@".app"];
    for (NSString *rootDir in roots) {
        NSString *candidate = [rootDir stringByAppendingPathComponent:withExt];
        if ([[NSFileManager defaultManager] fileExistsAtPath:candidate]) {
            return [NSURL fileURLWithPath:candidate];
        }
    }
    return nil;
}

static id _Nullable axCopyAttribute(AXUIElementRef elem, CFStringRef attr) {
    CFTypeRef value = NULL;
    AXError err = AXUIElementCopyAttributeValue(elem, attr, &value);
    if (err != kAXErrorSuccess || value == NULL) {
        return nil;
    }
    return CFBridgingRelease(value);
}

/** The names of the actions an element answers (kAXPressAction among others), or nil. */
static NSArray<NSString *> * _Nullable ThinnyCopyActionNames(AXUIElementRef elem) {
    if (!elem) return nil;
    CFArrayRef names = NULL;
    if (AXUIElementCopyActionNames(elem, &names) != kAXErrorSuccess || names == NULL) {
        return nil;
    }
    NSMutableArray<NSString *> *out = [NSMutableArray arrayWithCapacity:CFArrayGetCount(names)];
    for (CFIndex i = 0; i < CFArrayGetCount(names); i++) {
        id name = (__bridge id)CFArrayGetValueAtIndex(names, i);
        if ([name isKindOfClass:[NSString class]]) [out addObject:name];
    }
    CFRelease(names);
    return out;
}

/** "accessibility" when the press flag is auto, the element holds kAXPressAction and the press
 *  did not fail; "mouse" otherwise (D18). A nil or empty flag behaves as auto. */
static NSString *ThinnyClickPressedBy(NSArray<NSString *> * _Nullable actionNames,
                                      BOOL pressFailed,
                                      NSString * _Nullable pressFlag) {
    BOOL wantsAccessibility = pressFlag.length == 0 || ![pressFlag isEqualToString:@"mouse"];
    BOOL holdsPress = [actionNames containsObject:(__bridge NSString *)kAXPressAction];
    return (wantsAccessibility && holdsPress && !pressFailed) ? @"accessibility" : @"mouse";
}

/** The ruling of click-element (R22): the press by Accessibility never activates the
 *  application, so a following type or key of the daemon would go to the frontmost application
 *  instead of the target. The press path is used only for an auto press flag, one click, a
 *  target that is the frontmost application already, and an element that holds a press action;
 *  everything else keeps the path of today (activate, then the simulated click at the centre). */
static BOOL ThinnyClickUsePress(NSString * _Nullable pressFlag,
                                NSInteger clicks,
                                BOOL targetIsFrontmost,
                                BOOL hasPressAction) {
    if (pressFlag.length > 0 && [pressFlag isEqualToString:@"mouse"]) return NO;
    if (clicks > 1) return NO;
    if (!targetIsFrontmost) return NO;
    if (!hasPressAction) return NO;
    return YES;
}

/** The characters of a text kept whole: a document, a page or a terminal can hold far more. */
static const NSUInteger AX_FULL_TEXT_MAX = 32000;

/** A pointer that moves further than this while typing means the owner grabbed the machine back. */
static const CGFloat TYPE_POINTER_TOLERANCE = 10.0;

static NSString * _Nullable axStringCapped(id val, NSUInteger maxLen, BOOL keepEnd) {
    if (!val) return nil;
    if ([val isKindOfClass:[NSString class]]) {
        NSString *s = (NSString *)val;
        if (s.length <= maxLen) return s;
        if (!keepEnd) return [s substringToIndex:maxLen];
        // The end of a long text is its most recent part: that is the one kept.
        return [s substringFromIndex:s.length - maxLen];
    }
    if ([val isKindOfClass:[NSNumber class]]) {
        return [(NSNumber *)val stringValue];
    }
    return nil;
}

static NSString * _Nullable axStringAttr(AXUIElementRef elem, CFStringRef attr) {
    return axStringCapped(axCopyAttribute(elem, attr), 200, NO);
}

/** The value of an element whole, to the cap of a text: the nodes of a tree carry its first 200 characters. */
static NSString * _Nullable axFullText(AXUIElementRef elem) {
    return axStringCapped(axCopyAttribute(elem, kAXValueAttribute), AX_FULL_TEXT_MAX, YES);
}

static NSDictionary * _Nullable axBounds(AXUIElementRef elem) {
    CFTypeRef posRef = NULL;
    CFTypeRef sizeRef = NULL;
    if (AXUIElementCopyAttributeValue(elem, kAXPositionAttribute, &posRef) != kAXErrorSuccess || !posRef) {
        return nil;
    }
    if (AXUIElementCopyAttributeValue(elem, kAXSizeAttribute, &sizeRef) != kAXErrorSuccess || !sizeRef) {
        CFRelease(posRef);
        return nil;
    }
    CGPoint pt = CGPointZero;
    CGSize sz = CGSizeZero;
    BOOL okPos = AXValueGetValue((AXValueRef)posRef, kAXValueCGPointType, &pt);
    BOOL okSize = AXValueGetValue((AXValueRef)sizeRef, kAXValueCGSizeType, &sz);
    CFRelease(posRef);
    CFRelease(sizeRef);
    if (!okPos || !okSize) return nil;
    return ThinnyElementRect(CGRectMake(pt.x, pt.y, sz.width, sz.height));
}

static void walkAxElement(AXUIElementRef elem,
                          NSInteger depth,
                          NSInteger maxDepth,
                          NSInteger maxNodes,
                          NSMutableArray<NSDictionary *> *outNodes,
                          NSMutableArray<NSString *> * _Nullable outTexts) {
    if (!elem || depth > maxDepth || (NSInteger)outNodes.count >= maxNodes) {
        return;
    }
    NSString *role = axStringAttr(elem, kAXRoleAttribute) ?: @"AXUnknown";
    // The whole text of a text area (a document, a page, a terminal) goes apart: its node keeps
    // the first two hundred characters, which told the assistant nothing of what a command printed.
    if (outTexts && [role isEqualToString:@"AXTextArea"]) {
        NSString *full = axFullText(elem);
        if (full.length > 0) [outTexts addObject:full];
    }
    NSString *title = axStringAttr(elem, kAXTitleAttribute);
    NSString *val = axStringAttr(elem, kAXValueAttribute);
    NSString *desc = axStringAttr(elem, kAXDescriptionAttribute);
    id enabledObj = axCopyAttribute(elem, kAXEnabledAttribute);
    id focusedObj = axCopyAttribute(elem, kAXFocusedAttribute);
    BOOL enabled = [enabledObj isKindOfClass:[NSNumber class]] ? [enabledObj boolValue] : YES;
    BOOL focused = [focusedObj isKindOfClass:[NSNumber class]] ? [focusedObj boolValue] : NO;
    NSDictionary *bounds = axBounds(elem);

    BOOL interesting = (title.length > 0 || val.length > 0 || desc.length > 0 || focused ||
                        [role isEqualToString:@"AXButton"] ||
                        [role isEqualToString:@"AXTextField"] ||
                        [role isEqualToString:@"AXComboBox"] ||
                        [role isEqualToString:@"AXTextArea"] ||
                        [role isEqualToString:@"AXPopUpButton"] ||
                        [role isEqualToString:@"AXRadioButton"] ||
                        [role isEqualToString:@"AXCheckBox"] ||
                        [role isEqualToString:@"AXMenuItem"] ||
                        [role isEqualToString:@"AXLink"] ||
                        [role isEqualToString:@"AXWindow"]);

    if (interesting) {
        [outNodes addObject:@{
            @"role": role,
            @"title": title ?: [NSNull null],
            @"value": val ?: [NSNull null],
            @"description": desc ?: [NSNull null],
            @"enabled": @(enabled),
            @"focused": @(focused),
            @"bounds": bounds ?: [NSNull null],
            @"depth": @(depth),
        }];
    }

    if (depth == maxDepth || (NSInteger)outNodes.count >= maxNodes) {
        return;
    }

    CFTypeRef childrenRef = NULL;
    if (AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute, &childrenRef) == kAXErrorSuccess && childrenRef) {
        if (CFGetTypeID(childrenRef) == CFArrayGetTypeID()) {
            CFArrayRef arr = (CFArrayRef)childrenRef;
            CFIndex count = CFArrayGetCount(arr);
            for (CFIndex i = 0; i < count && (NSInteger)outNodes.count < maxNodes; i++) {
                AXUIElementRef child = (AXUIElementRef)CFArrayGetValueAtIndex(arr, i);
                walkAxElement(child, depth + 1, maxDepth, maxNodes, outNodes, outTexts);
            }
        }
        CFRelease(childrenRef);
    }
}

static BOOL isInteractiveRole(NSString *role) {
    static NSSet<NSString *> *roles = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        roles = [NSSet setWithArray:@[
            @"AXButton",
            @"AXLink",
            @"AXTextField",
            @"AXComboBox",
            @"AXTextArea",
            @"AXSearchField",
            @"AXPopUpButton",
            @"AXRadioButton",
            @"AXCheckBox",
            @"AXMenuItem",
            @"AXTab",
        ]];
    });
    return [roles containsObject:role];
}

static BOOL matchesDiacriticInsensitive(NSString * _Nullable hay, NSString *needle) {
    if (!hay || hay.length == 0 || needle.length == 0) return NO;
    NSRange r = [hay rangeOfString:needle options:(NSCaseInsensitiveSearch | NSDiacriticInsensitiveSearch)];
    return r.location != NSNotFound;
}

static NSString * _Nullable firstChildText(AXUIElementRef elem) {
    CFTypeRef childrenRef = NULL;
    if (AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute, &childrenRef) != kAXErrorSuccess || !childrenRef) {
        return nil;
    }
    NSString *found = nil;
    if (CFGetTypeID(childrenRef) == CFArrayGetTypeID()) {
        CFArrayRef arr = (CFArrayRef)childrenRef;
        CFIndex count = MIN(CFArrayGetCount(arr), (CFIndex)4);
        for (CFIndex i = 0; i < count; i++) {
            AXUIElementRef child = (AXUIElementRef)CFArrayGetValueAtIndex(arr, i);
            NSString *v = axStringAttr(child, kAXValueAttribute);
            if (v.length > 0) { found = v; break; }
            NSString *t = axStringAttr(child, kAXTitleAttribute);
            if (t.length > 0) { found = t; break; }
        }
    }
    CFRelease(childrenRef);
    return found;
}

static void activateAppClean(NSRunningApplication *app) {
    if (!app) return;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    [app activateWithOptions:NSApplicationActivateIgnoringOtherApps];
#pragma clang diagnostic pop
}

static AXUIElementRef _Nullable findFirstWebArea(AXUIElementRef rootElem) {
    if (!rootElem) return NULL;
    NSMutableArray *queue = [NSMutableArray arrayWithObject:(__bridge id)rootElem];
    NSMutableArray<NSNumber *> *depths = [NSMutableArray arrayWithObject:@(0)];
    NSInteger visited = 0;
    NSUInteger head = 0;

    while (head < queue.count && visited < 1500) {
        AXUIElementRef elem = (__bridge AXUIElementRef)queue[head];
        NSInteger depth = depths[head].integerValue;
        head++;
        visited++;

        NSString *role = axStringAttr(elem, kAXRoleAttribute);
        if ([role isEqualToString:@"AXWebArea"]) {
            CFRetain(elem);
            return elem;
        }
        if (depth >= 14) continue;
        // Skip browser tab strips / toolbars when locating web content
        if ([role isEqualToString:@"AXToolbar"] || [role isEqualToString:@"AXTabGroup"] || [role isEqualToString:@"AXMenuBar"]) {
            continue;
        }

        CFTypeRef childrenRef = NULL;
        if (AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute, &childrenRef) == kAXErrorSuccess && childrenRef) {
            if (CFGetTypeID(childrenRef) == CFArrayGetTypeID()) {
                CFArrayRef arr = (CFArrayRef)childrenRef;
                CFIndex count = CFArrayGetCount(arr);
                for (CFIndex i = 0; i < count; i++) {
                    AXUIElementRef child = (AXUIElementRef)CFArrayGetValueAtIndex(arr, i);
                    [queue addObject:(__bridge id)child];
                    [depths addObject:@(depth + 1)];
                }
            }
            CFRelease(childrenRef);
        }
    }
    return NULL;
}

/** The entry of find-elements: the fields it already holds, plus x, y, width and height of the
 *  element beside them (D18). */
static NSDictionary *ThinnyFindElementEntry(NSDictionary<NSString *, id> *fields, CGRect frame) {
    NSMutableDictionary *entry = [fields mutableCopy];
    NSDictionary *rect = ThinnyElementRect(frame);
    entry[@"x"] = rect[@"x"];
    entry[@"y"] = rect[@"y"];
    entry[@"width"] = rect[@"width"];
    entry[@"height"] = rect[@"height"];
    return entry;
}

static void searchInteractiveElements(AXUIElementRef elem,
                                      NSInteger depth,
                                      NSInteger maxDepth,
                                      NSInteger maxResults,
                                      NSInteger *visited,
                                      NSInteger maxVisits,
                                      NSString * _Nullable query,
                                      NSString * _Nullable roleFilter,
                                      NSMutableArray<NSDictionary *> *outItems,
                                      NSMutableArray * _Nullable outAxRefs) {
    if (!elem || depth > maxDepth || *visited >= maxVisits || (NSInteger)outItems.count >= maxResults) {
        return;
    }
    (*visited)++;

    NSString *role = axStringAttr(elem, kAXRoleAttribute) ?: @"AXUnknown";
    BOOL interactive = isInteractiveRole(role);
    BOOL isTextCandidate = (query.length > 0 && [role isEqualToString:@"AXStaticText"]);

    if (interactive || isTextCandidate) {
        BOOL roleMatches = YES;
        if (roleFilter.length > 0) {
            NSString *rf = roleFilter.lowercaseString;
            NSString *rLow = role.lowercaseString;
            roleMatches = ([rLow isEqualToString:rf] || [rLow containsString:rf]);
        }

        if (roleMatches) {
            NSString *title = axStringAttr(elem, kAXTitleAttribute);
            NSString *val = axStringAttr(elem, kAXValueAttribute);
            NSString *desc = axStringAttr(elem, kAXDescriptionAttribute);
            if (title.length == 0 && desc.length == 0 && interactive) {
                NSString *childTxt = firstChildText(elem);
                if (childTxt.length > 0) title = childTxt;
            }
            BOOL queryMatches = (query.length == 0) ||
                matchesDiacriticInsensitive(title, query) ||
                matchesDiacriticInsensitive(val, query) ||
                matchesDiacriticInsensitive(desc, query);

            if (queryMatches) {
                NSDictionary *bounds = axBounds(elem);
                NSInteger bw = [bounds[@"width"] integerValue];
                NSInteger bh = [bounds[@"height"] integerValue];
                if (bounds && bw >= 4 && bh >= 4) {
                    NSInteger bx = [bounds[@"x"] integerValue];
                    NSInteger by = [bounds[@"y"] integerValue];
                    NSInteger cx = bx + bw / 2;
                    NSInteger cy = by + bh / 2;
                    id enabledObj = axCopyAttribute(elem, kAXEnabledAttribute);
                    id focusedObj = axCopyAttribute(elem, kAXFocusedAttribute);
                    BOOL enabled = [enabledObj isKindOfClass:[NSNumber class]] ? [enabledObj boolValue] : YES;
                    BOOL focused = [focusedObj isKindOfClass:[NSNumber class]] ? [focusedObj boolValue] : NO;
                    if (enabled) {
                        NSDictionary *fields = @{
                            @"role": role,
                            @"title": title ?: [NSNull null],
                            @"value": val ?: [NSNull null],
                            @"description": desc ?: [NSNull null],
                            @"focused": @(focused),
                            @"cx": @(cx),
                            @"cy": @(cy),
                            @"bounds": bounds,
                            @"interactive": @(interactive),
                        };
                        [outItems addObject:ThinnyFindElementEntry(fields, CGRectMake(bx, by, bw, bh))];
                        if (outAxRefs) {
                            [outAxRefs addObject:(__bridge id)elem];
                        }
                    }
                }
            }
        }
    }

    if (depth == maxDepth || *visited >= maxVisits || (NSInteger)outItems.count >= maxResults) {
        return;
    }

    CFTypeRef childrenRef = NULL;
    if (AXUIElementCopyAttributeValue(elem, kAXChildrenAttribute, &childrenRef) == kAXErrorSuccess && childrenRef) {
        if (CFGetTypeID(childrenRef) == CFArrayGetTypeID()) {
            CFArrayRef arr = (CFArrayRef)childrenRef;
            CFIndex count = CFArrayGetCount(arr);
            for (CFIndex i = 0; i < count && *visited < maxVisits && (NSInteger)outItems.count < maxResults; i++) {
                AXUIElementRef child = (AXUIElementRef)CFArrayGetValueAtIndex(arr, i);
                searchInteractiveElements(child, depth + 1, maxDepth, maxResults, visited, maxVisits, query, roleFilter, outItems, outAxRefs);
            }
        }
        CFRelease(childrenRef);
    }
}

static CGKeyCode keyCodeForName(NSString *name, BOOL *found) {
    *found = YES;
    NSString *k = name.lowercaseString;
    if ([k isEqualToString:@"return"] || [k isEqualToString:@"enter"]) return kVK_Return;
    if ([k isEqualToString:@"tab"]) return kVK_Tab;
    if ([k isEqualToString:@"space"]) return kVK_Space;
    if ([k isEqualToString:@"backspace"] || [k isEqualToString:@"delete"]) return kVK_Delete;
    if ([k isEqualToString:@"forwarddelete"]) return kVK_ForwardDelete;
    if ([k isEqualToString:@"escape"] || [k isEqualToString:@"esc"]) return kVK_Escape;
    if ([k isEqualToString:@"up"] || [k isEqualToString:@"arrowup"]) return kVK_UpArrow;
    if ([k isEqualToString:@"down"] || [k isEqualToString:@"arrowdown"]) return kVK_DownArrow;
    if ([k isEqualToString:@"left"] || [k isEqualToString:@"arrowleft"]) return kVK_LeftArrow;
    if ([k isEqualToString:@"right"] || [k isEqualToString:@"arrowright"]) return kVK_RightArrow;
    if ([k isEqualToString:@"home"]) return kVK_Home;
    if ([k isEqualToString:@"end"]) return kVK_End;
    if ([k isEqualToString:@"pageup"]) return kVK_PageUp;
    if ([k isEqualToString:@"pagedown"]) return kVK_PageDown;
    if ([k isEqualToString:@"f1"]) return kVK_F1;
    if ([k isEqualToString:@"f2"]) return kVK_F2;
    if ([k isEqualToString:@"f3"]) return kVK_F3;
    if ([k isEqualToString:@"f4"]) return kVK_F4;
    if ([k isEqualToString:@"f5"]) return kVK_F5;
    if ([k isEqualToString:@"f6"]) return kVK_F6;
    if ([k isEqualToString:@"f7"]) return kVK_F7;
    if ([k isEqualToString:@"f8"]) return kVK_F8;
    if ([k isEqualToString:@"f9"]) return kVK_F9;
    if ([k isEqualToString:@"f10"]) return kVK_F10;
    if ([k isEqualToString:@"f11"]) return kVK_F11;
    if ([k isEqualToString:@"f12"]) return kVK_F12;

    NSDictionary<NSString *, NSNumber *> *chars = @{
        @"a": @(kVK_ANSI_A), @"b": @(kVK_ANSI_B), @"c": @(kVK_ANSI_C), @"d": @(kVK_ANSI_D),
        @"e": @(kVK_ANSI_E), @"f": @(kVK_ANSI_F), @"g": @(kVK_ANSI_G), @"h": @(kVK_ANSI_H),
        @"i": @(kVK_ANSI_I), @"j": @(kVK_ANSI_J), @"k": @(kVK_ANSI_K), @"l": @(kVK_ANSI_L),
        @"m": @(kVK_ANSI_M), @"n": @(kVK_ANSI_N), @"o": @(kVK_ANSI_O), @"p": @(kVK_ANSI_P),
        @"q": @(kVK_ANSI_Q), @"r": @(kVK_ANSI_R), @"s": @(kVK_ANSI_S), @"t": @(kVK_ANSI_T),
        @"u": @(kVK_ANSI_U), @"v": @(kVK_ANSI_V), @"w": @(kVK_ANSI_W), @"x": @(kVK_ANSI_X),
        @"y": @(kVK_ANSI_Y), @"z": @(kVK_ANSI_Z),
        @"0": @(kVK_ANSI_0), @"1": @(kVK_ANSI_1), @"2": @(kVK_ANSI_2), @"3": @(kVK_ANSI_3),
        @"4": @(kVK_ANSI_4), @"5": @(kVK_ANSI_5), @"6": @(kVK_ANSI_6), @"7": @(kVK_ANSI_7),
        @"8": @(kVK_ANSI_8), @"9": @(kVK_ANSI_9),
        @"-": @(kVK_ANSI_Minus), @"=": @(kVK_ANSI_Equal), @"[": @(kVK_ANSI_LeftBracket),
        @"]": @(kVK_ANSI_RightBracket), @";": @(kVK_ANSI_Semicolon), @"'": @(kVK_ANSI_Quote),
        @",": @(kVK_ANSI_Comma), @".": @(kVK_ANSI_Period), @"/": @(kVK_ANSI_Slash),
        @"\\": @(kVK_ANSI_Backslash), @"`": @(kVK_ANSI_Grave),
    };
    NSNumber *num = chars[k];
    if (num) return (CGKeyCode)num.unsignedShortValue;
    *found = NO;
    return 0;
}

static void performKeyPress(CGKeyCode code, CGEventFlags flags) {
    CGEventSourceRef src = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
    CGEventRef downEv = CGEventCreateKeyboardEvent(src, code, true);
    CGEventRef upEv = CGEventCreateKeyboardEvent(src, code, false);
    if (downEv) {
        CGEventSetFlags(downEv, flags);
        CGEventPost(kCGHIDEventTap, downEv);
        CFRelease(downEv);
    }
    usleep(12000);
    if (upEv) {
        CGEventSetFlags(upEv, flags);
        CGEventPost(kCGHIDEventTap, upEv);
        CFRelease(upEv);
    }
    if (src) CFRelease(src);
}

static void performClickAtPoint(CGPoint pt, BOOL isRight, NSInteger clicks) {
    CGMouseButton cgBtn = isRight ? kCGMouseButtonRight : kCGMouseButtonLeft;
    CGEventType downType = isRight ? kCGEventRightMouseDown : kCGEventLeftMouseDown;
    CGEventType upType = isRight ? kCGEventRightMouseUp : kCGEventLeftMouseUp;

    CGEventRef moveEv = CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, pt, cgBtn);
    if (moveEv) {
        CGEventPost(kCGHIDEventTap, moveEv);
        CFRelease(moveEv);
    }
    usleep(10000);

    for (NSInteger c = 1; c <= clicks; c++) {
        CGEventRef downEv = CGEventCreateMouseEvent(NULL, downType, pt, cgBtn);
        CGEventRef upEv = CGEventCreateMouseEvent(NULL, upType, pt, cgBtn);
        if (downEv) {
            CGEventSetIntegerValueField(downEv, kCGMouseEventClickState, c);
            CGEventPost(kCGHIDEventTap, downEv);
            CFRelease(downEv);
        }
        usleep(15000);
        if (upEv) {
            CGEventSetIntegerValueField(upEv, kCGMouseEventClickState, c);
            CGEventPost(kCGHIDEventTap, upEv);
            CFRelease(upEv);
        }
        if (c < clicks) usleep(30000);
    }
}

/** The body click-element answers on success: the fields the daemon reads today (ok, app, x, y,
 *  matched, totalMatches) plus pressedBy, verified, uncertain and the rect of the element
 *  (D18). uncertain says the action may have run while the helper could not know. */
static NSDictionary *ThinnyClickResult(NSString * _Nullable app,
                                       CGPoint pt,
                                       NSDictionary * _Nullable matched,
                                       NSInteger totalMatches,
                                       NSString * _Nullable pressedBy,
                                       NSNumber * _Nullable verified,
                                       NSDictionary * _Nullable rect,
                                       BOOL uncertain) {
    return @{
        @"ok": @YES,
        @"app": app ?: @"",
        @"x": @((NSInteger)llround(pt.x)),
        @"y": @((NSInteger)llround(pt.y)),
        @"matched": matched ?: [NSNull null],
        @"totalMatches": @(totalMatches),
        @"pressedBy": pressedBy ?: [NSNull null],
        @"verified": verified ?: [NSNull null],
        @"uncertain": @(uncertain),
        @"rect": rect ?: [NSNull null],
    };
}

/** The share of the cells of a grid above which two grids count as changed: a caret or the
 *  clock of the menu bar alone must not read as a change (D18). */
static const double ThinnyGridChangeRatio = 0.005;

/** @YES when more than 0.5 percent of the cells of the two grids differ, @NO under, and nil
 *  when a grid is missing: without a capture the verification is unknown, never "unchanged". */
static NSNumber * _Nullable ThinnyGridsChanged(const UInt8 *before, const UInt8 *after,
                                               NSUInteger count) {
    if (!before || !after || count == 0) return nil;
    NSUInteger differing = 0;
    for (NSUInteger i = 0; i < count; i++) {
        if (before[i] != after[i]) differing++;
    }
    return ((double)differing / (double)count) > ThinnyGridChangeRatio ? @YES : @NO;
}

/** The rectangle that covers every rectangle of the list, or CGRectNull for an empty list. */
static CGRect ThinnyUnionOfRects(const CGRect *rects, CFIndex count) {
    if (!rects || count <= 0) return CGRectNull;
    CGRect unionRect = rects[0];
    for (CFIndex i = 1; i < count; i++) {
        unionRect = CGRectUnion(unionRect, rects[i]);
    }
    return unionRect;
}

/** The rectangle over every active display, or the main display when the list fails or is empty. */
static CGRect ThinnyScreensBounds(void) {
    CGDisplayCount count = 0;
    CGRect rect = CGRectNull;
    if (CGGetActiveDisplayList(0, NULL, &count) == kCGErrorSuccess && count > 0) {
        CGDirectDisplayID *displays = (CGDirectDisplayID *)malloc(sizeof(CGDirectDisplayID) * count);
        if (displays) {
            CGDisplayCount found = 0;
            if (CGGetActiveDisplayList(count, displays, &found) == kCGErrorSuccess && found > 0) {
                CGRect *bounds = (CGRect *)malloc(sizeof(CGRect) * (size_t)found);
                if (bounds) {
                    for (CGDisplayCount i = 0; i < found; i++) {
                        bounds[i] = CGDisplayBounds(displays[i]);
                    }
                    rect = ThinnyUnionOfRects(bounds, (CFIndex)found);
                    free(bounds);
                }
            }
            free(displays);
        }
    }
    return CGRectIsNull(rect) ? CGDisplayBounds(CGMainDisplayID()) : rect;
}

/** One 64 by 36 luminance grid of every active display into `cells`, or NO when the capture is
 *  refused or unavailable: no Screen Recording permission, macOS below 15.2, or a failed capture.
 *  The same primitives as screen-signature; the image is never released because the helper is
 *  one shot and exits right after. */
static BOOL ThinnyCaptureGrid(UInt8 *cells) {
    if (!cells || !CGPreflightScreenCaptureAccess()) return NO;
    if (@available(macOS 15.2, *)) {
        dispatch_semaphore_t sem = dispatch_semaphore_create(0);
        __block CGImageRef captured = NULL;
        [SCScreenshotManager captureImageInRect:ThinnyScreensBounds()
                              completionHandler:^(CGImageRef image, NSError *error) {
            (void)error;
            captured = image;
            dispatch_semaphore_signal(sem);
        }];
        dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC));
        if (!captured || CGImageGetWidth(captured) == 0 || CGImageGetHeight(captured) == 0) return NO;
        return ThinnyGridFromImage(captured, cells);
    }
    return NO;
}

int main(int argc, const char * argv[]) {
    @autoreleasepool {
        NSMutableArray<NSString *> *args = [NSMutableArray array];
        for (int i = 1; i < argc; i++) {
            [args addObject:[NSString stringWithUTF8String:argv[i]]];
        }
        if (args.count == 0) {
            printJsonAndExit(@{@"ok": @NO, @"error": @"Missing command"}, 1);
        }

        NSString *cmd = args[0];

        if ([cmd isEqualToString:@"status"]) {
            BOOL ax = AXIsProcessTrusted();
            BOOL scr = CGPreflightScreenCaptureAccess();
            NSDictionary *dims = screenDimensions();
            printJsonAndExit(@{
                @"ok": @YES,
                @"accessibility": @(ax),
                @"screenRecording": @(scr),
                @"screenWidth": dims[@"screenWidth"],
                @"screenHeight": dims[@"screenHeight"],
            }, 0);
        }

        if ([cmd isEqualToString:@"request-permissions"]) {
            NSDictionary *opts = @{(__bridge id)kAXTrustedCheckOptionPrompt: @YES};
            BOOL ax = AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)opts);
            BOOL scr = CGPreflightScreenCaptureAccess();
            if (!scr) {
                scr = CGRequestScreenCaptureAccess();
            }
            NSDictionary *dims = screenDimensions();
            printJsonAndExit(@{
                @"ok": @YES,
                @"accessibility": @(ax),
                @"screenRecording": @(scr),
                @"screenWidth": dims[@"screenWidth"],
                @"screenHeight": dims[@"screenHeight"],
            }, 0);
        }

        if ([cmd isEqualToString:@"apps"]) {
            NSMutableArray *list = [NSMutableArray array];
            for (NSRunningApplication *app in NSWorkspace.sharedWorkspace.runningApplications) {
                if (app.activationPolicy != NSApplicationActivationPolicyRegular) continue;
                [list addObject:@{
                    @"pid": @(app.processIdentifier),
                    @"name": app.localizedName ?: @"",
                    @"bundleId": app.bundleIdentifier ?: [NSNull null],
                    @"active": @(app.isActive),
                }];
            }
            printJsonAndExit(@{@"ok": @YES, @"apps": list}, 0);
        }

        if ([cmd isEqualToString:@"windows"]) {
            NSString *filterApp = argValue(args, @"--app");
            NSString *filterPidStr = argValue(args, @"--pid");
            pid_t filterPid = filterPidStr ? (pid_t)filterPidStr.intValue : 0;

            CFArrayRef info = CGWindowListCopyWindowInfo(
                kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
                kCGNullWindowID
            );
            NSMutableArray *list = [NSMutableArray array];
            if (info) {
                NSArray *arr = CFBridgingRelease(info);
                for (NSDictionary *w in arr) {
                    NSInteger layer = [w[(__bridge id)kCGWindowLayer] integerValue];
                    if (layer != 0) continue;
                    pid_t ownerPid = (pid_t)[w[(__bridge id)kCGWindowOwnerPID] intValue];
                    NSString *ownerName = w[(__bridge id)kCGWindowOwnerName] ?: @"";
                    NSString *winTitle = w[(__bridge id)kCGWindowName] ?: @"";
                    NSInteger winId = [w[(__bridge id)kCGWindowNumber] integerValue];
                    if (filterPid > 0 && ownerPid != filterPid) continue;
                    if (filterApp.length > 0 &&
                        [ownerName.lowercaseString rangeOfString:filterApp.lowercaseString].location == NSNotFound) {
                        continue;
                    }
                    CGRect rect = CGRectZero;
                    NSDictionary *boundsDict = w[(__bridge id)kCGWindowBounds];
                    if (boundsDict) {
                        CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)boundsDict, &rect);
                    }
                    if (rect.size.width < 10 || rect.size.height < 10) continue;
                    [list addObject:@{
                        @"windowId": @(winId),
                        @"pid": @(ownerPid),
                        @"appName": ownerName,
                        @"title": winTitle,
                        @"bounds": @{
                            @"x": @((NSInteger)llround(rect.origin.x)),
                            @"y": @((NSInteger)llround(rect.origin.y)),
                            @"width": @((NSInteger)llround(rect.size.width)),
                            @"height": @((NSInteger)llround(rect.size.height)),
                        },
                    }];
                }
            }
            printJsonAndExit(@{@"ok": @YES, @"windows": list}, 0);
        }

        if ([cmd isEqualToString:@"open-url"]) {
            NSString *urlStr = argValue(args, @"--url");
            if (urlStr.length == 0) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Missing --url"}, 1);
            }
            NSURL *targetUrl = [NSURL URLWithString:urlStr];
            NSString *scheme = targetUrl.scheme.lowercaseString;
            if (!targetUrl || (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"])) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Only http and https URLs are allowed"}, 1);
            }
            NSString *appName = argValue(args, @"--app");
            NSURL *appUrl = appName.length > 0
                ? resolveAppUrl(appName)
                : [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.google.Chrome"];

            dispatch_semaphore_t sem = dispatch_semaphore_create(0);
            __block NSError *openErr = nil;
            __block NSRunningApplication *openedApp = nil;
            NSWorkspaceOpenConfiguration *cfg = [NSWorkspaceOpenConfiguration configuration];
            cfg.activates = YES;

            if (appUrl) {
                [NSWorkspace.sharedWorkspace openURLs:@[targetUrl]
                                 withApplicationAtURL:appUrl
                                        configuration:cfg
                                    completionHandler:^(NSRunningApplication * _Nullable app, NSError * _Nullable error) {
                    openedApp = app;
                    openErr = error;
                    dispatch_semaphore_signal(sem);
                }];
            } else {
                [NSWorkspace.sharedWorkspace openURL:targetUrl
                                       configuration:cfg
                                   completionHandler:^(NSRunningApplication * _Nullable app, NSError * _Nullable error) {
                    openedApp = app;
                    openErr = error;
                    dispatch_semaphore_signal(sem);
                }];
            }
            dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 8 * NSEC_PER_SEC));
            if (openErr) {
                printJsonAndExit(@{@"ok": @NO, @"error": openErr.localizedDescription ?: @"Failed to open URL"}, 1);
            }
            printJsonAndExit(@{
                @"ok": @YES,
                @"url": urlStr,
                @"app": openedApp.localizedName ?: (appName ?: @"Browser"),
                @"pid": @(openedApp ? openedApp.processIdentifier : 0),
            }, 0);
        }

        if ([cmd isEqualToString:@"ax-tree"]) {
            if (!AXIsProcessTrusted()) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Accessibility permission required"}, 1);
            }
            NSString *appName = argValue(args, @"--app");
            NSString *pidStr = argValue(args, @"--pid");
            NSInteger maxDepth = [argValue(args, @"--max-depth") integerValue] ?: 4;
            NSInteger maxNodes = [argValue(args, @"--max-nodes") integerValue] ?: 120;
            if (maxDepth > 12) maxDepth = 12;
            if (maxNodes > 300) maxNodes = 300;

            pid_t pid = pidStr ? (pid_t)pidStr.intValue : 0;
            NSRunningApplication *target = findRunningApp(appName, pid);
            if (!target) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Target application not found"}, 1);
            }

            AXUIElementRef appRef = AXUIElementCreateApplication(target.processIdentifier);
            NSMutableArray<NSDictionary *> *nodes = [NSMutableArray array];
            NSMutableArray<NSString *> *texts = [NSMutableArray array];
            CFTypeRef focusedWin = NULL;
            if (AXUIElementCopyAttributeValue(appRef, kAXFocusedWindowAttribute, &focusedWin) == kAXErrorSuccess && focusedWin) {
                walkAxElement((AXUIElementRef)focusedWin, 0, maxDepth, maxNodes, nodes, texts);
                CFRelease(focusedWin);
            } else {
                walkAxElement(appRef, 0, maxDepth, maxNodes, nodes, texts);
            }
            CFRelease(appRef);

            printJsonAndExit(@{
                @"ok": @YES,
                @"app": @{
                    @"pid": @(target.processIdentifier),
                    @"name": target.localizedName ?: @"",
                    @"bundleId": target.bundleIdentifier ?: [NSNull null],
                },
                @"nodes": nodes,
                @"texts": texts,
            }, 0);
        }

        if ([cmd isEqualToString:@"find-elements"] || [cmd isEqualToString:@"click-element"]) {
            if (!AXIsProcessTrusted()) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Accessibility permission required"}, 1);
            }
            BOOL doClick = [cmd isEqualToString:@"click-element"];
            NSString *appName = argValue(args, @"--app");
            NSString *pidStr = argValue(args, @"--pid");
            NSString *query = argValue(args, @"--query");
            NSString *roleFilter = argValue(args, @"--role");
            NSInteger maxDepth = [argValue(args, @"--max-depth") integerValue] ?: 18;
            NSInteger maxNodes = [argValue(args, @"--max-nodes") integerValue] ?: 60;
            NSInteger targetIdx = [argValue(args, @"--index") integerValue];
            NSInteger clicks = [argValue(args, @"--clicks") integerValue] ?: 1;
            NSString *pressFlag = argValue(args, @"--press");
            // A double click (the daemon passes --clicks 2) cannot go through the press: the
            // press knows one action only, so the mouse path is forced (D18).
            BOOL forceMouse = [pressFlag isEqualToString:@"mouse"] || clicks > 1;
            if (maxDepth > 24) maxDepth = 24;
            if (maxNodes > 200) maxNodes = 200;
            if (clicks < 1) clicks = 1;
            if (clicks > 3) clicks = 3;

            if (doClick && query.length == 0 && roleFilter.length == 0) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Missing --query or --role for click-element"}, 1);
            }

            pid_t pid = pidStr ? (pid_t)pidStr.intValue : 0;
            NSRunningApplication *target = findRunningApp(appName, pid);
            if (!target) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Target application not found"}, 1);
            }
            // The press by Accessibility (D18) never activates the application and never moves
            // the pointer: only the simulated click wakes it, forced by --press mouse or
            // reached as the fallback of an element without a usable press action.
            if (doClick && forceMouse && !target.isActive) {
                activateAppClean(target);
                usleep(60000);
            }

            AXUIElementRef appRef = AXUIElementCreateApplication(target.processIdentifier);
            // Ask Chromium/Electron apps to expose their full web accessibility tree immediately
            AXUIElementSetAttributeValue(appRef, CFSTR("AXEnhancedUserInterface"), kCFBooleanTrue);
            CFTypeRef focusedWin = NULL;
            AXUIElementRef rootElem = appRef;
            if (AXUIElementCopyAttributeValue(appRef, kAXFocusedWindowAttribute, &focusedWin) == kAXErrorSuccess && focusedWin) {
                rootElem = (AXUIElementRef)focusedWin;
            }

            // Prefer Chrome/browser AXWebArea first so we skip browser tabs/bookmarks noise
            AXUIElementRef webArea = findFirstWebArea(rootElem);

            NSMutableArray<NSDictionary *> *items = [NSMutableArray array];
            NSMutableArray *axRefs = doClick ? [NSMutableArray array] : nil;
            NSInteger visited = 0;
            if (webArea) {
                searchInteractiveElements(webArea, 0, maxDepth, maxNodes, &visited, 4000, query, roleFilter, items, axRefs);
                CFRelease(webArea);
            }
            // Fallback to full window if nothing found inside webArea (or non-browser app)
            if (items.count == 0) {
                visited = 0;
                searchInteractiveElements(rootElem, 0, maxDepth, maxNodes, &visited, 3500, query, roleFilter, items, axRefs);
            }

            if (focusedWin) CFRelease(focusedWin);
            CFRelease(appRef);

            if (!doClick) {
                printJsonAndExit(@{
                    @"ok": @YES,
                    @"app": target.localizedName ?: @"",
                    @"count": @(items.count),
                    @"elements": items,
                }, 0);
            }

            if (items.count == 0) {
                printJsonAndExit(@{
                    @"ok": @NO,
                    @"error": [NSString stringWithFormat:@"No matching element for '%@'", query ?: roleFilter],
                }, 1);
            }

            // Prefer interactive elements over AXStaticText when both matched
            NSMutableArray<NSNumber *> *orderedIdx = [NSMutableArray array];
            for (NSUInteger i = 0; i < items.count; i++) {
                if ([items[i][@"interactive"] boolValue]) [orderedIdx addObject:@(i)];
            }
            for (NSUInteger i = 0; i < items.count; i++) {
                if (![items[i][@"interactive"] boolValue]) [orderedIdx addObject:@(i)];
            }

            NSInteger chosenPos = (targetIdx >= 0 && targetIdx < (NSInteger)orderedIdx.count) ? targetIdx : 0;
            NSUInteger realIdx = [orderedIdx[(NSUInteger)chosenPos] unsignedIntegerValue];
            NSDictionary *matched = items[realIdx];
            CGPoint pt = CGPointMake([matched[@"cx"] doubleValue], [matched[@"cy"] doubleValue]);

            // D18 and R22: press through Accessibility first, but only when the target is the
            // frontmost application already (a press never activates, so a following type or
            // key of the daemon would go to the frontmost application instead of the target).
            // No activation, no pointer move, and no second action when the screen shows
            // nothing: "nothing changed" is a valid answer, a quiet button would be actioned
            // twice by a fallback on it.
            NSString *pressedBy = @"mouse";
            NSNumber *verified = nil;
            BOOL pressedByAx = NO;
            if (!forceMouse) {
                AXUIElementRef chosen = (__bridge AXUIElementRef)[axRefs objectAtIndexedSubscript:realIdx];
                NSArray<NSString *> *actionNames = ThinnyCopyActionNames(chosen);
                BOOL hasPressAction = [actionNames containsObject:(__bridge NSString *)kAXPressAction];
                pid_t frontPid = NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier;
                BOOL targetIsFrontmost = target.processIdentifier == frontPid;
                if (ThinnyClickUsePress(pressFlag, clicks, targetIsFrontmost, hasPressAction)) {
                    NSUInteger gridCount = (NSUInteger)THINNY_GRID_COLUMNS * (NSUInteger)THINNY_GRID_ROWS;
                    UInt8 *before = (UInt8 *)malloc(gridCount);
                    UInt8 *after = (UInt8 *)malloc(gridCount);
                    BOOL hadBefore = before && ThinnyCaptureGrid(before);
                    BOOL canVerify = hadBefore && after != NULL;
                    AXError pressErr = AXUIElementPerformAction(chosen, kAXPressAction);
                    if (pressErr == kAXErrorCannotComplete) {
                        // The application is busy and the press may still run: ok with an
                        // unknown verification, never a second action on top of it (D18).
                        free(before);
                        free(after);
                        NSDictionary *rect =
                            [matched[@"bounds"] isKindOfClass:[NSDictionary class]] ? matched[@"bounds"] : nil;
                        printJsonAndExit(ThinnyClickResult(target.localizedName, pt, matched,
                                                           items.count, @"accessibility", nil,
                                                           rect, YES), 0);
                    }
                    pressedBy = ThinnyClickPressedBy(actionNames, pressErr != kAXErrorSuccess, pressFlag);
                    if ([pressedBy isEqualToString:@"accessibility"]) {
                        pressedByAx = YES;
                        if (canVerify) {
                            // The pause lets the change reach the screen before the grid of
                            // after; with no capture possible there is no wait at all and
                            // verified stays null.
                            usleep(250000);
                            if (ThinnyCaptureGrid(after)) {
                                verified = ThinnyGridsChanged(before, after, gridCount);
                            }
                        }
                    }
                    free(before);
                    free(after);
                }
            }
            if (!pressedByAx) {
                // The element had no press action, or refused it: the mouse path of today.
                if (!target.isActive) {
                    activateAppClean(target);
                    usleep(60000);
                }
                performClickAtPoint(pt, NO, clicks);
            }

            NSDictionary *rect = [matched[@"bounds"] isKindOfClass:[NSDictionary class]] ? matched[@"bounds"] : nil;
            printJsonAndExit(ThinnyClickResult(target.localizedName, pt, matched, items.count,
                                               pressedBy, verified, rect, NO), 0);
        }

        if ([cmd isEqualToString:@"screenshot"]) {
            if (!CGPreflightScreenCaptureAccess()) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Screen Recording permission required"}, 1);
            }
            NSString *outPath = argValue(args, @"--out");
            if (outPath.length == 0) {
                NSString *dir = [NSHomeDirectory() stringByAppendingPathComponent:@".thinnytt/cua"];
                [[NSFileManager defaultManager] createDirectoryAtPath:dir
                                          withIntermediateDirectories:YES
                                                           attributes:nil
                                                                error:nil];
                outPath = [dir stringByAppendingPathComponent:
                           [NSString stringWithFormat:@"capture-%lld.png", (long long)([[NSDate date] timeIntervalSince1970] * 1000)]];
            }
            NSString *winIdStr = argValue(args, @"--window-id");
            NSMutableArray<NSString *> *scArgs = [NSMutableArray arrayWithObjects:@"-x", @"-t", @"png", nil];
            if (winIdStr.length > 0 && winIdStr.integerValue > 0) {
                [scArgs addObject:@"-l"];
                [scArgs addObject:winIdStr];
            }
            [scArgs addObject:outPath];

            NSTask *task = [[NSTask alloc] init];
            task.executableURL = [NSURL fileURLWithPath:@"/usr/sbin/screencapture"];
            task.arguments = scArgs;
            NSError *launchErr = nil;
            if (![task launchAndReturnError:&launchErr]) {
                printJsonAndExit(@{@"ok": @NO, @"error": launchErr.localizedDescription ?: @"screencapture failed"}, 1);
            }
            [task waitUntilExit];
            if (task.terminationStatus != 0 || ![[NSFileManager defaultManager] fileExistsAtPath:outPath]) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"screencapture returned non-zero status"}, 1);
            }
            NSImageRep *rep = [NSImageRep imageRepWithContentsOfFile:outPath];
            printJsonAndExit(@{
                @"ok": @YES,
                @"path": outPath,
                @"width": @(rep ? rep.pixelsWide : 0),
                @"height": @(rep ? rep.pixelsHigh : 0),
            }, 0);
        }

        if ([cmd isEqualToString:@"open-app"]) {
            NSString *appName = argValue(args, @"--app");
            if (appName.length == 0) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Missing --app"}, 1);
            }
            NSRunningApplication *running = findRunningApp(appName, 0);
            if (running) {
                activateAppClean(running);
                printJsonAndExit(@{
                    @"ok": @YES,
                    @"pid": @(running.processIdentifier),
                    @"name": running.localizedName ?: appName,
                    @"bundleId": running.bundleIdentifier ?: [NSNull null],
                    @"activated": @YES,
                }, 0);
            }

            NSURL *appUrl = resolveAppUrl(appName);
            if (!appUrl) {
                printJsonAndExit(@{@"ok": @NO, @"error": [NSString stringWithFormat:@"Application '%@' not found", appName]}, 1);
            }

            dispatch_semaphore_t sem = dispatch_semaphore_create(0);
            __block NSError *openErr = nil;
            __block NSRunningApplication *openedApp = nil;
            NSWorkspaceOpenConfiguration *cfg = [NSWorkspaceOpenConfiguration configuration];
            cfg.activates = YES;
            [NSWorkspace.sharedWorkspace openApplicationAtURL:appUrl
                                                configuration:cfg
                                            completionHandler:^(NSRunningApplication * _Nullable app, NSError * _Nullable error) {
                openedApp = app;
                openErr = error;
                dispatch_semaphore_signal(sem);
            }];
            dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 8 * NSEC_PER_SEC));
            if (openErr) {
                printJsonAndExit(@{@"ok": @NO, @"error": openErr.localizedDescription ?: @"Failed to open app"}, 1);
            }
            printJsonAndExit(@{
                @"ok": @YES,
                @"pid": @(openedApp ? openedApp.processIdentifier : 0),
                @"name": openedApp.localizedName ?: appName,
                @"bundleId": openedApp.bundleIdentifier ?: [NSNull null],
                @"activated": @YES,
            }, 0);
        }

        // Read only commands: they answer without the Accessibility permission.
        if ([cmd isEqualToString:@"activity"]) {
            CGPoint pt = ThinnyPointerLocation();
            CGEventSourceStateID state = kCGEventSourceStateCombinedSessionState;
            printJsonAndExit(@{
                @"ok": @YES,
                @"pointer": @{@"x": @(pt.x), @"y": @(pt.y)},
                @"sinceKeyDown": @(CGEventSourceSecondsSinceLastEventType(state, kCGEventKeyDown)),
                @"sinceLeftMouseDown": @(CGEventSourceSecondsSinceLastEventType(state, kCGEventLeftMouseDown)),
                @"sinceRightMouseDown": @(CGEventSourceSecondsSinceLastEventType(state, kCGEventRightMouseDown)),
                @"sinceScrollWheel": @(CGEventSourceSecondsSinceLastEventType(state, kCGEventScrollWheel)),
            }, 0);
        }

        if ([cmd isEqualToString:@"screen-signature"]) {
            if (!CGPreflightScreenCaptureAccess()) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Screen Recording permission required"}, 1);
            }
            if (@available(macOS 15.2, *)) {
                dispatch_semaphore_t sem = dispatch_semaphore_create(0);
                __block CGImageRef captured = NULL;
                __block NSError *captureError = nil;
                // Every active display, not the main one alone: a click on a window of a second
                // display must show in the signature too.
                [SCScreenshotManager captureImageInRect:ThinnyScreensBounds()
                                      completionHandler:^(CGImageRef image, NSError *error) {
                    // The image is kept and never released on purpose: the helper is one shot and
                    // exits below, so a wrong release would crash while the leak dies with the
                    // process. Revisit only if the helper ever becomes long-lived.
                    captured = image;
                    captureError = error;
                    dispatch_semaphore_signal(sem);
                }];
                dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC));
                // No image, or an empty one: the check cannot run, it must never look like "nothing changed".
                if (!captured || CGImageGetWidth(captured) == 0 || CGImageGetHeight(captured) == 0) {
                    printJsonAndExit(@{@"ok": @NO, @"error": captureError.localizedDescription ?: @"Screen capture failed"}, 1);
                }
                UInt8 *cells = (UInt8 *)malloc((size_t)THINNY_GRID_COLUMNS * (size_t)THINNY_GRID_ROWS);
                BOOL gridOk = ThinnyGridFromImage(captured, cells);
                if (!gridOk) {
                    free(cells);
                    printJsonAndExit(@{@"ok": @NO, @"error": @"Could not read the captured image"}, 1);
                }
                // The miniature stays in the memory of the process: nothing of the screen reaches disk.
                NSData *data = [NSData dataWithBytes:cells
                                              length:(NSUInteger)THINNY_GRID_COLUMNS * (NSUInteger)THINNY_GRID_ROWS];
                free(cells);
                printJsonAndExit(@{
                    @"ok": @YES,
                    @"columns": @(THINNY_GRID_COLUMNS),
                    @"rows": @(THINNY_GRID_ROWS),
                    @"cells": [data base64EncodedStringWithOptions:0],
                }, 0);
            } else {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Needs macOS 15.2"}, 1);
            }
        }

        // All input injection commands below require Accessibility permission
        if (!AXIsProcessTrusted()) {
            printJsonAndExit(@{@"ok": @NO, @"error": @"Accessibility permission required"}, 1);
        }

        if ([cmd isEqualToString:@"move"]) {
            NSString *xStr = argValue(args, @"--x");
            NSString *yStr = argValue(args, @"--y");
            if (!xStr || !yStr) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Missing --x or --y"}, 1);
            }
            CGPoint pt = CGPointMake(xStr.doubleValue, yStr.doubleValue);
            CGEventRef ev = CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, pt, kCGMouseButtonLeft);
            if (ev) {
                CGEventPost(kCGHIDEventTap, ev);
                CFRelease(ev);
            }
            printJsonAndExit(@{@"ok": @YES, @"x": @(pt.x), @"y": @(pt.y)}, 0);
        }

        if ([cmd isEqualToString:@"click"]) {
            NSString *xStr = argValue(args, @"--x");
            NSString *yStr = argValue(args, @"--y");
            if (!xStr || !yStr) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Missing --x or --y"}, 1);
            }
            NSString *button = (argValue(args, @"--button") ?: @"left").lowercaseString;
            NSInteger clicks = [argValue(args, @"--clicks") integerValue];
            if (clicks < 1) clicks = 1;
            if (clicks > 3) clicks = 3;

            CGPoint pt = CGPointMake(xStr.doubleValue, yStr.doubleValue);
            performClickAtPoint(pt, [button isEqualToString:@"right"], clicks);
            printJsonAndExit(@{@"ok": @YES, @"x": @(pt.x), @"y": @(pt.y), @"button": button, @"clicks": @(clicks)}, 0);
        }

        if ([cmd isEqualToString:@"scroll"]) {
            NSString *xStr = argValue(args, @"--x");
            NSString *yStr = argValue(args, @"--y");
            int32_t dy = (int32_t)[argValue(args, @"--dy") intValue];
            int32_t dx = (int32_t)[argValue(args, @"--dx") intValue];
            if (xStr && yStr) {
                CGPoint pt = CGPointMake(xStr.doubleValue, yStr.doubleValue);
                CGEventRef moveEv = CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, pt, kCGMouseButtonLeft);
                if (moveEv) {
                    CGEventPost(kCGHIDEventTap, moveEv);
                    CFRelease(moveEv);
                }
                usleep(10000);
            }
            CGEventRef scrollEv = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitLine, 2, dy, dx);
            if (scrollEv) {
                CGEventPost(kCGHIDEventTap, scrollEv);
                CFRelease(scrollEv);
            }
            printJsonAndExit(@{@"ok": @YES, @"dx": @(dx), @"dy": @(dy)}, 0);
        }

        if ([cmd isEqualToString:@"type"]) {
            NSString *text = argValue(args, @"--text");
            if (!text) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Missing --text"}, 1);
            }
            BOOL clearFirst = hasFlag(args, @"--clear");
            BOOL pressEnter = hasFlag(args, @"--enter");

            if (clearFirst) {
                performKeyPress(kVK_ANSI_A, kCGEventFlagMaskCommand);
                usleep(12000);
                performKeyPress(kVK_Delete, 0);
                usleep(12000);
            }

            // The pointer is read before the first character, then after each key up: if it moved
            // by more than the tolerance, the owner is using the machine and typing stops.
            CGPoint pointerOrigin = ThinnyPointerLocation();
            CGEventSourceRef src = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
            NSUInteger len = text.length;
            for (NSUInteger i = 0; i < len; i++) {
                UniChar ch = [text characterAtIndex:i];
                CGEventRef downEv = CGEventCreateKeyboardEvent(src, 0, true);
                CGEventRef upEv = CGEventCreateKeyboardEvent(src, 0, false);
                if (downEv) {
                    CGEventSetFlags(downEv, 0);
                    CGEventKeyboardSetUnicodeString(downEv, 1, &ch);
                    CGEventPost(kCGHIDEventTap, downEv);
                    CFRelease(downEv);
                }
                usleep(2500);
                if (upEv) {
                    CGEventSetFlags(upEv, 0);
                    CGEventKeyboardSetUnicodeString(upEv, 1, &ch);
                    CGEventPost(kCGHIDEventTap, upEv);
                    CFRelease(upEv);
                }
                usleep(2500);
                if (ThinnyPointerLeft(pointerOrigin, ThinnyPointerLocation(), TYPE_POINTER_TOLERANCE)) {
                    if (src) CFRelease(src);
                    printJsonAndExit(@{
                        @"ok": @NO,
                        @"error": @"Typing stopped: the pointer moved",
                        @"interrupted": @YES,
                        @"typed": @(i + 1),
                        @"length": @(len),
                    }, 1);
                }
            }
            if (src) CFRelease(src);

            if (pressEnter) {
                usleep(25000);
                performKeyPress(kVK_Return, 0);
            }
            printJsonAndExit(@{@"ok": @YES, @"length": @(len), @"cleared": @(clearFirst), @"entered": @(pressEnter)}, 0);
        }

        if ([cmd isEqualToString:@"key"]) {
            NSString *combo = argValue(args, @"--combo");
            if (combo.length == 0) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"Missing --combo"}, 1);
            }
            NSArray<NSString *> *parts = [combo componentsSeparatedByString:@"+"];
            CGEventFlags flags = 0;
            NSString *mainKey = nil;
            for (NSString *raw in parts) {
                NSString *p = [[raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]] lowercaseString];
                if (p.length == 0) continue;
                if ([p isEqualToString:@"cmd"] || [p isEqualToString:@"command"] || [p isEqualToString:@"meta"] || [p isEqualToString:@"super"]) {
                    flags |= kCGEventFlagMaskCommand;
                } else if ([p isEqualToString:@"ctrl"] || [p isEqualToString:@"control"]) {
                    flags |= kCGEventFlagMaskControl;
                } else if ([p isEqualToString:@"alt"] || [p isEqualToString:@"option"] || [p isEqualToString:@"opt"]) {
                    flags |= kCGEventFlagMaskAlternate;
                } else if ([p isEqualToString:@"shift"]) {
                    flags |= kCGEventFlagMaskShift;
                } else {
                    mainKey = p;
                }
            }
            if (mainKey.length == 0) {
                printJsonAndExit(@{@"ok": @NO, @"error": @"No key found in --combo"}, 1);
            }
            BOOL found = NO;
            CGKeyCode code = keyCodeForName(mainKey, &found);
            if (!found) {
                printJsonAndExit(@{@"ok": @NO, @"error": [NSString stringWithFormat:@"Unknown key '%@'", mainKey]}, 1);
            }
            performKeyPress(code, flags);
            printJsonAndExit(@{@"ok": @YES, @"combo": combo}, 0);
        }

        printJsonAndExit(@{@"ok": @NO, @"error": [NSString stringWithFormat:@"Unknown command '%@'", cmd]}, 1);
    }
    return 0;
}
