#import "ThinnyModels.h"

NSString *ThinnySafeString(id _Nullable value, NSString *fallback) {
    if ([value isKindOfClass:[NSString class]]) {
        return (NSString *)value;
    }
    if ([value isKindOfClass:[NSNumber class]]) {
        return [(NSNumber *)value stringValue];
    }
    return fallback;
}

NSInteger ThinnySafeInteger(id _Nullable value, NSInteger fallback) {
    if ([value isKindOfClass:[NSNumber class]]) {
        return [(NSNumber *)value integerValue];
    }
    if ([value isKindOfClass:[NSString class]]) {
        return [(NSString *)value integerValue];
    }
    return fallback;
}

BOOL ThinnySafeBool(id _Nullable value, BOOL fallback) {
    if ([value isKindOfClass:[NSNumber class]]) {
        return [(NSNumber *)value boolValue];
    }
    if ([value isKindOfClass:[NSString class]]) {
        NSString *lower = [(NSString *)value lowercaseString];
        if ([lower isEqualToString:@"true"] || [lower isEqualToString:@"1"]) {
            return YES;
        }
        if ([lower isEqualToString:@"false"] || [lower isEqualToString:@"0"]) {
            return NO;
        }
    }
    return fallback;
}

#pragma mark - Interface language (FR / EN)

static NSString *gThinnyLang = @"fr";

ThinnyTextKey const ThinnyTextReady = @"ready";
ThinnyTextKey const ThinnyTextIdle = @"idle";
ThinnyTextKey const ThinnyTextListening = @"listening";
ThinnyTextKey const ThinnyTextSpeaking = @"speaking";
ThinnyTextKey const ThinnyTextThinking = @"thinking";
ThinnyTextKey const ThinnyTextApprovalNeeded = @"approvalNeeded";
ThinnyTextKey const ThinnyTextWorking = @"working";
ThinnyTextKey const ThinnyTextError = @"error";
ThinnyTextKey const ThinnyTextDashboard = @"dashboard";
ThinnyTextKey const ThinnyTextClose = @"close";
ThinnyTextKey const ThinnyTextJarvis = @"jarvis";
ThinnyTextKey const ThinnyTextSpeak = @"speak";
ThinnyTextKey const ThinnyTextStop = @"stop";
ThinnyTextKey const ThinnyTextInterrupt = @"interrupt";
ThinnyTextKey const ThinnyTextAskJarvis = @"askJarvis";
ThinnyTextKey const ThinnyTextSend = @"send";
ThinnyTextKey const ThinnyTextRunning = @"running";
ThinnyTextKey const ThinnyTextWaitingApproval = @"waitingApproval";
ThinnyTextKey const ThinnyTextCompleted = @"completed";
ThinnyTextKey const ThinnyTextArchived = @"archived";
ThinnyTextKey const ThinnyTextAgent = @"agent";
ThinnyTextKey const ThinnyTextAllow = @"allow";
ThinnyTextKey const ThinnyTextDeny = @"deny";
ThinnyTextKey const ThinnyTextOpen = @"open";
ThinnyTextKey const ThinnyTextArchive = @"archive";
ThinnyTextKey const ThinnyTextNoSessions = @"noSessions";
ThinnyTextKey const ThinnyTextTalkToJarvis = @"talkToJarvis";
ThinnyTextKey const ThinnyTextOpenWindow = @"openWindow";
ThinnyTextKey const ThinnyTextSwitchFrench = @"switchFrench";
ThinnyTextKey const ThinnyTextSwitchEnglish = @"switchEnglish";
ThinnyTextKey const ThinnyTextSync = @"sync";
ThinnyTextKey const ThinnyTextHideSlime = @"hideSlime";
ThinnyTextKey const ThinnyTextShowSlime = @"showSlime";
ThinnyTextKey const ThinnyTextAlwaysOnMic = @"alwaysOnMic";
ThinnyTextKey const ThinnyTextQuit = @"quit";
ThinnyTextKey const ThinnyTextConnecting = @"connecting";
ThinnyTextKey const ThinnyTextApprovalCount = @"approvalCount";
ThinnyTextKey const ThinnyTextOpenSessions = @"openSessions";
ThinnyTextKey const ThinnyTextListeningWith = @"listeningWith";
ThinnyTextKey const ThinnyTextJarvisError = @"jarvisError";
ThinnyTextKey const ThinnyTextApprovalNeededFor = @"approvalNeededFor";
ThinnyTextKey const ThinnyTextMicDenied = @"micDenied";
ThinnyTextKey const ThinnyTextSpeechDenied = @"speechDenied";
ThinnyTextKey const ThinnyTextMicRequired = @"micRequired";
ThinnyTextKey const ThinnyTextSpeechDisabled = @"speechDisabled";
ThinnyTextKey const ThinnyTextNoAudioInput = @"noAudioInput";
ThinnyTextKey const ThinnyTextAudioCaptureFailed = @"audioCaptureFailed";
ThinnyTextKey const ThinnyTextNoSpeechRecognized = @"noSpeechRecognized";
ThinnyTextKey const ThinnyTextUntitledSession = @"untitledSession";
ThinnyTextKey const ThinnyTextApprovalRequested = @"approvalRequested";
ThinnyTextKey const ThinnyTextConnectingDaemon = @"connectingDaemon";
ThinnyTextKey const ThinnyTextStatusSummary = @"statusSummary";
ThinnyTextKey const ThinnyTextLangLabel = @"langLabel";
ThinnyTextKey const ThinnyTextSwitch = @"switch";
ThinnyTextKey const ThinnyTextPermissionSpeech = @"permissionSpeech";
ThinnyTextKey const ThinnyTextPermissionMic = @"permissionMic";
ThinnyTextKey const ThinnyTextSpeechUnavailable = @"speechUnavailable";
ThinnyTextKey const ThinnyTextStandby = @"standby";
ThinnyTextKey const ThinnyTextWakeWord = @"wakeWord";
ThinnyTextKey const ThinnyTextWakeHint = @"wakeHint";
ThinnyTextKey const ThinnyTextWakePrompt = @"wakePrompt";
ThinnyTextKey const ThinnyTextWakeUnavailable = @"wakeUnavailable";
ThinnyTextKey const ThinnyTextSpeechStopped = @"speechStopped";
ThinnyTextKey const ThinnyTextWakeTestHeard = @"wakeTestHeard";
ThinnyTextKey const ThinnyTextWakeTestMissed = @"wakeTestMissed";
ThinnyTextKey const ThinnyTextWakeTestHeardInstead = @"wakeTestHeardInstead";
ThinnyTextKey const ThinnyTextWakeTestOff = @"wakeTestOff";
ThinnyTextKey const ThinnyTextWakeTestNotArmed = @"wakeTestNotArmed";
ThinnyTextKey const ThinnyTextWakeTestFailed = @"wakeTestFailed";

