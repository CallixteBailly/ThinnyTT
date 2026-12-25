# Pocket 1: HTTPS on the second ear, and the glance

Plan of the spec `docs/superpowers/specs/2026-12-25-portable-pocket-design.md` (deliverables D6
and D7). Branch `feat/pocket-https-glance`, cut from `main` once the plans A and B are merged:
its settings go through `normalizeSettings`, which the plan A puts in `packages/shared`.

## Global constraints

- Strict TypeScript, two spaces, double quotes, semicolons. Code, comments and tests in English;
  the words of the console in French and in English.
- No new dependency: the certificate is read with `Bun.file`, its names with `X509Certificate` of
  `node:crypto`.
- Never an em dash in what is written. The rules of design of the owner hold in every word of
  the console: plain facts, no emoji, no gradient.
- Tests are added under `tests/` of each workspace, run by path (`bun test <file>`), in the style
  of the files beside. Run `caffeinate -i bun test <path>` for a suite of the daemon.
- Hooks of this machine: a gate denies the first creation of a file (say what it is for, then
  retry the same call); a scanner refuses a shell redirection that writes a source, and a literal
  credential in a test (the keys of the tests are written by the test itself, at run time).
- Never dispatch subagents. Never commit on `main`. Commit messages in French, prefix in lower
  case (`feat(remote): ...`). The implementer never pushes.

## What is true today

- `packages/daemon/src/remote-access.ts` is the second ear: `Bun.serve` on every interface, plain
  HTTP, started and moved by `RemoteAccess.sync(settings)`; `overview()` builds the addresses
  `http://<ipv4>:<port>/pair`; the socket of a phone is relayed to the first ear on the loopback.
- The console derives its socket address from the page (`api.ts`: `wss:` when the page is
  `https:`), so nothing changes there.
- `server.ts` calls `remote.sync` at start and after `PATCH /api/settings` when one of the two
  settings of the ear is in the body.
- `GET /api/slime-state` answers what the Slime shows. `GET /api/state` loads everything: every
  session, the thread of the assistant, the settings, the rules. A widget must not read it.
- `assertPublicHostName(host, label)` in `packages/daemon/src/public-host.ts` refuses a host that
  resolves to a loopback, private or reserved address.

## Task 1: two settings and TLS on the second ear

**Files.** `packages/shared/src/index.ts`, `packages/daemon/src/remote-access.ts`,
`packages/daemon/src/server.ts`, `packages/daemon/src/db.ts` (only if a list of settings lives
there after the plan A), `packages/ui/src/components/settings/PhoneGroup.tsx`,
`packages/ui/src/i18n.ts`, `packages/ui/src/settingsStrings.ts`.
**Tests.** `packages/daemon/tests/remote-access-tls.test.ts`, a test of `normalizeSettings` in
`packages/shared/tests/`, a test of the route in `packages/daemon/tests/` (the file that already
covers `PATCH /api/settings`), a render test of `PhoneGroup` in `packages/ui/tests/`.

**Requirements.**

1. Two settings, `remoteAccessTlsCert` and `remoteAccessTlsKey`, strings, empty by default,
   normalized by `normalizeSettings` (a string, trimmed). A value that starts with `~` is expanded
   against the home of the owner when it is read, nowhere else.
2. `RemoteAccess.sync` takes the four settings of the ear (`remoteAccessEnabled`,
   `remoteAccessPort`, `remoteAccessTlsCert`, `remoteAccessTlsKey`). Both files named: the ear
   serves TLS (`tls: { cert, key }` of `Bun.serve`). Either empty: plain HTTP, as today. The ear
   restarts when one of the four settings changes while it listens.
3. A certificate that cannot be read, or that the server refuses (a key that does not match, a
   file that is not a certificate), never falls back to plain HTTP: the ear stays closed, the
   error is printed as today, and `overview()` says why. The console shows the reason in a
   sentence, in both languages.
4. `PATCH /api/settings` answers 400 with `Both files of the certificate are needed, or neither`
   when exactly one of the two settings is non-empty in the body it would produce. The second ear
   follows the four settings at once.
5. `RemoteAccessPayload` gains `secure: boolean` and `problem: "tls_unreadable" | "tls_rejected"
   | "port_taken" | null`. `secure` is true only while the ear listens with TLS. `problem` is
   null while the ear listens or while it is off on purpose; it keeps the last reason it could
   not start, and is cleared when it starts.
6. The addresses of `overview()` start with `https://` when TLS is on. The names of the
   certificate come first: each `DNS:` entry of its subject alternative names gives
   `https://<name>:<port>/pair` (at most four, a name that is not a host name is skipped), then
   the IPv4 addresses of the machine, as today.
7. `PhoneGroup` shows the two fields (paths, in the type of the console kept for what is typed),
   the state of the line (HTTP or HTTPS), the addresses, and the reason when there is one. The
   fields save as the settings beside them do.

**Tests to write.**

