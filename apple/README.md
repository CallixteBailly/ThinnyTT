# Thinny Pocket: the iPhone application, the widget and the watch

This folder holds the pocket client of ThinnyTT: a small iPhone application that pairs
with the daemon, a widget extension that draws the glance on the home screen of the
iPhone and on the watch, and a small watch application. The Xcode project is generated
from `project.yml` and is not committed: generate it again with the script below.

## What is verified today (2026-12-25)

- The core, `ThinnyPocketCore/Sources/`, compiles and passes its checks on macOS with the
  Command Line Tools alone: `bash scripts/apple-core-check.sh` (124 checks, 0 failed on
  the run of this date). The same sources are compiled into the three targets of the
  project; they import Foundation and Security only.
- The views of the three targets (SwiftUI, WidgetKit, AppIntents) are compiled for macOS
  against the real frameworks, in Swift 6 mode, with the core compiled into the same
  module as the views, to an object, so the generation of code runs to the end:
  `bash scripts/apple-views-check.sh`, 0 error on the run of this date. A typecheck alone
  stops before that point, which is why the check compiles. What macOS does not have is
  replaced on the stream for this check alone: `import UIKit` and `UIDevice.current.name`
  (PocketState.swift), the two keyboard modifiers (PairingView.swift), the three
  accessory families of `supportedFamilies` (ThinnyPocketWidget.swift, which macOS
  refuses as iOS refuses the corner), and stubs of the two names of PhoneLink and of the
  two of WatchLink (WatchConnectivity is not on macOS). Nothing of iOS or of watchOS is
  compiled.
- `xcodegen generate` (xcodegen 2.49.1) writes `ThinnyTT.xcodeproj` from `project.yml`
  without Xcode: run on 2026-12-25, exit 0. The generated project holds the three
  targets, their Info.plist files, their entitlements, one shared scheme, the widget
  extension embedded in both applications, and the watch application embedded in the
  iPhone application. Writing a project needs no SDK, so this step is real.
- Nothing else. Nothing of this folder was compiled for iOS or for watchOS: this machine
  has no Xcode, hence no SDK for them. Every file that needs those SDKs starts with a
  comment that says so.

## What waits for Xcode

The compile of the three targets for their own platforms, the signing, and every runtime
behavior: the pairing on a real phone, the read of the token from the Keychain, the
delivery of the token to the watch over WatchConnectivity, the widget timeline, the
complications, the gauge of the round accessory, the trust of the certificate. These are
written against the platforms (iOS 17 and later, watchOS 10 and later) and compiled for
macOS against the real SwiftUI, WidgetKit and AppIntents, but not proven.

## Steps once Xcode is installed

Xcode asks for an Apple ID, so only the owner can do this part.

1. Install Xcode, then `xcodegen` if it is not there (`brew install xcodegen`), then run
   `bash scripts/apple-generate.sh` from the root of the repository. It writes
   `apple/ThinnyTT.xcodeproj`.
2. Open `apple/ThinnyTT.xcodeproj`. Choose the `ThinnyPocket` scheme.
3. For each of the three targets, open Signing & Capabilities and choose your team. The
   signing is automatic; no team is written in the project. A free account runs the
   application on a connected device for seven days; the developer account (99 USD a
   year) keeps it. The app group and the group of access of the Keychain are two
   capabilities the team must grant; if the account refuses one, the application says so
   (the pairing reports a refused application group), and only a paid account has been
   seen to grant them, not tried here.
4. Connect the iPhone, select it as the destination, and Run.
5. In the application, type the address of the daemon and the six digits shown on the
   Mac. The address must be `https:` (see the certificate below), and its name must be
   one the certificate covers: a name outside it reads as unreachable. `http:` works
   only on the loopback of the Mac itself (`127.0.0.1`, `localhost`), which a phone
   cannot use.
6. After the pairing, the application sends the address and the token to a paired watch
   over WatchConnectivity; the watch keeps them in its own Keychain and reads the glance
   from the daemon directly. The widget reads them too, on the iPhone and on the watch.

### The certificate of the daemon

The daemon serves HTTPS from a certificate named in two settings of its remote access:
`remoteAccessTlsCert`, the path of the certificate file, and `remoteAccessTlsKey`, the
path of the private key beside it. These two settings are on main since pull request
#40 merged (2026-12-25), with the HTTPS ear of remote access they belong to; when
either file is left empty in the settings, that ear serves plain `http:` as before,
which the core refuses off the loopback, so no phone can pair. The daemon must serve the
chain of that certificate, not the leaf alone. For the certificate itself (for example
the one `tailscale cert` writes for the name of the Mac), two cases:

- A certificate signed by an authority the phone already knows (a Tailscale certificate,
  a certificate from a public authority you control): it just works, nothing to install.
- A certificate you made yourself: send the certificate file to the phone (AirDrop or a
  file), open it, then in Settings accept the profile in General > VPN & Device
  Management, and turn on the full trust of its root in Settings > General > About >
  Certificate Trust Settings.

Without a trusted certificate, the application and the widget read the daemon as
unreachable: the same words as a machine that is off. Check the certificate first when
the glance says the daemon cannot be reached.

## What the three targets are

| Target | Platform | What it is |
| --- | --- | --- |
| `ThinnyPocket` | iOS 17 and later | The application: the screen of pairing, the glance, the link to the watch. |
| `ThinnyPocketWidget` | iOS 17 and watchOS 10 | One WidgetKit extension, two destinations: the families of the home screen (`systemSmall`, `systemMedium`) and the accessory families of the Lock Screen of the iPhone and of the watch (`accessoryCircular`, `accessoryRectangular`, `accessoryInline`, `accessoryCorner`). The timeline asks a new reading every fifteen minutes; a tap opens the session on the home screen families and on the rectangular accessory, the round one opens the application through its intent where the system takes the button, and the inline and the corner open the application alone. |
| `ThinnyPocketWatch` | watchOS 10 and later | The application of the watch: the glance as a list and a control to read it again. |

The sources of `ThinnyPocketCore` are compiled into each target directly (no Swift
package: none can be built on a machine without Xcode). No target depends on a third
party.

## Where the secrets and the settings live

- The token of the device lives in the Keychain, readable after the first unlock, under
  the service `thinnytt.pocket`, keyed by the address of the daemon. The application and
  the widget extension of a device share it through one group of access, named in their
  entitlements as `$(AppIdentifierPrefix)com.thinnytt.pocket.shared`; the same group is
  in the Info.plist files and is read by the code, so automatic signing gives the team
  its own group without anything written here.
- The address of the daemon is not a secret. It lives in the shared defaults of the app
  group `group.com.thinnytt.pocket`, so the widget finds it without asking the
  application.
- On the watch, the token lives in the Keychain of the watch, under the same group of
  access, shared between the watch application and its widget extension, and readable
  after the first unlock. The watch receives the token from the phone over
  WatchConnectivity: after a pairing, and again each time the application of the phone
  opens, so a watch that was asleep or set up after the phone was paired receives it at
  that opening. When the link is already awake, the send goes out at once; when it is
  still waking, the pairing is kept and goes out when the activation completes. An
  unpairing sends an empty token and the watch forgets. The phone and the watch are then
  one device for the daemon: revoking the device in the console unpairs both.

## Regenerating the project

```sh
bash scripts/apple-generate.sh
```

The script runs `xcodegen generate` in this folder. The project is written to
`apple/ThinnyTT.xcodeproj`, which git ignores. Edit `apple/project.yml`, not the
generated project.
