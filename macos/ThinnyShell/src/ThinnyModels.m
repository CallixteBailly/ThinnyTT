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

// The first section of the path of a link, decoded: the id a link of the app names
// (`thinnytt://project/<id>`). Empty when the path carries none. The path is cut on its raw
// form: `NSURL.path` already decodes it, and an id that holds an encoded slash would be cut there.
NSString *ThinnyFirstPathSection(NSURL *url) {
    NSURLComponents *components = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    NSString *path = components.percentEncodedPath ?: @"";
    if (path.length < 2 || ![path hasPrefix:@"/"]) {
        return @"";
    }
    NSString *rest = [path substringFromIndex:1];
    NSString *first = [rest componentsSeparatedByString:@"/"].firstObject ?: @"";
    return [first stringByRemovingPercentEncoding] ?: @"";
}

// A string that is present and not empty, or nil: for the fields the daemon leaves out when empty.
static NSString * _Nullable ThinnyNullableString(id _Nullable value) {
    if ([value isKindOfClass:[NSString class]] && [(NSString *)value length] > 0) {
        return [(NSString *)value copy];
    }
    return nil;
}

#pragma mark - Interface language (FR / EN)

static NSString *gThinnyLang = @"fr";

ThinnyTextKey const ThinnyTextIdle = @"idle";
ThinnyTextKey const ThinnyTextListening = @"listening";
ThinnyTextKey const ThinnyTextSpeaking = @"speaking";
ThinnyTextKey const ThinnyTextThinking = @"thinking";
ThinnyTextKey const ThinnyTextApprovalNeeded = @"approvalNeeded";
ThinnyTextKey const ThinnyTextWorking = @"working";
ThinnyTextKey const ThinnyTextError = @"error";
ThinnyTextKey const ThinnyTextDashboard = @"dashboard";
ThinnyTextKey const ThinnyTextClose = @"close";
ThinnyTextKey const ThinnyTextAssistant = @"assistant";
ThinnyTextKey const ThinnyTextSpeak = @"speak";
ThinnyTextKey const ThinnyTextStop = @"stop";
ThinnyTextKey const ThinnyTextInterrupt = @"interrupt";
ThinnyTextKey const ThinnyTextAskAssistant = @"askAssistant";
ThinnyTextKey const ThinnyTextSend = @"send";
ThinnyTextKey const ThinnyTextAgent = @"agent";
ThinnyTextKey const ThinnyTextAllow = @"allow";
ThinnyTextKey const ThinnyTextDeny = @"deny";
ThinnyTextKey const ThinnyTextOpen = @"open";
ThinnyTextKey const ThinnyTextTalkToAssistant = @"talkToAssistant";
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
ThinnyTextKey const ThinnyTextListeningWith = @"listeningWith";
ThinnyTextKey const ThinnyTextAssistantError = @"assistantError";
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
ThinnyTextKey const ThinnyTextQuickConversations = @"quickConversations";
ThinnyTextKey const ThinnyTextQuickRoutines = @"quickRoutines";
ThinnyTextKey const ThinnyTextQuickNoRoutines = @"quickNoRoutines";
ThinnyTextKey const ThinnyTextQuickPaused = @"quickPaused";
ThinnyTextKey const ThinnyTextQuickFinished = @"quickFinished";
ThinnyTextKey const ThinnyTextQuickNow = @"quickNow";
ThinnyTextKey const ThinnyTextQuickOverdue = @"quickOverdue";
ThinnyTextKey const ThinnyTextQuickNextToday = @"quickNextToday";
ThinnyTextKey const ThinnyTextQuickNextTomorrow = @"quickNextTomorrow";
ThinnyTextKey const ThinnyTextQuickNextOn = @"quickNextOn";
ThinnyTextKey const ThinnyTextQuickNeverRun = @"quickNeverRun";
ThinnyTextKey const ThinnyTextQuickWordDone = @"quickWordDone";
ThinnyTextKey const ThinnyTextQuickWordFailed = @"quickWordFailed";
ThinnyTextKey const ThinnyTextQuickWordSkipped = @"quickWordSkipped";
ThinnyTextKey const ThinnyTextQuickWordMissed = @"quickWordMissed";
ThinnyTextKey const ThinnyTextQuickWordRunning = @"quickWordRunning";
ThinnyTextKey const ThinnyTextQuickWordApproval = @"quickWordApproval";
ThinnyTextKey const ThinnyTextQuickSince = @"quickSince";
ThinnyTextKey const ThinnyTextQuickMissedDuring = @"quickMissedDuring";
ThinnyTextKey const ThinnyTextQuickMissionPlanning = @"quickMissionPlanning";
ThinnyTextKey const ThinnyTextQuickMissionRunning = @"quickMissionRunning";
ThinnyTextKey const ThinnyTextQuickMissionWaiting = @"quickMissionWaiting";
ThinnyTextKey const ThinnyTextQuickReport = @"quickReport";
ThinnyTextKey const ThinnyTextQuickStatusRunning = @"quickStatusRunning";
ThinnyTextKey const ThinnyTextQuickStatusApprovalsOne = @"quickStatusApprovalsOne";
ThinnyTextKey const ThinnyTextQuickStatusApprovalsMany = @"quickStatusApprovalsMany";
ThinnyTextKey const ThinnyTextQuickStatusFailed = @"quickStatusFailed";
ThinnyTextKey const ThinnyTextQuickStatusMissionsOne = @"quickStatusMissionsOne";
ThinnyTextKey const ThinnyTextQuickStatusMissionsMany = @"quickStatusMissionsMany";
ThinnyTextKey const ThinnyTextQuickStatusIdle = @"quickStatusIdle";
ThinnyTextKey const ThinnyTextQuickStandbyHint = @"quickStandbyHint";
ThinnyTextKey const ThinnyTextQuickThinkingAbout = @"quickThinkingAbout";
ThinnyTextKey const ThinnyTextQuickHeard = @"quickHeard";
ThinnyTextKey const ThinnyTextQuickEveryMinute = @"quickEveryMinute";
ThinnyTextKey const ThinnyTextQuickEveryMinutes = @"quickEveryMinutes";
ThinnyTextKey const ThinnyTextQuickEveryHour = @"quickEveryHour";
ThinnyTextKey const ThinnyTextQuickEveryHours = @"quickEveryHours";
ThinnyTextKey const ThinnyTextQuickEveryDay = @"quickEveryDay";
ThinnyTextKey const ThinnyTextQuickEveryDays = @"quickEveryDays";
ThinnyTextKey const ThinnyTextQuickDailyAt = @"quickDailyAt";
ThinnyTextKey const ThinnyTextQuickWeeklyAt = @"quickWeeklyAt";
ThinnyTextKey const ThinnyTextQuickOnceAt = @"quickOnceAt";
ThinnyTextKey const ThinnyTextQuickAnd = @"quickAnd";
ThinnyTextKey const ThinnyTextQuickJustNow = @"quickJustNow";
ThinnyTextKey const ThinnyTextQuickAgoMinutes = @"quickAgoMinutes";
ThinnyTextKey const ThinnyTextQuickTodayAt = @"quickTodayAt";
ThinnyTextKey const ThinnyTextQuickYesterdayAt = @"quickYesterdayAt";
ThinnyTextKey const ThinnyTextQuickDayUnit = @"quickDayUnit";
ThinnyTextKey const ThinnyTextQuickReasonBudget = @"quickReasonBudget";
ThinnyTextKey const ThinnyTextQuickReasonQuiet = @"quickReasonQuiet";
ThinnyTextKey const ThinnyTextQuickReasonFolder = @"quickReasonFolder";
ThinnyTextKey const ThinnyTextQuickReasonArchived = @"quickReasonArchived";
ThinnyTextKey const ThinnyTextQuickReasonBusy = @"quickReasonBusy";
ThinnyTextKey const ThinnyTextQuickCloseHint = @"quickCloseHint";
ThinnyTextKey const ThinnyTextSlimeHint = @"slimeHint";