// Same key in both tables. "%@" is the substitution slot used by ThinnyTF; "{name}" is the
// assistant name given by the settings, put in by ThinnyT.
static NSDictionary<NSString *, NSDictionary<NSString *, NSString *> *> *ThinnyTextTables(void) {
    static NSDictionary *tables = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        tables = @{
            @"fr": @{
                @"ready": @"Pr\u00eat. Appuyez sur Option+Espace ou tapez un ordre pour {name}.",
                @"idle": @"Au repos",
                @"listening": @"\u00c0 l'\u00e9coute",
                @"speaking": @"Parle",
                @"thinking": @"R\u00e9flexion",
                @"approvalNeeded": @"Validation requise",
                @"working": @"Au travail",
                @"error": @"\u00c9chec",
                @"dashboard": @"Tableau de bord",
                @"close": @"Fermer",
                @"jarvis": @"{name}",
                @"speak": @"Parler",
                @"stop": @"Arr\u00eater",
                @"interrupt": @"Interrompre",
                @"askJarvis": @"Demandez \u00e0 {name} ou donnez un ordre\u2026",
                @"send": @"Envoyer",
                @"running": @"En cours",
                @"waitingApproval": @"En attente",
                @"completed": @"Termin\u00e9",
                @"archived": @"Archiv\u00e9",
                @"agent": @"Agent",
                @"allow": @"Autoriser",
                @"deny": @"Refuser",
                @"open": @"Ouvrir",
                @"archive": @"Archiver",
                @"noSessions": @"Aucune session active ou non ferm\u00e9e.",
                @"talkToJarvis": @"Parler \u00e0 {name} (Option+Espace)",
                @"openWindow": @"Ouvrir la fen\u00eatre compl\u00e8te",
                @"switchFrench": @"Passer l'interface en fran\u00e7ais",
                @"switchEnglish": @"Passer l'interface en anglais",
                @"sync": @"Synchroniser les sessions",
                @"hideSlime": @"Masquer le Slime",
                @"showSlime": @"Afficher le Slime",
                @"alwaysOnMic": @"Micro toujours actif",
                @"quit": @"Quitter ThinnyTT",
                @"connecting": @"Connexion\u2026",
                @"approvalCount": @"Validations en attente (%@)",
                @"openSessions": @"Sessions ouvertes (%@)",
                @"listeningWith": @"Écoute",
                @"jarvisError": @"Erreur de {name} : %@",
                @"approvalNeededFor": @"Validation requise : %@ - %@",
                @"micDenied": @"Micro non autorisé",
                @"speechDenied": @"Reconnaissance vocale non autorisée",
                @"micRequired": @"L'accès au micro est requis dans Réglages Système > Confidentialité et sécurité.",
                @"speechDisabled": @"La reconnaissance vocale est désactivée dans Réglages Système.",
                @"noAudioInput": @"Aucun périphérique audio d'entrée détecté.",
                @"audioCaptureFailed": @"Échec de la capture audio : %@",
                @"noSpeechRecognized": @"Aucune parole reconnue.",
                @"untitledSession": @"Session sans titre",
                @"approvalRequested": @"Validation demandée",
                @"connectingDaemon": @"Connexion au daemon…",
                @"statusSummary": @"ThinnyTT : %@ sessions ouvertes",
                @"langLabel": @"Langue",
                @"switch": @"changer",
                @"permissionSpeech": @"Reconnaissance vocale non autoris\u00e9e. Autorisez-la dans R\u00e9glages Syst\u00e8me > Confidentialit\u00e9 et s\u00e9curit\u00e9 > Reconnaissance vocale, puis r\u00e9essayez.",
                @"permissionMic": @"Micro non autoris\u00e9. Autorisez-le dans R\u00e9glages Syst\u00e8me > Confidentialit\u00e9 et s\u00e9curit\u00e9 > Microphone, puis r\u00e9essayez.",
                @"speechUnavailable": @"Reconnaissance vocale indisponible pour %@.",
                @"standby": @"En veille",
                @"wakeWord": @"Mot de r\u00e9veil : hello {name}",
                @"wakeHint": @"Dites \u00ab hello {name} \u00bb",
                @"wakePrompt": @"Oui ?",
                @"wakeUnavailable": @"La veille s'est arr\u00eat\u00e9e : la reconnaissance vocale ne r\u00e9pond plus.",
                @"speechStopped": @"La reconnaissance vocale s'est arr\u00eat\u00e9e.",
                @"wakeTestHeard": @"Test du mot de r\u00e9veil : entendu (\u00ab %@ \u00bb).",
                @"wakeTestMissed": @"Test du mot de r\u00e9veil : \u00ab hello %@ \u00bb n'a pas \u00e9t\u00e9 entendu.",
                @"wakeTestHeardInstead": @"Test du mot de r\u00e9veil : \u00ab hello {name} \u00bb n'a pas r\u00e9veill\u00e9, la veille a reconnu \u00ab %@ \u00bb.",
                @"wakeTestOff": @"Test du mot de r\u00e9veil : active d'abord le micro toujours actif et le mot de r\u00e9veil.",
                @"wakeTestNotArmed": @"Test du mot de r\u00e9veil : la veille n'a pas d\u00e9marr\u00e9 (micro ou reconnaissance vocale refus\u00e9e).",
                @"wakeTestFailed": @"Test du mot de r\u00e9veil : impossible (%@).",
            },
            @"en": @{
                @"ready": @"Ready. Press Option+Space or type an order for {name}.",
                @"idle": @"Idle",
                @"listening": @"Listening",
                @"speaking": @"Speaking",
                @"thinking": @"Thinking",
                @"approvalNeeded": @"Approval needed",
                @"working": @"Working",
                @"error": @"Error",
                @"dashboard": @"Dashboard",
                @"close": @"Close",
                @"jarvis": @"{name}",
                @"speak": @"Speak",
                @"stop": @"Stop",
                @"interrupt": @"Interrupt",
                @"askJarvis": @"Ask {name} or give an order...",
                @"send": @"Send",
                @"running": @"Running",
                @"waitingApproval": @"Waiting approval",
                @"completed": @"Completed",
                @"archived": @"Archived",
                @"agent": @"Agent",
                @"allow": @"Allow",
                @"deny": @"Deny",
                @"open": @"Open",
                @"archive": @"Archive",
                @"noSessions": @"No active or unclosed sessions.",
                @"talkToJarvis": @"Talk to {name} (Option+Space)",
                @"openWindow": @"Open Full Window",
                @"switchFrench": @"Switch interface to French",
                @"switchEnglish": @"Switch interface to English",
                @"sync": @"Sync Sessions",
                @"hideSlime": @"Hide Slime",
                @"showSlime": @"Show Slime",
                @"alwaysOnMic": @"Always-on Microphone",
                @"quit": @"Quit ThinnyTT",
                @"connecting": @"Connecting...",
                @"approvalCount": @"Pending Approvals (%@)",
                @"openSessions": @"Open Sessions (%@)",
                @"listeningWith": @"Listening",
                @"jarvisError": @"{name} error: %@",
                @"approvalNeededFor": @"Approval needed: %@ - %@",
                @"micDenied": @"Microphone permission denied",
                @"speechDenied": @"Speech recognition permission denied",
                @"micRequired": @"Microphone access is required in System Settings > Privacy & Security.",
                @"speechDisabled": @"Speech recognition is disabled in System Settings.",
                @"noAudioInput": @"No active audio input device detected.",
                @"audioCaptureFailed": @"Audio capture failed: %@",
                @"noSpeechRecognized": @"No speech recognized.",
                @"untitledSession": @"Untitled session",
                @"approvalRequested": @"Approval requested",
                @"connectingDaemon": @"Connecting to daemon...",
                @"statusSummary": @"ThinnyTT: %@ open sessions",
                @"langLabel": @"Language",
                @"switch": @"switch",
                @"permissionSpeech": @"Speech recognition is not authorized. Allow it in System Settings > Privacy & Security > Speech Recognition, then try again.",
                @"permissionMic": @"Microphone is not authorized. Allow it in System Settings > Privacy & Security > Microphone, then try again.",
                @"speechUnavailable": @"Speech recognition is unavailable for %@.",
                @"standby": @"Standing by",
                @"wakeWord": @"Wake word: hello {name}",
                @"wakeHint": @"Say \"hello {name}\"",
                @"wakePrompt": @"Yes?",
                @"wakeUnavailable": @"Standby stopped: speech recognition no longer answers.",
                @"speechStopped": @"Speech recognition stopped.",
                @"wakeTestHeard": @"Wake word test: heard (\"%@\").",
                @"wakeTestMissed": @"Wake word test: \"hello %@\" was not heard.",
                @"wakeTestHeardInstead": @"Wake word test: \"hello {name}\" did not wake it, the standby recognised \"%@\".",
                @"wakeTestOff": @"Wake word test: turn on the always-on microphone and the wake word first.",
                @"wakeTestNotArmed": @"Wake word test: standby did not start (microphone or speech recognition refused).",
                @"wakeTestFailed": @"Wake word test: not possible (%@).",
            },
        };
    });
    return tables;
}

