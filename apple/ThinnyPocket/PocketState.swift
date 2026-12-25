// ThinnyPocket: the state of the application, held in one place for the two screens.
// Compiled for macOS; never compiled for iOS on 2026-12-25 (no Xcode here).

import SwiftUI
import UIKit

/// The screen the application shows.
enum PocketRoute {
  case pairing
  case glance
}

/// The reads and the writes of the Keychain, away from the main actor. The store is
/// Sendable, and a nonisolated asynchronous function runs on the global executor, so the
/// synchronous wait on the Keychain daemon never runs on the main thread the interface
/// lives on. That is a rule of the default isolation of the project: the note beside
/// `SWIFT_VERSION` in apple/project.yml says what to do if that default ever changes.
private enum TokenWork {
  static func read(base: String, store: KeychainTokenStore) async -> String? {
    store.read(base: base)
  }

  static func write(token: String, base: String, store: KeychainTokenStore) async throws {
    try store.write(token: token, base: base)
  }

  static func erase(base: String, store: KeychainTokenStore) async {
    try? store.erase(base: base)
  }
}

/// Everything the two screens read and change: the route, the fields of pairing, the
/// glance, the words of the last failure. Held on the main actor: every change starts
/// from a view, and the class keeps no work of its own beyond what the views need. The
/// token lives in the Keychain, the address (not a secret) in the shared defaults of the
/// app group.
@MainActor
final class PocketState: ObservableObject {
  @Published private(set) var route: PocketRoute
  @Published private(set) var glance: Glance?
  @Published private(set) var failure: String?
  /// The session the widget opened, when it opened one.
  @Published private(set) var openedSessionID: String?
  @Published private(set) var busy = false

  /// The address typed in the field of pairing.
  @Published var address = ""
  /// The six digits typed in the field of pairing.
  @Published var code = ""
  /// The name of the device sent with the pairing.
  @Published var deviceName = UIDevice.current.name

  let store: KeychainTokenStore
  private let defaults: UserDefaults?
  private let link = PhoneLink.shared

  init() {
    let accessGroup = PocketConfiguration.keychainAccessGroup()
    let defaults = UserDefaults(suiteName: PocketConfiguration.appGroup)
    let store = KeychainTokenStore(accessGroup: accessGroup)
    self.store = store
    self.defaults = defaults
    // No read of the Keychain here: restore() reads it off the main actor, and the
    // pairing screen shows until the answer arrives.
    self.route = .pairing
    // The intent of the widget posts after its write, and the application is then in
    // the front: this listener is what usually answers the tap of an accessory.
    PendingSession.listen { [weak self] in
      self?.handleSessionTap()
    }
  }

  /// Reads the pairing off the main actor and shows the glance when the device holds a
  /// token. Called once, when the application opens.
  func restore() async {
    consumePendingSession()
    guard let defaults,
      let base = defaults.string(forKey: PocketConfiguration.baseKey),
      !base.isEmpty,
      await TokenWork.read(base: base, store: store) != nil
    else {
      return
    }
    route = .glance
  }

  /// Wakes the link to the watch and resends the pairing when the device holds one: the
  /// send keeps the pairing while the session of WatchConnectivity wakes, and the link
  /// sends it when the activation completes, so a watch that was asleep, or a watch set
  /// up after the phone was paired, receives the token.
  func linkWithWatch() async {
    link.activate()
    guard let defaults,
      let base = defaults.string(forKey: PocketConfiguration.baseKey),
      !base.isEmpty,
      let token = await TokenWork.read(base: base, store: store)
    else {
      return
    }
    link.send(address: base, token: token)
  }