// Same key in both tables. "%@" is the substitution slot used by ThinnyTF; "{name}" is the
// assistant name given by the settings, put in by ThinnyT.
static NSDictionary<NSString *, NSDictionary<NSString *, NSString *> *> *ThinnyTextTables(void) {
    static NSDictionary *tables = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        tables = @{
            @"fr": @{
                @"idle": @"Au repos",
                @"listening": @"\u00c0 l'\u00e9coute",
                @"speaking": @"Parle",
                @"thinking": @"R\u00e9flexion",
                @"approvalNeeded": @"Validation requise",
                @"working": @"Au travail",
                @"error": @"\u00c9chec",
                @"dashboard": @"Tableau de bord",
                @"close": @"Fermer",
                @"assistant": @"{name}",
                @"speak": @"Parler",
                @"stop": @"Arr\u00eater",
                @"interrupt": @"Interrompre",
                @"askAssistant": @"Écris un ordre…",
                @"send": @"Envoyer",
                @"agent": @"Agent",
                @"allow": @"Autoriser",
                @"deny": @"Refuser",
                @"open": @"Ouvrir",
                @"talkToAssistant": @"Parler \u00e0 {name} (Option+Espace)",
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
                @"listeningWith": @"Écoute",
                @"assistantError": @"Erreur de {name} : %@",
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
                @"quickConversations": @"Conversations en cours",
                @"quickRoutines": @"Tâches automatiques",
                @"quickNoRoutines": @"Aucune tâche automatique. Demande-la à {name}, par exemple : « chaque matin à 8 h 30, résume mes e-mails ».",
                @"quickPaused": @"En pause",
                @"quickFinished": @"Terminée",
                @"quickNow": @"Maintenant",
                @"quickOverdue": @"En retard (%@)",
                @"quickNextToday": @"Aujourd'hui à %@",
                @"quickNextTomorrow": @"Demain à %@",
                @"quickNextOn": @"%@ à %@",
                @"quickNeverRun": @"Jamais lancée",
                @"quickWordDone": @"Terminée",
                @"quickWordFailed": @"En échec",
                @"quickWordSkipped": @"Passée",
                @"quickWordMissed": @"Manquée",
                @"quickWordRunning": @"En cours",
                @"quickWordApproval": @"Accord attendu",
                @"quickSince": @" depuis %@",
                @"quickMissedDuring": @" pendant la fermeture de ThinnyTT (prévue le %@)",
                @"quickMissionPlanning": @"Mission en préparation",
                @"quickMissionRunning": @"Mission en cours",
                @"quickMissionWaiting": @"Mission : attend ta réponse",
                @"quickReport": @"Rapport",
                @"quickStatusRunning": @"%@ en cours",
                @"quickStatusApprovalsOne": @"%@ accord à donner",
                @"quickStatusApprovalsMany": @"%@ accords à donner",
                @"quickStatusFailed": @"%@ en échec",
                @"quickStatusMissionsOne": @"%@ mission en attente",
                @"quickStatusMissionsMany": @"%@ missions en attente",
                @"quickStatusIdle": @"Rien en cours",
                @"quickStandbyHint": @"Dis « hello {name} »",
                @"quickThinkingAbout": @"Demande en cours : %@",
                @"quickHeard": @"« %@ »",
                @"quickEveryMinute": @"Chaque minute",
                @"quickEveryMinutes": @"Toutes les %@ min",
                @"quickEveryHour": @"Chaque heure",
                @"quickEveryHours": @"Toutes les %@ h",
                @"quickEveryDay": @"Chaque jour",
                @"quickEveryDays": @"Tous les %@ j",
                @"quickDailyAt": @"Chaque jour à %@",
                @"quickWeeklyAt": @"Le %@ à %@",
                @"quickOnceAt": @"Le %@ à %@",
                @"quickAnd": @"et",
                @"quickJustNow": @"à l'instant",
                @"quickAgoMinutes": @"il y a %@ min",
                @"quickTodayAt": @"aujourd'hui %@",
                @"quickYesterdayAt": @"hier %@",
                @"quickDayUnit": @"j",
                @"quickReasonBudget": @"Limite de dépenses du mois atteinte.",
                @"quickReasonQuiet": @"Reportée pendant les heures calmes.",
                @"quickReasonFolder": @"Le dossier de la tâche n'existe plus.",
                @"quickReasonArchived": @"La session de la tâche est archivée.",
                @"quickReasonBusy": @"La session de la tâche travaille encore sur l'ordre précédent.",
                @"quickCloseHint": @"Ferme la vue (Échap)",
                @"slimeHint": @"Ouvre la vue rapide. Un double-clic parle à {name}.",
            },
            @"en": @{
                @"idle": @"Idle",
                @"listening": @"Listening",
                @"speaking": @"Speaking",
                @"thinking": @"Thinking",
                @"approvalNeeded": @"Approval needed",
                @"working": @"Working",
                @"error": @"Error",
                @"dashboard": @"Dashboard",
                @"close": @"Close",
                @"assistant": @"{name}",
                @"speak": @"Speak",
                @"stop": @"Stop",
                @"interrupt": @"Interrupt",
                @"askAssistant": @"Type an order...",
                @"send": @"Send",
                @"agent": @"Agent",
                @"allow": @"Allow",
                @"deny": @"Deny",
                @"open": @"Open",
                @"talkToAssistant": @"Talk to {name} (Option+Space)",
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
                @"listeningWith": @"Listening",
                @"assistantError": @"{name} error: %@",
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
                @"quickConversations": @"Conversations at work",
                @"quickRoutines": @"Automatic tasks",
                @"quickNoRoutines": @"No automatic task. Ask {name} for one, for example: \"every morning at 8:30, summarize my emails\".",
                @"quickPaused": @"Paused",
                @"quickFinished": @"Done",
                @"quickNow": @"Now",
                @"quickOverdue": @"Overdue (%@)",
                @"quickNextToday": @"Today at %@",
                @"quickNextTomorrow": @"Tomorrow at %@",
                @"quickNextOn": @"%@ at %@",
                @"quickNeverRun": @"Never run",
                @"quickWordDone": @"Done",
                @"quickWordFailed": @"Failed",
                @"quickWordSkipped": @"Skipped",
                @"quickWordMissed": @"Missed",
                @"quickWordRunning": @"Running",
                @"quickWordApproval": @"Waiting for your OK",
                @"quickSince": @" for %@",
                @"quickMissedDuring": @" while ThinnyTT was closed (planned for %@)",
                @"quickMissionPlanning": @"Mission being planned",
                @"quickMissionRunning": @"Mission running",
                @"quickMissionWaiting": @"Mission: waiting for your answer",
                @"quickReport": @"Report",
                @"quickStatusRunning": @"%@ running",
                @"quickStatusApprovalsOne": @"%@ approval to give",
                @"quickStatusApprovalsMany": @"%@ approvals to give",
                @"quickStatusFailed": @"%@ failed",
                @"quickStatusMissionsOne": @"%@ mission waiting",
                @"quickStatusMissionsMany": @"%@ missions waiting",
                @"quickStatusIdle": @"Nothing running",
                @"quickStandbyHint": @"Say \"hello {name}\"",
                @"quickThinkingAbout": @"Thinking about: %@",
                @"quickHeard": @"\"%@\"",
                @"quickEveryMinute": @"Every minute",
                @"quickEveryMinutes": @"Every %@ min",
                @"quickEveryHour": @"Every hour",
                @"quickEveryHours": @"Every %@ h",
                @"quickEveryDay": @"Every day",
                @"quickEveryDays": @"Every %@ days",
                @"quickDailyAt": @"Every day at %@",
                @"quickWeeklyAt": @"On %@ at %@",
                @"quickOnceAt": @"On %@ at %@",
                @"quickAnd": @"and",
                @"quickJustNow": @"just now",
                @"quickAgoMinutes": @"%@ min ago",
                @"quickTodayAt": @"today %@",
                @"quickYesterdayAt": @"yesterday %@",
                @"quickDayUnit": @"d",
                @"quickReasonBudget": @"Monthly spending limit reached.",
                @"quickReasonQuiet": @"Deferred during quiet hours.",
                @"quickReasonFolder": @"The folder of the task no longer exists.",
                @"quickReasonArchived": @"The session of the task is archived.",
                @"quickReasonBusy": @"The session of the task is still working on its previous order.",
                @"quickCloseHint": @"Close this view (Esc)",
                @"slimeHint": @"Opens the quick view. A double-click talks to {name}.",
            },
        };
    });
    return tables;
}

