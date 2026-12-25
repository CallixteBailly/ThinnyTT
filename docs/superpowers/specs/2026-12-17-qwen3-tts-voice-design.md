# Qwen3-TTS voice: design

Date: 2026-12-17. Status: decided in autonomy, on the word of the owner ("je te donnes les droits de prendre tout les décision"). The implementation plans are two, one per part that ships on its own, in this order: `docs/superpowers/plans/2026-12-17-qwen3-tts-1-engine.md` (the engine in the daemon) then `docs/superpowers/plans/2026-12-17-qwen3-tts-2-voice-tab.md` (speaking in the shell and the page, the tab Voix).

## Request

Verbatim, 2026-12-17:

> utilise Qwen3-TTS (version 1.7B-VoiceDesign et la possibilité de  CustomVoice)  fait un plan je te donnes les droits de prendre tout les décision
>
> /goal  ensuite fait l'implementation jusqu'a la finalisation des feature

## How it is read

| What he asks | What exists today | What this design adds |
|---|---|---|
| Use Qwen3-TTS, the 1.7B VoiceDesign model | Nothing local but the voice of macOS (`AVSpeechSynthesizer`, `macos/ThinnyShell/src/VoiceController.m:1137-1232`). He finds it robotic: one French voice installed, of quality 1. | A local neural engine in the daemon: three Qwen3-TTS models in 8 bits run by MLX on the Apple chip, installed from the settings, spoken sentence by sentence. |
| The possibility of CustomVoice | A cloud synthesis by key API (`synthesizeSpeech`, `packages/daemon/src/voice.ts:84`), OpenAI or ElevenLabs, used by the shell when `voiceMode` is `cloud`. | The nine preset voices of CustomVoice, with an instruction of style. |
| VoiceDesign | Nothing. | A studio in the tab Voix: a voice described in a sentence, heard at once, kept under a name, spoken every day. A kept voice is stable from one reply to the next (cloned from its sample by the Base model). |

## Facts the design rests on

Read in the tree on 2026-12-17 (branch `feat/dsh-harness-features`), and measured on his Mac (Apple M3 Max, 36 GB, macOS 26.3.1).

The voice today:

- The shell speaks: `speakText:language:` (`VoiceController.m:1088`) strips emoji, pauses an armed microphone, then either asks the daemon for audio (`cloud`, one request for the whole text, played by `AVAudioPlayer`) or speaks through the system synthesizer, sentence by sentence (`splitIntoSpeakableSentences`, `VoiceController.m:1234`). The reply comes as `assistant.speak` (`AppDelegate.m:615-641`), deduplicated on `speakId`.
- The daemon emits one `assistant.speak` per reply with a `speechText` cleaned by `toSpeechText` (`packages/daemon/src/assistant.ts:282`): no cap, no emoji, no Markdown.
- The settings: `voiceMode: "local" | "cloud"` (`packages/shared/src/index.ts:47`), the tab Voix has two groups (`packages/ui/src/components/settings/VoicePane.tsx`). In a plain browser the page speaks with `speechSynthesis` (`packages/ui/src/api.ts:1651`); inside the shell the page asks it through the bridge (`speakViaShellOrBrowser`, `api.ts:1640`).
- The settings are one JSON row merged with the defaults (`db.ts:2852`): a field added with a default needs no migration.

Qwen3-TTS (official repository, and the port read line by line):

- Three variants of 1.7B on Hugging Face: VoiceDesign (a voice from a description), CustomVoice (nine speakers and an instruction of style), Base (a voice cloned from a reference of three seconds or more). Ten languages with French. Apache 2.0.
- The official package wants CUDA and FlashAttention. On an Apple chip the road is `mlx-audio` (0.6.12 of 2026-12-15, Python 3.11 or later, no PyTorch): `load_model`, then `generate_custom_voice(text, speaker, language, instruct)`, `generate_voice_design(text, instruct, language)` and `generate(text, ref_audio, ref_text, lang_code)` for Base. Weights converted and quantized by `mlx-community`.
- In this port a designed voice cannot be saved as a prompt for CustomVoice. A voice created is reused either by sowing the generation with a fixed seed, or by cloning its sample with Base.

Measured (8 bits, `mlx-community/Qwen3-TTS-12Hz-1.7B-*-8bit`, 24 kHz):

