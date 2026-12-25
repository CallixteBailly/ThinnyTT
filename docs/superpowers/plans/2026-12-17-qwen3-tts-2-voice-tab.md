# Qwen3-TTS voice, part 2: Speaking in the shell, the previews and the tab Voix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reply spoken with the engine of part 1: the native shell speaks each reply sentence by sentence through `POST /api/tts/synthesize` when the voice mode is `qwen`, with a prefetch of the next sentence and a fallback to the voice of macOS; the tab Voix of the settings grows the state of the engine, the choice of the voice, the style, the studio that creates a voice from a description and the list of the kept voices; the previews of the tab are heard through the shell, or in the page when there is no shell.

**Architecture:** The shell asks the daemon for one sentence at a time (`DaemonBridge` gains two methods: a synthesis that answers the WAV in memory and a fetch of a daemon audio path). `VoiceController` routes `speakText:language:` to a Qwen pipeline when `voiceMode` is `qwen`: a generation counter makes a late answer fall after `stopSpeaking`, at most one request is in flight, the audio of the next sentence is fetched while the current one plays, and every sound goes through an `AVAudioPlayer` held by the controller. A new native action `playAudio` lets the page ask the shell to play an audio of the daemon, the path checked by a strict regex before any request. The page splits into `VoicePane` (a polling hook on `GET /api/tts`) and a body that renders from a status given from outside, so the tab is tested without a browser.