static NSString *gThinnyAssistantName = @"Thinny";

void ThinnySetAssistantName(NSString *name) {
    NSString *clean = [name stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    gThinnyAssistantName = clean.length > 0 ? [clean copy] : @"Thinny";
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
    item.progressText = ThinnyNullableString(dict[@"progressText"]);
    item.lastActivityAt = ThinnyNullableString(dict[@"lastActivityAt"]);
    item.statusSince = ThinnyNullableString(dict[@"statusSince"]);
    // Without the word (an older daemon), a session is not said to be launched here.
    item.origin = ThinnySafeString(dict[@"origin"], @"discovered");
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
    item.createdAt = ThinnyNullableString(dict[@"createdAt"]);
    return item;
}

@end

@implementation ThinnyRoutineRunItem

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict {
    if (![dict isKindOfClass:[NSDictionary class]]) {
        return nil;
    }
    ThinnyRoutineRunItem *item = [[ThinnyRoutineRunItem alloc] init];
    item.runId = ThinnySafeString(dict[@"id"], @"");
    item.launchedAt = ThinnySafeString(dict[@"launchedAt"], @"");
    item.outcome = ThinnySafeString(dict[@"outcome"], @"done");
    item.error = ThinnyNullableString(dict[@"error"]);
    item.sessionId = ThinnyNullableString(dict[@"sessionId"]);
    item.hasReport = ThinnySafeBool(dict[@"hasReport"], NO);
    item.recap = ThinnyNullableString(dict[@"recap"]);
    item.summary = ThinnyNullableString(dict[@"summary"]);
    return item;
}

@end

@implementation ThinnyRoutineItem

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict {
    if (![dict isKindOfClass:[NSDictionary class]]) {
        return nil;
    }
    NSString *rid = ThinnySafeString(dict[@"id"], @"");
    if (rid.length == 0) {
        return nil;
    }
    ThinnyRoutineItem *item = [[ThinnyRoutineItem alloc] init];
    item.routineId = rid;
    item.title = ThinnySafeString(dict[@"title"], @"");
    item.enabled = ThinnySafeBool(dict[@"enabled"], YES);
    id timing = dict[@"timing"];
    item.timing = [timing isKindOfClass:[NSDictionary class]] ? timing : @{};
    item.nextRunAt = ThinnyNullableString(dict[@"nextRunAt"]);
    item.lastRun = [ThinnyRoutineRunItem fromDictionary:dict[@"lastRun"]];
    return item;
}

@end

@implementation ThinnyMissionItem

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict {
    if (![dict isKindOfClass:[NSDictionary class]]) {
        return nil;
    }
    NSString *mid = ThinnySafeString(dict[@"id"], @"");
    if (mid.length == 0) {
        return nil;
    }
    ThinnyMissionItem *item = [[ThinnyMissionItem alloc] init];
    item.missionId = mid;
    item.goal = ThinnySafeString(dict[@"goal"], @"");
    item.status = ThinnySafeString(dict[@"status"], @"running");
    item.summary = ThinnySafeString(dict[@"summary"], @"");
    item.updatedAt = ThinnySafeString(dict[@"updatedAt"], @"");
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
    state.routines = @[];
    state.activeMissions = @[];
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

    NSMutableArray<ThinnyRoutineItem *> *routines = [NSMutableArray array];
    id rawRoutines = dict[@"routines"];
    if ([rawRoutines isKindOfClass:[NSArray class]]) {
        for (id entry in (NSArray *)rawRoutines) {
            ThinnyRoutineItem *parsed = [ThinnyRoutineItem fromDictionary:entry];
            if (parsed) {
                [routines addObject:parsed];
            }
        }
    }
    state.routines = [routines copy];

    NSMutableArray<ThinnyMissionItem *> *missions = [NSMutableArray array];
    id rawMissions = dict[@"activeMissions"];
    if ([rawMissions isKindOfClass:[NSArray class]]) {
        for (id entry in (NSArray *)rawMissions) {
            ThinnyMissionItem *parsed = [ThinnyMissionItem fromDictionary:entry];
            if (parsed) {
                [missions addObject:parsed];
            }
        }
    }
    state.activeMissions = [missions copy];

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
    settings.avatar = @"slime";
    settings.alwaysOnMicrophone = NO;
    settings.wakeWordEnabled = YES;
    settings.assistantName = @"Thinny";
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
    settings.avatar = ThinnySafeString(dict[@"avatar"], @"slime");
    settings.alwaysOnMicrophone = ThinnySafeBool(dict[@"alwaysOnMicrophone"], NO);
    settings.wakeWordEnabled = ThinnySafeBool(dict[@"wakeWordEnabled"], YES);
    settings.assistantName = ThinnySafeString(dict[@"assistantName"], @"Thinny");
    return settings;
}

@end

@implementation ThinnyAssistantSpeech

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

    ThinnyAssistantSpeech *obj = [[ThinnyAssistantSpeech alloc] init];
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
