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
  /// The daemon counted too many tries of the code (429): ask the owner for a new code,
  /// which clears the count.
  case tooManyAttempts
  /// Another refusal of the daemon (404, 413, and the other 4xx): the status is kept for
  /// the words of the view.
  case rejected(status: Int)
  /// The machine has no network at all.
  case noNetwork
  /// The daemon could not be reached: unknown host, refused connection, timeout.
  case unreachable
  /// The pairing was cancelled before the answer came. Not a failure of the daemon.
  case cancelled
  /// The exchange went wrong: a response that is not HTTP, a status that is neither 200 nor
  /// a refusal, a body without a token, or an error that is none of the cases above.
  case unreadable
}

/// Asks a daemon to pair this device.
public enum Pairing {
  /// The daemon keeps at most this many characters of the name of a device
  /// (`DEVICE_NAME_MAX` of the daemon). A longer name is cut to its first 60 characters
  /// before the body is built, so the daemon never refuses the pairing for a body too long.
  public static let deviceNameLimit = 60

  /// A code is exactly six digits.
  public static func isValidCode(_ code: String) -> Bool {
    guard code.count == 6 else {
      return false
    }
    return code.allSatisfy { ("0"..."9").contains($0) }
  }

  /// An address is allowed when it is `https:` anywhere, or `http:` on the loopback alone
  /// (127.0.0.1, localhost, ::1): plain http across a network is refused. This one rule is
  /// the one the reader of the glance applies too.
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

  /// The name as the body carries it: whitespace runs folded to one space, trimmed, and cut
  /// to `deviceNameLimit` characters, as the daemon keeps it.
  public static func boundedName(_ name: String) -> String {
    var folded = ""
    var previousWasSpace = false
    for character in name {
      let isSpace = character == " " || character == "\t" || character == "\n" || character == "\r"
      if isSpace {
        if !previousWasSpace {
          folded.append(" ")
        }
        previousWasSpace = true
      } else {
        folded.append(character)
        previousWasSpace = false
      }
    }
    let trimmed = folded.trimmingCharacters(in: .whitespaces)
    if trimmed.count <= deviceNameLimit {
      return trimmed
    }
    return String(trimmed.prefix(deviceNameLimit))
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
      withJSONObject: ["code": code, "name": boundedName(name)]
    )

    let data: Data
    let response: URLResponse
    do {
      (data, response) = try await session.data(for: request)
    } catch is CancellationError {
      throw PairingError.cancelled
    } catch let error as URLError {
      // One mapping, exhaustive, so a new case of GlanceError cannot fall through unseen.
      switch GlanceError.from(urlError: error) {
      case .noNetwork:
        throw PairingError.noNetwork
      case .cancelled:
        throw PairingError.cancelled
      case .refused, .badAddress, .unreachable, .unreadable:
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
    case 429:
      throw PairingError.tooManyAttempts
    case 400...499:
      throw PairingError.rejected(status: http.statusCode)
    default:
      throw PairingError.unreadable
    }

    guard let any = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
      let object = any as? [String: Any],
      let token = object["deviceToken"] as? String,
      token.hasPrefix("tdv_")
    else {
      throw PairingError.unreadable
    }
    let device = object["device"] as? [String: Any]
    return PairingResult(deviceToken: token, deviceName: device?["name"] as? String)
  }
}