**Tech Stack:** Objective-C (clang, no new framework), Bun, TypeScript, React 19. The types and constants come from `@thinnytt/shared` (part 1): `TtsStatus`, `TtsProgress`, `TtsModelKey`, `TtsEngineState`, `TtsWorkerState`, `TtsDesignedVoice`, `QWEN_SPEAKERS`, `TTS_MODELS`, `TTS_TOTAL_BYTES`, `TTS_SAMPLE_TEXT`, `TTS_DESIGN_EXAMPLES`, `TTS_REFERENCE_TEXT`, `parseTtsVoice`, `ttsVoiceValue`, `isQwenSpeaker`, `gigabytes`, `splitSpeechSentences`, `DEFAULT_TTS_VOICE`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-17-qwen3-tts-voice-design.md`, the sections "Speaking a reply", "The tab Voix", "Routes", "Errors", "Testing", "Deployment" and "Decisions taken in his place" (1 to 17). Part 1, `2026-12-17-qwen3-tts-1-engine.md`, builds the engine, the routes and the settings; its Global Constraints hold here too.

## Global Constraints

- Never commit or push: the owner commits himself (Mimosa commit gate). A task that ends leaves its change in the working tree.
- No em dash (U+2014) in any file, tests, Python and plans included. A hyphen or a colon instead.
- Another ZCode session edits the same tree and deploys from it: read a file again right before each edit, keep each hunk small, and never leave the tree with a red test or a typecheck that fails at the end of a task (the other session runs everything before its deployments). The files it touches the most: `server.ts`, `db.ts`, `assistant.ts`, `orchestrator.ts`, `packages/shared/src/index.ts`, `App.tsx`, `api.ts`, `i18n.ts`, `console.css`. Put everything that can live apart in a new file.
- Tests: one file with `bun test ./packages/<name>/tests/<file>.test.ts` from the repo root (a path that starts with `./` or `/`; never a bare relative path nor a pattern). Never a bare `bun test`. A test never reads or writes the real `~/.thinnytt`: a temporary folder stands in (a fake engine is injected in every server of the tests).
- The Mimosa hook: a source file is written with the Write or Edit tool, never by the shell; every SQL value is a bound parameter; never write a key literal; no argument of a program in a path that a file is written to without a check.
- The Fact-Forcing Gate denies the first edit or creation of every file once: state the facts it asks for in the text, then retry the identical call.
- `grep` is ugrep on this machine: use `/usr/bin/grep` for a scan (BSD: no `-P`).
- The standard output of the worker carries the protocol alone (the code of Task 2 sends everything else to stderr).
- The versions are pinned: `mlx-audio==0.6.12`, the three models `mlx-community/Qwen3-TTS-12Hz-1.7B-{CustomVoice,VoiceDesign,Base}-8bit`.
- Numbers of the design: a queue of eight requests, at most two models in memory, 30 minutes before the models leave, `hello` 60 s, a load 120 s, a synthesis 120 s, a text of 1 to 1000 characters, a description of 1 to 400, a name of 1 to 40, an instruction of style of at most 200.

The sixteen rules of the interface of `~/.zcode/AGENTS.md`, binding for every line of UI code and every string of this plan:

1. No Lucide icons, no Lucide SVG: another library (Phosphor, Heroicons, Tabler) or a minimal SVG of the project.
2. No gradient titles: headings in one solid colour.
3. No emoji in h1 to h6, section labels, badges or buttons.
4. No glassmorphism: no `backdrop-filter`, no translucent card or panel background. Opaque surfaces.
5. Neutral borders only (grey, the tokens of the console): no coloured, gradient or luminous edge.
6. Every transition or animation lasts 200 ms at most; no slow decorative keyframe.
7. No badge or pill (like "Nouveau", "v2") set above or beside a heading.
8. No buzzwords: plain, factual words only.
9. One regular spacing scale (4, 8, 16, 24, 32, 48, 64 px or the tokens of the project), no arbitrary values.
10. No fade-in bound to the scroll: the content is visible as soon as it renders.
11. Never a raw shadcn or Recharts chart without styling consistent with the page.
12. No Space Grotesk, no serif accent: Inter, system-ui, or the font the project already uses.
13. No grain or noise overlay on a gradient or on any background.
14. No em dash anywhere in code or text: a hyphen or a reformulation.
15. No button revealed on hover: buttons and actions stay visible and readable at rest.
16. No button that lifts on hover: no translateY, scale or growing shadow; the hover changes colour or opacity alone.

- The token of the daemon is never printed in a command, a log, a ledger or a tool output, and never carried in a URL: it rides in the `Authorization` header alone (the bridge of the shell and `getStoredToken` of the page already do this; keep it so).
- Every sound played while the shell runs goes through an `AVAudioPlayer` held by `VoiceController` (`audioPlayer`, `chimePlayer`, `selfTestPlayer`, `previewPlayer`), never through `afplay` or another process, so an armed microphone stays governed by the one machinery of the controller (pause during speech, resume after, barge-in).

## Files

| File | Does | Created or modified |
|---|---|---|
| `packages/ui/src/i18n.ts` | The mode names change (`localVoice`, `cloudVoice`) and `qwenVoice` joins. | modified |
| `packages/ui/src/components/settings/primitives.tsx` | `VOICE_MODE_OPTIONS` gains `qwen`. | modified |
| `packages/ui/src/components/AssistantThread.tsx` | Its own copy of `VOICE_MODE_OPTIONS` gains `qwen`. | modified |
| `packages/ui/src/settingsStrings.ts` | The words of the tab Voix, both languages. | modified |
| `packages/ui/tests/voice-helpers.test.ts` | The mode names, the paths and the playback of the page. | modified |
| `packages/ui/src/api.ts` | Six functions on the routes under `/api/tts`. | modified |
| `packages/ui/src/tts-client.ts` | The paths, the fetch of an audio and the playback of a reply in the page. | created |
| `packages/ui/src/App.tsx` | A reply of a plain browser goes through the engine when `qwen` is chosen. | modified |
| `packages/ui/src/components/settings/useTtsStatus.ts` | The polling hook of the tab. | created |
| `packages/ui/src/components/settings/VoicePane.tsx` | The tab: the state of the engine, the voice, the style, the studio, the kept voices. | modified |
| `packages/ui/src/console.css` | One rule for the bar of the installation. | modified |
| `packages/ui/tests/settings-tts.test.tsx` | The tab in each state. | created |
| `macos/ThinnyShell/src/DaemonBridge.h` and `.m` | `synthesizeQwenSpeech:language:completion:` and `fetchDaemonAudioAtPath:completion:`. | modified |
| `macos/ThinnyShell/src/VoiceController.h` and `.m` | `playPreviewFromPath:`, the Qwen pipeline, the preview player. | modified |
| `macos/ThinnyShell/src/MainWindowController.h` and `.m` | The native action `playAudio`. | modified |
| `macos/ThinnyShell/src/AppDelegate.m` | The delegate method of `playAudio`. | modified |
| `macos/ThinnyShell/tests/voice-recognition-main.m` | Stand-ins for the players and the bridge, the checks of the pipeline and of the preview. | modified |
| `tests/native-voice.test.ts` | The expected lines of the driver. | modified |
| `README.md` | The subsection of part 2 in the section of the voice. | modified |

---

### Task 1: The three modes in the page

**Files:**
- Modify: `packages/ui/src/i18n.ts` (search `localVoice`), `packages/ui/src/components/settings/primitives.tsx` (search `VOICE_MODE_OPTIONS`), `packages/ui/src/components/AssistantThread.tsx` (search `VOICE_MODE_OPTIONS`, a private copy near the top)
- Modify: `packages/ui/tests/voice-helpers.test.ts`

**Interfaces:**
- Consumes: `VoiceMode = "local" | "qwen" | "cloud"` and the three settings of part 1 (already in `@thinnytt/shared`).
- Produces:

```ts
// primitives.tsx and AssistantThread.tsx, the same three entries in the same order
export const VOICE_MODE_OPTIONS: ReadonlyArray<{ mode: VoiceMode; labelKey: TKey }> = [
  { mode: "local", labelKey: "localVoice" },
  { mode: "qwen", labelKey: "qwenVoice" },
  { mode: "cloud", labelKey: "cloudVoice" },
];
// i18n.ts, dict.fr and dict.en
qwenVoice: "Qwen3-TTS"   // both languages
```

- [ ] **Step 1: Write the failing test**

In `packages/ui/tests/voice-helpers.test.ts`, after the existing describes, read the file again right before the edit:

```ts
describe("the three modes of the voice", () => {
  test("the names change, and Qwen3-TTS joins them", () => {
    expect(dict.fr.localVoice).toBe("Voix du Mac");
    expect(dict.fr.qwenVoice).toBe("Qwen3-TTS");
    expect(dict.fr.cloudVoice).toBe("En ligne");
    expect(dict.en.localVoice).toBe("Mac voice");
    expect(dict.en.qwenVoice).toBe("Qwen3-TTS");
    expect(dict.en.cloudVoice).toBe("Cloud");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/ui/tests/voice-helpers.test.ts`
Expected: FAIL (`qwenVoice` undefined; the old names "Local" and "Cloud").

- [ ] **Step 3: Change the names and add the mode**

1. `packages/ui/src/i18n.ts`: in `dict.fr`, `localVoice: "Voix du Mac"`, `cloudVoice: "En ligne"`, and next to them `qwenVoice: "Qwen3-TTS"`; in `dict.en`, `localVoice: "Mac voice"`, `cloudVoice: "Cloud"`, `qwenVoice: "Qwen3-TTS"`.
2. `packages/ui/src/components/settings/primitives.tsx`: insert `{ mode: "qwen", labelKey: "qwenVoice" }` between `local` and `cloud` in `VOICE_MODE_OPTIONS`.
3. `packages/ui/src/components/AssistantThread.tsx`: the same insertion in its private `VOICE_MODE_OPTIONS` (the header of the thread shows the same three choices; without it, a page set on `qwen` would show no selection there).
4. `packages/ui/src/settingsStrings.ts`: rewrite `voiceModeDesc` in both languages so it names the three modes. French: `"Voix du Mac garde la voix sur ce Mac : reconnaissance et synthèse du système. Qwen3-TTS fait parler une voix locale du démon, installée depuis l'onglet. En ligne envoie l'audio de tes ordres et le texte des réponses au démon, qui les fait transcrire et synthétiser en ligne."` English: `"Mac voice keeps the voice on this Mac: system recognition and synthesis. Qwen3-TTS has a local voice of the daemon speak, installed from the tab. Cloud sends the audio of your orders and the text of the replies to the daemon, which has them transcribed and synthesized online."`

- [ ] **Step 4: Run the tests**

Run: `bun test ./packages/ui/tests/voice-helpers.test.ts ./packages/ui/tests/settings-panel.test.tsx`
Expected: all pass (the tab row tests do not count the buttons of a segment, so the third choice breaks nothing).
Run: `bun run typecheck`
Expected: clean on the three packages.

---

### Task 2: The bridge of the daemon and the preview in the shell

**Files:**
- Modify: `macos/ThinnyShell/tests/voice-recognition-main.m`, `tests/native-voice.test.ts`
- Modify: `macos/ThinnyShell/src/DaemonBridge.h`, `macos/ThinnyShell/src/DaemonBridge.m`, `macos/ThinnyShell/src/VoiceController.h`, `macos/ThinnyShell/src/VoiceController.m`, `macos/ThinnyShell/src/MainWindowController.h`, `macos/ThinnyShell/src/MainWindowController.m`, `macos/ThinnyShell/src/AppDelegate.m`

**Interfaces:**
- Consumes: `authorizedRequestForPath:method:body:` and `httpSession` of `DaemonBridge` (the token rides in the `Authorization` header, never in the URL), `ThinnySafeString` of `ThinnyModels.h`.
- Produces:

```objc
// DaemonBridge.h
// Asks the daemon to speak one sentence with the current voice of Qwen3-TTS. The audio comes
// back in memory (the daemon deletes its file once read). On a refusal, the code the daemon
// answered (engine_missing, model_missing, timeout, engine_busy, worker_failed) rides in the
// error under the key TtsCode.
- (void)synthesizeQwenSpeech:(NSString *)text
                    language:(nullable NSString *)language
                  completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion;

// Fetches the audio of a path of the daemon (a draft of the studio, the kept sample of a
// created voice). The caller validated the path; nothing else may be fetched through it.
- (void)fetchDaemonAudioAtPath:(NSString *)path
                    completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion;

// VoiceController.h
// Plays the audio the daemon serves at `path` (a draft, the sample of a kept voice), fetched by
// the bridge with the token in a header. The path is checked here, before any request.
- (void)playPreviewFromPath:(NSString *)path;

// MainWindowController.h, in MainWindowControllerDelegate
- (void)mainWindow:(MainWindowController *)controller didRequestPlayAudioAtPath:(NSString *)path;
```

- [ ] **Step 1: Write the failing test**

In `macos/ThinnyShell/tests/voice-recognition-main.m` (read it again right before the edit), add under the existing stand-ins:

```objc
#pragma mark - Stand-ins for the players and the bridge of the daemon

// Stands in for AVAudioPlayer: counts the plays and the stops, never makes a sound. The swizzle
// of +alloc hands it out, like the recognisers above.
@interface FakePlayer : NSObject
@property (nonatomic, strong) NSData *data;
@property (nonatomic, assign) NSUInteger plays;
@property (nonatomic, assign) NSUInteger stops;
@property (nonatomic, assign) float volume;
@property (nonatomic, weak) id<AVAudioPlayerDelegate> delegate;
- (nullable instancetype)initWithData:(NSData *)data error:(NSError * _Nullable * _Nullable)outError;
- (BOOL)play;
- (void)stop;
@end

static NSMutableArray<FakePlayer *> *players;

@implementation FakePlayer
- (instancetype)initWithData:(NSData *)data error:(NSError * _Nullable * _Nullable)outError {
    self = [super init];
    if (self) {
        _data = data;
        [players addObject:self];
    }
    return self;
}
- (BOOL)play {
    self.plays += 1;
    return YES;
}
- (void)stop {
    self.stops += 1;
}
@end

static id NewPlayer(id cls, SEL selector) NS_RETURNS_RETAINED {
    (void)cls;
    (void)selector;
    return [[FakePlayer alloc] init];
}

typedef void (^QwenCompletion)(NSData * _Nullable audio, NSError * _Nullable error);

// A few bytes of WAV: enough for a stand-in player.
static NSData *TinyWav(void) {
    NSMutableData *wav = [NSMutableData dataWithLength:64];
    memcpy(wav.mutableBytes, "RIFF", 4);
    return wav;
}

// Stands in for DaemonBridge: records the requests and answers from a script. The class
// DaemonBridge is not linked in the driver: the messages are dynamic, the cast below is enough.
// Each answer carries { audio: NSData } or { code: NSString } (the refusal of the daemon), in
// order. With holdAnswers, the completions wait for flushHeld: the test decides when they land.
@interface FakeBridge : NSObject
@property (nonatomic, strong) NSMutableArray<NSString *> *qwenRequests;   // "text|language"
@property (nonatomic, strong) NSMutableArray<NSDictionary *> *script;
@property (nonatomic, assign) BOOL holdAnswers;
@property (nonatomic, strong) NSMutableArray<QwenCompletion> *held;
@property (nonatomic, strong) NSMutableArray<NSString *> *fetchRequests;  // the paths asked
@property (nonatomic, strong, nullable) NSData *fetchAudio;
- (void)synthesizeQwenSpeech:(NSString *)text language:(NSString *)language completion:(QwenCompletion)completion;
- (void)fetchDaemonAudioAtPath:(NSString *)path completion:(void (^)(NSData * _Nullable, NSError * _Nullable))completion;
- (void)flushHeld;
@end

@implementation FakeBridge
- (instancetype)init {
    self = [super init];
    if (self) {
        _qwenRequests = [NSMutableArray array];
        _script = [NSMutableArray array];
        _held = [NSMutableArray array];
        _fetchRequests = [NSMutableArray array];
    }
    return self;
}

- (void)answerNext:(QwenCompletion)completion {
    NSDictionary *answer = self.script.count > 0 ? self.script.firstObject : @{ @"audio": TinyWav() };
    if (self.script.count > 0) {
        [self.script removeObjectAtIndex:0];
    }
    dispatch_async(dispatch_get_main_queue(), ^{
        NSData *audio = answer[@"audio"];
        if (audio) {
            completion(audio, nil);
            return;
        }
        NSString *code = answer[@"code"] ?: @"";
        completion(nil, [NSError errorWithDomain:@"ThinnyVoiceError" code:503
                                        userInfo:@{ @"TtsCode": code, NSLocalizedDescriptionKey: code }]);
    });
}

- (void)synthesizeQwenSpeech:(NSString *)text language:(NSString *)language completion:(QwenCompletion)completion {
    [self.qwenRequests addObject:[NSString stringWithFormat:@"%@|%@", text, language]];
    if (self.holdAnswers) {
        [self.held addObject:completion];
        return;
    }
    [self answerNext:completion];
}

- (void)fetchDaemonAudioAtPath:(NSString *)path completion:(void (^)(NSData * _Nullable, NSError * _Nullable))completion {
    [self.fetchRequests addObject:path];
    NSData *audio = self.fetchAudio;
    dispatch_async(dispatch_get_main_queue(), ^{
        completion(audio, audio ? nil : [NSError errorWithDomain:@"ThinnyVoiceError" code:404 userInfo:@{ NSLocalizedDescriptionKey: @"no audio" }]);
    });
}

- (void)flushHeld {
    NSArray<QwenCompletion> *waiting = [self.held copy];
    [self.held removeAllObjects];
    for (QwenCompletion completion in waiting) {
        [self answerNext:completion];
    }
}
@end
```

In `main`, next to the two existing `StandIn` calls at the top, add `players = [NSMutableArray array];` and `StandIn([AVAudioPlayer class], (IMP)NewPlayer);`. Just before `return 0;`, add the two preview checks:

```objc
        // A preview of the tab Voix: the audio of a draft or the sample of a kept voice, fetched
        // by the bridge. The path is checked before any request: only the two shapes of the
        // routes pass, nothing else leaves the shell.
        VoiceController *preview = [[VoiceController alloc] init];
        FakeSynthesizer *previewSynthesizer = [[FakeSynthesizer alloc] init];
        [preview setValue:previewSynthesizer forKey:@"synthesizer"];
        FakeBridge *previewBridge = [[FakeBridge alloc] init];
        preview.daemonBridge = (DaemonBridge *)previewBridge;
        [preview playPreviewFromPath:@"/api/settings"];
        [preview playPreviewFromPath:@"/api/tts/drafts/0-fr.wav"];
        [preview playPreviewFromPath:@"/api/tts/drafts/42-xx.wav"];
        [preview playPreviewFromPath:@"/api/tts/voices/../../etc/sample.wav"];
        [preview playPreviewFromPath:@"/api/tts/voices/no/slash.wav"];
        Spin(0.05);
        Report(@"preview path refused", previewBridge.fetchRequests.count == 0
            ? nil
            : [NSString stringWithFormat:@"%lu path(s) reached the bridge that must not", (unsigned long)previewBridge.fetchRequests.count]);

        // A valid path: the audio comes back and plays on the preview player, which a reply or
        // an interruption stops with everything else. The controller speaks (ttsEnabled).
        preview.ttsEnabled = YES;
        previewBridge.fetchAudio = TinyWav();
        [preview playPreviewFromPath:@"/api/tts/drafts/42-fr.wav"];
        Spin(0.05);
        NSString *previewPlayProblem = nil;
        FakePlayer *previewPlayer = (FakePlayer *)[preview valueForKey:@"previewPlayer"];
        if (![previewPlayer isKindOfClass:[FakePlayer class]] || previewPlayer.plays != 1) {
            previewPlayProblem = @"the audio of the draft did not play on the preview player";
        } else if (previewBridge.fetchRequests.count != 1
                   || ![previewBridge.fetchRequests[0] isEqualToString:@"/api/tts/drafts/42-fr.wav"]) {
            previewPlayProblem = @"the valid path was not fetched as it was given";
        } else {
            [preview speakText:@"Une phrase." language:nil];
            Spin(0.05);
            if (previewPlayer.stops != 1) {
                previewPlayProblem = @"the preview went on while a reply started";
            }
        }
        Report(@"preview sample plays", previewPlayProblem);

        // A preview never covers a reply being spoken, nor an order being taken: the rule of
        // speakText (the microphone armed without continuous listening: the order wins).
        VoiceController *busy = [[VoiceController alloc] init];
        [busy setValue:[[FakeSynthesizer alloc] init] forKey:@"synthesizer"];
        busy.ttsEnabled = YES;
        busy.continuousListening = NO;
        FakeBridge *busyBridge = [[FakeBridge alloc] init];
        busyBridge.fetchAudio = TinyWav();
        busy.daemonBridge = (DaemonBridge *)busyBridge;
        [busy setValue:@"listening" forKey:@"state"];
        [busy playPreviewFromPath:@"/api/tts/drafts/42-fr.wav"];
        [busy setValue:@"speaking" forKey:@"state"];
        [busy playPreviewFromPath:@"/api/tts/voices/ab12/sample.wav"];
        Spin(0.05);
        Report(@"preview yields to speech", busyBridge.fetchRequests.count == 0
            ? nil
            : [NSString stringWithFormat:@"%lu path(s) reached the bridge under an order or a reply", (unsigned long)busyBridge.fetchRequests.count]);
```

The checks call methods the controller keeps to itself (`audioPlayerDidFinishPlaying:successfully:`, and in Task 3 the methods of the pipeline): declare them in the category `VoiceController (Checking)` of the driver, as the methods there already are.

In `tests/native-voice.test.ts`, extend the expected array with, after `"called by name\tok"`:

```ts
      "preview path refused\tok",
      "preview sample plays\tok",
      "preview yields to speech\tok",
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/native-voice.test.ts`
Expected: FAIL (clang refuses `playPreviewFromPath:` and `fetchDaemonAudioAtPath:`: no visible interface, since `DaemonBridge.h` and `VoiceController.h` do not declare them yet).

- [ ] **Step 3: The two methods of the bridge**

In `macos/ThinnyShell/src/DaemonBridge.h`, after `synthesizeCloudSpeech:language:completion:`, declare the two methods of the Interfaces block above. In `macos/ThinnyShell/src/DaemonBridge.m`, after the implementation of `synthesizeCloudSpeech`, write:

```objc
- (void)synthesizeQwenSpeech:(NSString *)text
                    language:(nullable NSString *)language
                  completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion {
    NSMutableDictionary *body = [NSMutableDictionary dictionaryWithDictionary:@{
        @"text": text ?: @""
    }];
    if (language.length > 0) {
        body[@"language"] = language;
    }
    NSURLRequest *req = [self authorizedRequestForPath:@"/api/tts/synthesize" method:@"POST" body:body];
    NSURLSessionDataTask *task = [self.httpSession dataTaskWithRequest:req
                                                     completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        NSData *audio = nil;
        NSError *outErr = error;
        if (!outErr && [response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSHTTPURLResponse *httpResp = (NSHTTPURLResponse *)response;
            if (httpResp.statusCode >= 200 && httpResp.statusCode < 300 && data.length > 0) {
                audio = data;
            } else {
                NSString *code = @"";
                id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                if ([obj isKindOfClass:[NSDictionary class]]) {
                    code = ThinnySafeString(obj[@"code"], @"");
                }
                outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                             code:httpResp.statusCode
                                         userInfo:@{ NSLocalizedDescriptionKey: @"Qwen3-TTS synthesis refused",
                                                     @"TtsCode": code }];
            }
        }
        if (!audio && !outErr) {
            outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                         code:-3
                                     userInfo:@{ NSLocalizedDescriptionKey: @"No audio payload returned" }];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            completion(audio, outErr);
        });
    }];
    [task resume];
}

- (void)fetchDaemonAudioAtPath:(NSString *)path
                    completion:(void (^)(NSData * _Nullable audioData, NSError * _Nullable error))completion {
    NSURLRequest *req = [self authorizedRequestForPath:path method:@"GET" body:nil];
    NSURLSessionDataTask *task = [self.httpSession dataTaskWithRequest:req
                                                     completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        NSData *audio = nil;
        NSError *outErr = error;
        if (!outErr && [response isKindOfClass:[NSHTTPURLResponse class]]) {
            NSHTTPURLResponse *httpResp = (NSHTTPURLResponse *)response;
            if (httpResp.statusCode >= 200 && httpResp.statusCode < 300 && data.length > 0) {
                audio = data;
            } else {
                outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                             code:httpResp.statusCode
                                         userInfo:@{ NSLocalizedDescriptionKey: @"Audio unavailable" }];
            }
        }
        if (!audio && !outErr) {
            outErr = [NSError errorWithDomain:@"ThinnyVoiceError"
                                         code:-3
                                     userInfo:@{ NSLocalizedDescriptionKey: @"No audio payload returned" }];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            completion(audio, outErr);
        });
    }];
    [task resume];
}
```

- [ ] **Step 4: The preview in the controller**

1. `macos/ThinnyShell/src/VoiceController.h`: declare `- (void)playPreviewFromPath:(NSString *)path;` after `stopSpeaking`, with the comment of the Interfaces block.
2. `macos/ThinnyShell/src/VoiceController.m`, in the class extension: add `@property (nonatomic, strong, nullable) AVAudioPlayer *previewPlayer;` next to `chimePlayer`, with the comment `// A preview of the tab Voix (a draft, the sample of a kept voice). It follows the rule of speakText towards the microphone and holds the state "speaking" while it sounds, so a re-arm of the microphone already scheduled is held back.`
3. In `stopSpeaking`, before the `audioPlayer` handling, add `[self endPreview];` (the method of step 4: a stop tells no delegate, so the microphone paused for the preview comes back there and nowhere else).

