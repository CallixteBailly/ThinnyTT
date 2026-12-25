# Pocket 3: push notifications

Plan of the spec `docs/superpowers/specs/2026-12-25-portable-pocket-design.md` (deliverable D9).
Branch `feat/push-notifications`, cut from `main` once the plans
`2026-12-25-pocket-1-https-glance.md` and `2026-12-25-pocket-2-phone-layout.md` are merged.

## Global constraints

The same as the plans of the same day (strict TypeScript, no new dependency, no em dash, tests by
path, the notes on the hooks, no subagent, no commit on `main`, a French commit message), and
three rules that this plan touches directly:

- **No credential in the tree.** The private key of VAPID is made by the daemon at its first
  need and kept in a secret store (`secrets.ts`: `createSecretStore`, or a `MemorySecretStore`
  under a test). A test makes its own keys at run time; no key is ever written in a file of the
  repository.
- **The daemon posts to a public address alone.** Before each request to a push service the host
  of its endpoint goes through `assertPublicHostName(host, "the push service")`
  (`packages/daemon/src/public-host.ts`): an endpoint whose host is a literal, a name of the
  local machine, or resolves to a loopback, private or reserved address is refused before any
  request is made. The scheme must be `https`. Nothing of the daemon is ever fetched from a URL
  that a phone gave without this check.
- **Push is off until the owner turns it on.** The setting `pushNotificationsEnabled` is false by
  default. No key is made, no subscription kept, nothing sent while it is off.

## What is true today

- A phone is paired by six digits and holds a token `tdv_...` in the local storage of its
  browser; the daemon keeps `remote_devices` (id, name, token_hash, created_at, last_seen_at,
  revoked_at).
- The orchestrator emits on its socket: `session.updated`, `approval.created`,
  `approval.resolved`, `slime.state`. `createApproval` is the one door through which an approval
  is created; `emitSlimeState()` is called each time the state of the sessions moves.
- The scheduled tasks are run by `packages/daemon/src/schedule.ts`, which keeps the state of
  their last run.
- The console is served by the first ear; `packages/ui/public/` is copied into `packages/ui/dist`.
- Bun has WebCrypto (`crypto.subtle`) and no library is needed for ECDH P-256, HKDF, AES-GCM,
  ECDSA and JSON Web Tokens.

## Task 1: the protocol

**Files.** `packages/daemon/src/web-push.ts` (new).
**Tests.** `packages/daemon/tests/web-push.test.ts`.

**Requirements.**

1. `generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }>`: a pair P-256, the
   private key as the 32 raw bytes in base64url, the public key as the 65 raw bytes (uncompressed
   point) in base64url, which is the form `applicationServerKey` takes.
2. `createVapidAuthorization(params): Promise<string>` per RFC 8292: a JWT signed ES256 whose
   audience is the origin of the endpoint, `exp` at most 24 hours ahead, `sub` an `https:` or
   `mailto:` address given by the caller; the result is `vapid t=<jwt>, k=<public key>`.
3. `encryptPushPayload(params): Promise<Uint8Array>` per RFC 8291, in the record encoding
   `aes128gcm` of RFC 8188: a salt of 16 bytes, the record size 4096, the ephemeral key P-256 of
   the sender as `keyid`, a content encryption key and a nonce drawn by HKDF-SHA256 from the
   shared secret ECDH(ephemeral private, `p256dh` of the subscription) with the info strings of
   the RFC, the payload padded by one byte `0x02` (the last record), sealed with AES-128-GCM whose
   additional data is the header of the record. A payload over 3 KB is refused.
4. Every input that does not have the shape (a key that is not 32 or 65 bytes, a base64url that
   does not decode, an endpoint that is not `https:` or holds a query string or credentials) is
   refused by an error that names what is wrong; nothing is sent.

**Tests to write.**

- HKDF pinned on the vectors A.1 to A.3 of RFC 5869 (test cases 1 to 3), so the primitive is not
  trusted blindly.
- The round trip, with a decrypter written in the test from the RFC and apart from the module
  (it never calls a function of the module): the test makes the keys of a subscription
  (`p256dh`, `auth`), encrypts nothing itself, decrypts what the module produced, and finds the
  plain payload. The decrypter checks the tag: a payload sealed for another subscription fails.
