// ThinnyPocketWatch: the link to the phone. The application context of WatchConnectivity
// carries the address and the token from the paired phone, after its pairing and whenever
// they change; the watch keeps them in its own Keychain. WatchConnectivity: not compiled
// on this machine, which has no Xcode (2026-12-25).

import Foundation
import WatchConnectivity
import WidgetKit

/// Receives the pairing from the phone and keeps it on the watch: the token in the
/// Keychain of the watch under the group shared with the widget extension of the watch,
/// the address in the shared defaults of the app group. The class holds no state of its
/// own: safe to share, safe from any queue.
final class WatchLink: NSObject, WCSessionDelegate, Sendable {
  static let shared = WatchLink()

  func activate() {
    let session = WCSession.default
    session.delegate = self
    session.activate()
  }

  // MARK: WCSessionDelegate

  func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {}

  /// The phone sent its pairing: an address with a token to keep, or an address with an
  /// empty token to forget. Then the widget reads the glance again on its next reload.
  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    guard let address = applicationContext[PocketConfiguration.watchAddressKey] as? String,
      !address.isEmpty
    else {
      return
    }
    if let token = applicationContext[PocketConfiguration.watchTokenKey] as? String,
      !token.isEmpty
    {
      keep(address: address, token: token)
    } else {
      forget(address: address)
    }
  }

  /// The writes are safe from the queue WatchConnectivity delivers on: the Keychain store
  /// and the shared defaults can be called from any queue, and WidgetCenter too.
  private func keep(address: String, token: String) {
    let store = KeychainTokenStore(accessGroup: PocketConfiguration.keychainAccessGroup())
    do {
      try store.write(token: token, base: address)
    } catch {
      // Nothing was kept: the watch app and its widget show that the phone has not
      // shared a usable pairing yet, and the phone sends the context again on its next
      // launch.
      return
    }
    UserDefaults(suiteName: PocketConfiguration.appGroup)?
      .set(address, forKey: PocketConfiguration.baseKey)
    WidgetCenter.shared.reloadAllTimelines()
  }

  /// The phone unpaired: forget the token of this address, keep nothing behind.
  private func forget(address: String) {
    let store = KeychainTokenStore(accessGroup: PocketConfiguration.keychainAccessGroup())
    // Best effort: a token that is not there is not a failure, says the store.
    try? store.erase(base: address)
    UserDefaults(suiteName: PocketConfiguration.appGroup)?
      .removeObject(forKey: PocketConfiguration.baseKey)
    WidgetCenter.shared.reloadAllTimelines()
  }
}