4. At the end of the file, before the delegate marks, add:

```objc
#pragma mark - Preview (the tab Voix)

// The paths a preview may ask: the audio of an attempt not kept yet, or the kept sample of a
// created voice. Anything else is refused before any request: no path is built from the page
// beyond these two shapes.
static NSRegularExpression *ThinnyPreviewPathRegex(void) {
    static NSRegularExpression *regex = nil;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        regex = [NSRegularExpression regularExpressionWithPattern:
                 @"^/api/tts/(drafts/[1-9][0-9]{0,9}-(fr|en)\\.wav|voices/[A-Za-z0-9-]{1,64}/sample\\.wav)$"
                 options:0 error:nil];
    });
    return regex;
}

- (void)playPreviewFromPath:(NSString *)path {
    NSString *trimmed = [path stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSUInteger matches = [ThinnyPreviewPathRegex() numberOfMatchesInString:trimmed options:0 range:NSMakeRange(0, trimmed.length)];
    if (matches != 1) {
        ThinnyVoiceLog(@"preview: path refused (%@)", trimmed.length > 80 ? [trimmed substringToIndex:80] : trimmed);
        return;
    }
    // A reply being spoken wins: two sounds never mix, and a sample never cuts a reply.
    if ([self.state isEqualToString:@"speaking"]) {
        ThinnyVoiceLog(@"preview: refused, a reply is being spoken");
        return;
    }
    // The rule of speakText: the assistant must never hear a sample. With the microphone armed, a
    // preview is refused when listening is not continuous (the order being taken wins), and
    // pauses it otherwise; the pause is torn down, the state "speaking" holds the re-arms back.
    if ([self.state isEqualToString:@"listening"] || [self.state isEqualToString:@"standby"]) {
        if (!self.continuousListening) {
            ThinnyVoiceLog(@"preview: refused, the microphone is armed");
            return;
        }
        [self pauseListeningForSpeech];
    }
    [self endPreview];
    __weak typeof(self) weakSelf = self;
    [self.daemonBridge fetchDaemonAudioAtPath:trimmed completion:^(NSData * _Nullable audioData, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        if (audioData.length == 0) {
            ThinnyVoiceLog(@"preview: the daemon gave no audio (%@)", error.localizedDescription ?: @"empty");
            [strongSelf endPreview];
            return;
        }
        [strongSelf playPreviewAudio:audioData];
    }];
}

- (void)playPreviewAudio:(NSData *)audio {
    NSError *error = nil;
    AVAudioPlayer *player = [[AVAudioPlayer alloc] initWithData:audio error:&error];
    if (!player || error) {
        [self endPreview];
        return;
    }
    player.delegate = self;
    player.volume = 1.0f;
    self.previewPlayer = player;
    // The state "speaking" from the first note to the last: a re-arm of the microphone already
    // scheduled (resumeListeningIfContinuous waits a guard) sees it and stands down.
    [self updateState:@"speaking"];
    [player play];
}

// The preview is over, refused or cut: the player goes, the state comes back, and the
// microphone re-arms when it stays armed. A stop tells no delegate: everything ends here.
- (void)endPreview {
    if (self.previewPlayer) {
        [self.previewPlayer stop];
        self.previewPlayer.delegate = nil;
        self.previewPlayer = nil;
    }
    if ([self.state isEqualToString:@"speaking"]) {
        [self updateState:@"idle"];
    }
    [self resumeListeningIfContinuous];
}
```

(`playPreviewAudio:` and `endPreview` are private: declare them in the class extension or above their use. A failed fetch or a player that cannot decode ends the preview: the microphone paused at the click never stays down.)

5. In `audioPlayerDidFinishPlaying:`, add a branch for the preview player (the player of a reply keeps its own handling, which Task 3 extends):

```objc
    } else if (player == self.previewPlayer) {
        [self endPreview];
```

- [ ] **Step 5: The native action `playAudio`**

1. `macos/ThinnyShell/src/MainWindowController.h`: add to `MainWindowControllerDelegate` the method `didRequestPlayAudioAtPath:` of the Interfaces block.
2. `macos/ThinnyShell/src/MainWindowController.m`, in `userContentController:didReceiveScriptMessage:`, after the `speak` branch:

```objc
    } else if ([action isEqualToString:@"playAudio"]) {
        NSString *path = ThinnySafeString(body[@"path"], @"");
        if (path.length > 0 && [self.delegate respondsToSelector:@selector(mainWindow:didRequestPlayAudioAtPath:)]) {
            [self.delegate mainWindow:self didRequestPlayAudioAtPath:path];
        }
```

3. `macos/ThinnyShell/src/AppDelegate.m`, in the `MainWindowControllerDelegate` marks, after `didRequestSpeakText:language:`:

```objc
- (void)mainWindow:(MainWindowController *)controller didRequestPlayAudioAtPath:(NSString *)path {
    [self.voiceController playPreviewFromPath:path];
}
```

- [ ] **Step 6: Run the tests**

Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/native-voice.test.ts`
Expected: all pass, the thirteen lines of the driver, the three new ones `ok`.
Run: `bun run typecheck`
Expected: clean on the three packages (no TypeScript touched; the run proves the tree stays green for the other session).

---

### Task 3: The Qwen pipeline in the shell

**Files:**
- Modify: `macos/ThinnyShell/tests/voice-recognition-main.m`, `tests/native-voice.test.ts`
- Modify: `macos/ThinnyShell/src/VoiceController.m`

**Interfaces:**
- Consumes: `synthesizeQwenSpeech:language:completion:` (Task 2), `splitIntoSpeakableSentences:`, `speakLocally:language:`, `pauseListeningForSpeech`, `resumeListeningIfContinuous`, `updateState:`.
- Produces (all private, in the class extension of `VoiceController.m`):

```objc
@property (nonatomic, copy) NSArray<NSString *> *qwenSentences;   // the sentences not asked yet
@property (nonatomic, copy) NSString *qwenWholeText;              // the reply, for the fallback
@property (nonatomic, copy) NSString *qwenSpeechLanguage;         // "fr" or "en"
@property (nonatomic, assign) BOOL qwenActive;                    // a Qwen reply is under way
@property (nonatomic, assign) BOOL qwenInFlight;                  // one request at the daemon
@property (nonatomic, assign) BOOL qwenPlayedSomething;           // a sentence already sounded
@property (nonatomic, strong, nullable) NSData *qwenPending;      // the sentence fetched, not playing yet
@property (nonatomic, assign) NSInteger qwenGeneration;           // bumped by stopSpeaking: a late answer falls
- (void)speakWithQwen:(NSString *)text language:(nullable NSString *)language;
- (void)pumpQwen;
- (void)playQwenAudio:(NSData *)audio;
- (void)qwenContinueAfterPlayback;
- (void)giveUpQwenPipeline;
- (void)finishQwenIfDone;
- (NSString *)resolvedSpeechLanguageCode:(nullable NSString *)language;
```

- [ ] **Step 1: Write the failing test**

In `macos/ThinnyShell/tests/voice-recognition-main.m`, after the preview checks of Task 2, add five checks:

```objc
        // A reply in Qwen3-TTS mode: the sentences go to the daemon in order, the next one is
        // asked while the current one still sounds, and the microphone comes back after the last.
        VoiceController *qwen = [[VoiceController alloc] init];
        FakeSynthesizer *qwenSynthesizer = [[FakeSynthesizer alloc] init];
        [qwen setValue:qwenSynthesizer forKey:@"synthesizer"];
        qwen.voiceMode = @"qwen";
        qwen.continuousListening = YES;
        qwen.wakeWordEnabled = YES;
        FakeBridge *qwenBridge = [[FakeBridge alloc] init];
        qwen.daemonBridge = (DaemonBridge *)qwenBridge;
        [qwen speakText:@"Premiere phrase. Deuxieme phrase. Troisieme phrase." language:nil];
        Spin(0.1);
        NSString *qwenProblem = nil;
        if (qwenBridge.qwenRequests.count != 1) {
            qwenProblem = [NSString stringWithFormat:@"%lu request(s) before any answer, instead of 1", (unsigned long)qwenBridge.qwenRequests.count];
        } else if (![qwenBridge.qwenRequests[0] isEqualToString:@"Premiere phrase.|fr"]) {
            qwenProblem = [NSString stringWithFormat:@"the first request was %@", qwenBridge.qwenRequests[0]];
        } else {
            Spin(0.1);
            FakePlayer *playing = (FakePlayer *)[qwen valueForKey:@"audioPlayer"];
            if (![playing isKindOfClass:[FakePlayer class]] || playing.plays != 1) {
                qwenProblem = @"the first sentence does not play";
            } else if (qwenBridge.qwenRequests.count != 2) {
                qwenProblem = [NSString stringWithFormat:@"%lu request(s) while the first one plays, instead of 2: the next sentence is not fetched in advance", (unsigned long)qwenBridge.qwenRequests.count];
            } else {
                [qwen audioPlayerDidFinishPlaying:playing successfully:YES];
                Spin(0.05);
                FakePlayer *second = (FakePlayer *)[qwen valueForKey:@"audioPlayer"];
                if (second == playing || ![second isKindOfClass:[FakePlayer class]] || second.plays != 1 || qwenBridge.qwenRequests.count != 3) {
                    qwenProblem = @"the second sentence did not follow at once, or the third was not asked";
                } else {
                    [qwen audioPlayerDidFinishPlaying:second successfully:YES];
                    Spin(0.05);
                    FakePlayer *third = (FakePlayer *)[qwen valueForKey:@"audioPlayer"];
                    [qwen audioPlayerDidFinishPlaying:third successfully:YES];
                    Spin(0.05);
                    if (![qwen.state isEqualToString:@"idle"]) {
                        qwenProblem = [NSString stringWithFormat:@"state %@ after the last sentence", qwen.state];
                    }
                }
            }
        }
        Report(@"qwen sentences in order", qwenProblem);

        // The reply is cut between two sentences: what the daemon still owes falls, and nothing
        // that answers late is played.
        VoiceController *fallen = [[VoiceController alloc] init];
        FakeSynthesizer *fallenSynthesizer = [[FakeSynthesizer alloc] init];
        [fallen setValue:fallenSynthesizer forKey:@"synthesizer"];
        fallen.voiceMode = @"qwen";
        FakeBridge *fallenBridge = [[FakeBridge alloc] init];
        fallenBridge.holdAnswers = YES;
        fallen.daemonBridge = (DaemonBridge *)fallenBridge;
        [fallen speakText:@"Premiere phrase. Deuxieme phrase. Troisieme phrase." language:nil];
        Spin(0.05);
        [fallenBridge flushHeld];   // sentence 1: it plays, sentence 2 is asked
        Spin(0.05);
        [fallenBridge flushHeld];   // sentence 2: kept aside while sentence 1 sounds
        FakePlayer *sounding = (FakePlayer *)[fallen valueForKey:@"audioPlayer"];
        [fallen audioPlayerDidFinishPlaying:sounding successfully:YES];   // sentence 2 plays, sentence 3 is asked
        Spin(0.05);
        NSUInteger playsBefore = 0;
        for (FakePlayer *counted in players) playsBefore += counted.plays;
        [fallen stopSpeaking];
        [fallenBridge flushHeld];   // the answer of sentence 3 lands after the stop
        Spin(0.05);
        NSUInteger playsAfter = 0;
        for (FakePlayer *counted in players) playsAfter += counted.plays;
        Report(@"qwen cut reply falls", playsAfter != playsBefore
            ? @"a late answer played after the interruption"
            : ([fallen.state isEqualToString:@"idle"] ? nil
              : [NSString stringWithFormat:@"state %@ after the interruption", fallen.state]));

        // The engine is gone and nothing sounded yet: the whole reply is spoken by the voice of
        // macOS, once, and no second request leaves.
        VoiceController *fallback = [[VoiceController alloc] init];
        FakeSynthesizer *fallbackSynthesizer = [[FakeSynthesizer alloc] init];
        [fallback setValue:fallbackSynthesizer forKey:@"synthesizer"];
        fallback.voiceMode = @"qwen";
        FakeBridge *fallbackBridge = [[FakeBridge alloc] init];
        [fallbackBridge.script addObjectsFromArray:@[
            @{ @"code": @"engine_missing" },
            @{ @"audio": TinyWav() },
            @{ @"audio": TinyWav() },
        ]];
        fallback.daemonBridge = (DaemonBridge *)fallbackBridge;
        [fallback speakText:@"Phrase une. Phrase deux." language:@"fr"];
        Spin(0.1);
        Report(@"qwen fallback to mac voice", fallbackBridge.qwenRequests.count != 1
            ? [NSString stringWithFormat:@"%lu request(s) after the refusal, instead of 1", (unsigned long)fallbackBridge.qwenRequests.count]
            : (fallbackSynthesizer.spoken.count == 2 ? nil
              : [NSString stringWithFormat:@"%lu sentence(s) given to the voice of macOS, instead of the whole reply", (unsigned long)fallbackSynthesizer.spoken.count]));

        // A sentence that fails once the reply has begun is skipped: the others follow, and the
        // reply still ends in idle.
        VoiceController *skip = [[VoiceController alloc] init];
        FakeSynthesizer *skipSynthesizer = [[FakeSynthesizer alloc] init];
        [skip setValue:skipSynthesizer forKey:@"synthesizer"];
        skip.voiceMode = @"qwen";
        FakeBridge *skipBridge = [[FakeBridge alloc] init];
        [skipBridge.script addObjectsFromArray:@[
            @{ @"audio": TinyWav() },
            @{ @"code": @"timeout" },
            @{ @"audio": TinyWav() },
        ]];
        skip.daemonBridge = (DaemonBridge *)skipBridge;
        [skip speakText:@"Une. Deux. Trois." language:nil];
        Spin(0.1);
        NSString *skipProblem = nil;
        if (skipBridge.qwenRequests.count != 3) {
            skipProblem = [NSString stringWithFormat:@"%lu request(s), instead of 3", (unsigned long)skipBridge.qwenRequests.count];
        } else if (skipSynthesizer.spoken.count != 0) {
            skipProblem = @"the voice of macOS took over in the middle of a reply";
        } else {
            for (int i = 0; i < 4; i++) {
                FakePlayer *current = (FakePlayer *)[skip valueForKey:@"audioPlayer"];
                if (![current isKindOfClass:[FakePlayer class]]) break;
                [skip audioPlayerDidFinishPlaying:current successfully:YES];
                Spin(0.05);
            }
            if (![skip.state isEqualToString:@"idle"]) {
                skipProblem = [NSString stringWithFormat:@"state %@ after the reply with one sentence skipped", skip.state];
            }
        }
        Report(@"qwen skips a failed sentence", skipProblem);