- The JWT: `crypto.subtle.verify` with the public key on the two parts signed; the audience is
  the origin of the endpoint; an expired time is refused by a check of the module.
- `generateVapidKeys` twice gives two different pairs, and the public key fits 65 bytes.
- The refusals of point 4, each with its message.

## Task 2: the store, the keys and the routes

**Files.** `packages/daemon/src/db.ts` (the table and its methods, beside those of
`remote_devices`), `packages/daemon/src/push-notifier.ts` (new: the service),
`packages/daemon/src/server.ts` (the routes), `packages/daemon/src/remote-access.ts`
(`isRemotePathAllowed`), `packages/shared/src/index.ts` (the setting, the types, the payloads).
**Tests.** `packages/daemon/tests/push-notifier.test.ts`, cases in the file of the second ear.

**Requirements.**

1. A table `push_subscriptions` (id, device_id, endpoint, p256dh, auth, created_at,
   last_success_at, last_failure_at), unique by endpoint. The methods beside those of
   `remote_devices`: keep, list, mark, forget; forgetting a device or revoking it forgets its
   subscriptions.
2. The keys of VAPID are read from a secret store of their own (service `thinnytt.push`, account
   `vapid`); when there is none and the setting is on, a pair is made once and kept. The private
   key never leaves the daemon; the public one is answered to a paired phone.
3. Routes:
   - `GET /api/push/public-key`: a paired phone or the Mac; `{ publicKey: string | null }`
     (null when the setting is off).
   - `POST /api/push/subscribe`: a paired phone alone; the body is what `pushManager.subscribe`
     gives (`endpoint`, `keys: { p256dh, auth }`); the subscription is written under the device of
     the token; the same endpoint from the same phone replaces the old line. Refused by a phone
     when the setting is off (409).
   - `DELETE /api/push/subscribe`: a paired phone forgets its own subscriptions.
   - `GET /api/push/subscriptions`: the Mac alone; the list without the keys (id, device, endpoint
     cut at its host, created_at, last_success_at, last_failure_at).
   - `DELETE /api/push/subscriptions/:id`: the Mac alone.
   - `POST /api/push/test`: the Mac alone; sends a test message to a subscription; answers what
     the service said (sent, refused by the guard, gone, failed with the status).
   - A phone is refused the three routes of the Mac by `isRemotePathAllowed`.
4. `pushNotificationsEnabled` is in `normalizeSettings` (a boolean, false by default) and in the
   settings of the Mac (the group of the phone: "Notifications push", a switch). Turning it off
   forgets every subscription and says nothing else.
5. `PushNotifier.deliver(subscription, payload)`: checks the endpoint (scheme `https`, no
   credentials, no port below 1024 unless it is 443), `assertPublicHostName` on its host, builds
   the VAPID authorization and the sealed body, posts with `TTL: 60`,
   `Content-Encoding: aes128gcm`, `Content-Type: application/octet-stream`, a timeout of 10
   seconds (`AbortSignal.timeout`), never throws to its caller: it answers one of `sent`, `gone`
   (404 or 410: the subscription is forgotten at once), `limited` (429: nothing more now),
   `refused` (the guard: nothing was sent), `failed` (the status or the error). The service takes
   its `fetch`, its clock, its secret store and its guard as parameters, so a test gives fakes.

**Tests to write.** Each answer of `deliver` with a false fetch (a server on the loopback is not
used: the guard would refuse it, and that is the point); the guard refuses a host of the private
range before any call of the false fetch; a subscription gone is deleted; 429 keeps it; the keys
are made once and kept (a false store counts its writes); the routes as listed, with a paired
phone, a phone without token and the Mac; the setting off: no key made, `subscribe` answers 409,
turning it off empties the table; revoking a phone forgets its subscriptions.

## Task 3: the three events

**Files.** `packages/daemon/src/push-notifier.ts`, `packages/daemon/src/orchestrator.ts`,
`packages/daemon/src/schedule.ts`, `packages/daemon/src/server.ts` (the wiring).
**Tests.** `packages/daemon/tests/push-events.test.ts`.

**Requirements.**

1. The payload is small and says nothing of the work: `{ type, sessionId?, scheduleId?, title,
   state, at }` with `type` one of `turn_ended`, `waiting`, `schedule_failed`, and `state` one of
   `completed`, `error`. No message, no summary, no path, no project.
