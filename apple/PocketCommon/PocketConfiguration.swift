// PocketCommon: the identifiers the application, the widget and the watch agree on, and
// the plain words of a failure. Foundation alone, so the same file compiles into every
// target beside the core of the pocket.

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
  /// identifier rides on the shared defaults and the application reads it and forgets
  /// it when it opens.
  static let pendingSessionKey = "pendingSession"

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
}