```

In `tests/native-voice.test.ts`, the expected array grows, after `"preview yields to speech\tok"`:

```ts
      "qwen sentences in order\tok",
      "qwen cut reply falls\tok",
      "qwen fallback to mac voice\tok",
      "qwen skips a failed sentence\tok",
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/native-voice.test.ts`
Expected: FAIL (with `voiceMode` at `qwen` and a bridge in place, `speakText` still falls through to the system synthesizer: `qwen sentences in order` reports requests instead of 1, the preview lines of Task 2 stay green).

- [ ] **Step 3: The pipeline**

All changes in `macos/ThinnyShell/src/VoiceController.m`, read again right before each edit.

1. Class extension: the eight properties of the Interfaces block, next to `replyUtterances`, with the comment: `// The reply being spoken through Qwen3-TTS in the daemon, sentence by sentence. The next sentence is asked while the current one sounds, so the first sound comes after one sentence and the rest follows without a gap.`
2. In `speakText:language:`, after the cloud branch and before the final `[self speakLocally:trimmed language:language];`:

```objc
    if ([self.voiceMode isEqualToString:@"qwen"] && self.daemonBridge) {
        [self speakWithQwen:trimmed language:(language ?: self.language)];
        return;
    }
```

3. The pipeline, in a new `#pragma mark - Qwen3-TTS (the engine of the daemon, sentence by sentence)` after the cloud branch of `speakText`:

```objc
// "auto" and anything unknown are resolved here: the route of the daemon takes "fr" or "en",
// and answers with its own language when nothing valid comes.
- (NSString *)resolvedSpeechLanguageCode:(nullable NSString *)language {
    NSString *target = (language.length > 0 ? language : self.language).lowercaseString;
    if ([target hasPrefix:@"en"]) return @"en";
    return @"fr";
}

- (void)speakWithQwen:(NSString *)text language:(nullable NSString *)language {
    NSArray<NSString *> *sentences = [self splitIntoSpeakableSentences:text];
    if (sentences.count == 0) {
        return;
    }
    self.qwenSentences = sentences;
    self.qwenWholeText = text;
    self.qwenSpeechLanguage = [self resolvedSpeechLanguageCode:language];
    self.qwenActive = YES;
    self.qwenInFlight = NO;
    self.qwenPlayedSomething = NO;
    self.qwenPending = nil;
    self.qwenGeneration += 1;
    // The state is "speaking" from the first request to the last note, so an armed microphone
    // stays down while a request waits, not only while audio sounds.
    [self updateState:@"speaking"];
    [self pumpQwen];
}

// One request to the daemon at a time. Called when a reply starts, when a sentence starts
// playing (the next one is then fetched while this one sounds), and after a sentence skipped.
- (void)pumpQwen {
    if (!self.qwenActive || self.qwenInFlight) {
        return;
    }
    if (self.qwenSentences.count == 0) {
        [self finishQwenIfDone];
        return;
    }
    NSString *sentence = self.qwenSentences.firstObject;
    NSMutableArray<NSString *> *rest = [self.qwenSentences mutableCopy];
    [rest removeObjectAtIndex:0];
    self.qwenSentences = rest;
    NSInteger generation = self.qwenGeneration;
    self.qwenInFlight = YES;
    __weak typeof(self) weakSelf = self;
    [self.daemonBridge synthesizeQwenSpeech:sentence language:self.qwenSpeechLanguage completion:^(NSData * _Nullable audioData, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) {
            return;
        }
        strongSelf.qwenInFlight = NO;
        if (generation != strongSelf.qwenGeneration) {
            return;   // stopSpeaking came by: the answer falls
        }
        if (audioData.length > 0) {
            if (strongSelf.audioPlayer == nil) {
                [strongSelf playQwenAudio:audioData];
                [strongSelf pumpQwen];   // the next one is fetched while this one sounds
            } else {
                strongSelf.qwenPending = audioData;
            }
            return;
        }
        NSString *code = [error.userInfo[@"TtsCode"] isKindOfClass:[NSString class]] ? error.userInfo[@"TtsCode"] : @"";
        BOOL engineGone = ([code isEqualToString:@"engine_missing"] || [code isEqualToString:@"model_missing"]);
        if (!strongSelf.qwenPlayedSomething && engineGone) {
            // Nothing sounded yet and the engine or its model is gone: the whole reply is
            // spoken with the voice of macOS, once per reply. The generation is bumped so a
            // request already out cannot come back into the pipeline.
            strongSelf.qwenGeneration += 1;
            [strongSelf giveUpQwenPipeline];
            [strongSelf speakLocally:strongSelf.qwenWholeText ?: @"" language:strongSelf.qwenSpeechLanguage];
            return;
        }
        [strongSelf pumpQwen];   // the sentence is skipped, the reply goes on
    }];
}

- (void)playQwenAudio:(NSData *)audio {
    NSError *error = nil;
    AVAudioPlayer *player = [[AVAudioPlayer alloc] initWithData:audio error:&error];
    if (!player || error) {
        [self pumpQwen];   // a sentence the player cannot decode is skipped
        return;
    }
    player.delegate = self;
    self.audioPlayer = player;
    self.qwenPlayedSomething = YES;
    [self updateState:@"speaking"];
    [player play];
}

// A sentence is over. The one fetched while it played goes out at once; otherwise the next one
// is asked; with nothing left, the reply ends and the microphone comes back. The state stays
// "speaking" while a request waits, so the armed microphone stays down to the last note.
- (void)qwenContinueAfterPlayback {
    if (!self.qwenActive) {
        return;   // the single audio of the cloud path closes its own state in the delegate
    }
    NSData *pending = self.qwenPending;
    self.qwenPending = nil;
    if (pending.length > 0) {
        [self playQwenAudio:pending];
        [self pumpQwen];
        return;
    }
    if (self.qwenSentences.count > 0 || self.qwenInFlight) {
        [self pumpQwen];
        return;
    }
    [self finishQwenIfDone];
}

// The reply leaves the Qwen pipeline (a fallback, or the reply is over). What is still out
// falls: a completion that answers later carries a generation the pipeline no longer has.
- (void)giveUpQwenPipeline {
    self.qwenGeneration += 1;
    self.qwenActive = NO;
    self.qwenInFlight = NO;
    self.qwenPlayedSomething = NO;
    self.qwenPending = nil;
    self.qwenSentences = @[];
    self.qwenWholeText = nil;
    self.qwenSpeechLanguage = nil;
}

- (void)finishQwenIfDone {
    if (self.qwenInFlight || self.audioPlayer || self.qwenPending.length > 0 || self.qwenSentences.count > 0) {
        return;
    }
    [self giveUpQwenPipeline];
    if ([self.state isEqualToString:@"speaking"]) {
        [self updateState:@"idle"];
    }
    [self resumeListeningIfContinuous];
}
```

4. In `stopSpeaking`, at the very top (before the `[self endPreview];` of Task 2 and the audio player handling): `[self giveUpQwenPipeline];` (it bumps the generation: every completion already out falls). Keep whether a reply was under way (`BOOL qwenWasActive = self.qwenActive;` read before the call), and at the very end of `stopSpeaking`, once the state is back to `idle`, add `if (qwenWasActive) { [self resumeListeningIfContinuous]; }`: the microphone paused for the reply comes back when the reply is cut, as it does at the end of a reply (a stop tells the player no delegate, nothing else would call it). In the driver, the checks of Task 3 that end with a cut may assert the capture came back when the stand-ins of the recognisers let them count it; if they do not, say so in the report and leave it to the reading.
5. In `audioPlayerDidFinishPlaying:`, the branch of `self.audioPlayer` becomes:

```objc
    if (player == self.audioPlayer) {
        self.audioPlayer = nil;
        [self qwenContinueAfterPlayback];
        if (!self.qwenActive) {
            if ([self.state isEqualToString:@"speaking"]) {
                [self updateState:@"idle"];
            }
            [self resumeListeningIfContinuous];
        }
    } else if (player == self.chimePlayer) {
```

6. In `audioPlayerDecodeErrorDidOccur:`, the branch of `self.audioPlayer` gains the same `[self qwenContinueAfterPlayback];` right after `self.audioPlayer = nil;`, and keeps its idle handling under `if (!self.qwenActive)` the same way.

- [ ] **Step 4: Run the tests**

Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/native-voice.test.ts`
Expected: all pass, seventeen lines, all `ok` (the local-mode checks of the driver are untouched: `speakText` keeps its behaviour when `voiceMode` is `local` or `cloud`).
Run: `bun run typecheck`
Expected: clean on the three packages.

---

### Task 4: The client of the routes in the page

**Files:**
- Modify: `packages/ui/tests/voice-helpers.test.ts`
- Modify: `packages/ui/src/api.ts` (the `api` object near line 494, and the import of shared types near line 1)
- Create: `packages/ui/src/tts-client.ts`
- Modify: `packages/ui/src/App.tsx` (the `assistant.speak` case near line 419, and the imports near line 41)

**Interfaces:**
- Consumes: `requestJson` (private of `api.ts`), `getStoredToken`, `resolveApiUrl`, `postNativeCommand`, `isNativeShellAvailable`, `speakInBrowser` (all exported of `api.ts`), the routes of part 1.
- Produces:

```ts
// api.ts, inside `export const api`
async getTtsStatus(): Promise<TtsStatus>;                                   // GET /api/tts
async installTtsEngine(): Promise<void>;                                   // POST /api/tts/install
async cancelTtsInstall(): Promise<void>;                                   // DELETE /api/tts/install
async designTtsVoice(description: string, language: ResolvedLanguage): Promise<TtsDesignResult>;
async keepTtsVoice(name: string, draft: string): Promise<TtsDesignedVoice>;
async deleteTtsVoice(id: string): Promise<TtsDesignedVoice[]>;             // DELETE, answers { voices }
export interface TtsDesignResult { draft: string; seed: number; durationMs: number; elapsedMs: number; }