| What | Result |
|---|---|
| Size | CustomVoice 3 080 141 538 bytes, VoiceDesign 3 080 140 867, Base 3 104 158 788: 9.26 GB in all. The environment Python weighs 471 MB. |
| Load | 15 s the first time (the kernels of Metal compile), 1 to 3.4 s after. 1.9 to 3.3 GB in memory. |
| CustomVoice, French | 8 s of speech in 2.2 to 3 s once warm (0.31 to 0.37 of the duration), "D'accord." in 0.4 s. |
| Base with a reference of 11 s | 0.7 to 1.0 of the duration: the first sentence of a reply is ready in 2 to 5 s. |
| A preset speaker from one text to another | Resemblance of speaker 0.72 to 0.78 (spread 0.04 to 0.05). |
| A voice created by VoiceDesign alone, same seed, six texts | 0.63 (spread 0.11): the same as other seeds (0.59 to 0.63). For none of the six is the nearest sample one of the same seed: the seed does not pin the voice. |
| The same voice cloned by Base from its kept sample | 0.84 (spread 0.03), 0.88 against its sample. The same sentence with the same seed gives the same audio (1.00). |
| Two different voices | 0.25 to 0.55. |

The resemblance is the cosine of a speaker embedding (WeSpeaker resnet34) between samples; it says whether two sentences sound like one person.

## Approaches considered

**The runtime.** The official package needs an NVIDIA card. A port of the community, `mlx-audio`, runs the three variants on his chip at the speeds above. Taken: MLX, with `mlx-audio` pinned to 0.6.12.

**A kept voice, stable or not.** VoiceDesign alone, even with a seed, gives a family of voices: from one sentence to the next the timbre drifts as much as between two draws, and more than between two sentences of a preset speaker. Cloning the kept sample with Base costs a third model (3.1 GB) and gives a steadier voice than a preset one. Taken: three models. A kept voice is spoken by Base; VoiceDesign serves the studio alone.

**The precision.** 8 bits (9.26 GB) against 4 bits (6.9 GB): the disk of the owner was full (5.1 GB free before this round), but a voice is heard every day and a quantization too strong shows in a model of speech. Taken: 8 bits.

**One audio for a reply, or sentence by sentence.** One audio means waiting for the whole synthesis before the first sound (6 s for a reply of 20 s). A stream of chunks means a player fed by chunks in the shell. Sentence by sentence, with the next one fetched while the current one plays, gives the first sound after one sentence and reuses the splitter and the player the shell already has. Taken: sentence by sentence.

**Where the engine lives.** Inside the bundle would put 9 GB in `ThinnyTT.app` and a Python runtime in a signed app. Beside, under `~/.thinnytt`, it is installed from the settings and never enters a backup of the bundle. Taken: beside.

## The design

### The engine in the daemon

`packages/daemon/src/tts.ts` holds `TtsEngine`: it installs the engine, starts and watches the worker, queues the requests, and speaks.

- **Home of the engine**: `~/.thinnytt/tts-engine/`: `venv/` (Python 3.12 made by `uv`, with `mlx-audio==0.6.12`), `qwen_worker.py` (written from the source embedded in the daemon). The models stay in the cache of Hugging Face (`~/.cache/huggingface/hub`, or `HF_HUB_CACHE`, or `HF_HOME/hub`).
- **Installed** means: the environment answers `hello` and the three models are on the disk. A model is on the disk when a folder of its `snapshots` holds `model.safetensors`, `config.json` and `speech_tokenizer/model.safetensors`.
- **States**: `missing` (not installed), `installing`, `ready`, `error` (the last install or the last request failed: one sentence says why).
- **The worker** is one Python process, started on demand, spoken to in JSON lines on its standard input and output (the protocol is below). One request at a time; the requests wait in a queue of eight; beyond, the route answers 429.
- **Models in memory**: at most two, the least recently used leaves first. A model is loaded when a request needs it. After 30 minutes without a request the daemon unloads them (the worker stays: it weighs little). When the daemon starts, and each time the settings make Qwen3-TTS the engine or change the current voice, the model of the current voice is loaded in the background (`prewarm`), so the first reply does not wait for a load.
- **Timeouts**: `hello` 60 s (the first import of the libraries is slow), a load 120 s, a synthesis 120 s. A request that times out kills the worker; the next request starts it again. Three workers dead within five minutes put the state in `error` (`worker_crashed`); the next request that succeeds clears it.
- **A synthesis receives a seed** drawn by the daemon: the sample of a voice is kept with its seed (the same seed gives the same audio again), a reply gets a fresh one each time.

