// Tests of Pairing.swift: the validation of the code and of the address, the exchange, and
// the refusals. No request leaves the machine.

import Foundation
import ThinnyPocketCore

func runPairingTests() async {
  let base = "https://home.example.net:47321"
  let session = stubbedSession()

  // MARK: The six digits

  expect(Pairing.isValidCode("482913"), "six digits are a code")
  expect(!Pairing.isValidCode("48291"), "five digits are not a code")
  expect(!Pairing.isValidCode("4829131"), "seven digits are not a code")
  expect(!Pairing.isValidCode("482a13"), "a letter is not a code")
  expect(!Pairing.isValidCode(""), "an empty code is not a code")

  // MARK: The address

  expect(Pairing.isAllowedBase("https://home.example.net:47321"), "https is allowed anywhere")
  expect(Pairing.isAllowedBase("https://thinny.example.org"), "https without a port is allowed")
  expect(Pairing.isAllowedBase("http://127.0.0.1:47321"), "http on 127.0.0.1 is allowed")
  expect(Pairing.isAllowedBase("http://localhost:47321"), "http on localhost is allowed")
  expect(!Pairing.isAllowedBase("http://192.168.1.20:47321"), "http on a LAN address is refused")
  expect(!Pairing.isAllowedBase("http://home.example.net:47321"), "http outside the loopback is refused")
  expect(!Pairing.isAllowedBase("ftp://home.example.net"), "another scheme is refused")
  expect(!Pairing.isAllowedBase(""), "an empty address is refused")

  // MARK: A good code gives the token of the answer

  StubURLProtocol.reset(
    reply: StubURLProtocol.Reply(
      status: 200,
      body: jsonData(#"{"deviceToken": "tdv_paired_1", "device": {"id": "dev_1", "name": "iPhone de test"}}"#)
    ),
    failure: nil
  )
  do {
    let result = try await Pairing.pair(base: base, code: "482913", name: "iPhone", session: session)
    expect(result.deviceToken == "tdv_paired_1", "the token of the answer comes back")
    expect(result.deviceName == "iPhone de test", "the name of the device comes back")
    let captured = StubURLProtocol.capturedRequests()
    expect(captured.count == 1, "one request sent, got \(captured.count)")
    if let request = captured.first {
      expect(request.method == "POST", "the pairing is a POST, got \(request.method ?? "nil")")
      expect(request.url?.path == "/pair", "the path is /pair, got \(request.url?.path ?? "nil")")
      expect(request.headers["Content-Type"] == "application/json", "the body is announced as JSON")
      if let body = request.body,
        let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any] {
        expect(object["code"] as? String == "482913", "the code rides in the body")
        expect(object["name"] as? String == "iPhone", "the name of the device rides in the body")
      } else {
        expect(false, "the body of the pairing is JSON")
      }
    }
  } catch {
    expect(false, "a good pairing threw \(error)")
  }

  // MARK: A wrong code is refused

  StubURLProtocol.reset(
    reply: StubURLProtocol.Reply(status: 401, body: jsonData(#"{"error": "Unknown or expired code"}"#)),
    failure: nil
  )
  do {
    _ = try await Pairing.pair(base: base, code: "111111", name: "iPhone", session: session)
    expect(false, "a wrong code should throw")
  } catch let error as PairingError {
    expect(error == .refused, "a wrong code is refused, got \(error)")
  } catch {
    expect(false, "a wrong code threw \(error)")
  }

  // MARK: A bad code or a bad address throws before any request

  StubURLProtocol.reset(reply: nil, failure: nil)
  let before = StubURLProtocol.capturedRequests().count
  do {
    _ = try await Pairing.pair(base: base, code: "48291", name: "iPhone", session: session)
    expect(false, "a code of five digits should throw")
  } catch let error as PairingError {
    expect(error == .badCode, "five digits are badCode, got \(error)")
  } catch {
    expect(false, "a code of five digits threw \(error)")
  }
  expect(StubURLProtocol.capturedRequests().count == before, "a bad code sends no request")

  do {
    _ = try await Pairing.pair(base: "http://192.168.1.20:47321", code: "482913", name: "iPhone", session: session)
    expect(false, "an http address outside the loopback should throw")
  } catch let error as PairingError {
    expect(error == .badAddress, "http outside the loopback is badAddress, got \(error)")
  } catch {
    expect(false, "a bad address threw \(error)")
  }
  expect(StubURLProtocol.capturedRequests().count == before, "a bad address sends no request")

  // MARK: The other failures of the exchange

  StubURLProtocol.reset(
    reply: StubURLProtocol.Reply(status: 200, body: jsonData(#"{"device": {"id": "dev_1"}}"#)),
    failure: nil
  )
  do {
    _ = try await Pairing.pair(base: base, code: "482913", name: "iPhone", session: session)
    expect(false, "an answer without a token should throw")
  } catch let error as PairingError {
    expect(error == .unreadable, "an answer without a token is unreadable, got \(error)")
  } catch {
    expect(false, "an answer without a token threw \(error)")
  }

  StubURLProtocol.reset(reply: nil, failure: transportError(NSURLErrorNotConnectedToInternet))
  do {
    _ = try await Pairing.pair(base: base, code: "482913", name: "iPhone", session: session)
    expect(false, "no network should throw")
  } catch let error as PairingError {
    expect(error == .noNetwork, "no network is noNetwork, got \(error)")
  } catch {
    expect(false, "no network threw \(error)")
  }

  StubURLProtocol.reset(reply: nil, failure: transportError(NSURLErrorCannotConnectToHost))
  do {
    _ = try await Pairing.pair(base: base, code: "482913", name: "iPhone", session: session)
    expect(false, "an unreachable daemon should throw")
  } catch let error as PairingError {
    expect(error == .unreachable, "an unreachable daemon is unreachable, got \(error)")
  } catch {
    expect(false, "an unreachable daemon threw \(error)")
  }
}