2. Three events send, when the setting is on and at least one subscription exists:
   - a session run by the daemon leaves `running` for `completed` or `error`;
   - an approval is created for a session (`createApproval`);
   - a scheduled task ends a run in error.
3. A send never slows and never breaks what raised it: the notifier is called after the event is
   recorded, it is not awaited, its errors are printed. A session that ends twice in a minute
   sends once. A subagent is never named: its mother is.
4. The title in the payload is the title of the session or of the task, cut at 80 characters.

**Tests to write.** With an orchestrator on a base in a temporary folder and a false notifier:
the three events each call it once with the right type; a session that goes from `running` to
`idle` sends nothing; an approval resolved sends nothing; the setting off sends nothing; the
notifier that throws leaves the session in the state it should have.

## Task 4: the phone side

**Files.** `packages/ui/public/sw.js` (new), `packages/ui/src/push-client.ts` (new),
`packages/ui/src/components/phone/PhoneSettings.tsx` (a row "Notifications"),
`packages/ui/src/components/settings/PhoneGroup.tsx` (the switch and the list of the
subscriptions with a button to remove one and to send a test),
`packages/ui/src/i18n.ts`, `packages/ui/src/settingsStrings.ts`.
**Tests.** `packages/ui/tests/push-client.test.ts`, a case in `packages/ui/tests/phone-group.test.tsx`.

**Requirements.**

1. `sw.js` receives `push`, reads the JSON (the browser decrypts before the event), and shows a
   notification: the title and the body in the language of the phone (`fr` when
   `navigator.language` starts with `fr`), the icon of the console, `data: { url }` where the url
   opens the session on the phone layout. A click on the notification focuses a page of the
   console that is already open or opens one, at that url. A push whose payload is not read shows
   a generic line. The worker asks nothing, sends nothing, holds no key: a search for `fetch(` in
   `packages/ui/public/sw.js` finds nothing.
2. `push-client.ts`: `pushState()`, `subscribeToPush(baseUrl, token, publicKey)` (asks the
   permission, subscribes with `userVisibleOnly: true` and `applicationServerKey`, posts the
   subscription), `unsubscribeFromPush`. It answers a state among `unsupported`, `insecure`,
   `denied`, `off` (the setting of the daemon), `off_for_the_phone` (not subscribed), `on`.
3. The worker is registered by the phone layout alone, on a secure page alone (`isSecureContext`,
   `serviceWorker` in the window): the console of the Mac registers none.
4. The row "Notifications" of the settings of the phone shows the state in a sentence and offers
   the one action that fits (turn on, turn off). On a page that is not secure it says that the
   address must start with `https:` and offers nothing.
5. On the Mac, the group of the phone shows the switch "Notifications push", the subscriptions
   (the name of the phone and the host of its service), a button to remove one and a button to
   send a test message, with what the daemon answered.

**Tests to write.** `pushState` under a false `PushManager` and a false `Notification`
(the five states); `subscribeToPush` posts what the browser gave to the route with the token of
the phone; `unsubscribeFromPush` calls the route and the browser; the row of the settings and the
group of the Mac draw their sentence in French and in English.

## Task 5: one real subscription decides

The controller runs it on a daemon of rehearsal apart (a false home, its own port, the setting
on, the page opened on `http://127.0.0.1:<port>`, which is a secure context for a browser):
a context of Playwright with the permission of the notifications granted, the phone layout at
390 by 844, the row "Notifications" turned on, a real subscription taken from a real push
service; then a session of the rehearsal is closed by the API and the worker of the page
receives the push (the page listens to the messages of its worker and the test reads them).
The report says which service answered (the host of the endpoint) and what was received. When no
push service can be reached from the machine, the report says so and the proof of the protocol
rests on the round trip of Task 1.

## Acceptance

- `bun run typecheck` clean in the three packages; the tests above green.
- A search for `fetch(` in `packages/daemon/src/push-notifier.ts` shows one call, after the guard.
- No literal key in the tree: a search for a 32-byte base64url literal in the tests of the push
  finds only what a test builds at run time.
- `pushNotificationsEnabled` is false on a fresh base and on the base of the owner after the
  deployment.

## Dispatch

Four implementers in sequence (Task 1 to Task 4), a review of each, then Task 5 by the
controller, then the review of the branch and the pull request.