### The worker (protocol)

`packages/daemon/tts/qwen_worker.py`, embedded in the binary of the daemon (`import workerSource from "../tts/qwen_worker.py" with { type: "file" }`, proven on Bun: the text is read from a binary started elsewhere).

Launched as `python qwen_worker.py --out <dir> --max-resident 2`. One JSON object per line:

```
request   {"id": "7", "method": "hello", "params": {}}
answer    {"id": "7", "ok": true, "result": {...}}
          {"id": "7", "ok": false, "error": {"code": "model_missing", "message": "one line"}}
notice    {"event": "log", "level": "info", "message": "one line"}}
```

| Method | Params | Result |
|---|---|---|
| `hello` | none | `{ python, mlxAudio, mlx }` (versions) |
| `status` | none | `{ models: { custom_voice: { present, path }, voice_design: {...}, base: {...} } }` (nothing is loaded) |
| `load` | `{ model }` | `{ model, loadMs }`; loads it unless it is in memory |
| `unload` | `{ model? }` | `{ resident: [...] }`; without a model, everything leaves |
| `synthesize` | CustomVoice: `{ model: "custom_voice", text, language, speaker, instruct?, seed }` | `{ path, sampleRate: 24000, durationMs, elapsedMs, tokens }` |
| | VoiceDesign: `{ model: "voice_design", text, language, instruct, seed }` | the same |
| | Base: `{ model: "base", text, language, refAudio, refText, seed }` | the same |
| `quit` | none | no answer; the worker exits with 0 |

- `language` is the name Qwen uses (`French`, `English`). The seed is sown before each synthesis. The audio is a WAV, mono, PCM 16 bits, 24 kHz, written in `--out`.
- The standard output carries the protocol alone: the libraries log on the standard error, the bars of progress are off.
- Exit codes: 0 on `quit`, 2 on a line that is not a request, 3 on an exception nobody caught. A synthesis that fails answers `ok: false` and the worker lives on.
- `python qwen_worker.py --download <model>` downloads one model and exits: the installer uses it.
- `python qwen_worker.py --selftest` answers `hello` and `status` on a fake input and exits: the suite of the daemon runs it when the environment of the engine is installed, and skips it otherwise.

### Installation

`POST /api/tts/install` starts it; `GET /api/tts` and the tab Voix read its progress; `DELETE /api/tts/install` stops it.

