# The daemon of rehearsal

A daemon for the instrumented tests of the application: the daemon of the sources, on an empty
base, with quiet agents that follow a scripted scenario, seeds of neutral data, and both ears
open. Nothing real is launched, nothing real is read: the tokens are built at the start and
written under `out/`, which git ignores.

Run it from the root of the repository:

```sh
bun android/rehearsal/daemon.ts
```

It prints one line and stays up until SIGTERM or SIGINT:

```text
rehearsal: ear http://127.0.0.1:47423, main http://127.0.0.1:47421, door http://127.0.0.1:47425
```

- The `ear` address is the second ear, the one the application pairs with (plain http, loopback).
  The tests of the instrumented application reach it through `adb reverse`.
- The `main` address is the first ear, the console of the owner. The support the rehearsal is
  built on (`startQuietServer` of `packages/daemon/tests/support/quietServer.ts`) opens its daemon
  on a port chosen by the system and takes no port, so the port printed is the one really held;
  the `mainPort` of `startRehearsal` is accepted and cannot move the daemon.

`out/state.json` holds the two ports, the two addresses and the token of the daemon, so a script
can pair a phone without asking anything of the machine.

## The door of failure

Beside its two ears, the rehearsal holds a control of its own, on the loopback, fixed at
`http://127.0.0.1:47425` (also written in `out/state.json` under `control`, and reached from a
device through the third `adb reverse` the script asks):

```sh
curl -X POST -d '{"on":true}' http://127.0.0.1:47425/fail500
```

While it is on, the ear answers `500 {"error":"La répétition panne sur demande"}` to every
`POST /api/approvals/<id>/resolve`, and nothing else; turned off, everything answers as before.
It exists for the instrumented tests of a failure answered from the wrist, and for nothing
else: no test of the daemon turns it on and leaves it on.

The routes that write are closed: a POST carries the token of the daemon in a header
(`x-rehearsal-token`), and a stranger is answered 401. `GET /fail500` stays open (it reads a
flag alone).

The same door holds one route more: `POST /captures` (a JSON of `{name, base64}`) stores a PNG
the instrumented tests took under `out/captures/`. The gradle run that holds the tests
uninstalls the applications at its end and the uninstall takes the files of the applications
with it: the tests send the captures to the host while they still run, and the script of the
rehearsal copies them from `out/captures/` to the folder of the documentation.

## The scenario

`scenario.ts` holds the agent: an adapter of the type `claude`, written after the
`ScenarioAdapter` of the contract, with one more rule: the order decides.

| The order contains | The turn |
|---|---|
| `attends` (or `wait`) | a reasoning, a tool call and its result, a text, then an approval is asked; allowed, the turn ends completed; denied, it ends completed with one line |
| `echoue` (or `fail`) | a reasoning, then the turn ends in error |
| `long` | a reasoning, then text streamed for about three minutes (one delta every two seconds), then completed: the session to watch and to stop |
| `trente` | the same stream held for thirty seconds: a turn that ends by itself inside an instrumented test |
| anything else | a reasoning, a tool call and its result, a text, completed |

The daemon starts under the mode of approvals `ask`, so an approval waits for a decision instead
of being answered by the daemon itself.

## The seeds

At the start, through the routes of the daemon:

- Two projects, "Jardin" and "Atelier", each in a folder made for the run and removed at the stop.
- Two scheduled tasks: "Veille du matin", every day at 08:00, on; "Nouveautés du projet", every
  30 minutes, off.
- Three sessions: one `long` that runs, one that waits for its approval (an order `attends`), one
  completed with a transcript of every kind (a reasoning, a tool call and its result, a text).

## The assistant

The assistant answers the words of the rehearsal: `POST /api/assistant/message` answers
"Voici la réponse de la répétition", with a `speechText` beside it. The rehearsal does what the
tests of the assistant do: it stands in for the provider by replacing `fetch` for the endpoint of
the model, it gives the process an invented key built at run time, and it chooses the provider
Anthropic in the settings. Every other request keeps going where it was going.

## The test

`packages/daemon/tests/rehearsal-scenario.test.ts` starts the rehearsal in the process, pairs a
phone through the ear and walks the journey: the seeds, an order that waits and is allowed, an
order that fails, the answer of the assistant, then the stop that frees the ports.

```sh
bun run test:daemon loopback rehearsal-scenario.test.ts
```

## The script of the rehearsal

`android/rehearsal/run.sh phone|wear` boots the emulator, starts the daemon, runs the
instrumented tests and stops everything at the exit. With `--attached`, the script uses an
emulator already running and leaves it as it is: the locale and the night mode are applied
there only when `--locale` or `--night` is written on the command line (and they then stay
after the run), the reversed ports are removed at the exit, and the suite gives back the
screen-on setting it holds during the run.
