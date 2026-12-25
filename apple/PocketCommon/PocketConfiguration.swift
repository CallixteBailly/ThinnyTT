// PocketCommon: the identifiers the application, the widget and the watch agree on, and
// the plain words of a failure. Foundation, plus the Darwin notify center of
// CoreFoundation for the signal of a pending session, so the same file compiles into
// every target beside the core of the pocket.

import CoreFoundation
import Foundation

/// One place for the shared names and words. The app group carries the address of the
/// daemon and the session a tap on an accessory widget opened (neither is a secret); the
/// token of the device lives in the Keychain under the group of access named in the
/// entitlements of the two processes of the device.
enum PocketConfiguration {
  /// The app group of the application and of the widget extension on the same device. It
  /// holds the address of the daemon and the pending session only, never the token.
  static let appGroup = "group.com.thinnytt.pocket"

  /// The group of access of the Keychain, read from the Info.plist of the process. The
  /// entitlements and the Info.plist both carry the same word with the
  /// `$(AppIdentifierPrefix)` prefix, so the team is substituted before the code reads it.
  static func keychainAccessGroup(bundle: Bundle = .main) -> String? {
    bundle.object(forInfoDictionaryKey: "ThinnyKeychainAccessGroup") as? String
  }

  /// The key of the address of the daemon in the application context sent to the watch.
  static let watchAddressKey = "address"
  /// The key of the token of the device in the application context sent to the watch.
  static let watchTokenKey = "token"

  /// The key of the address of the daemon in the shared defaults of the app group.
  static let baseKey = "base"

  /// The key of the session an accessory widget opened, in the shared defaults of the
  /// app group. The intent of the widget cannot hand a URL to the application, so the
  /// identifier rides on the shared defaults; the signal below tells the application,
  /// already in the front, when the identifier has landed.
  static let pendingSessionKey = "pendingSession"

  /// The Darwin notification the intent posts once the session is written to the shared
  /// defaults. It carries no payload and crosses processes: with `openAppWhenRun`, the
  /// application is foregrounded before `perform()` runs, so a read at activation comes
  /// too early and this signal is what answers the running application.
  static let pendingSessionSignal = "com.thinnytt.pocket.session-pending"

  /// The identifier of the session a tap on the widget opens: the first session at work,
  /// else the last result. Empty when the glance has no session to point at.
  static func sessionID(for glance: Glance) -> String {
    glance.running.first?.id ?? glance.last?.id ?? ""
  }

  /// The URL a tap on the widget opens: the first session at work, else the last result,
  /// else the glance alone. The application reads it back with `URL` components.
  static func sessionURL(for glance: Glance) -> URL? {
    if let id = glance.running.first?.id ?? glance.last?.id, !id.isEmpty {
      var components = URLComponents()
      components.scheme = "thinnytt"
      components.host = "session"
      components.path = "/" + id
      return components.url
    }
    return URL(string: "thinnytt://glance")
  }

  /// The language of the small texts: French when the first preferred language of the
  /// device is French, English otherwise.
  static func preferredLanguage() -> GlanceLanguage {
    let first = Locale.preferredLanguages.first ?? ""
    return first.hasPrefix("fr") ? .french : .english
  }

  /// The plain words of a failure of the pairing.
  static func words(for error: PairingError) -> String {
    switch error {
    case .badCode:
      return "The code is six digits."
    case .badAddress:
      return "The address must be https:, or http: on the Mac alone."
    case .refused:
      return "The code was refused. Ask the Mac for a new one."
    case .tooManyAttempts:
      return "Too many tries. Ask the Mac for a new code."
    case .rejected(let status):
      return "The daemon refused the pairing (status \(status))."
    case .noNetwork:
      return "The device has no network."
    case .unreachable:
      return "The daemon could not be reached. Check the address and the certificate."
    case .cancelled:
      return "The pairing was cancelled."
    case .unreadable:
      return "The answer of the daemon could not be read."
    }
  }

  /// The plain words of a failure of a read.
  static func words(for error: GlanceError) -> String {
    switch error {
    case .noNetwork:
      return "The device has no network."
    case .refused:
      return "The daemon refused this device. Pair it again."
    case .unreachable:
      return "The daemon could not be reached. Check the address and the certificate."
    case .cancelled:
      return "The read was cancelled."
    case .badAddress:
      return "The address must be https:, or http: on the Mac alone."
    case .unreadable:
      return "The answer of the daemon could not be read."
    }
  }

  /// Posts the signal of a pending session. The intent of the widget calls it right
  /// after the write, from its `perform()`. The flag `deliverImmediately` is ignored by
  /// the Darwin center, and the header of the center asks for a zero on every argument
  /// it ignores.
  static func postPendingSessionSignal() {
    CFNotificationCenterPostNotification(
      CFNotificationCenterGetDarwinNotifyCenter(),
      CFNotificationName(PocketConfiguration.pendingSessionSignal as CFString),
      nil,
      nil,
      false
    )
  }
}

/// The pending session of a tap on an accessory widget, read by the application that is
/// in the front. The write and the read are two steps on purpose: with `openAppWhenRun`,
/// the system foregrounds the application before `perform()` runs, so the read at
/// activation always comes first. The signal of the Darwin center, posted at the end of
/// `perform()`, is the documented way for the extension to reach the running
/// application without a server; the identifier rides in the shared defaults of the app
/// group beside it, never a secret. One listener per process: the posts are broadcast,
/// and a read forgets what it took, so the same identifier never surfaces twice.
@MainActor
enum PendingSession {
  private static var handler: (() -> Void)?
  private static var installed = false

  /// Installs the listener of the signal, once per process. The handler runs on the
  /// main actor each time the intent posts. The suspension behaviour is ignored by the
  /// Darwin center, and the header of the center asks for a zero on every argument it
  /// ignores: the enum has no case of zero, so the raw value is written.
  static func listen(_ handle: @escaping () -> Void) {
    handler = handle
    guard !installed else {
      return
    }
    installed = true
    CFNotificationCenterAddObserver(
      CFNotificationCenterGetDarwinNotifyCenter(),
      nil,
      { _, _, _, _, _ in
        PendingSession.receive()
      },
      PocketConfiguration.pendingSessionSignal as CFString,
      nil,
      CFNotificationSuspensionBehavior(rawValue: 0) ?? .drop
    )
  }

  /// The delivery of a post, on the queue of the Darwin center. The call is qualified
  /// on purpose (`PendingSession.receive`, not `receive`): through the implicit self of
  /// a static method the compiler counts a capture, refuses the C function pointer, and
  /// says so only when it generates code. The handler waits on the main actor.
  private nonisolated static func receive() {
    Task { @MainActor in
      handler?()
    }
  }

  /// The identifier waiting in the shared defaults, or nil. The read forgets it, on the
  /// phone as on the watch: nothing stale waits for a later activation.
  @discardableResult
  static func take() -> String? {
    guard let defaults = UserDefaults(suiteName: PocketConfiguration.appGroup) else {
      return nil
    }
    let id = defaults.string(forKey: PocketConfiguration.pendingSessionKey)
    defaults.removeObject(forKey: PocketConfiguration.pendingSessionKey)
    guard let id, !id.isEmpty else {
      return nil
    }
    return id
  }
}