1. `uv` is looked for in `PATH`, `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. Absent: the error `uv_missing` says where to get it (it is on his Mac).
2. The disk must hold what is left to download plus 1 GB. Otherwise `disk_full`, with the bytes free and the bytes needed.
3. The environment: `uv venv --python 3.12 <home>/venv` when it is absent.
4. The package: `uv pip install --python <venv>/bin/python mlx-audio==0.6.12` when `mlx_audio` is absent or of another version.
5. The worker is written when its content on the disk differs from the embedded source.
6. Each model absent is downloaded with `--download`. The daemon measures the bytes in the folder of the model every 500 ms and gives the fraction of the 9.26 GB.
7. The models are read again: the state is `ready`, or `error` with the reason.

A step that fails stops there and leaves what was downloaded: a new call picks up where it stopped.

### The voices

- **The preset voices**: the nine speakers of CustomVoice (`serena`, `vivian`, `uncle_fu`, `ryan`, `aiden`, `ono_anna`, `sohee`, `eric`, `dylan`), each with a name and a line in French and in English. An instruction of style (`ttsInstruct`, at most 200 characters, empty by default) goes with them: "Calme et clair, débit posé".
- **The created voices**: in the studio, a description (1 to 400 characters) and a language give a sample: VoiceDesign says a fixed text of about eleven seconds (`TTS_REFERENCE_TEXT`), with a seed drawn for the attempt. The owner hears it; "Autre essai" draws another seed; "Garder cette voix" keeps the sample and its description, its language and its seed under a name (1 to 40 characters).
- **A created voice speaks through Base**: the kept sample is its reference, the fixed text its transcript. The reply may be in the other language: the model clones across languages.
- **The current voice** is a setting, `ttsVoice`: `preset:<speaker>` or `designed:<id>`. By default `preset:vivian`.
- A created voice is deleted from its line (two clicks). If it was the current voice, the current voice comes back to the default.

### Speaking a reply

- **In the shell**, with `voiceMode` at `qwen`: `speakText:language:` splits the text as today, then asks the daemon for each sentence (`POST /api/tts/synthesize`, `{ text, language }`: the daemon speaks with the current voice). The first sentence is asked at once; while one plays, the next one is asked. The state is `speaking` from the first request to the last note, so the armed microphone stays down. `stopSpeaking` forgets what waits (a counter makes a late answer fall).
- **The fallback**: when the first sentence fails, whatever the reason (the engine not installed, a model missing, a worker that failed, a timeout, a queue full), and nothing was played yet, the shell speaks the whole text with the voice of macOS, once per reply. A sentence that fails later is skipped. (Shipped on 2026-12-18 on any failure of the first sentence, as decision 9 says; the two plans narrowed it to the engine gone, which left a reply silent on a timeout.)
- **A preview** (a sample heard in the tab Voix): the page asks the shell to play an audio of the daemon (the native action `playAudio` with a path); the shell fetches it with its token and plays it with the player of the controller. In a plain browser the page fetches the audio with its token and shows it in an audio element.
- **In a plain browser**, with `voiceMode` at `qwen`: the page fetches each sentence and plays it; the voice of the browser takes over when the engine is not installed.

### The tab Voix

`VoicePane.tsx`, two groups today, becomes:

1. **Mode vocal**: three choices: "Voix du Mac", "Qwen3-TTS", "En ligne" ("Mac voice", "Qwen3-TTS", "Cloud"). Then the two switches of today.
2. **Qwen3-TTS**, shown when the engine is chosen:
   - its state on one row: not installed (the size to download and the space free, the button "Installer"), the progress while it installs (the step, the model, a bar), ready (the model in memory or "chargé à la demande"), the error and "Réessayer".
   - **La voix**: the select of the console with "Voix pré-réglées" (nine) and "Mes voix" (the created ones), and "Écouter" (a sentence in the current voice).
   - **Le style**: a field for `ttsInstruct`, shown for a preset voice alone.
3. **Créer une voix**: a field for the description, three examples that fill it, the button "Créer un essai". While the sample is made (5 to 15 s): "Création de l'essai...". Then the sample plays in the shell, and the buttons "Écouter" and "Autre essai" stand, with a field for a name and "Garder cette voix".
4. **Mes voix**: one line each (name, description): "Écouter" (the kept sample), "Utiliser", "Supprimer" (the first click arms it: "Confirmer la suppression").
5. **Microphone**: the group of today, unchanged.

The page reads `GET /api/tts` when it opens the tab, every 2 s while the engine installs and every 15 s otherwise.

## Data

**Settings** (three fields added to `ThinnySettings`, each with a default):

| Field | Type | Default | Rule |
|---|---|---|---|
| `voiceMode` | `"local" | "qwen" | "cloud"` | `"local"` | one of the three |
| `ttsVoice` | `string` | `"preset:vivian"` | `preset:<speaker>` with a known speaker, or `designed:<id>` |
| `ttsInstruct` | `string` | `""` | at most 200 characters |

`PATCH /api/settings` refuses a value that breaks a rule (400): the daemon validated none of its settings so far; these three are checked.

**The table `tts_voices`** (created with the others; bound parameters only):

| Column | Type | Content |
|---|---|---|
| `id` | TEXT, primary key | a UUID |
| `name` | TEXT | 1 to 40 characters |
| `description` | TEXT | 1 to 400 characters |
| `language` | TEXT | `fr` or `en`: the language of the sample |
| `seed` | INTEGER | the seed of the kept sample |
| `created_at` | TEXT | ISO 8601 |

**Files** under `~/.thinnytt/tts/`:

- `voices/<id>.wav`: the kept sample of a created voice (its reference).
- `drafts/<seed>-<language>.wav` and `.json` (`{ seed, description, language, createdAt }`): an attempt not kept yet. A draft older than a day is deleted when the daemon starts.
- `tmp/`: the audio of a synthesis, deleted once read.

## Routes

All under `/api/tts`, with the token of the daemon as the rest of the API. A paired phone is refused everything under `/api/tts` (`isRemotePathAllowed`).

| Route | Does | Answers |
|---|---|---|
| `GET /api/tts` | The state of the engine (`TtsStatus`) | 200 |
| `POST /api/tts/install` | Starts the installation | 202; 409 `install_running` |
| `DELETE /api/tts/install` | Stops it | 200 |
| `POST /api/tts/synthesize` | Speaks a text (1 to 1000 characters). Body: `{ text, language?, voice?, draft? }`. Without `voice`: the current voice. `draft`: an attempt not kept yet. | `audio/wav`; 503 `engine_missing`, `model_missing`, `worker_failed`; 504 `timeout`; 429 `engine_busy` |
| `POST /api/tts/design` | Makes an attempt. Body: `{ description, language? }` | 201 `{ draft, seed, durationMs, elapsedMs }` |
| `GET /api/tts/drafts/<draft>.wav` | The audio of an attempt | `audio/wav`; 404 |
| `GET /api/tts/voices` | The created voices | 200 `{ voices }` |
| `POST /api/tts/voices` | Keeps an attempt. Body: `{ name, draft }` | 201 `{ voice }`; 400; 404 `draft_missing` |
| `GET /api/tts/voices/<id>/sample.wav` | The kept sample | `audio/wav`; 404 |
| `DELETE /api/tts/voices/<id>` | Forgets a voice | 200 `{ voices }`; 404 |

The name of a draft is checked (`^[1-9][0-9]{0,9}-(fr|en)$`) and the id of a voice is a UUID: no path is built from anything else.

## Rules, each a pure function with its test

In `packages/shared/src/tts.ts`:

- `parseTtsVoice(value)`: reads `preset:<speaker>` and `designed:<id>`; a bare name of a speaker, a value unknown or empty give the default.
- `ttsVoiceValue(ref)`: the inverse.
- `ttsModelForVoice(ref)`: a preset voice speaks with `custom_voice`, a created one with `base`.
- `splitSpeechSentences(text)`: the sentences of the page in a plain browser (the marks `. ! ? ;` and the line breaks, a clause without a mark cut at its last space past 180 characters).
- `gigabytes(bytes)`: one decimal.
- `TTS_MODELS` (the three, with their exact bytes), `TTS_TOTAL_BYTES`, `QWEN_SPEAKERS`, `TTS_REFERENCE_TEXT`, `TTS_SAMPLE_TEXT`, `TTS_DESIGN_EXAMPLES`, `TTS_LANGUAGE_NAMES`.

In the daemon:

- A model is on the disk or is not (`modelPresent(repo)`), from the files named above.
- The fraction of an installation is the bytes in the folders of the models over 9.26 GB.
- The name of a voice, its description and an instruction of style pass or are refused (`validateTtsSettings`, used by the route of the settings).

## Errors

| Code | Status | When | What the owner sees |
|---|---|---|---|
| `uv_missing` | in the state | `uv` is not on the Mac | "uv manque : installe-le, puis réessaie." (with the address of the installer) |
| `disk_full` | in the state | less room than needed | "Espace insuffisant : X Go libres, Y Go nécessaires." |
| `python_unavailable`, `package_failed`, `download_failed` | in the state | a step failed | the step and the last line of its output |
| `install_running` | 409 | a second installation | nothing: the page shows the progress |
| `engine_missing` | 503 | not installed | the shell speaks with the voice of macOS; the tab shows "Installer" |
| `model_missing` | 503 | a model left the cache | the same, and the tab offers the installation again |
| `worker_failed`, `worker_crashed` | 503 | the worker died | the tab says the engine stopped and offers "Réessayer" |
| `timeout` | 504 | a request hung | the sentence is skipped; on the first sentence, the whole reply goes to the voice of macOS |
| `engine_busy` | 429 | more than eight requests waiting | the sentence is skipped; on the first sentence, the whole reply goes to the voice of macOS |

## What a phone may do

Nothing of this design: `/api/tts` is refused to a paired phone. The phone has no speaker of the Mac to drive, and the installation is the owner's business.

## Testing

- `packages/shared/tests/tts.test.ts`: the rules above.
- `packages/daemon/tests/tts-worker.test.ts`: the real worker in `--selftest` (skipped when the environment is not installed).
- `packages/daemon/tests/tts-engine.test.ts`: the engine with a worker written in the test (a fake process answering the protocol): the queue, the timeouts, a worker that dies, the models in memory, the unload after the idle time, the seeds, the error on a missing model.
- `packages/daemon/tests/tts-install.test.ts`: the installer with a fake runner of commands: each step, a step that fails, the resume, the disk, `uv` absent, the progress.
- `packages/daemon/tests/tts-voices.test.ts`: the table and the files of the voices.
- `packages/daemon/tests/tts-routes.test.ts`: every route through the quiet server of the tests, with the worker faked; a phone refused.
- The native suite (`macos/ThinnyShell/tests/voice-recognition-main.m`, expected by `tests/native-voice.test.ts`): the sentences in order, the next one asked while one plays, a reply cut between two, the fallback to the voice of macOS, a sample played.
- `packages/ui/tests/settings-tts.test.tsx` and `voice-helpers.test.ts`: the tab in each state, the studio, the playback chosen in a browser.
- The real engine on his Mac, once before each deployment: `hello`, a sentence with a preset voice, an attempt, a kept voice, a sentence with it.

## Deployment

Each plan ends with the recipe of `2026-12-16-project-steering-1-rapport.md`, Task 12 (a backup of the bundle in `dist/backup/`, the stop by pid, the binary made with `bun build --compile`, the interface with `bun run build:ui`, the stamp, the signature, the relaunch, the checks). Another session edits the same tree and deploys too: before a deployment, read its ledger (`.superpowers/sdd/2026-12-16-project-steering-2-actions/progress.md` and the ones after) and build from the tree as it stands.

## Decisions taken in his place, and where to change each

1. **Three models, not two.** He named VoiceDesign and CustomVoice; Base is added because a voice created is stable only through it (0.84 against 0.63). To do with two: remove `base` from `TTS_MODELS` and speak a created voice with `voice_design` and its seed (`TtsEngine.synthesize`).
2. **8 bits** rather than 4 (9.26 GB rather than 6.9 GB): the repo ids in `TTS_MODELS`.
3. **MLX and `mlx-audio` 0.6.12**: the official package wants CUDA. `TTS_MLX_AUDIO_VERSION`.
4. **A third value of the existing "Mode vocal"** (`qwen`) rather than a switch apart: `VoiceMode` and `VOICE_MODE_OPTIONS`. The voice of macOS stays the default until he installs: `DEFAULT_SETTINGS.voiceMode`.
5. **The names of the three modes change**: "Local" becomes "Voix du Mac", "Cloud" becomes "En ligne" (`localVoice`, `cloudVoice`, `qwenVoice` in `i18n.ts`).
6. **The default voice is Vivian**: `DEFAULT_TTS_VOICE`. Serena is warmer, Ryan and Aiden are men: he listens and chooses.
7. **A created voice is cloned from its kept sample of about eleven seconds** on a fixed text: `TTS_REFERENCE_TEXT`.
8. **Sentence by sentence, the next one asked while one plays**, rather than a stream of chunks: `speakWithQwen:language:` in `VoiceController.m`.
9. **The voice of macOS takes over** when the engine is missing or fails on the first sentence: the same method.
10. **At most two models in memory, unloaded after 30 minutes**, the current one loaded when the daemon starts: `TtsEngine` (its option `idleUnloadMs` and the constant of residents).
11. **The engine lives under `~/.thinnytt`**, the models in the cache of Hugging Face, and `uv` is required (it is on his Mac): `tts-install.ts`.
12. **A phone reaches nothing of it**: `isRemotePathAllowed`.
13. **The instruction of style goes with the preset voices alone** (Base takes none): `TtsSynthesisRequest`.
14. **A fresh seed for each sentence of a reply**: a reply read again from its button sounds alike, not identical.
15. **The space was taken on his disk**: fifteen old backups of the bundle in `dist/backup/` (the three newest stay) and the cache of downloads of npm (12 GB), both without anything unique.
16. **No voice cloned from a recording in this round**: he named the two variants; the code path is the one of the created voices with another reference.
17. **A preview goes through the player of the shell** (the native action `playAudio`): `MainWindowController.m` and `VoiceController.m`.

## Out of scope

A voice cloned from a recording; a stream of chunks; the speed and the pitch (the port has none); a fine tuning; a language other than French and English in the page; the build for Linux; a phone that speaks; the cloud synthesis, unchanged.

## Leads left open

- Cancelling a synthesis in flight: today it ends and its answer is dropped.
- The voice of macOS stays robotic: a voice French Premium or Enhanced downloaded in System Settings is picked by `bestVoiceForLocale:` by itself.
- The instruction of style is one for all the preset voices; saved with each voice, it would follow the choice.
- The daemon validates no other setting than the three of this design.
- His disk stays near full (7 GB free with the three models): the cache of LM Studio weighs 25 GB, those of `uv` and of `bun` 10 GB and 8 GB.
