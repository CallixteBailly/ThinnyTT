// Tests of GlanceClient.swift and of the store in memory: the request the client sends, the
// four errors told apart, and the store of tokens. No request leaves the machine.

import Foundation
import ThinnyPocketCore

func runGlanceClientTests() async {
  let base = "https://home.example.net:47321"
  let store = MemoryTokenStore()
  store.write(token: "tdv_test_token_123", base: base)
  let session = stubbedSession()
  let minimalGlance = jsonData(#"{"generatedAt": "2026-12-25T10:30:00.000Z", "running": []}"#)

  // MARK: The request sent: the token of the device and nothing else, the path alone

  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 200, body: minimalGlance), failure: nil)
  let client = GlanceClient(base: base, tokenStore: store, session: session)
  do {
    let glance = try await client.glance()
    expect(glance.running.isEmpty, "the answer of the stub decodes")
    let captured = StubURLProtocol.capturedRequests()
    expect(captured.count == 1, "one request sent, got \(captured.count)")
    if let request = captured.first {
      expect(request.method == "GET", "the read is a GET, got \(request.method ?? "nil")")
      expect(request.url?.path == "/api/glance", "the path is /api/glance, got \(request.url?.path ?? "nil")")
      expect(request.url?.query == nil, "no query on the path")
      expect(request.url?.host == "home.example.net", "the host is the base")
      expect(request.timeoutInterval == 8, "the read waits eight seconds, got \(request.timeoutInterval ?? -1)")
      expect(
        request.headers["Authorization"] == "Bearer tdv_test_token_123",
        "the token rides in Authorization, got \(request.headers["Authorization"] ?? "nil")"
      )
      expect(request.headers.count == 1, "the token and nothing else, got \(request.headers)")
    }
  } catch {
    expect(false, "the read of the stub threw \(error)")
  }

  // MARK: The base ends with "/" or not: both work

  // The token is keyed by the exact base the device holds, so each variant gets its own entry.
  store.write(token: "tdv_test_token_123", base: "https://home.example.net:47321/")
  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 200, body: minimalGlance), failure: nil)
  do {
    _ = try await GlanceClient(base: "https://home.example.net:47321/", tokenStore: store, session: session).glance()
    let path = StubURLProtocol.capturedRequests().last?.url?.path
    expect(path == "/api/glance", "a base with a slash builds the same path, got \(path ?? "nil")")
  } catch {
    expect(false, "the read with a slash threw \(error)")
  }

  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 200, body: minimalGlance), failure: nil)
  do {
    _ = try await GlanceClient(base: "https://home.example.net:47321", tokenStore: store, session: session).glance()
    let path = StubURLProtocol.capturedRequests().last?.url?.path
    expect(path == "/api/glance", "a base without a slash builds the path once, got \(path ?? "nil")")
  } catch {
    expect(false, "the read without a slash threw \(error)")
  }

  // MARK: The four errors

  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 401, body: jsonData(#"{"error": "bad token"}"#)), failure: nil)
  do {
    _ = try await client.glance()
    expect(false, "a 401 should throw")
  } catch let error as GlanceError {
    expect(error == .refused, "a 401 is refused, got \(error)")
  } catch {
    expect(false, "a 401 threw \(error)")
  }

  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 403, body: Data()), failure: nil)
  do {
    _ = try await client.glance()
    expect(false, "a 403 should throw")
  } catch let error as GlanceError {
    expect(error == .refused, "a 403 is refused, got \(error)")
  } catch {
    expect(false, "a 403 threw \(error)")
  }

  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 500, body: Data()), failure: nil)
  do {
    _ = try await client.glance()
    expect(false, "a 500 should throw")
  } catch let error as GlanceError {
    expect(error == .unreadable, "a 500 is unreadable, got \(error)")
  } catch {
    expect(false, "a 500 threw \(error)")
  }

  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 200, body: jsonData("not json")), failure: nil)
  do {
    _ = try await client.glance()
    expect(false, "a body that is not a glance should throw")
  } catch let error as GlanceError {
    expect(error == .unreadable, "a body that is not a glance is unreadable, got \(error)")
  } catch {
    expect(false, "a bad body threw \(error)")
  }

  StubURLProtocol.reset(reply: nil, failure: transportError(NSURLErrorNotConnectedToInternet))
  do {
    _ = try await client.glance()
    expect(false, "no network should throw")
  } catch let error as GlanceError {
    expect(error == .noNetwork, "no network is noNetwork, got \(error)")
  } catch {
    expect(false, "no network threw \(error)")
  }

  StubURLProtocol.reset(reply: nil, failure: transportError(NSURLErrorCannotFindHost))
  do {
    _ = try await client.glance()
    expect(false, "an unknown host should throw")
  } catch let error as GlanceError {
    expect(error == .unreachable, "an unknown host is unreachable, got \(error)")
  } catch {
    expect(false, "an unknown host threw \(error)")
  }

  StubURLProtocol.reset(reply: nil, failure: transportError(NSURLErrorCannotConnectToHost))
  do {
    _ = try await client.glance()
    expect(false, "a refused connection should throw")
  } catch let error as GlanceError {
    expect(error == .unreachable, "a refused connection is unreachable, got \(error)")
  } catch {
    expect(false, "a refused connection threw \(error)")
  }

  StubURLProtocol.reset(reply: nil, failure: transportError(NSURLErrorTimedOut))
  do {
    _ = try await client.glance()
    expect(false, "a timeout should throw")
  } catch let error as GlanceError {
    expect(error == .unreachable, "a timeout is unreachable, got \(error)")
  } catch {
    expect(false, "a timeout threw \(error)")
  }

  // MARK: The rule of the address, applied by the reader too

  let privateBase = "http://192.168.1.20:47321"
  store.write(token: "tdv_test_token_123", base: privateBase)
  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 200, body: minimalGlance), failure: nil)
  do {
    _ = try await GlanceClient(base: privateBase, tokenStore: store, session: session).glance()
    expect(false, "an http address outside the loopback should throw")
  } catch let error as GlanceError {
    expect(error == .badAddress, "http outside the loopback is badAddress, got \(error)")
  } catch {
    expect(false, "an http address outside the loopback threw \(error)")
  }
  expect(StubURLProtocol.capturedRequests().isEmpty, "a refused address sends no request")

  let loopbackBase = "http://127.0.0.1:47321"
  store.write(token: "tdv_test_token_123", base: loopbackBase)
  StubURLProtocol.reset(reply: StubURLProtocol.Reply(status: 200, body: minimalGlance), failure: nil)
  do {
    let glance = try await GlanceClient(base: loopbackBase, tokenStore: store, session: session).glance()
    expect(glance.running.isEmpty, "http on the loopback goes through")
    let path = StubURLProtocol.capturedRequests().last?.url?.path
    expect(path == "/api/glance", "the loopback read keeps its path, got \(path ?? "nil")")
  } catch {
    expect(false, "the loopback read threw \(error)")
  }

  // MARK: A read that is cancelled is not a failure of the daemon

  StubURLProtocol.reset(reply: nil, failure: transportError(NSURLErrorCancelled))
  do {
    _ = try await client.glance()
    expect(false, "a cancelled read should throw")
  } catch let error as GlanceError {
    expect(error == .cancelled, "a cancelled read is cancelled, got \(error)")
  } catch {
    expect(false, "a cancelled read threw \(error)")
  }

  // MARK: A device without a token is refused before any request

  StubURLProtocol.reset(reply: nil, failure: nil)
  let emptyStore = MemoryTokenStore()
  do {
    _ = try await GlanceClient(base: base, tokenStore: emptyStore, session: session).glance()
    expect(false, "a device without a token should throw")
  } catch let error as GlanceError {
    expect(error == .refused, "no token is refused, got \(error)")
  } catch {
    expect(false, "no token threw \(error)")
  }
  expect(StubURLProtocol.capturedRequests().isEmpty, "no request leaves without a token")

  // MARK: The store in memory

  let memory = MemoryTokenStore()
  expect(memory.read(base: base) == nil, "an empty store reads nil")
  memory.write(token: "tdv_one", base: base)
  expect(memory.read(base: base) == "tdv_one", "a written token reads back")
  memory.write(token: "tdv_two", base: "https://other.example.net")
  expect(memory.read(base: "https://other.example.net") == "tdv_two", "each address keeps its own token")
  expect(memory.read(base: base) == "tdv_one", "a second address leaves the first token alone")
  memory.erase(base: base)
  expect(memory.read(base: base) == nil, "an erased token reads nil")
  expect(memory.read(base: "https://other.example.net") == "tdv_two", "an erase leaves the other addresses alone")
}
