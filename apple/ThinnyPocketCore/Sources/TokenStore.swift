// ThinnyPocketCore: where the token of a paired device lives. The Keychain on a phone or a
// watch, plain memory in the tests. Foundation and Security alone, so the same sources
// compile for macOS, iOS and watchOS.

import Foundation
import Security

/// A store of the device token, keyed by the address of the daemon.
public protocol TokenStore: AnyObject {
  /// The token kept for this address of the daemon, or nil when the device is not paired.
  func read(base: String) -> String?
  /// Keeps the token of the device for this address of the daemon.
  func write(token: String, base: String)
  /// Forgets the token of this address of the daemon.
  func erase(base: String)
}

/// A store in the Keychain: the service is `thinnytt.pocket`, the account is the address of
/// the daemon. Only compiled here: the tests never touch the Keychain of this machine.
public final class KeychainTokenStore: TokenStore {
  private let service: String

  public init(service: String = "thinnytt.pocket") {
    self.service = service
  }

  public func read(base: String) -> String? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: base,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let data = item as? Data else {
      return nil
    }
    return String(data: data, encoding: .utf8)
  }

  public func write(token: String, base: String) {
    erase(base: base)
    let attributes: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: base,
      kSecValueData as String: Data(token.utf8),
    ]
    _ = SecItemAdd(attributes as CFDictionary, nil)
  }

  public func erase(base: String) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: base,
    ]
    _ = SecItemDelete(query as CFDictionary)
  }
}

/// A store in memory, guarded by a lock. The tests use it: the Keychain of the machine is
/// never touched.
public final class MemoryTokenStore: TokenStore {
  private let lock = NSLock()
  private var tokens: [String: String] = [:]

  public init() {}

  public func read(base: String) -> String? {
    lock.lock()
    defer { lock.unlock() }
    return tokens[base]
  }

  public func write(token: String, base: String) {
    lock.lock()
    defer { lock.unlock() }
    tokens[base] = token
  }

  public func erase(base: String) {
    lock.lock()
    defer { lock.unlock() }
    tokens.removeValue(forKey: base)
  }
}