// tts-client.ts
export function ttsDraftAudioPath(draft: string): string | null;            // "/api/tts/drafts/42-fr.wav"
export function ttsVoiceSamplePath(voiceId: string): string | null;         // "/api/tts/voices/<id>/sample.wav"
export function browserSpeaksWithEngine(voiceMode: VoiceMode): boolean;     // qwen and no shell
export async function fetchTtsAudio(path: string): Promise<Blob>;           // token in a header
export async function playTtsAudioViaShellOrBrowser(path: string): Promise<void>;
export function stopPreviewInBrowser(): void;
export async function speakReplyInBrowser(text: string, language: ResolvedLanguage, voiceMode: VoiceMode): Promise<void>;
export function speakSampleViaShellOrBrowser(text: string, language: ResolvedLanguage, voiceMode: VoiceMode): void;
```

- [ ] **Step 1: Write the failing tests**

In `packages/ui/tests/voice-helpers.test.ts`, after the describe of Task 1:

```ts
describe("the voice of the page", () => {
  test("the paths of the audio of the tab are built from checked names alone", () => {
    expect(ttsDraftAudioPath("42-fr")).toBe("/api/tts/drafts/42-fr.wav");
    expect(ttsDraftAudioPath("0-fr")).toBeNull();
    expect(ttsDraftAudioPath("42-xx")).toBeNull();
    expect(ttsDraftAudioPath("../settings")).toBeNull();
    expect(ttsVoiceSamplePath("9f8b7c1e-2d3a-4e5f-6a7b-8c9d0e1f2a3b")).toBe(
      "/api/tts/voices/9f8b7c1e-2d3a-4e5f-6a7b-8c9d0e1f2a3b/sample.wav",
    );
    expect(ttsVoiceSamplePath("../settings")).toBeNull();
  });

  test("in a plain browser the engine speaks when Qwen3-TTS is chosen", () => {
    expect(browserSpeaksWithEngine("local")).toBe(false);
    expect(browserSpeaksWithEngine("cloud")).toBe(false);
    expect(browserSpeaksWithEngine("qwen")).toBe(!isNativeShellAvailable());
  });
});
```

with the import `import { browserSpeaksWithEngine, ttsDraftAudioPath, ttsVoiceSamplePath } from "../src/tts-client";` and, from `../src/api`, `isNativeShellAvailable`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test ./packages/ui/tests/voice-helpers.test.ts`
Expected: FAIL (`tts-client` does not exist).

- [ ] **Step 3: The routes in `api.ts`**

1. Add `TtsDesignedVoice` and `TtsStatus` to the type import from `@thinnytt/shared`, and export:

```ts
/** What POST /api/tts/design answers: an attempt not kept yet, and how it went. */
export interface TtsDesignResult {
  draft: string;
  seed: number;
  durationMs: number;
  elapsedMs: number;
}
```

2. In the `api` object (read the file again right before the edit; another session edits it too), next to the settings functions:

```ts
  async getTtsStatus(): Promise<TtsStatus> {
    // The route answers { status }: the state of the engine under one key.
    return (await requestJson<{ status: TtsStatus }>("/api/tts")).status;
  },
  async installTtsEngine(): Promise<void> {
    await requestJson("/api/tts/install", { method: "POST" });
  },
  async cancelTtsInstall(): Promise<void> {
    await requestJson("/api/tts/install", { method: "DELETE" });
  },
  async designTtsVoice(description: string, language: ResolvedLanguage): Promise<TtsDesignResult> {
    return requestJson<TtsDesignResult>("/api/tts/design", {
      method: "POST",
      body: JSON.stringify({ description, language }),
    });
  },
  async keepTtsVoice(name: string, draft: string): Promise<TtsDesignedVoice> {
    const kept = await requestJson<{ voice: TtsDesignedVoice }>("/api/tts/voices", {
      method: "POST",
      body: JSON.stringify({ name, draft }),
    });
    return kept.voice;
  },
  async deleteTtsVoice(id: string): Promise<TtsDesignedVoice[]> {
    const forgotten = await requestJson<{ voices: TtsDesignedVoice[] }>(`/api/tts/voices/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    return forgotten.voices;
  },
```

- [ ] **Step 4: Create `packages/ui/src/tts-client.ts`**

```ts
import type { ResolvedLanguage, VoiceMode } from "@thinnytt/shared";
import { splitSpeechSentences } from "@thinnytt/shared";
import {
  getStoredToken,
  isNativeShellAvailable,
  postNativeCommand,
  resolveApiUrl,
  speakInBrowser,
} from "./api";

/**
 * The voice of the page: the audio the daemon serves (a draft of the studio, the sample of a
 * kept voice), and the replies spoken in a plain browser with the engine, sentence by sentence.
 * Inside the native shell the page stays out of it: the shell fetches and plays (the native
 * action playAudio for an audio, the action speak for a text).
 */

/** The audio of an attempt not kept yet. Null when the name is not one of the daemon. */
export function ttsDraftAudioPath(draft: string): string | null {
  return /^[1-9][0-9]{0,9}-(fr|en)$/.test(draft) ? `/api/tts/drafts/${draft}.wav` : null;
}

/** The kept sample of a created voice. Null when the id is not one the daemon would accept. */
export function ttsVoiceSamplePath(voiceId: string): string | null {
  return /^[A-Za-z0-9-]{1,64}$/.test(voiceId) ? `/api/tts/voices/${voiceId}/sample.wav` : null;
}

/** True when a reply must be spoken by the engine of the daemon, in the page itself. */
export function browserSpeaksWithEngine(voiceMode: VoiceMode): boolean {
  return voiceMode === "qwen" && !isNativeShellAvailable();
}

