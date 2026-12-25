// ThinnyPocket: the state of the application, held in one place for the two screens.
// SwiftUI, UIKit and the core of the pocket: not compiled on this machine, which has no
// Xcode (2026-12-25).

import SwiftUI
import UIKit

/// The screen the application shows.
enum PocketRoute {
  case pairing
  case glance
}

/// Everything the two screens read and change: the route, the fields of pairing, the
/// glance, the words of the last failure. Held on the main actor: every change starts
/// from a view. The token lives in the Keychain, the address (not a secret) in the
/// shared defaults of the app group.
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
    let base = defaults?.string(forKey: PocketConfiguration.baseKey) ?? ""
    self.route = (base.isEmpty || store.read(base: base) == nil) ? .pairing : .glance
  }

  /// Wakes the link to the watch and resends the pairing when the device holds one, so a
  /// watch that was asleep, or a watch that was just set up, receives the token.
  func linkWithWatch() {
    link.activate()
    if let base = currentBase(), let token = store.read(base: base) {
      link.send(address: base, token: token)
    }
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
      try store.write(token: result.deviceToken, base: base)
      defaults?.set(base, forKey: PocketConfiguration.baseKey)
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
    guard let base = currentBase() else {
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
  func unpair() {
    guard let base = currentBase() else {
      return
    }
    // Best effort: a token that is not there is not a failure, says the store.
    try? store.erase(base: base)
    defaults?.removeObject(forKey: PocketConfiguration.baseKey)
    link.send(address: base, token: "")
    glance = nil
    address = base
    route = .pairing
  }

  /// The widget opened the application: `thinnytt://session/<id>` or `thinnytt://glance`.
  func openedFromWidget(url: URL) {
    guard url.scheme == "thinnytt" else {
      return
    }
    if url.host == "session", url.pathComponents.count > 1 {
      openedSessionID = url.pathComponents[1]
    }
    if route == .glance {
      Task { await refresh() }
    }
  }

  /// The address the token is kept under: the one in the shared defaults, when its token
  /// is still in the Keychain.
  private func currentBase() -> String? {
    guard let defaults,
      let base = defaults.string(forKey: PocketConfiguration.baseKey),
      !base.isEmpty,
      store.read(base: base) != nil
    else {
      return nil
    }
    return base
  }
}
