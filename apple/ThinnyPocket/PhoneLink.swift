// ThinnyPocket: the link to the watch (WatchConnectivity). Compiled for macOS by
// scripts/apple-views-check.sh; not compiled for iOS on 2026-12-25, no Xcode here.

import Foundation
import WatchConnectivity

/// Sends the pairing of the phone to the watch. An application context is one small
/// dictionary that the system keeps and delivers to the watch when it wakes, so the last
/// word always wins and nothing is lost while the watch was asleep.
final class PhoneLink: NSObject, WCSessionDelegate, @unchecked Sendable {
  static let shared = PhoneLink()

  /// The last pairing asked for, kept until the session of WatchConnectivity is awake:
  /// `send` runs at the opening of the application, when the session is often still
  /// waking, and the activation answers later, in the delegate below. The lock makes the
  /// pair safe to write from the main actor and to read from the queue of the delegate,
  /// hence the unchecked conformance.
  private let lock = NSLock()
  private var waiting: (address: String, token: String)?

  func activate() {
    guard WCSession.isSupported() else {
      return
    }
    let session = WCSession.default
    session.delegate = self
    session.activate()
  }

  /// Sends the address and the token, or an empty token to make the watch forget.
  /// Called after a pairing, after an unpairing, and when the application opens again.
  /// When the session is already awake, the context goes out at once; when it is not,
  /// the pairing waits and `activationDidCompleteWith` sends it, so a watch set up after
  /// the phone was paired receives it at the next opening of the application. The last
  /// pairing asked for is the one that goes out.
  func send(address: String, token: String) {
    guard WCSession.isSupported() else {
      return
    }
    let session = WCSession.default
    lock.lock()
    waiting = (address, token)
    lock.unlock()
    guard session.activationState == .activated else {
      return
    }
    deliver(address: address, token: token, on: session)
  }

  /// The write of the application context. A failure keeps what the watch had, and the
  /// next call sends the dictionary again; it never blocks the pairing of the phone
  /// itself.
  private func deliver(address: String, token: String, on session: WCSession) {
    do {
      try session.updateApplicationContext([
        PocketConfiguration.watchAddressKey: address,
        PocketConfiguration.watchTokenKey: token,
      ])
    } catch {}
  }

  // MARK: WCSessionDelegate

  func session(
    _ session: WCSession,
    activationDidCompleteWith activationState: WCSessionActivationState,
    error: Error?
  ) {
    guard activationState == .activated else {
      return
    }
    lock.lock()
    let pairing = waiting
    lock.unlock()
    if let pairing {
      deliver(address: pairing.address, token: pairing.token, on: session)
    }
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}

  func sessionDidDeactivate(_ session: WCSession) {
    // The watch switched: activate again for the new one, as the framework asks. The
    // activation sends what waits, through `activationDidCompleteWith`.
    session.activate()
  }
}