/** Fetches an audio of the daemon with the token in a header (never in the URL) and returns it. */
export async function fetchTtsAudio(path: string): Promise<Blob> {
  if (!path.startsWith("/api/tts/")) throw new Error("Only the routes of the voice may be fetched");
  const token = getStoredToken();
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(resolveApiUrl(path), { headers });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

let previewAudio: HTMLAudioElement | null = null;

/** Plays an audio of the daemon: through the shell when there is one, else in the page. */
export async function playTtsAudioViaShellOrBrowser(path: string): Promise<void> {
  if (postNativeCommand({ action: "playAudio", path })) return;
  try {
    const blob = await fetchTtsAudio(path);
    previewAudio?.pause();
    previewAudio = new Audio(URL.createObjectURL(blob));
    await previewAudio.play();
  } catch {
    // No audio to hear: the tab shows the states it has, nothing breaks.
  }
}

/** Stops a preview playing in the page (the shell stops its own with stopSpeaking). */
export function stopPreviewInBrowser(): void {
  previewAudio?.pause();
  previewAudio = null;
}

async function synthesizeSentence(sentence: string, language: ResolvedLanguage): Promise<Blob> {
  const token = getStoredToken();
  const headers = new Headers({ "Content-Type": "application/json" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(resolveApiUrl("/api/tts/synthesize"), {
    method: "POST",
    headers,
    body: JSON.stringify({ text: sentence, language }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

function playBlob(blob: Blob): Promise<void> {
  return new Promise((resolve, reject) => {
    const audio = new Audio(URL.createObjectURL(blob));
    audio.onended = () => resolve();
    audio.onerror = () => reject(new Error("audio"));
    audio.play().catch(reject);
  });
}

/**
 * Speaks a reply in the page with the engine of the daemon: one sentence at a time, each
 * fetched as the previous one ends (splitSpeechSentences cuts like the shell does). A refusal
 * before anything sounded gives the floor back to the voice of the browser for the whole text;
 * a sentence that fails later is skipped.
 */
export async function speakReplyInBrowser(
  text: string,
  language: ResolvedLanguage,
  voiceMode: VoiceMode,
): Promise<void> {
  const cleaned = text.trim();
  if (!cleaned) return;
  if (!browserSpeaksWithEngine(voiceMode)) {
    speakInBrowser(cleaned, language);
    return;
  }
  let played = false;
  try {
    for (const sentence of splitSpeechSentences(cleaned)) {
      const blob = await synthesizeSentence(sentence, language);
      await playBlob(blob);
      played = true;
    }
  } catch {
    if (!played) speakInBrowser(cleaned, language);
  }
}

/** Speaks a text for a button of the tab Voix ("Écouter"): the shell, else the page. */
export function speakSampleViaShellOrBrowser(
  text: string,
  language: ResolvedLanguage,
  voiceMode: VoiceMode,
): void {
  const cleaned = text.trim();
  if (!cleaned) return;
  if (postNativeCommand({ action: "speak", text: cleaned, language })) return;
  void speakReplyInBrowser(cleaned, language, voiceMode);
}
```

- [ ] **Step 5: The replies of a plain browser go through the engine**

In `packages/ui/src/App.tsx`, in the `assistant.speak` case, replace `speakInBrowser(event.payload.speechText || event.payload.text, event.payload.language);` with:

```ts
              void speakReplyInBrowser(
                event.payload.speechText || event.payload.text,
                event.payload.language,
                current.voiceMode,
              );
```

and swap the import: `speakInBrowser` out, `speakReplyInBrowser` in (from `./tts-client`; check there is no other `speakInBrowser` use in the file before removing).

- [ ] **Step 6: Run the tests**

Run: `bun test ./packages/ui/tests/voice-helpers.test.ts`
Expected: all pass.
Run: `bun run typecheck`
Expected: clean on the three packages.

---

### Task 5: The tab Voix

**Files:**
- Modify: `packages/ui/src/settingsStrings.ts`, `packages/ui/src/components/settings/VoicePane.tsx`, `packages/ui/src/console.css`
- Create: `packages/ui/src/components/settings/useTtsStatus.ts`
- Create: `packages/ui/tests/settings-tts.test.tsx`

**Interfaces:**
- Consumes: the functions of Task 4, `useSettings` and the primitives of `primitives.tsx` (`SettingGroup`, `SettingRow`, `SwitchRow`, `TextField`, `SettingList`, `SettingItem`, `SettingNote`, `VOICE_MODE_OPTIONS`, `useStr`), `ConsoleSelect`, `TtsStatus`, `QWEN_SPEAKERS`, `parseTtsVoice`, `gigabytes`, `TTS_SAMPLE_TEXT`, `TTS_DESIGN_EXAMPLES`, `DEFAULT_TTS_VOICE`.
- Produces:

```ts
// useTtsStatus.ts
export function useTtsStatus(): { status: TtsStatus | null; reload: () => Promise<TtsStatus> };
// VoicePane.tsx
export const VoicePane: React.FC;   // the hook, then the body
export const VoicePaneBody: React.FC<{
  status: TtsStatus | null;
  reload: () => Promise<TtsStatus>;
}>;
export interface TtsStudioProps {
  /** The attempt under way: idle, working, or ready with the name of its draft. */
  phase: "idle" | "working" | "ready";
  draft: string | null;
  description: string;
  onDescriptionChange: (next: string) => void;
  busy: boolean;
  notice: string | null;
  onTry: () => void;
  onKeep: (name: string) => void;
}
export const TtsStudio: React.FC<TtsStudioProps>;
export interface TtsVoicesGroupProps {
  voices: TtsDesignedVoice[];
  /** The id of the voice whose delete button is armed, or null. */
  armedId: string | null;
  onListen: (id: string) => void;
  onUse: (id: string) => void;
  onDelete: (id: string) => void;
}
export const TtsVoicesGroup: React.FC<TtsVoicesGroupProps>;
```

The tab, top to bottom, when `voiceMode` is `qwen`:

1. **Mode vocal** (the first group of today, unchanged rows): the segment gains the third choice; the two switches stay.
2. **Qwen3-TTS**, shown when the mode is `qwen`:
   - the row of the engine (the whole Qwen group, the studio and "Mes voix" render only once `status` answered: before that, the tab claims nothing):
     - `missing`: description `ttsStateMissing` when `status.environment` is false, else `ttsVoiceMissing` (the engine is installed but the model of the chosen voice is not: the state is `ready` only when that model is on the disk); then `ttsInstallSize`; the button `ttsInstallAction`;
     - `installing`: description `ttsInstallingLabel`, note the progress label (`ttsStepEnvironment`, or `ttsStepDownload` with the model label), and the bar (`.tts-progress` with an inner span of `width: Math.round(fraction * 100) + "%"`);
     - `ready`: description `ttsStateReady`; note `ttsReadyResident` with the model labels when `resident` is not empty, else `ttsReadyIdle`;
     - `error`: the sentence by the code, in the language of the page: `ttsErrorUv` for `uv_missing`, `ttsErrorDisk` with `{free}` and `{needed}` (the same numbers as `ttsInstallSize`) for `disk_full`; for any other code, `status.error.message` (the daemon writes it in English: the step and the last line of its output). The button `retryAction` of i18n ("Réessayer" / "Retry") starts an install again (it resumes where it stopped);
   - the row of the voice: `SettingRow` wide, label `ttsVoiceLabel`, the `ConsoleSelect` (id `set-tts-voice`) with the nine presets then the kept voices, each option carrying a hint (`ttsVoicePresetHint` for a preset, `ttsVoiceMineHint` for a kept one), value `settings.ttsVoice`, onChange `change({ ttsVoice: value })`; the button `ttsListenAction` beside it calls `speakSampleViaShellOrBrowser(TTS_SAMPLE_TEXT[lang], lang, settings.voiceMode)` with `lang` the resolved language of the settings (`settings.language === "en" ? "en" : "fr"`);
   - the row of the style, shown only when `parseTtsVoice(settings.ttsVoice).kind === "preset"`: `TextField` id `set-tts-instruct`, label `ttsStyleLabel`, description `ttsStyleDesc`, placeholder `ttsStylePlaceholder`, maxLength 200, onCommit `(next) => change({ ttsInstruct: next })`.
3. **Créer une voix** (`TtsStudio`), shown when the mode is `qwen`: the field of the description (id `set-tts-design`, maxLength 400), the three examples of `TTS_DESIGN_EXAMPLES` as `btn btn-sm` buttons that fill the field, the button `ttsDesignAction` (disabled while the description is empty or `busy`); while `phase` is `working`, the note `ttsDesignWorking`; when `ready`, the buttons `ttsListenAction` and `ttsDesignAgain`, the name field (id `set-tts-design-name`, maxLength 40) and the button `ttsKeepAction` (disabled while the name is empty).
4. **Mes voix** (`TtsVoicesGroup`), shown when the mode is `qwen` and `status` answered: one `SettingItem` per kept voice (the name in the label, the description under it), and the buttons `ttsListenAction`, `ttsUseAction` and `ttsDeleteAction`; the first click on a delete arms it (the button then reads `ttsDeleteConfirm`), the second deletes; the empty list reads `ttsMineEmpty`.
5. **Microphone** (the last group of today, unchanged).

The hook reads `GET /api/tts` once when the tab opens, then every 2 s while `installing`, every 15 s otherwise; `reload` reads once at once; a failed read keeps the previous status and the interval goes on. The clicks: `onTry` calls `api.designTtsVoice(description.trim(), lang)`, plays the draft through `playTtsAudioViaShellOrBrowser(ttsDraftAudioPath(draft))` and passes to `ready`; `onKeep` calls `api.keepTtsVoice(name.trim(), draft)`, then `reload()`, then the notice `ttsKeepDone`; `onListen` of the list calls `playTtsAudioViaShellOrBrowser(ttsVoiceSamplePath(id))`; `onUse` calls `change({ ttsVoice: ttsVoiceValue({ kind: "designed", voiceId: id }) })`; `onDelete` arms, then calls `api.deleteTtsVoice(id)` and `reload()` (the daemon brings the current voice back to the default when it was the deleted one). Every button stays visible at rest; the hover changes colour alone; no transition past 200 ms.

- [ ] **Step 1: Write the failing test**

Create `packages/ui/tests/settings-tts.test.tsx`, imitating `settings-services.test.tsx` (a body rendered to static markup inside `LangProvider` and `SettingsProvider`):

```tsx
import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_SETTINGS,
  TTS_DESIGN_EXAMPLES,
  TTS_TOTAL_BYTES,
  type TtsDesignedVoice,
  type TtsStatus,
} from "@thinnytt/shared";
import { TtsStudio, TtsVoicesGroup, VoicePaneBody } from "../src/components/settings/VoicePane";
import { SettingsProvider, type SettingsBag } from "../src/components/settings/primitives";
import { LangProvider, type UiLang } from "../src/i18n";

const EM_DASH = String.fromCharCode(0x2014);
const NO_PICTOGRAPH = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

const bag: SettingsBag = {
  settings: { ...DEFAULT_SETTINGS },
  agents: [],
  change: async () => true,
  status: { catalog: null, assistantKeySaved: false, computerUse: null },
  setAssistantKeySaved: () => undefined,
  setComputerUse: () => undefined,
};

function status(patch: Partial<TtsStatus> = {}): TtsStatus {
  return {
    state: "missing",
    installing: false,
    progress: null,
    error: null,
    models: {
      custom_voice: { present: false, bytes: 0 },
      voice_design: { present: false, bytes: 0 },
      base: { present: false, bytes: 0 },
    },
    totalBytes: TTS_TOTAL_BYTES,
    downloadedBytes: 0,
    environment: false,
    worker: "stopped",
    resident: [],
    queued: 0,
    voices: [],
    diskFreeBytes: 12_000_000_000,
    voiceAvailable: false,
    ...patch,
  };
}

const kept: TtsDesignedVoice = {
  id: "9f8b7c1e-2d3a-4e5f-6a7b-8c9d0e1f2a3b",
  name: "Grave",
  description: "Une voix d'homme grave et calme.",
  language: "fr",
  seed: 4242,
  createdAt: "2026-12-17T10:00:00.000Z",
};

function renderPane(tts: Partial<ThinnySettings> = {}, st: TtsStatus | null = null, lang: UiLang = "fr"): string {
  const bag2: SettingsBag = { ...bag, settings: { ...DEFAULT_SETTINGS, voiceMode: "qwen", ...tts } };
  return renderToStaticMarkup(
    createElement(
      LangProvider,
      { lang },
      createElement(SettingsProvider, { value: bag2 }, createElement(VoicePaneBody, { status: st, reload: async () => st ?? status() })),
    ),
  ).replaceAll("&#x27;", "'");
}

describe("the tab Voix with Qwen3-TTS", () => {
  test("the segment carries the three modes, and the engine shows only when chosen", () => {
    const local = renderPane({ voiceMode: "local" });
    expect(local).toContain("Voix du Mac");
    expect(local).toContain("Qwen3-TTS");
    expect(local).toContain("En ligne");
    expect(local).not.toContain('id="set-tts-voice"');
    const qwen = renderPane({}, status());
    expect(qwen).toContain('id="set-tts-voice"');
  });

  test("claims nothing before the daemon answered", () => {
    const html = renderPane({}, null);
    expect(html).not.toContain("Non installé");
    expect(html).not.toContain("Installer");
    expect(html).not.toContain("Créer un essai");
    expect(html).not.toContain('id="set-tts-voice"');
  });

  test("not installed: what is missing, how much room is left, and the button", () => {
    const html = renderPane({}, status());
    expect(html).toContain("Non installé.");
    expect(html).toContain("9,3 Go à télécharger, 12,0 Go libres.");
    expect(html).toContain(">Installer</button>");
  });

  test("the engine is there and the model of the chosen voice is not", () => {
    const html = renderPane({ ttsVoice: "designed:9f8b7c1e-2d3a-4e5f-6a7b-8c9d0e1f2a3b" }, status({
      state: "missing",
      environment: true,
      models: {
        custom_voice: { present: true, bytes: 3_080_141_538 },
        voice_design: { present: true, bytes: 3_080_140_867 },
        base: { present: false, bytes: 0 },
      },
      downloadedBytes: 6_160_282_405,
    }));
    expect(html).toContain("Le modèle de la voix choisie n'est pas sur le disque");
    expect(html).toContain("3,1 Go à télécharger");
    expect(html).toContain(">Installer</button>");
  });

  test("installing: the step, the model and the bar", () => {
    const html = renderPane({}, status({
      state: "installing",
      installing: true,
      progress: { step: "download", label: "custom_voice", fraction: 0.42, bytes: 1, totalBytes: TTS_TOTAL_BYTES },
    }));
    expect(html).toContain("Installation en cours");
    expect(html).toContain("Téléchargement de CustomVoice");
    expect(html).toMatch(/class="tts-progress"/);
    expect(html).toContain('width:42%"');   // React writes a style without a space after the colon
  });

  test("ready: the resident model, the nine presets, the kept voices, and the style of a preset", () => {
    const html = renderPane({ ttsVoice: "preset:vivian" }, status({
      state: "ready",
      environment: true,
      voiceAvailable: true,
      resident: ["custom_voice"],
      voices: [kept],
    }));
    expect(html).toContain("Prêt");
    expect(html).toContain("Modèle en mémoire : CustomVoice");
    expect(html).toContain('id="set-tts-voice"');
    expect(html).toContain("Vivian");
    expect(html).toContain("Grave");
    expect(html).toContain("voix pré-réglée");
    expect(html).toContain("mes voix");
    expect(html).toContain(">Écouter</button>");
    expect(html).toContain('id="set-tts-instruct"');
    expect(html).toContain("Calme et clair, débit posé");
  });

  test("a kept voice as the current one: no style row", () => {
    const html = renderPane({ ttsVoice: `designed:${kept.id}` }, status({
      state: "ready",
      environment: true,
      voiceAvailable: true,
      voices: [kept],
    }));
    expect(html).not.toContain('id="set-tts-instruct"');
    expect(html).toContain("Chargé à la demande");
  });

  test("in error: the sentence by the code of the error, and the button to try again", () => {
    const uv = renderPane({}, status({
      state: "error",
      error: { code: "uv_missing", message: "uv is missing: install it from https://astral.sh/uv, then try again" },
    }));
    expect(uv).toContain("uv manque : installe-le depuis https://astral.sh/uv, puis réessaie.");
    expect(uv).toContain(">Réessayer</button>");
    const disk = renderPane({}, status({ state: "error", error: { code: "disk_full", message: "disk_full" } }));
    expect(disk).toContain("Espace insuffisant : 12,0 Go libres, 9,3 Go nécessaires.");
    // Another code: the sentence of the daemon, as it wrote it.
    const other = renderPane({}, status({ state: "error", error: { code: "package_failed", message: "mlx-audio: no network" } }));
    expect(other).toContain("mlx-audio: no network");
    expect(other).toContain(">Réessayer</button>");
  });

  test("the studio: the description, the three examples, and the buttons of a ready attempt", () => {
    const html = renderPane({}, status({ state: "ready", environment: true, voiceAvailable: true }));
    expect(html).toContain('id="set-tts-design"');
    for (const example of TTS_DESIGN_EXAMPLES.fr) expect(html).toContain(example);
    expect(html).toContain(">Créer un essai</button>");
    const working = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsStudio, {
          phase: "working", draft: null, description: "Une voix grave.", onDescriptionChange: () => undefined,
          busy: true, notice: null, onTry: () => undefined, onKeep: () => undefined,
        })),
      ),
    );
    expect(working).toContain("Création de l'essai...");
    const ready = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsStudio, {
          phase: "ready", draft: "42-fr", description: "Une voix grave.", onDescriptionChange: () => undefined,
          busy: false, notice: null, onTry: () => undefined, onKeep: () => undefined,
        })),
      ),
    );
    expect(ready).toContain(">Autre essai</button>");
    expect(ready).toContain('id="set-tts-design-name"');
    expect(ready).toContain(">Garder cette voix</button>");
  });

  test("the kept voices: one line each, and the delete that arms", () => {
    const atRest = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsVoicesGroup, { voices: [kept], armedId: null, onListen: () => undefined, onUse: () => undefined, onDelete: () => undefined }),
      )),
    );
    expect(atRest).toContain("Grave");
    expect(atRest).toContain("Une voix d'homme grave et calme.");
    expect(atRest).toContain(">Écouter</button>");
    expect(atRest).toContain(">Utiliser</button>");
    expect(atRest).toContain(">Supprimer</button>");
    const armed = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsVoicesGroup, { voices: [kept], armedId: kept.id, onListen: () => undefined, onUse: () => undefined, onDelete: () => undefined }),
      )),
    );
    expect(armed).toContain("Confirmer la suppression");
    const empty = renderToStaticMarkup(
      createElement(LangProvider, { lang: "fr" }, createElement(SettingsProvider, { value: bag },
        createElement(TtsVoicesGroup, { voices: [], armedId: null, onListen: () => undefined, onUse: () => undefined, onDelete: () => undefined }),
      )),
    );
    expect(empty).toContain("Aucune voix gardée pour l'instant.");
  });

  test("says the same in English", () => {
    const html = renderPane({}, status(), "en");
    expect(html).toContain("Not installed.");
    expect(html).toContain("9.3 GB to download, 12.0 GB free.");
    expect(html).toContain(">Install</button>");
  });

  test("keeps the words plain: no pictograph, no em dash, no gradient or blur, buttons in view", () => {
    for (const lang of ["fr", "en"] as const) {
      const html = renderPane({}, status({ state: "ready", environment: true, voiceAvailable: true, voices: [kept] }), lang);
      expect(html).not.toMatch(NO_PICTOGRAPH);
      expect(html).not.toContain(EM_DASH);
      expect(html).not.toContain("backdrop-filter");
      expect(html).not.toContain("linear-gradient");
      expect(html.match(/class="btn btn-sm"/g)!.length).toBeGreaterThan(3);
    }
  });
});
```

(`ThinnySettings` joins the import from shared for the `renderPane` signature.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test ./packages/ui/tests/settings-tts.test.tsx`
Expected: FAIL (`VoicePaneBody`, `TtsStudio`, `TtsVoicesGroup` are not exported).

