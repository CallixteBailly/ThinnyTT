// ThinnyPocketCore: the reader of the glance. A GET on <base>/api/glance with the token of
// the device, a timeout of eight seconds, and the failures told apart. Foundation alone, so
// the same sources compile for macOS, iOS and watchOS.

import Foundation

/// The ways a read can fail, told apart for the widget to show the right words.
public enum GlanceError: Error, Equatable, Sendable {
  /// The machine has no network at all.
  case noNetwork
  /// The daemon refused the device: 401 or 403, or no token is kept for this address.
  case refused
  /// The daemon could not be reached: unknown host, refused connection, timeout.
  case unreachable
  /// The read was cancelled before the answer came: the view left, or a newer refresh
  /// replaced it. Not a failure of the daemon.
  case cancelled
  /// The address of the daemon is not allowed: not `https:`, or `http:` outside the
  /// loopback. Thrown before any request is built.
  case badAddress
  /// The exchange went wrong: a base that builds no URL, a response that is not HTTP, a
  /// status that is neither 200 nor a refusal, a body that is not a glance, or an error
  /// that is none of the cases above.
  case unreadable

  /// Maps a transport failure of URLSession to the errors above. A machine without a
  /// network is `noNetwork`, a cancelled request is `cancelled`, and every other transport
  /// failure is `unreachable`.
  static func from(urlError: URLError) -> GlanceError {
    switch urlError.code {
    case .notConnectedToInternet:
      return .noNetwork
    case .cancelled:
      return .cancelled
    default:
      return .unreachable
    }
  }
}

/// The addresses of the daemon. The base ends with "/" or not: both work.
public enum DaemonEndpoint {
  /// The URL of one path of the daemon, whatever the trailing slashes of the base.
  public static func url(base: String, path: String) -> URL? {
    var trimmed = base
    while trimmed.hasSuffix("/") {
      trimmed.removeLast()
    }
    return URL(string: trimmed + path)
  }
}

/// Reads the glance of a daemon with the token of the device kept in a store. A value type
/// of three constants: it can be held and shared freely.
public struct GlanceClient: Sendable {
  /// The address of the daemon, with or without a trailing slash.
  public let base: String
  private let tokenStore: any TokenStore
  private let session: URLSession

  public init(base: String, tokenStore: any TokenStore, session: URLSession = .shared) {
    self.base = base
    self.tokenStore = tokenStore
    self.session = session
  }

  /// Reads the glance. Throws one of the `GlanceError` cases.
  public func glance() async throws -> Glance {
    // The rule of the address is written once in Pairing.isAllowedBase and read here too:
    // the token never rides to an address the pairing itself would refuse.
    guard Pairing.isAllowedBase(base) else {
      throw GlanceError.badAddress
    }
    guard let token = tokenStore.read(base: base), !token.isEmpty else {
      throw GlanceError.refused
    }
    guard let url = DaemonEndpoint.url(base: base, path: "/api/glance") else {
      throw GlanceError.unreadable
    }

    var request = URLRequest(url: url)
    request.httpMethod = "GET"
    request.timeoutInterval = 8
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

    let data: Data
    let response: URLResponse
    do {
      (data, response) = try await session.data(for: request)
    } catch is CancellationError {
      throw GlanceError.cancelled
    } catch let error as URLError {
      throw GlanceError.from(urlError: error)
    } catch {
      throw GlanceError.unreadable
    }

    guard let http = response as? HTTPURLResponse else {
      throw GlanceError.unreadable
    }
    switch http.statusCode {
    case 200:
      break
    case 401, 403:
      throw GlanceError.refused
    default:
      throw GlanceError.unreadable
    }
    guard let glance = Glance.decode(data) else {
      throw GlanceError.unreadable
    }
    return glance
  }
}
