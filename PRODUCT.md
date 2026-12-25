# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary user: a solo developer on macOS (Apple Silicon) who runs several AI coding agents in parallel across many local projects (Claude Code, ZCode, Hermes). They work by voice as much as by keyboard, with a headset on, and look at the screen in short glances between tasks. Confirmed by the whole session: the user builds this for their own daily use.

## Product Purpose

ThinnyTT is a local orchestrator that pilots every AI coding agent on the machine from one place. It lets the user start a conversation, continue one, archive one, supervise progress, and give orders without leaving the app they are in. Success means: the user always knows in one glance what is running, what is waiting, and what failed, and can act on it by voice or by text in French or in English.

## Positioning

A floating companion (a chibi, the Slime by default among fourteen) that carries the open sessions on the desktop, plus a voice-first supervisor (the assistant) that answers both out loud and in text. T3 Code was named by the user as the reference for the control panel on 2026-12-02; on 2026-12-06 the user named Claude desktop and Codex desktop as the references for its look. ThinnyTT differs from all three by being local-only, voice-driven, and living on the desktop rather than in a browser.

## Operating Context

- The user double-clicks the app or launches it from a terminal, then works in other apps while agents run.
- The chibi sits permanently on screen; the user glances at it to see how many sessions are open and their state. It plays a gesture of its own when a session starts, ends, fails or waits for a decision, stirs by itself every 14 to 30 seconds at rest, at work or in thought, and says a short sentence in a bubble every 26 to 56 seconds and at each event.
- The drawer and the control panel are opened on demand, for short periods, to check a transcript or approve a tool.
- The assistant speaks French and English; the user switches between them.
- Agents are CLI tools with their own transcripts; ThinnyTT reads them read-only and drives them.

## Capabilities and Constraints

- Agents: Claude Code, ZCode, Hermes, and any ACP-compatible agent. Confirmed working: Claude (from a terminal launch), ZCode via ACP, Hermes.
- Session lifecycle: create, continue, cancel, close, reopen, archive. Sessions group by project.
- Voice: local Apple Speech recognition and synthesis by default, optional cloud mode. Always-on microphone is a confirmed feature.
- The assistant replies with both a text answer and a short spoken summary.
- Build constraint: the app is built without Xcode, with Apple Command Line Tools only. Native shell in Objective-C ARC, daemon in Bun/TypeScript, control panel in React served in a WKWebView created on demand.
- Performance constraint from the user: the lightest and fastest possible. Current idle memory is about 143 MB across the two processes; the user asked to push optimization further.
- Open: launching by double-click makes Claude sessions hang; root cause not identified. Launching from a terminal works.
- Open: the user's Mac has no Premium or Enhanced system voices installed; voice fluency depends on the user installing one.

## Brand Commitments

- Name: ThinnyTT. The default name of the assistant is Thinny. The desktop avatar is a chibi: the Slime by default, with thirteen others to choose from (Slime Pousse, Champignon, Slime Roi, Mécha, Golem, Gobelin (pixel), Champignon (pixel), Œil volant (pixel), Squelette (pixel), Cat, Robot, Ghost, Bunny). The five first are sprite packs of one painted style, the four next are monsters in pixel art drawn without smoothing, all nine with an animation for each of the eight states; the others are drawn in code, each with its gestures.
- The user's global UI rules are binding: no Lucide icons, no gradient text, no emojis in headings or buttons, no glassmorphism (opaque surfaces only), neutral borders only, transitions of 200 ms or less, no badges above titles, plain factual vocabulary, strict spacing scale (4, 8, 16, 24, 32, 48, 64 px), no scroll fade-in, no Space Grotesk and no serif accents, no grain overlays, no em dashes, no hover-only ghost buttons, no lift or scale on hover.
- Interface language: French and English. The user asked for the interface in both languages.
- Standing preference on the look (2026-12-06): the interface sits alongside Claude desktop and Codex desktop, and their craft level is the bar: a dark warm charcoal ground, ivory ink, rounded opaque surfaces, calm depth and short smooth transitions. Asked in words: « le design est trop plat et pas smooth je veux que ça soit comme claude desktop, dodex desktop etc ». The flat studio console look came before it and is retired.
- The dashboard has two layouts the reader switches between: Simple, a list that goes to what needs him; Avancé, a detailed fiche per session with its figures and actions.

## Evidence on Hand

- Real sessions discovered on the machine: about 220 across ZCode, Hermes and Claude Code, grouped into four real projects.
- Live verification during the session: real turns with Claude, ZCode and Hermes; live progress rendering in the control panel; one spoken reply per assistant answer.
- No marketing material, testimonials, pricing or screenshots exist. None must be invented.

## Product Principles

1. Glanceable first: the state of every open session is readable in under a second, from across the room.
2. Voice and text are equals: anything doable by voice is doable by typing, and answers come in both.
3. Local and private: everything runs on the machine; secrets come only from the environment or the Keychain.
4. Light by default: nothing is loaded or animated until it is needed.
5. Plain words: the interface names things as they are (session, project, running, waiting, failed).

## Accessibility & Inclusion

- The interface must stay readable in French and in English, with labels long enough to expand in either language without clipping.
- Voice is a primary input, so every voice action has a visible text equivalent and a clear spoken confirmation.