- [ ] **Step 3: The words**

In `packages/ui/src/settingsStrings.ts`, under the comment `// Voix` in `fr`, and the same keys in `en` (read the file again right before the edit; both tables must keep the same keys, and the strings keep the straight apostrophe, no em dash, no curly one):

| Key | fr | en |
|---|---|---|
| `ttsEngineLabel` | `Moteur` | `Engine` |
| `ttsStateMissing` | `Non installé.` | `Not installed.` |
| `ttsInstallSize` | `{needed} Go à télécharger, {free} Go libres.` | `{needed} GB to download, {free} GB free.` |
| `ttsInstallAction` | `Installer` | `Install` |
| `ttsInstallingLabel` | `Installation en cours` | `Installing` |
| `ttsStepEnvironment` | `Environnement Python` | `Python environment` |
| `ttsStepDownload` | `Téléchargement de {model}` | `Downloading {model}` |
| `ttsStateReady` | `Prêt` | `Ready` |
| `ttsReadyResident` | `Modèle en mémoire : {models}` | `Model in memory: {models}` |
| `ttsReadyIdle` | `Chargé à la demande` | `Loaded on demand` |
| `ttsVoiceMissing` | `Le modèle de la voix choisie n'est pas sur le disque : relance l'installation.` | `The model of the chosen voice is not on the disk: run the install again.` |
| `ttsErrorUv` | `uv manque : installe-le depuis https://astral.sh/uv, puis réessaie.` | `uv is missing: install it from https://astral.sh/uv, then try again.` |
| `ttsErrorDisk` | `Espace insuffisant : {free} Go libres, {needed} Go nécessaires.` | `Not enough room: {free} GB free, {needed} GB needed.` |
| `ttsVoiceLabel` | `La voix` | `The voice` |
| `ttsVoicePresetHint` | `voix pré-réglée` | `preset voice` |
| `ttsVoiceMineHint` | `mes voix` | `my voices` |
| `ttsListenAction` | `Écouter` | `Listen` |
| `ttsStyleLabel` | `Instruction de style` | `Style instruction` |
| `ttsStyleDesc` | `Une phrase qui teinte les voix pré-réglées : débit, ton, intention.` | `One sentence that tints the preset voices: pace, tone, intent.` |
| `ttsStylePlaceholder` | `Calme et clair, débit posé` | `Calm and clear, an even pace` |
| `ttsDesignGroup` | `Créer une voix` | `Create a voice` |
| `ttsDesignLabel` | `Description de la voix` | `Voice description` |
| `ttsDesignDesc` | `Décris la voix en une phrase : timbre, âge, ton, accent.` | `Describe the voice in one sentence: timbre, age, tone, accent.` |
| `ttsDesignPlaceholder` | `Une voix de femme chaleureuse et posée` | `A warm, calm female voice` |
| `ttsDesignAction` | `Créer un essai` | `Create a try` |
| `ttsDesignWorking` | `Création de l'essai...` | `Creating the try...` |
| `ttsDesignFailed` | `L'essai a échoué : {detail}` | `The try failed: {detail}` |
| `ttsDesignAgain` | `Autre essai` | `Another try` |
| `ttsKeepNameLabel` | `Nom de la voix` | `Voice name` |
| `ttsKeepAction` | `Garder cette voix` | `Keep this voice` |
| `ttsKeepDone` | `Voix gardée : {name}` | `Voice kept: {name}` |
| `ttsMineGroup` | `Mes voix` | `My voices` |
| `ttsMineEmpty` | `Aucune voix gardée pour l'instant.` | `No voice kept yet.` |
| `ttsUseAction` | `Utiliser` | `Use` |
| `ttsDeleteAction` | `Supprimer` | `Delete` |
| `ttsDeleteConfirm` | `Confirmer la suppression` | `Confirm deletion` |

- [ ] **Step 4: The hook**

Create `packages/ui/src/components/settings/useTtsStatus.ts`: one read of `api.getTtsStatus()` when the tab mounts, then a chain of `setTimeout`, 2000 ms while the last status has `installing`, 15000 ms otherwise; `reload` reads once and returns the new status; a failed read keeps the previous status and schedules again; the cleanup clears the timer and stops an out-of-date read from writing state (the `active` flag of `useServicesStatus`).

- [ ] **Step 5: The pane**

Rewrite `packages/ui/src/components/settings/VoicePane.tsx` around the structure of the Interfaces block. The first group (mode and the two switches) and the last group (microphone) keep their exact JSX of today; the three new parts follow the walk at the head of the task. Points the implementer must not miss:

- The numbers of the tab: `const gb = (bytes: number) => gigabytes(bytes).toFixed(1).replace(".", lang === "fr" ? "," : ".");` and `const needed = gb(status.totalBytes - status.downloadedBytes);`, `const free = status.diskFreeBytes === null ? null : gb(status.diskFreeBytes);`; when `free` is null the description shows `ttsStateMissing` alone.
- The model label of the progress comes from `TTS_MODELS.find((m) => m.key === status.progress?.label)?.label ?? status.progress?.label`; the resident names from `TTS_MODELS.filter((m) => status.resident.includes(m.key)).map((m) => m.label).join(", ")`.
- The select of the voice: options built from `QWEN_SPEAKERS.map((speaker) => ({ value: ttsVoiceValue({ kind: "preset", speaker: speaker.id }), label: speaker.name, hint: s("ttsVoicePresetHint") }))` then `status.voices.map((voice) => ({ value: ttsVoiceValue({ kind: "designed", voiceId: voice.id }), label: voice.name, hint: s("ttsVoiceMineHint") }))`. When a kept voice is the current one and its id is no longer in the list, `parseTtsVoice` still shows the raw value: add a last option for the current value when none matches. `ConsoleSelectOption` carries `hint?: string` (`packages/ui/src/components/ConsoleSelect.tsx`): the hint per option stands, and no component shared with other tabs changes.
- `TtsStudio` holds the name field in its own `useState` (a plain field, not `useDraft`: nothing is saved until "Garder cette voix"); the description lives in the parent so the examples can fill it.
- The delete arms per voice: `armedId` in the body, set on the first click, cleared when another voice is armed or after the deletion.
- No new icon, no gradient, no blur, no badge; the buttons use `btn btn-sm` and stay in view; every note goes through `SettingRow note` or `SettingNote`.

- [ ] **Step 6: The one CSS rule**

In `packages/ui/src/console.css`, beside the settings block (search `.set-note`), add:

```css
.tts-progress {
  display: flex;
  width: 160px;
  height: 4px;
  overflow: hidden;
  background: var(--console-well);
  border-radius: var(--radius-pill);
}

.tts-progress > span {
  display: block;
  height: 100%;
  background: var(--signal-yellow);
  border-radius: var(--radius-pill);
}
```

No transition, no border, no raw colour: the checks of `design-system.test.ts` stay green.

- [ ] **Step 7: Run the tests**

Run: `bun test ./packages/ui/tests/settings-tts.test.tsx ./packages/ui/tests/settings-panel.test.tsx ./packages/ui/tests/design-system.test.ts ./packages/ui/tests/voice-helpers.test.ts`
Expected: all pass.
Run: `bun run typecheck`
Expected: clean on the three packages.

---

### Task 6: The README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Extend the section of the voice**

Read `README.md` again right before the edit (another session writes it too) and find the section part 1 added (search `Qwen3-TTS`; if it is not there yet, wait for part 1's Task 7 or write the section beside the voice paragraphs around line 75). Append a subsection in French, in the style of the file (no emoji, no em dash, no badge):

- **Dans l'application.** La voix se choisit dans Réglages, onglet Voix : "Voix du Mac" (la voix du système), "Qwen3-TTS" (une voix locale du démon, installée depuis l'onglet, 9,3 Go) ou "En ligne". Avec Qwen3-TTS, chaque réponse est découpée en phrases et parlée par le moteur local, la phrase suivante étant préparée pendant que la courante sonne ; si le moteur manque, la voix du macOS prend la réponse en charge. Le bouton "Écouter" fait entendre la voix choisie, le studio "Créer une voix" décrit une voix en une phrase, l'essaie et la garde sous un nom ; les voix gardées restent dans l'onglet, on les écoute, on les utilise, on les supprime. Une tentative non gardée est effacée par le démon au bout d'un jour.

- [ ] **Step 2: Check the tree**

Run: `bun run typecheck`
Expected: clean (a README change breaks nothing; the run proves it).

---

### Task 7: The suite, the rehearsal, the deployment, the verification

**Files:** none created, beside the subsection of Task 6 already in place.

- [ ] **Step 1: Run everything**

