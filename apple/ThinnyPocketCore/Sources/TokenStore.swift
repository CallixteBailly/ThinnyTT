// ThinnyPocketCore: where the token of a paired device lives. The Keychain on a phone or a
// watch, plain memory in the tests. Foundation and Security alone, so the same sources
// compile for macOS, iOS and watchOS.

import Foundation
import Security

/// The failure of a store. `keychain` carries the status of the Security framework, so a
/// failed write never reads as a success: errSecMissingEntitlement means the group of
/// access is not in the entitlements, errSecInteractionNotAllowed means the item is not
/// readable now.
public enum TokenStoreError: Error, Equatable, Sendable {
  case keychain(OSStatus)
}

/// A store of the device token, keyed by the address of the daemon. Both stores are safe to
/// hold and share from any thread.
public protocol TokenStore: AnyObject, Sendable {
  /// The token kept for this address of the daemon, or nil when the device is not paired.
  func read(base: String) -> String?
  /// Keeps the token of the device for this address of the daemon. Throws when nothing was
  /// kept: the caller must treat a thrown pairing as not done.
  func write(token: String, base: String) throws
  /// Forgets the token of this address of the daemon. Throws when the store could not be
  /// reached; a token that is not there is not a failure.
  func erase(base: String) throws
}

/// A store in the Keychain: the service is `thinnytt.pocket`, the account is the address of
/// the daemon. The item is readable after the first unlock, so a widget or a complication
/// can read it while the device is locked. Only compiled here: the tests never touch the
/// Keychain of this machine.
public final class KeychainTokenStore: TokenStore, Sendable {
  private let service: String
  /// The group of access to share the token between the application and its extensions.
  /// Nil by default: Task 2 names one same group in the keychain-access-groups entitlement
  /// of the app and of the widget for both to read the token.
  private let accessGroup: String?

  public init(service: String = "thinnytt.pocket", accessGroup: String? = nil) {
    self.service = service
    self.accessGroup = accessGroup
  }

  public func read(base: String) -> String? {
    var query = baseQuery(base)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let data = item as? Data else {
      return nil
    }
    return String(data: data, encoding: .utf8)
  }

  public func write(token: String, base: String) throws {
    let data = Data(token.utf8)
    // One update in place: an interruption cannot leave no token at all, as an erase then
    // an add would. The add runs only when no item is there yet.
    let update: [String: Any] = [kSecValueData as String: data]
    let updateStatus = SecItemUpdate(baseQuery(base) as CFDictionary, update as CFDictionary)
    if updateStatus == errSecSuccess {
      return
    }
    guard updateStatus == errSecItemNotFound else {
      throw TokenStoreError.keychain(updateStatus)
    }
    var attributes = baseQuery(base)
    attributes[kSecValueData as String] = data
    // Readable by a background process (a widget, a complication) once the device has been
    // unlocked at least once, not only while it is unlocked.
    attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    let addStatus = SecItemAdd(attributes as CFDictionary, nil)
    guard addStatus == errSecSuccess else {
      throw TokenStoreError.keychain(addStatus)
    }
  }

  public func erase(base: String) throws {
    let status = SecItemDelete(baseQuery(base) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw TokenStoreError.keychain(status)
    }
  }

  /// The keys that name the item: the class, the service, the account, and the group of
  /// access when one is set. The group goes into every call, as the SDK asks for the same
  /// group to be named by each process that shares the item.
  private func baseQuery(_ base: String) -> [String: Any] {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: base,
    ]
    if let accessGroup {
      query[kSecAttrAccessGroup as String] = accessGroup
    }
    return query
  }
}

/// A store in memory, guarded by a lock. The tests use it: the Keychain of the machine is
/// never touched. The lock makes the mutable dictionary safe to share, hence the unchecked
/// conformance.
public final class MemoryTokenStore: TokenStore, @unchecked Sendable {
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
