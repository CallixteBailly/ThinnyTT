#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface ThinnySessionItem : NSObject

@property (nonatomic, copy) NSString *sessionId;
@property (nonatomic, copy) NSString *title;
@property (nonatomic, copy) NSString *projectName;
@property (nonatomic, copy) NSString *agentType;
@property (nonatomic, copy) NSString *status;
@property (nonatomic, copy) NSString *lastSummary;
/// The step the agent announces, while it works.
@property (nonatomic, copy, nullable) NSString *progressText;
/// ISO 8601. When the session last moved.
@property (nonatomic, copy, nullable) NSString *lastActivityAt;
/// ISO 8601. When the session entered the state it is in: time in that state counts from there.
@property (nonatomic, copy, nullable) NSString *statusSince;
/// managed when the daemon launched the session, discovered when it was found on the disk.
@property (nonatomic, copy) NSString *origin;
@property (nonatomic, copy) NSString *updatedAt;

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict;

@end

@interface ThinnyApprovalItem : NSObject

@property (nonatomic, copy) NSString *approvalId;
@property (nonatomic, copy) NSString *sessionId;
@property (nonatomic, copy) NSString *agentType;
@property (nonatomic, copy) NSString *toolName;
@property (nonatomic, copy) NSString *itemDescription;
/// ISO 8601. When the agent asked.
@property (nonatomic, copy, nullable) NSString *createdAt;

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict;

@end

/// How the last run of a scheduled task ended, as the daemon read it.
@interface ThinnyRoutineRunItem : NSObject

@property (nonatomic, copy) NSString *runId;
/// ISO 8601. When the daemon launched the run.
@property (nonatomic, copy) NSString *launchedAt;
/// running, waiting, done, failed, skipped or missed.
@property (nonatomic, copy) NSString *outcome;
/// Why a run failed or was passed over, in the words of the daemon.
@property (nonatomic, copy, nullable) NSString *error;
@property (nonatomic, copy, nullable) NSString *sessionId;
/// YES when the session of the run carries a report the agent wrote.
@property (nonatomic, assign) BOOL hasReport;
/// The recap of that report, its lines with their bullets, or nil.
@property (nonatomic, copy, nullable) NSString *recap;
/// The summary of the session, kept when the run wrote no recap.
@property (nonatomic, copy, nullable) NSString *summary;

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict;

@end

/// A scheduled task as the quick view reads it.
@interface ThinnyRoutineItem : NSObject

@property (nonatomic, copy) NSString *routineId;
@property (nonatomic, copy) NSString *title;
@property (nonatomic, assign) BOOL enabled;
/// The rhythm as the daemon stores it: kind (once, every, daily, weekly) and its time fields.
@property (nonatomic, copy) NSDictionary *timing;
/// ISO 8601, or nil when the task has no next run.
@property (nonatomic, copy, nullable) NSString *nextRunAt;
@property (nonatomic, strong, nullable) ThinnyRoutineRunItem *lastRun;

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict;

@end

/// A mission of the assistant still at work.
@interface ThinnyMissionItem : NSObject

@property (nonatomic, copy) NSString *missionId;
@property (nonatomic, copy) NSString *goal;
/// planning, running or waiting_human.
@property (nonatomic, copy) NSString *status;
@property (nonatomic, copy) NSString *summary;
@property (nonatomic, copy) NSString *updatedAt;

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict;

@end

@interface ThinnySlimeState : NSObject

@property (nonatomic, copy) NSString *mood;
@property (nonatomic, assign) NSInteger activeSessionCount;
@property (nonatomic, assign) NSInteger runningCount;
@property (nonatomic, assign) NSInteger pendingApprovalCount;
@property (nonatomic, assign) NSInteger errorCount;
@property (nonatomic, copy) NSString *subtitle;
@property (nonatomic, copy) NSArray<ThinnySessionItem *> *activeSessions;
@property (nonatomic, copy) NSArray<ThinnyApprovalItem *> *pendingApprovals;
/// The scheduled tasks, each with how their last run ended. Empty before the daemon sends them.
@property (nonatomic, copy) NSArray<ThinnyRoutineItem *> *routines;
/// The missions of the assistant still at work: planning, running, or waiting for the owner.
@property (nonatomic, copy) NSArray<ThinnyMissionItem *> *activeMissions;

+ (instancetype)defaultState;
+ (instancetype)fromDictionary:(NSDictionary *)dict;

@end

@interface ThinnySettingsState : NSObject

@property (nonatomic, copy) NSString *language;
@property (nonatomic, copy) NSString *voiceMode;
@property (nonatomic, assign) BOOL ttsEnabled;
@property (nonatomic, assign) BOOL autoSpeakReplies;
@property (nonatomic, assign) BOOL slimeVisible;
// The chibi that floats on the desktop: the identifier of one of ThinnyChibiAll(); any other is the Slime.
@property (nonatomic, copy) NSString *avatar;
// When YES the microphone stays armed between orders (no hotkey needed for each command).
@property (nonatomic, assign) BOOL alwaysOnMicrophone;
// When YES, the always-on microphone waits for "hello <assistantName>" before it takes an order.
@property (nonatomic, assign) BOOL wakeWordEnabled;
// What the interface, the menus and the wake phrase call the assistant.
@property (nonatomic, copy) NSString *assistantName;

