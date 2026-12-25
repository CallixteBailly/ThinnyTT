// ThinnyPocketCore: the pairing of a device with a daemon. A POST on <base>/pair with the
// six digits shown on the Mac and the name of the device, which answers the token of the
// device. Foundation alone, so the same sources compile for macOS, iOS and watchOS.

import Foundation

/// The answer of POST /pair: the token of the device and the public card of the device.
public struct PairingResult: Equatable, Sendable {
  /// The token of the device, to keep in the TokenStore. Starts with `tdv_`.
  public let deviceToken: String
  /// The name the daemon keeps for this device, or nil when the answer holds none.
  public let deviceName: String?

  public init(deviceToken: String, deviceName: String?) {
    self.deviceToken = deviceToken
    self.deviceName = deviceName
  }
}

/// The ways a pairing can fail, told apart for the views to show the right words.
public enum PairingError: Error, Equatable, Sendable {
  /// The code is not six digits. Thrown before any request leaves the device.
  case badCode
  /// The address is not `https:`, or is `http:` outside the loopback. Thrown before any
  /// request leaves the device.
  case badAddress
  /// The daemon refused the code: 401 or 403.
  case refused
  /// The machine has no network at all.
  case noNetwork
  /// The daemon could not be reached: unknown host, refused connection, timeout.
  case unreachable
  /// The answer cannot be read: a status that is neither 200 nor a refusal, or no token in
  /// the body.
  case unreadable
}

/// Asks a daemon to pair this device.
public enum Pairing {
  /// A code is exactly six digits.
  public static func isValidCode(_ code: String) -> Bool {
    guard code.count == 6 else {
      return false
    }
    return code.allSatisfy { ("0"..."9").contains($0) }
  }

  /// An address is allowed when it is `https:` anywhere, or `http:` on the loopback alone
  /// (127.0.0.1, localhost, ::1): plain http across a network is refused.
  public static func isAllowedBase(_ base: String) -> Bool {
    guard let url = URL(string: base),
      let scheme = url.scheme?.lowercased(),
      let host = url.host?.lowercased()
    else {
      return false
    }
    switch scheme {
    case "https":
      return true
    case "http":
      return host == "127.0.0.1" || host == "localhost" || host == "::1" || host == "[::1]"
    default:
      return false
    }
  }

  /// Pairs the device. Throws before any request when the code or the address is wrong.
  public static func pair(
    base: String,
    code: String,
    name: String,
    session: URLSession = .shared
  ) async throws -> PairingResult {
    guard isValidCode(code) else {
      throw PairingError.badCode
    }
    guard isAllowedBase(base) else {
      throw PairingError.badAddress
    }
    guard let url = DaemonEndpoint.url(base: base, path: "/pair") else {
      throw PairingError.badAddress
    }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.timeoutInterval = 8
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(
      withJSONObject: ["code": code, "name": name]
    )

    let data: Data
    let response: URLResponse
    do {
      (data, response) = try await session.data(for: request)
    } catch let error as URLError {
      switch GlanceError.from(urlError: error) {
      case .noNetwork:
        throw PairingError.noNetwork
      default:
        throw PairingError.unreachable
      }
    } catch {
      throw PairingError.unreadable
    }

    guard let http = response as? HTTPURLResponse else {
      throw PairingError.unreadable
    }
    switch http.statusCode {
    case 200:
      break
    case 401, 403:
      throw PairingError.refused
    default:
      throw PairingError.unreadable
    }

    guard let any = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
      let object = any as? [String: Any],
      let token = object["deviceToken"] as? String,
      !token.isEmpty
    else {
      throw PairingError.unreadable
    }
    let device = object["device"] as? [String: Any]
    return PairingResult(deviceToken: token, deviceName: device?["name"] as? String)
  }
}