static NSString *gThinnyAssistantName = @"Jarvis";

void ThinnySetAssistantName(NSString *name) {
    NSString *clean = [name stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    gThinnyAssistantName = clean.length > 0 ? [clean copy] : @"Jarvis";
}

void ThinnySetInterfaceLanguage(NSString *language) {
    NSString *lang = (language ?: @"fr").lowercaseString;
    if ([lang isEqualToString:@"auto"]) {
        NSString *preferred = [[NSLocale preferredLanguages] firstObject].lowercaseString ?: @"fr";
        lang = [preferred hasPrefix:@"en"] ? @"en" : @"fr";
    }
    gThinnyLang = [lang isEqualToString:@"en"] ? @"en" : @"fr";
}

NSString *ThinnyInterfaceLanguage(void) {
    return gThinnyLang;
}

// The string for a key in the current display language, with the assistant name in place of "{name}".
NSString *ThinnyT(ThinnyTextKey key) {
    NSString *text = ThinnyTextTables()[gThinnyLang][key];
    if (!text) {
        text = ThinnyTextTables()[@"en"][key];
    }
    if (!text) {
        return key;
    }
    return [text stringByReplacingOccurrencesOfString:@"{name}" withString:gThinnyAssistantName];
}

NSString *ThinnyTF(ThinnyTextKey key, id value) {
    return [ThinnyT(key) stringByReplacingOccurrencesOfString:@"%@" withString:[value description] ?: @""];
}

@implementation ThinnySessionItem

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict {
    if (![dict isKindOfClass:[NSDictionary class]]) {
        return nil;
    }
    NSString *sid = ThinnySafeString(dict[@"id"], @"");
    if (sid.length == 0) {
        sid = ThinnySafeString(dict[@"sessionId"], @"");
    }
    if (sid.length == 0) {
        return nil;
    }

    ThinnySessionItem *item = [[ThinnySessionItem alloc] init];
    item.sessionId = sid;
    item.title = ThinnySafeString(dict[@"title"], ThinnyT(ThinnyTextUntitledSession));
    item.projectName = ThinnySafeString(dict[@"projectName"], @"Workspace");
    item.agentType = ThinnySafeString(dict[@"agentType"], @"claude");
    item.status = ThinnySafeString(dict[@"status"], @"idle");
    item.lastSummary = ThinnySafeString(dict[@"lastSummary"], @"");
    item.updatedAt = ThinnySafeString(dict[@"updatedAt"], @"");
    return item;
}

@end

@implementation ThinnyApprovalItem

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict {
    if (![dict isKindOfClass:[NSDictionary class]]) {
        return nil;
    }
    NSString *aid = ThinnySafeString(dict[@"id"], @"");
    if (aid.length == 0) {
        aid = ThinnySafeString(dict[@"approvalId"], @"");
    }
    if (aid.length == 0) {
        return nil;
    }

    ThinnyApprovalItem *item = [[ThinnyApprovalItem alloc] init];
    item.approvalId = aid;
    item.sessionId = ThinnySafeString(dict[@"sessionId"], @"");
    item.agentType = ThinnySafeString(dict[@"agentType"], @"claude");
    item.toolName = ThinnySafeString(dict[@"toolName"], @"tool");
    item.itemDescription = ThinnySafeString(dict[@"description"], ThinnyT(ThinnyTextApprovalRequested));
    return item;
}

@end

@implementation ThinnySlimeState

+ (instancetype)defaultState {
    ThinnySlimeState *state = [[ThinnySlimeState alloc] init];
    state.mood = @"idle";
    state.activeSessionCount = 0;
    state.runningCount = 0;
    state.pendingApprovalCount = 0;
    state.errorCount = 0;
    state.subtitle = ThinnyT(ThinnyTextConnectingDaemon);
    state.activeSessions = @[];
    state.pendingApprovals = @[];
    return state;
}

+ (instancetype)fromDictionary:(NSDictionary *)dict {
    ThinnySlimeState *state = [self defaultState];
    if (![dict isKindOfClass:[NSDictionary class]]) {
        return state;
    }

    state.mood = ThinnySafeString(dict[@"mood"], @"idle");
    state.activeSessionCount = ThinnySafeInteger(dict[@"activeSessionCount"], 0);
    state.runningCount = ThinnySafeInteger(dict[@"runningCount"], 0);
    state.pendingApprovalCount = ThinnySafeInteger(dict[@"pendingApprovalCount"], 0);
    state.errorCount = ThinnySafeInteger(dict[@"errorCount"], 0);
    state.subtitle = ThinnySafeString(dict[@"subtitle"], @"Ready");

    NSMutableArray<ThinnySessionItem *> *sessions = [NSMutableArray array];
    id rawSessions = dict[@"activeSessions"];
    if ([rawSessions isKindOfClass:[NSArray class]]) {
        for (id entry in (NSArray *)rawSessions) {
            ThinnySessionItem *parsed = [ThinnySessionItem fromDictionary:entry];
            if (parsed) {
                [sessions addObject:parsed];
            }
        }
    }
    state.activeSessions = [sessions copy];

    NSMutableArray<ThinnyApprovalItem *> *approvals = [NSMutableArray array];
    id rawApprovals = dict[@"pendingApprovals"];
    if ([rawApprovals isKindOfClass:[NSArray class]]) {
        for (id entry in (NSArray *)rawApprovals) {
            ThinnyApprovalItem *parsed = [ThinnyApprovalItem fromDictionary:entry];
            if (parsed) {
                [approvals addObject:parsed];
            }
        }
    }
    state.pendingApprovals = [approvals copy];

    if (state.activeSessionCount == 0 && state.activeSessions.count > 0) {
        state.activeSessionCount = (NSInteger)state.activeSessions.count;
    }
    if (state.pendingApprovalCount == 0 && state.pendingApprovals.count > 0) {
        state.pendingApprovalCount = (NSInteger)state.pendingApprovals.count;
    }
    return state;
}

@end

@implementation ThinnySettingsState

+ (instancetype)defaultSettings {
    ThinnySettingsState *settings = [[ThinnySettingsState alloc] init];
    settings.language = @"fr";
    settings.voiceMode = @"local";
    settings.ttsEnabled = YES;
    settings.autoSpeakReplies = YES;
    settings.slimeVisible = YES;
    settings.alwaysOnMicrophone = NO;
    settings.wakeWordEnabled = YES;
    settings.assistantName = @"Jarvis";
    return settings;
}

+ (instancetype)fromDictionary:(NSDictionary *)dict {
    ThinnySettingsState *settings = [self defaultSettings];
    if (![dict isKindOfClass:[NSDictionary class]]) {
        return settings;
    }
    settings.language = ThinnySafeString(dict[@"language"], @"fr");
    settings.voiceMode = ThinnySafeString(dict[@"voiceMode"], @"local");
    settings.ttsEnabled = ThinnySafeBool(dict[@"ttsEnabled"], YES);
    settings.autoSpeakReplies = ThinnySafeBool(dict[@"autoSpeakReplies"], YES);
    settings.slimeVisible = ThinnySafeBool(dict[@"slimeVisible"], YES);
    settings.alwaysOnMicrophone = ThinnySafeBool(dict[@"alwaysOnMicrophone"], NO);
    settings.wakeWordEnabled = ThinnySafeBool(dict[@"wakeWordEnabled"], YES);
    settings.assistantName = ThinnySafeString(dict[@"assistantName"], @"Jarvis");
    return settings;
}

@end

@implementation ThinnyJarvisSpeech

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict {
    if (![dict isKindOfClass:[NSDictionary class]]) {
        return nil;
    }
    NSString *text = ThinnySafeString(dict[@"text"], @"");
    if (text.length == 0) {
        text = ThinnySafeString(dict[@"replyText"], @"");
    }
    NSString *speech = ThinnySafeString(dict[@"speechText"], @"");
    if (text.length == 0 && speech.length == 0) {
        return nil;
    }
    if (speech.length == 0) {
        speech = text;
    }
    if (text.length == 0) {
        text = speech;
    }

    ThinnyJarvisSpeech *obj = [[ThinnyJarvisSpeech alloc] init];
    obj.text = text;
    obj.speechText = speech;
    obj.language = ThinnySafeString(dict[@"language"], @"fr");
    NSString *msgId = ThinnySafeString(dict[@"messageId"], @"");
    if (msgId.length == 0 && [dict[@"message"] isKindOfClass:[NSDictionary class]]) {
        msgId = ThinnySafeString(((NSDictionary *)dict[@"message"])[@"id"], @"");
    }
    obj.messageId = msgId.length > 0 ? msgId : nil;
    NSString *speakId = ThinnySafeString(dict[@"speakId"], @"");
    if (speakId.length == 0 && [dict[@"message"] isKindOfClass:[NSDictionary class]]) {
        speakId = ThinnySafeString(((NSDictionary *)dict[@"message"])[@"speakId"], @"");
    }
    obj.speakId = speakId.length > 0 ? speakId : nil;
    return obj;
}

@end