  /// Pairs the device: validates what was typed, asks the daemon, keeps the token in the
  /// Keychain, the address in the shared defaults, sends both to the watch, and shows
  /// the glance.
  func pair() async {
    let base = address.trimmingCharacters(in: .whitespacesAndNewlines)
    let digits = code.trimmingCharacters(in: .whitespaces)
    guard Pairing.isValidCode(digits) else {
      failure = PocketConfiguration.words(for: PairingError.badCode)
      return
    }
    guard Pairing.isAllowedBase(base) else {
      failure = PocketConfiguration.words(for: PairingError.badAddress)
      return
    }
    busy = true
    failure = nil
    defer { busy = false }
    do {
      let result = try await Pairing.pair(base: base, code: digits, name: deviceName)
      try await TokenWork.write(token: result.deviceToken, base: base, store: store)
      guard let defaults else {
        // The token is in the Keychain but no address points at it: say so instead of
        // failing in silence, and stay on the pairing screen.
        failure = "The application group was refused: the pairing cannot be kept on this device."
        return
      }
      defaults.set(base, forKey: PocketConfiguration.baseKey)
      link.send(address: base, token: result.deviceToken)
      route = .glance
      await refresh()
    } catch is TokenStoreError {
      // The pairing of the daemon succeeded, but nothing was kept: treat it as not done,
      // as the store asks its callers to.
      failure = "The Keychain refused to keep the token."
    } catch let error as PairingError {
      failure = PocketConfiguration.words(for: error)
    } catch {
      failure = "The pairing failed."
    }
  }

  /// Reads the glance again.
  func refresh() async {
    guard defaults != nil else {
      // Without the app group no address can be read: say so instead of leaving the
      // screen on "Reading the glance..." for ever.
      failure = "The application group was refused: the pairing cannot be read on this device."
      return
    }
    guard let base = await currentBase() else {
      return
    }
    busy = true
    defer { busy = false }
    let client = GlanceClient(base: base, tokenStore: store)
    do {
      glance = try await client.glance()
      failure = nil
    } catch let error as GlanceError {
      failure = PocketConfiguration.words(for: error)
    } catch {
      failure = "The glance could not be read."
    }
  }

  /// Forgets the pairing: the token leaves the Keychain, the address leaves the defaults,
  /// the watch is told to forget too, and the application goes back to the pairing.
  func unpair() async {
    guard let base = await currentBase() else {
      return
    }
    // Best effort: a token that is not there is not a failure, says the store.
    await TokenWork.erase(base: base, store: store)
    defaults?.removeObject(forKey: PocketConfiguration.baseKey)
    link.send(address: base, token: "")
    glance = nil
    address = base
    openedSessionID = nil
    route = .pairing
  }

  /// The widget opened the application: `thinnytt://session/<id>` or `thinnytt://glance`.
  func openedFromWidget(url: URL) {
    guard url.scheme == "thinnytt" else {
      return
    }
    if url.host == "session", url.pathComponents.count > 1 {
      openedSessionID = url.pathComponents[1]
    } else {
      // The glance without a session: the caption of an earlier session must not stay.
      openedSessionID = nil
    }
    if route == .glance {
      Task { await refresh() }
    }
  }

  /// The tap of an accessory widget, answered through the signal the intent posts at
  /// the end of its run: the application is then already in the front, and this handler
  /// is what usually answers it. The intent posts in every case, even when the tap
  /// carries no session, so a read without an identifier clears the caption of an
  /// earlier session, like the URL path does.
  func handleSessionTap() {
    openedSessionID = PendingSession.take()
    if route == .glance {
      Task { await refresh() }
    }
  }

  /// The sweep of the same key, without the signal: at the head of `restore()` and when
  /// the scene comes back to the front, so an identifier or a post lost while the
  /// application was away is not kept for a later activation. Unlike the handler of the
  /// tap, it acts only when something waits, so an ordinary return to the front changes
  /// nothing.
  func consumePendingSession() {
    guard let id = PendingSession.take() else {
      return
    }
    openedSessionID = id
    if route == .glance {
      Task { await refresh() }
    }
  }

  /// The address the token is kept under: the one in the shared defaults, when its token
  /// is still in the Keychain. The read of the Keychain runs off the main actor.
  private func currentBase() async -> String? {
    guard let defaults,
      let base = defaults.string(forKey: PocketConfiguration.baseKey),
      !base.isEmpty,
      await TokenWork.read(base: base, store: store) != nil
    else {
      return nil
    }
    return base
  }
}
