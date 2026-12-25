// ThinnyPocketCore: the reader of the glance. A GET on <base>/api/glance with the token of
// the device, a timeout of eight seconds, and the failures told apart. Foundation alone, so
// the same sources compile for macOS, iOS and watchOS.

import Foundation

/// The four ways a read can fail, told apart for the widget to show the right words.
public enum GlanceError: Error, Equatable, Sendable {
  /// The machine has no network at all.
  case noNetwork
  /// The daemon refused the device: 401 or 403, or no token is kept for this address.
  case refused
  /// The daemon could not be reached: unknown host, refused connection, timeout.
  case unreachable
  /// The answer came but cannot be read: a status that is neither 200 nor a refusal, or a
  /// body that is not a glance.
  case unreadable

  /// Maps a transport failure of URLSession to the errors above. A machine without a network
  /// is `noNetwork`; every other transport failure is `unreachable`.
  static func from(urlError: URLError) -> GlanceError {
    switch urlError.code {
    case .notConnectedToInternet:
      return .noNetwork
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

/// Reads the glance of a daemon with the token of the device kept in a store.
public final class GlanceClient {
  /// The address of the daemon, with or without a trailing slash.
  public let base: String
  private let tokenStore: TokenStore
  private let session: URLSession

  public init(base: String, tokenStore: TokenStore, session: URLSession = .shared) {
    self.base = base
    self.tokenStore = tokenStore
    self.session = session
  }

  /// Reads the glance. Throws one of the four `GlanceError` cases.
  public func glance() async throws -> Glance {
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