- With a certificate made by the test: `openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out
  cert.pem -days 2 -subj "/CN=thinny-test" -addext "subjectAltName=DNS:mac.example.test,IP:127.0.0.1"`
  into a temporary folder (skip the file with its reason when `openssl` is not on the machine). An
  RSA key, not an EC one: the server of the daemon (BoringSSL, through Bun) refuses an EC key written
  by LibreSSL, the openssl of macOS, and the test runs with whichever openssl the machine holds.
- The ear serves TLS: `GET https://127.0.0.1:<port>/healthz` answers `{ ok: true }` (Bun's fetch
  takes `tls: { rejectUnauthorized: false }`); `overview()` says `secure: true`, its first address
  is `https://mac.example.test:<port>/pair`, the others start with `https://`.
- A paired phone opens its socket through TLS (Bun's WebSocket client takes the same `tls`
  option) and receives what the first ear sends.
- Either setting empty: plain HTTP, `secure: false`, the addresses as today.
- Both named and the file missing: `sync` answers false, nothing listens, `problem` is
  `tls_unreadable`. A key that is not the one of the certificate: `problem` is `tls_rejected`.
- A port already taken: `problem` is `port_taken`.
- One setting non-empty through the route: 400 and the message above; nothing changes in the
  settings.
- `normalizeSettings`: the two keys are present and trimmed; an absent key gives an empty string.
- `PhoneGroup`: with `secure: true` the addresses shown start with `https:`; with each problem
  the sentence of that problem is shown, in French and in English.

## Task 2: `GET /api/glance`

**Files.** `packages/shared/src/index.ts` (the type and a pure builder, beside
`buildSlimeState`), `packages/daemon/src/orchestrator.ts` (`getGlance()`), `packages/daemon/src/db.ts`
and the runner of the schedules (narrow reads, only where none exists),
`packages/daemon/src/server.ts` (the route).
**Tests.** `packages/shared/tests/glance.test.ts`, `packages/daemon/tests/glance.test.ts`, a case
in the file that covers the second ear.

**The answer.**

```ts
interface GlancePayload {
  generatedAt: string;
  running: Array<{ id: string; title: string; agent: AgentType; projectName: string; since: string | null }>;
  waiting: number;
  failed: number;
  last: { id: string; title: string; agent: AgentType; state: "completed" | "error"; at: string | null } | null;
  nextRun: { id: string; title: string; at: string } | null;
}
```

**Requirements.**

1. `buildGlance(params)` is pure and lives in `packages/shared`. `running` holds the main
   sessions whose status is `running` (never a subagent), the most recent activity first, at most
   eight; `since` is the moment the session entered the state it is in, null when unknown.
   `waiting` is the number of approvals pending. `failed` is the number of open sessions in
   `error`. `last` is the session that left `running` the most recently among those that ended
   `completed` or `error`. `nextRun` is the enabled scheduled task that runs next.
2. The glance reads records and nothing else: no message, no transcript, no summary, no setting.
   `orchestrator.getGlance()` never calls `getSnapshot()`, `listAssistantMessages()`, nor the
   function that loads the messages of a session. Where a list would load hundreds of closed
   sessions to keep one, a narrow query is added to the database (the last session that ended;
   the count of approvals pending; the next scheduled run), in the style of the methods beside it.
3. `GET /api/glance` answers the glance and costs one small read: a spy proves that it opens
   none of the tables of messages.
4. A paired phone may call it: with the token of a paired device the second ear answers 200 and
   the glance; without a token, 401.
5. The JSON of the glance holds the keys above and no other: a test walks the answer and refuses
   any key named `messages`, `summary`, `lastSummary`, `transcript`, `content`, `prompt`.

**Tests to write.**

- `buildGlance`: three sessions (one running since a known time, one waiting, one in error) give
  the counts and the list; a subagent in `running` is not counted; more than eight running
  sessions give eight, the most recent first; a closed session gives `last` with its state; no
  scheduled task gives `nextRun: null`; a disabled task is never the next run.
- The route: the answer equals `orchestrator.getGlance()`; a spy proves the tables of messages
  are not read.
- The second ear: a paired device receives 200; a request without token receives 401.

## Acceptance

- `bun run typecheck` is clean in the three packages.
- `bun test packages/daemon/tests/remote-access-tls.test.ts packages/daemon/tests/glance.test.ts
  packages/shared/tests/glance.test.ts` and the UI tests of the files touched are green.
- No address is built in clear when TLS is on: a grep for `http://${` in `remote-access.ts` finds
  only the branch without TLS.
- On a daemon of rehearsal (a false home, `THINNY_REMOTE_ACCESS=true`, a certificate made by
  `openssl`, the ear on `127.0.0.1`): the pairing page is served over HTTPS, the addresses of
  `GET /api/remote` start with `https://`, and `GET /api/glance` answers on the first ear.

## Dispatch

Two implementers in sequence: Task 1 then Task 2. A review of each task, then a review of the
branch, then the pull request.
