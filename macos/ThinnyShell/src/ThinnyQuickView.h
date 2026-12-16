#import <Foundation/Foundation.h>
#import "ThinnyModels.h"

NS_ASSUME_NONNULL_BEGIN

typedef NSString * ThinnyQuickKind NS_TYPED_ENUM;
/// A conversation with an agent or with the assistant, or a permission one of them waits for.
FOUNDATION_EXPORT ThinnyQuickKind const ThinnyQuickKindConversation;
/// A scheduled task.
FOUNDATION_EXPORT ThinnyQuickKind const ThinnyQuickKindRoutine;

typedef NSString * ThinnyQuickState NS_TYPED_ENUM;
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStateRunning;
/// It waits for a permission of the owner.
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStateWaiting;
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStateFailed;
/// The last run of the task ended well.
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStateDone;
/// The daemon passed over a run, for a reason it names.
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStateSkipped;
/// The run fell while ThinnyTT was closed.
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStateMissed;
/// The assistant is still preparing its mission.
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStatePlanning;
/// The task is paused.
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStatePaused;
/// The task never ran.
FOUNDATION_EXPORT ThinnyQuickState const ThinnyQuickStateNever;

typedef NSString * ThinnyQuickAction NS_TYPED_ENUM;
/// Opens the session in the window.
FOUNDATION_EXPORT ThinnyQuickAction const ThinnyQuickActionOpen;
/// Opens the report of the run in the window.
FOUNDATION_EXPORT ThinnyQuickAction const ThinnyQuickActionReport;

/// One row of the reading column, already in words and in the language of the interface.
@interface ThinnyQuickRow : NSObject

@property (nonatomic, copy) ThinnyQuickKind kind;
@property (nonatomic, copy) ThinnyQuickState state;
@property (nonatomic, copy) NSString *title;
/// Before the state word on the faint line: the rhythm of a task, or the project and the agent.
@property (nonatomic, copy, nullable) NSString *tailLead;
/// The state word, drawn in the colour of its state.
@property (nonatomic, copy) NSString *tailWord;
/// After the state word, usually a time.
@property (nonatomic, copy, nullable) NSString *tailRest;
/// At the right of the title: when a task runs next.
@property (nonatomic, copy, nullable) NSString *meta;
/// The tool a permission is asked for.
@property (nonatomic, copy, nullable) NSString *detailLead;
/// The current step of a conversation, the summary of a mission, or an excerpt of the recap of a run.
@property (nonatomic, copy, nullable) NSString *detail;
@property (nonatomic, copy, nullable) ThinnyQuickAction action;
@property (nonatomic, copy, nullable) NSString *sessionId;
/// Set when the row asks for a permission: it then carries Autoriser and Refuser.
@property (nonatomic, copy, nullable) NSString *approvalId;

@end

/// The lines of the reading column: what waits for the owner, then what runs, then the tasks.
NSArray<ThinnyQuickRow *> *ThinnyQuickRows(ThinnySlimeState *state, NSDate *now);
/// The line under the name of the assistant: what is at work and what waits, or the word of the voice.
NSString *ThinnyQuickStatusLine(ThinnySlimeState *state, NSString * _Nullable voiceState, NSDate *now);
/// The name of an agent as it is written (brand names stay the same in both languages).
NSString *ThinnyQuickAgentName(NSString *agentType);
/// The rhythm of a task in words, from the timing the daemon stores.
NSString *ThinnyQuickCadence(NSDictionary *timing);
/// When a task runs next: "Maintenant", "Aujourd'hui à 07:26", "Demain à 08:00", "En pause"...
NSString *ThinnyQuickNextRun(BOOL enabled, NSString * _Nullable nextRunAt, NSDate *now);
/// A duration in short figures: "45 s", "12 min", "2 h 05", "3 j".
NSString *ThinnyQuickElapsed(NSTimeInterval seconds);
/// When a past moment was: "à l'instant", "il y a 12 min", "aujourd'hui 07:26", "hier 17:02", "12 janv."
NSString *ThinnyQuickAgo(NSString * _Nullable iso, NSDate *now);
/// Why a run failed or was passed over, in the language of the interface when the daemon's words are known.
NSString *ThinnyQuickReason(NSString * _Nullable error);
/// The first lines of a recap, without their bullets.
NSString *ThinnyQuickRecapExcerpt(NSString * _Nullable recap);
/// A line of the assistant or of the voice without its Markdown markers, on one line.
NSString *ThinnyQuickPlain(NSString * _Nullable text);

NS_ASSUME_NONNULL_END