+ (instancetype)defaultSettings;
+ (instancetype)fromDictionary:(NSDictionary *)dict;

@end

@interface ThinnyAssistantSpeech : NSObject

@property (nonatomic, copy) NSString *text;
@property (nonatomic, copy) NSString *speechText;
@property (nonatomic, copy) NSString *language;
@property (nonatomic, copy, nullable) NSString *messageId;
// Stable per-reply identifier shared by the HTTP response and the WebSocket assistant.speak event,
// so the shell speaks each assistant reply exactly once whichever channel arrives first.
@property (nonatomic, copy, nullable) NSString *speakId;

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict;

@end

FOUNDATION_EXPORT NSString *ThinnySafeString(id _Nullable value, NSString *fallback);
FOUNDATION_EXPORT NSInteger ThinnySafeInteger(id _Nullable value, NSInteger fallback);
FOUNDATION_EXPORT BOOL ThinnySafeBool(id _Nullable value, BOOL fallback);
/** The first section of the path of a link, decoded: the id a link of the app names (`thinnytt://project/<id>`). Empty when the path carries none. */
FOUNDATION_EXPORT NSString *ThinnyFirstPathSection(NSURL *url);

#pragma mark - Interface language (FR / EN)

typedef NSString * ThinnyTextKey NS_TYPED_ENUM;

// Shared keys for every user-facing string of the native shell (drawer, menus, errors).
// The active language follows the language setting of the assistant (fr / en / auto).
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextIdle;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextListening;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSpeaking;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextThinking;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextApprovalNeeded;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWorking;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextError;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextDashboard;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextClose;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAssistant;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSpeak;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextStop;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextInterrupt;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAskAssistant;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSend;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAgent;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAllow;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextDeny;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextOpen;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextTalkToAssistant;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextOpenWindow;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSwitchFrench;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSwitchEnglish;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSync;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextHideSlime;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextShowSlime;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAlwaysOnMic;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuit;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextConnecting;
/// The count of the menu bar: "%@" permissions wait.
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextApprovalCount;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextListeningWith;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAssistantError;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextApprovalNeededFor;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextMicDenied;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSpeechDenied;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextMicRequired;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSpeechDisabled;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextNoAudioInput;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAudioCaptureFailed;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextNoSpeechRecognized;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextUntitledSession;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextApprovalRequested;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextConnectingDaemon;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextStatusSummary;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextLangLabel;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSwitch;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextPermissionSpeech;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextPermissionMic;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSpeechUnavailable;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextStandby;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeWord;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeHint;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakePrompt;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeUnavailable;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSpeechStopped;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeTestHeard;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeTestMissed;
/// The self test heard something else than its phrase: "%@" is what the standby recognised.
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeTestHeardInstead;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeTestOff;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeTestNotArmed;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWakeTestFailed;

// The quick view of the Slime (2026-12-14): its groups, its rows, its times and its composer.
// The new words say "tu" in French, with the straight apostrophe. "%@" is a slot filled in order.
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickConversations;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickRoutines;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickNoRoutines;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickPaused;
/// A task that has no next run left.
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickFinished;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickNow;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickOverdue;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickNextToday;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickNextTomorrow;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickNextOn;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickNeverRun;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickWordDone;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickWordFailed;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickWordSkipped;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickWordMissed;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickWordRunning;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickWordApproval;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickSince;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickMissedDuring;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickMissionPlanning;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickMissionRunning;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickMissionWaiting;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickReport;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickStatusRunning;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickStatusApprovalsOne;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickStatusApprovalsMany;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickStatusFailed;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickStatusMissionsOne;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickStatusMissionsMany;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickStatusIdle;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickStandbyHint;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickThinkingAbout;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickHeard;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickEveryMinute;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickEveryMinutes;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickEveryHour;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickEveryHours;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickEveryDay;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickEveryDays;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickDailyAt;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickWeeklyAt;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickOnceAt;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickAnd;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickJustNow;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickAgoMinutes;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickTodayAt;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickYesterdayAt;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickDayUnit;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickReasonBudget;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickReasonQuiet;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickReasonFolder;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickReasonArchived;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickReasonBusy;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuickCloseHint;
/// What a click on the Slime does, for a reader that does not see it: "opens the quick view, a double-click talks to {name}".
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSlimeHint;

/// Sets the display language ("fr" or "en"). Pass "auto" to follow the macOS preferred language.
void ThinnySetInterfaceLanguage(NSString * _Nullable language);
/// Current display language ("fr" or "en").
NSString *ThinnyInterfaceLanguage(void);
/// Sets the assistant name the interface strings carry in place of "{name}".
void ThinnySetAssistantName(NSString * _Nullable name);
/// Returns the string for a key in the current display language, with the assistant name filled in.
NSString *ThinnyT(ThinnyTextKey key);
/// Returns the string for a key with one substituted value (replaces "%@").
NSString *ThinnyTF(ThinnyTextKey key, id value);

NS_ASSUME_NONNULL_END
