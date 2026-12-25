// ThinnyPocket: the link to the watch. The application context of WatchConnectivity
// carries the address and the token to the paired watch, after a successful pairing and
// whenever they change. WatchConnectivity: not compiled on this machine, which has no
// Xcode (2026-12-25).

import Foundation
import WatchConnectivity

/// Sends the pairing of the phone to the watch. An application context is one small
/// dictionary that the system keeps and delivers to the watch when it wakes, so the last
/// word always wins and nothing is lost while the watch was asleep. The class holds no
/// state of its own: safe to share, safe from any queue.
final class PhoneLink: NSObject, WCSessionDelegate, Sendable {
  static let shared = PhoneLink()

  func activate() {
    guard WCSession.isSupported() else {
      return
    }
    let session = WCSession.default
    session.delegate = self
    session.activate()
  }

  /// Sends the address and the token, or an empty token to make the watch forget. Called
  /// after a pairing, after an unpairing, and when the application opens again. Sending
  /// the same dictionary again is harmless: the system sends the context once, when it
  /// changes.
  func send(address: String, token: String) {
    guard WCSession.isSupported() else {
      return
    }
    let session = WCSession.default
    guard session.activationState == .activated else {
      return
    }
    do {
      try session.updateApplicationContext([
        PocketConfiguration.watchAddressKey: address,
        PocketConfiguration.watchTokenKey: token,
      ])
    } catch {
      // The watch keeps what it had, and the next call sends the dictionary again. A
      // failure here never blocks the pairing of the phone itself.
    }
  }

  // MARK: WCSessionDelegate

  func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {}

  func sessionDidBecomeInactive(_ session: WCSession) {}

  func sessionDidDeactivate(_ session: WCSession) {
    // The watch switched: activate again for the new one, as the framework asks.
    session.activate()
  }
}
