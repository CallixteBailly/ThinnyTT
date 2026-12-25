// TestSupport: the helpers of the tests of ThinnyPocketCore. No framework of test: expect()
// counts its failures and main.swift exits by 1 when there is one. The network is a false
// URLProtocol: no request leaves the machine. Foundation alone.

import Foundation

// MARK: The counts of the checks

private let gateLock = NSLock()
private var gateChecks = 0
private var gateFailures = 0

/// Counts one check. A failure is printed and the program exits by 1 at the end.
func expect(_ condition: Bool, _ message: String, file: StaticString = #file, line: UInt = #line) {
  gateLock.lock()
  gateChecks += 1
  let failed = !condition
  if failed {
    gateFailures += 1
  }
  gateLock.unlock()
  if failed {
    print("FAIL \(file):\(line): \(message)")
  }
}

/// The counts so far.
func gateCounts() -> (checks: Int, failures: Int) {
  gateLock.lock()
  defer { gateLock.unlock() }
  return (gateChecks, gateFailures)
}

/// Runs one suite of tests and prints one line for its file. Returns its failures.
func runSuite(_ name: String, _ body: () async -> Void) async -> Int {
  let before = gateCounts()
  await body()
  let after = gateCounts()
  let checks = after.checks - before.checks
  let failed = after.failures - before.failures
  print("\(name): \(checks) checks, \(failed) failed")
  return failed
}

// MARK: The false network

/// One request a test captured, with the body read back from the stream.
struct CapturedRequest {
  let url: URL?
  let method: String?
  let headers: [String: String]
  let body: Data?
  /// The timeout the request was built with, as the protocol received it.
  let timeoutInterval: TimeInterval?
}

/// A URLProtocol that answers from the stub of the test. No request leaves the machine.
final class StubURLProtocol: URLProtocol {
  /// The reply the stub gives: a status and a body.
  struct Reply {
    let status: Int
    let body: Data
  }

  private static let lock = NSLock()
  private static var reply: Reply?
  private static var failure: NSError?
  private static var captured: [CapturedRequest] = []

  /// Arms the stub and forgets the requests it saw so far. A nil reply with a nil failure
  /// makes any request fail plainly.
  static func reset(reply: Reply?, failure: NSError?) {
    lock.lock()
    defer { lock.unlock() }
    self.reply = reply
    self.failure = failure
    self.captured = []
  }

  /// The requests the stub saw so far, oldest first.
  static func capturedRequests() -> [CapturedRequest] {
    lock.lock()
    defer { lock.unlock() }
    return captured
  }

  override class func canInit(with request: URLRequest) -> Bool {
    true
  }

  override class func canonicalRequest(for request: URLRequest) -> URLRequest {
    request
  }

  override func startLoading() {
    let body = Self.readBody(of: request)
    let captured = CapturedRequest(
      url: request.url,
      method: request.httpMethod,
      headers: request.allHTTPHeaderFields ?? [:],
      body: body,
      timeoutInterval: request.timeoutInterval
    )
    Self.lock.lock()
    Self.captured.append(captured)
    let reply = Self.reply
    let failure = Self.failure
    Self.lock.unlock()

    if let failure {
      client?.urlProtocol(self, didFailWithError: failure)
      return
    }
    guard let reply, let url = request.url else {
      client?.urlProtocol(
        self,
        didFailWithError: NSError(domain: NSURLErrorDomain, code: NSURLErrorUnknown)
      )
      return
    }
    let response = HTTPURLResponse(
      url: url,
      statusCode: reply.status,
      httpVersion: "HTTP/1.1",
      headerFields: ["Content-Type": "application/json"]
    )!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: reply.body)
    client?.urlProtocolDidFinishLoading(self)
  }

  override func stopLoading() {}

  /// URLSession hands the body of a request to a URLProtocol as a stream, not as data.
  private static func readBody(of request: URLRequest) -> Data? {
    if let data = request.httpBody {
      return data
    }
    guard let stream = request.httpBodyStream else {
      return nil
    }
    stream.open()
    defer { stream.close() }
    var data = Data()
    let size = 16 * 1024
    let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: size)
    defer { buffer.deallocate() }
    while stream.hasBytesAvailable {
      let read = stream.read(buffer, maxLength: size)
      if read <= 0 {
        break
      }
      data.append(buffer, count: read)
    }
    return data
  }
}

/// A session whose requests all go to the stub.
func stubbedSession() -> URLSession {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.protocolClasses = [StubURLProtocol.self]
  return URLSession(configuration: configuration)
}

/// The data of a JSON word, for the stubs of the tests.
func jsonData(_ text: String) -> Data {
  Data(text.utf8)
}

/// The transport failure of a given code of URLError.
func transportError(_ code: Int) -> NSError {
  NSError(domain: NSURLErrorDomain, code: code, userInfo: nil)
}