Run: `bun run typecheck`
Expected: clean on the three packages.
Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/native-voice.test.ts`
Expected: seventeen lines, all `ok`.
Run: `bun run test`
Expected: all green. If the single run dies at the swap limit of the Mac (`sysctl vm.swapusage`), run the packages apart: `bun test --timeout 20000 ./packages/shared/tests ./packages/ui/tests`, then the daemon by slices of files.
Run: `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`
Expected: green (on the bundle in service, before the deployment).

- [ ] **Step 2: Build the whole bundle**

Read `startedAt` in `~/.thinnytt/daemon.json` (through `jq 'del(.token, .hookSecret)'`), the dates of `dist/ThinnyTT.app/Contents/Resources/thinny-daemon`, of `Contents/Resources/ui` and of `Contents/MacOS/ThinnyShell`, and the ledger of the other session (`.superpowers/sdd/2026-12-16-project-steering-2-actions/progress.md` and the ones after, the qwen3-tts-1 one included): if it is building or deploying, wait for its end.

Part 2 changes the shell, so the deployment needs the full build of `scripts/build-app.sh`. The script: checks `clang`, `bun`, `codesign`, `iconutil`; wipes `dist/ThinnyTT.app` and rebuilds it whole: the interface (`bun run --cwd packages/ui build`), the daemon compiled standalone into `dist/thinny-daemon` then copied into Resources, the native shell compiled by clang over `macos/ThinnyShell/src/*.m` into `Contents/MacOS/ThinnyShell`, the helper `thinny-cua`, the icon generated by a small clang tool, the ACP bridge assembled under `Resources/zcode-acp`, the build stamp, `Info.plist`, then the ad hoc signature with the identifier `com.thinnytt.app` and its verification. The script prints no duration: time it (`time bash scripts/build-app.sh`); the earlier ledger of steering-2 shows a daemon and interface build done in minutes, and this script adds the two clang builds, the icon and the ACP bundling.

Order matters: the script wipes the bundle in service, so the backup comes first and the app is stopped before the script runs.

1. `cd /Users/anthonybailly/Projects/ThinnyTT && ditto dist/ThinnyTT.app "dist/backup/ThinnyTT-before-qwen-tts-2-$(date +%Y-%m-%d-%H%M).app"`
2. Only if no session driven by the daemon is running or waiting: `GET /api/sessions?activeOnly=true` on the live daemon (its token read by `$(jq -r '.token' ~/.thinnytt/daemon.json)` into a shell variable, never printed; a session with the origin `discovered` is his own and survives).
3. Stop by pid: the `pid` of `daemon.json` is the daemon; its parent is the shell. `TERM` the shell, then the daemon a second later.
4. `cd /Users/anthonybailly/Projects/ThinnyTT && time bash scripts/build-app.sh`
5. Prove the new code is inside what was built:

```bash
/usr/bin/grep -a -c -F "Qwen3-TTS synthesis refused" dist/ThinnyTT.app/Contents/MacOS/ThinnyShell
/usr/bin/grep -a -c -F "api/tts/(drafts" dist/ThinnyTT.app/Contents/MacOS/ThinnyShell
/usr/bin/grep -a -c -F "speakReplyInBrowser" dist/ThinnyTT.app/Contents/Resources/ui/assets/"$(ls dist/ThinnyTT.app/Contents/Resources/ui/assets | /usr/bin/grep '\.js$' | head -1)"
```

Expected: 1 or more on each of the first two (the bridge and the regex of the preview are in the shell); the third finds the client of the voice in the script of the page (or search the assets folder with `/usr/bin/grep -r -l` when the file name differs).

- [ ] **Step 3: Rehearse before the relaunch**

Rehearse the daemon on a fake home (an empty base; nothing of the user is read; the engine says `missing` there):

```bash
mkdir -p /tmp/thinny-tts-2/home && env -i HOME=/tmp/thinny-tts-2/home PATH=/usr/bin:/bin THINNY_DB_PATH=/tmp/thinny-tts-2/x.sqlite THINNY_PORT=47998 THINNY_TOKEN=tts2-rehearsal THINNY_WRITE_DAEMON_JSON=false THINNY_UI_DIR=dist/ThinnyTT.app/Contents/Resources/ui dist/ThinnyTT.app/Contents/Resources/thinny-daemon
```

in the background, then:

```bash
curl -s -H "Authorization: Bearer tts2-rehearsal" http://127.0.0.1:47998/api/tts
curl -s -o /dev/null -w "%{http_code}\n" -X POST -H "Authorization: Bearer tts2-rehearsal" -H "Content-Type: application/json" -d '{"text":"Bonjour."}' http://127.0.0.1:47998/api/tts/synthesize
```

Expected: the state `missing`, then 503 with `engine_missing`: the state of the tab that a browser will be driven through later. Never call `POST /api/tts/install` on the rehearsal daemon: `uv` is looked for in `/opt/homebrew/bin` and `/usr/local/bin` too, so the real `uv` of the owner would be found, a Python environment and 471 MB of packages would be written under `/tmp`, and the installation would stop only at `disk_full`. The states `installing` and `error` are proven by the static tests of Task 5. Stop the rehearsal daemon with the task stopper (leave `/tmp/thinny-tts-2` for the driven browser, delete it at the end of the task).

The shell itself is rehearsed by the native suite (Step 1) and by hand after the relaunch: a GUI app is not driven headless here.

- [ ] **Step 4: Relaunch and verify what runs**

1. `open dist/ThinnyTT.app`
2. `curl -s http://127.0.0.1:47321/health` answers a `build.builtAt` within minutes.
3. `bun test /Users/anthonybailly/Projects/ThinnyTT/tests/e2e-bundle.test.ts`: green on the new bundle.
4. On the live daemon, the token in a shell variable, never printed:
   - `GET /api/settings`: the three fields of the voice with their values of before (nothing moved);
   - `PATCH /api/settings {"voiceMode":"qwen"}`: 200; `PATCH {"voiceMode":"local"}` at the end of the checks, or leave it on `qwen` if he wants to hear it (say which in the report);
   - `POST /api/tts/synthesize {"text":"Bonjour, je suis Thinny. Voici ma voix.","language":"fr"}`: 200, `audio/wav`, a duration over 1000 ms; the file is checked once with `afinfo` (its format and its duration: no sound is played, the microphone of the app may be armed). Hearing the voice is his;

```bash
TOKEN="$(jq -r '.token' ~/.thinnytt/daemon.json)"; curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"text":"Bonjour, je suis Thinny. Voici ma voix.","language":"fr"}' http://127.0.0.1:47321/api/tts/synthesize -o /tmp/thinny-tts-2/sample.wav && afinfo /tmp/thinny-tts-2/sample.wav
```

   - The reply spoken by the shell: with `voiceMode` at `qwen`, a reply of the assistant (an order sent from the console of the app) is spoken sentence by sentence with the engine. The proof is in the daemon: its log holds the requests `POST /api/tts/synthesize` answered 200, one per sentence and in order, and `GET /api/tts` shows `resident` with the model of the current voice and `queued` back to 0. The cut between two sentences and the fallback to the voice of macOS are proven by the native suite (the lines `qwen cut reply falls` and `qwen fallback to mac voice` of the driver) and by the rehearsal daemon (a synthesis answered 503 `engine_missing`): the folder of the engine of the owner is never renamed nor moved for a check.

- [ ] **Step 5: Verify the tab Voix in a driven browser**

Reuse the relay recipe of the previous deployments (steering-1 Task 12 Step 5, and the ledger of steering-2): a throwaway relay page under `/tmp` that loads the console of the live daemon with the token injected, the token read into a shell variable and never printed, and no command that echoes a URL carrying it (the lesson written in the ledger of steering-2: a token reached a tool output once that way).

In the driven browser, on the live console, tab Voix (settings, then Voix):

1. With the live daemon (the engine installed): the segment shows the three modes; pick "Qwen3-TTS": the state "Prêt", the model in memory or "Chargé à la demande", the select with the nine voices and their hints, the style field, the studio, "Mes voix"; click "Écouter": the voice sounds (the shell fetches and plays, no request of the page carries the token in its URL: check the network panel of the driven browser for it).
2. In the studio: type a description (or press an example), "Créer un essai": the note "Création de l'essai...", then the sample plays; "Autre essai" once; a name; "Garder cette voix": the voice joins "Mes voix"; "Utiliser": the select follows; "Supprimer" twice: the line goes, and the current voice falls back to the preset (the select shows it).
3. On the rehearsal daemon instead (same driven browser, the address of `/tmp/thinny-tts-2`, port 47998): the tab with `voiceMode` at `qwen` shows "Non installé." with the sizes and "Installer", and "Écouter" changes nothing (the daemon answers 503). The states `installing` and `error` are proven by the static tests of Task 5.
4. No overflow at 1440, 1200 and 900 px; nothing flashes in: the tab renders at once.

Delete the relay, its file and the browser context afterwards; delete `/tmp/thinny-tts-2`. Keep the backup in `dist/backup/` until he has heard the voice.

- [ ] **Step 6: Tell him**

In French: what speaks now (a reply of the shell sentence by sentence with the engine, the fallback to the voice of macOS, the stop), what the tab shows (the state, the voice, the style, the studio, the kept voices), what was verified (the native suite, the driven browser on the live daemon and on the rehearsal one, the audio checked with `afinfo`, the reply of the shell proven by the log of the daemon: nobody can hear it for him), what was not (the sound itself of a reply in the shell: he hears it at his first reply), and that nothing is committed.

---

## Decisions of this plan, and where to change each

18. **The two native actions are `playAudio` (new) and `speak` (unchanged).** The trial of the studio and the samples of "Mes voix" go through `playAudio` with a path the daemon serves; "Écouter" of the current voice goes through the existing `speak` action, which now routes to the Qwen pipeline. No `draft` parameter was added to `speak`: the attempt is heard as audio, not synthesized again. Cost if wrong: a `draft` on `speak` would re-synthesize what the daemon already holds, eleven seconds of model time per click; to add it, extend the body of `synthesizeQwenSpeech` and the pipeline's first request only.
19. **The path check lives in `VoiceController` (`playPreviewFromPath:`), not in `MainWindowController` or `AppDelegate`.** The controller owns the players and the bridge, and the driver compiles it: the regex is tested. Cost if wrong: moving the check to the delegate takes it out of the native suite; keep at least one of the two.
20. **The regex accepts exactly the two route shapes**: `^/api/tts/(drafts/[1-9][0-9]{0,9}-(fr|en)\.wav|voices/[A-Za-z0-9-]{1,64}/sample\.wav)$`. The id class is the one the daemon route already uses. Cost if wrong: a wider class would let the shell fetch any daemon path with its token; a narrower one would refuse a draft name the daemon accepted.
21. **The pipeline keeps one request in flight, one pending buffer and one generation counter.** A sentence fetched while another plays is held in `qwenPending` and played at the finish of the current player; `stopSpeaking` and the fallback bump `qwenGeneration` so any completion already out falls. Cost if wrong: two requests in flight would need an ordered queue in the controller; a missing generation would let a stopped reply speak its last sentence seconds later.
22. **A preview follows the rule of `speakText` towards the microphone, and never covers a reply.** With the microphone armed, it is refused when listening is not continuous (the order being taken wins) and pauses it otherwise; it holds the state "speaking" from the first note to the last, so a re-arm of the microphone already scheduled stands down; it is refused while a reply is spoken; and it always ends through `endPreview` (state back to `idle`, microphone re-armed when it stays armed), because a stop tells no delegate. Cost if wrong: a sample heard by the microphone and taken for an order, or a microphone left down after a preview.
23. **The refusal codes the shell reacts to are `engine_missing` and `model_missing`**, read from the `TtsCode` of the error the bridge builds. `timeout` and `engine_busy` skip the sentence; the voice of macOS never takes a reply in the middle. Cost if wrong: a fallback mid-reply would restart the whole text over what already sounded.
24. **The page client lives in a new `tts-client.ts`; `api.ts` gains the six route functions only.** The playback (fetch, blob, `Audio`) is testable without the `api` object's internals. Cost if wrong: putting it in `api.ts` makes the file heavier and the imports circular (`tts-client` imports `api`).
25. **The browser reply chain is sequential, one sentence at a time**, each fetched when the previous ends, and falls back to the browser voice only when nothing sounded yet. Cost if wrong: fetching all sentences first would delay the first sound by the whole synthesis.
26. **The select of the voices is the flat `ConsoleSelect` with a hint per option** ("voix pré-réglée" / "mes voix"), no optgroup: the component has no groups. Cost if wrong: adding optgroups to `ConsoleSelect` touches a shared component used elsewhere.
27. **The tab splits into `VoicePane` (hook) + `VoicePaneBody` + `TtsStudio` + `TtsVoicesGroup`**, all exported, so the static tests render each part in each state without a browser, like `ServicesPaneBody`. Cost if wrong: a single component with internal phases could only be tested through a DOM.
28. **The polling reads every 2 s while installing, every 15 s otherwise**, one read when the tab opens, `reload` reading once; no pause when the tab hides (the tab is mounted only while open). Cost if wrong: a shorter idle interval would keep the worker's status read spinning for nothing.
29. **The studio's language follows the settings**: `en` when `settings.language === "en"`, else `fr`; `auto` counts as `fr`. Cost if wrong: a voice described in French heard with an English sample, or the reverse; one ternary to change.
30. **The mode option `qwen` is added to AssistantThread's private copy as well**, so the header of the thread shows the same three choices and never shows no selection. Cost if wrong: dropping it leaves the header with two choices and a `qwen` setting invisible there; it is one array.
31. **The words of the tab live in `settingsStrings.ts`; only the three mode names and `qwenVoice` live in `i18n.ts`** (they predate the strings file and are reused by the thread). Cost if wrong: a key in the wrong table fails the parity test of `settings-panel.test.tsx`.
32. **The numbers of the tab carry one decimal, with the comma in French**, formatted in the pane from `gigabytes`. Cost if wrong: a locale call would differ between the two builds; the test pins "9,3" and "9.3".
33. **The whole Qwen group (engine, voice, style), the studio and "Mes voix" render only once the status answered and while the mode is `qwen`**, so the tab claims nothing before the daemon answered. Cost if wrong: a "Non installé" shown before any answer would be a claim the daemon never made.
34. **A refused preview path is silent** (the voice log only): the page cannot learn of it (`postMessage` answers nothing). Cost if wrong: adding a reply channel means a new `CustomEvent` and a listener in `tts-client`; the page would then be able to say "inaudible" instead of doing nothing.
35. **The tab composes the sentences of `uv_missing` and `disk_full` in the language of the page** (`ttsErrorUv`, `ttsErrorDisk` with the numbers of the status); any other code shows the sentence of the daemon, which writes in English. Cost if wrong: a sentence in English for another error of the disk; two strings to move into the daemon.
36. **A reply cut in the Qwen pipeline gives the microphone back** (`stopSpeaking` calls `resumeListeningIfContinuous` when a reply was under way). The cloud path of today does not: a lead, unchanged here. Cost if wrong: a microphone that re-arms after a deliberate stop; one `if` to remove.
37. **The rehearsal never calls the installation, and nothing of the engine of the owner is renamed nor moved for a check.** `uv` would be found on his Mac and 471 MB written under `/tmp`; the cut and the fallback are proven by the native suite. Cost if wrong: the states `installing` and `error` are seen in a browser by him alone.
38. **The audio of a synthesis is checked with `afinfo`, never played by `afplay` during the checks**: the microphone of the app may be armed, and nobody can hear it for him. Cost if wrong: none.

## Open questions of the writer, resolved by the controller

1. The sentences of the table of errors: the daemon of part 1 stores a code and an English sentence; the tab composes `uv_missing` and `disk_full` itself (decision 35).
2. The header of the assistant thread keeps its third mode (decision 30 stands): the two places show the same three choices.
3. A preview clicked while the microphone is armed follows `speakText` (decision 22 amended): refused without continuous listening, pausing otherwise, and never over a reply.
