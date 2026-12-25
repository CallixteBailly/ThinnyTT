# ThinnyTT on Linux

The same daemon as on the Mac, in one folder: the console, the skills, the specialists, the
scheduled tasks, the assistant. Two things stay on the Mac: the floating Slime and Computer Use
(the screen and the applications of a machine belong to that machine).

## Run it

```sh
tar -xzf thinnytt-linux-x64.tar.gz
./thinnytt-linux-x64/thinny-daemon
```

The daemon listens on `127.0.0.1:47321`. Its token is in `~/.thinnytt/daemon.json` (never printed):
open `http://127.0.0.1:47321/?token=<token>` in a browser on that machine, or reach it through SSH:

```sh
ssh -L 47321:127.0.0.1:47321 user@machine
```

For the assistant to answer, give its key in the environment (Linux has no Keychain, so a key
pasted in the settings lives only until the daemon stops):

```sh
export THINNY_ASSISTANT_KEY=the-key
```

## From a phone

1. Settings, Général, **Depuis le téléphone**: to speak HTTPS, name first a certificate and its key (the two fields are there before the switch is turned on), then turn **Accepter les téléphones reliés** on.
2. **Afficher un code**: six digits appear for two minutes.
3. On the phone, same network: open the address shown, enter the code.

Away from home, go through a private network (Tailscale): without a certificate the words travel in clear otherwise.
For HTTPS (the microphone of a browser, the push, an address that leaves your network): name a certificate and its key in the same settings, for example the pair `tailscale cert` writes. The phone must trust that certificate: one from an authority it knows works as is, one you made yourself is installed on the phone and trusted in its settings.

Push notifications: turn **Notifications push** on in the same settings, then on the phone open its settings and press **Activer** on the row Notifications. The phone hears when a session ends, waits for a decision, or a scheduled task fails. For that the daemon talks to the push service of the browser of that phone (Google, Apple, Mozilla or Microsoft) and to nothing else; turning the setting off forgets the subscriptions.

For a certificate of your own, this writes a pair the daemon accepts. Replace `mac.local` by the name of this machine on its network: the addresses shown are built from the names of the certificate, and the phone opens one of them.

```sh
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout ~/.thinnytt/phone-key.pem -out ~/.thinnytt/phone-cert.pem \
  -subj "/CN=mac.local" -addext "subjectAltName=DNS:mac.local"
```

Keep an RSA key: with the `openssl` of macOS (LibreSSL), a certificate made with an EC key was refused by the daemon when this was tried, and the daemon then keeps its ear closed and says why.
On the phone, "Add to the home screen" keeps the console as an app.

On a machine without a browser (a server, a container):

```sh
./thinny-daemon pairing-code
```

## As a service

See `thinnytt.service` (systemd, user service).

## In a container

See `Dockerfile`. The image holds `zsh`, `git` and the certificates of the authorities: the
daemon finds its shell there and reads the conversations of the agents. On a machine that has
none of the usual shells, `THINNY_SHELL` names the one to use (for example
`THINNY_SHELL=/bin/bash`). Every shell behaves the same for the commands of the built-in agent:
a `*` expands under zsh, bash and sh alike. Zsh alone is launched with `-fc`, where `-f` only
skips its files of start; under bash that flag would mean noglob and turn the joker off, and
the policy of the commands counts on the expansion. The image ships `zsh`, so the container
uses the shell the daemon uses on a Mac. The base lives in the volume `/data`; the phone is the
console.

## What to know

- The key of the assistant and the secrets of the connectors are read from the environment
  (`THINNY_ASSISTANT_KEY`, and those of each connector); nothing is kept between two runs.
- The voice of the system (`say`, the recognition of macOS) is not there: the cloud mode of the
  voice works with a key.
- `THINNY_REMOTE_ACCESS=false` keeps the second ear closed whatever the settings say.
