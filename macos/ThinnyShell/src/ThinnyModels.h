#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface ThinnySessionItem : NSObject

@property (nonatomic, copy) NSString *sessionId;
@property (nonatomic, copy) NSString *title;
@property (nonatomic, copy) NSString *projectName;
@property (nonatomic, copy) NSString *agentType;
@property (nonatomic, copy) NSString *status;
@property (nonatomic, copy) NSString *lastSummary;
@property (nonatomic, copy) NSString *updatedAt;

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict;

@end

@interface ThinnyApprovalItem : NSObject

@property (nonatomic, copy) NSString *approvalId;
@property (nonatomic, copy) NSString *sessionId;
@property (nonatomic, copy) NSString *agentType;
@property (nonatomic, copy) NSString *toolName;
@property (nonatomic, copy) NSString *itemDescription;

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

+ (instancetype)defaultState;
+ (instancetype)fromDictionary:(NSDictionary *)dict;

@end

@interface ThinnySettingsState : NSObject

@property (nonatomic, copy) NSString *language;
@property (nonatomic, copy) NSString *voiceMode;
@property (nonatomic, assign) BOOL ttsEnabled;
@property (nonatomic, assign) BOOL autoSpeakReplies;
@property (nonatomic, assign) BOOL slimeVisible;
// When YES the microphone stays armed between orders (no hotkey needed for each command).
@property (nonatomic, assign) BOOL alwaysOnMicrophone;
// When YES, the always-on microphone waits for "hello <assistantName>" before it takes an order.
@property (nonatomic, assign) BOOL wakeWordEnabled;
// What the interface, the menus and the wake phrase call the assistant.
@property (nonatomic, copy) NSString *assistantName;

+ (instancetype)defaultSettings;
+ (instancetype)fromDictionary:(NSDictionary *)dict;

@end

@interface ThinnyJarvisSpeech : NSObject

@property (nonatomic, copy) NSString *text;
@property (nonatomic, copy) NSString *speechText;
@property (nonatomic, copy) NSString *language;
@property (nonatomic, copy, nullable) NSString *messageId;
// Stable per-reply identifier shared by the HTTP response and the WebSocket jarvis.speak event,
// so the shell speaks each Jarvis reply exactly once whichever channel arrives first.
@property (nonatomic, copy, nullable) NSString *speakId;

+ (nullable instancetype)fromDictionary:(NSDictionary *)dict;

@end

FOUNDATION_EXPORT NSString *ThinnySafeString(id _Nullable value, NSString *fallback);
FOUNDATION_EXPORT NSInteger ThinnySafeInteger(id _Nullable value, NSInteger fallback);
FOUNDATION_EXPORT BOOL ThinnySafeBool(id _Nullable value, BOOL fallback);

#pragma mark - Interface language (FR / EN)

typedef NSString * ThinnyTextKey NS_TYPED_ENUM;

// Shared keys for every user-facing string of the native shell (drawer, menus, errors).
// The active language follows the Jarvis language setting (fr / en / auto).
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextReady;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextIdle;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextListening;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSpeaking;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextThinking;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextApprovalNeeded;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWorking;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextError;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextDashboard;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextClose;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextJarvis;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSpeak;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextStop;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextInterrupt;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAskJarvis;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSend;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextRunning;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextWaitingApproval;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextCompleted;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextArchived;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAgent;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAllow;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextDeny;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextOpen;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextArchive;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextNoSessions;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextTalkToJarvis;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextOpenWindow;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSwitchFrench;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSwitchEnglish;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextSync;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextHideSlime;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextShowSlime;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextAlwaysOnMic;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextQuit;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextConnecting;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextApprovalCount;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextOpenSessions;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextListeningWith;
FOUNDATION_EXPORT ThinnyTextKey const ThinnyTextJarvisError;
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
