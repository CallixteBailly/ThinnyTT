// Tests of Glance.swift: the fixture, the lenient decoder, and the texts a widget draws.
// Foundation alone.

import Foundation
import ThinnyPocketCore

/// The bytes of the fixture, read beside this file: Tests/Fixtures/glance.json.
func loadGlanceFixture() -> Data? {
  let file = URL(fileURLWithPath: "\(#filePath)", isDirectory: false)
  let fixture = file.deletingLastPathComponent()
    .appendingPathComponent("Fixtures")
    .appendingPathComponent("glance.json")
  return try? Data(contentsOf: fixture)
}

/// The fixture instants, as absolute seconds since 1970 in UTC. The checks compare the
/// parser against these known values, never against itself.
let fixtureSeconds = (
  generatedAt: Date(timeIntervalSince1970: 1_798_194_600), // 2026-12-25T10:30:00Z
  firstSince: Date(timeIntervalSince1970: 1_798_193_520), // 2026-12-25T10:12:00Z
  secondSince: Date(timeIntervalSince1970: 1_798_194_030), // 2026-12-25T10:20:30Z
  lastAt: Date(timeIntervalSince1970: 1_798_192_680), // 2026-12-25T09:58:00Z
  nextRunAt: Date(timeIntervalSince1970: 1_798_272_000) // 2026-12-26T08:00:00Z
)

func runGlanceTests() async {
  // MARK: The fixture, a realistic glance

  if let data = loadGlanceFixture() {
    let glance = Glance.decode(data)
    expect(glance != nil, "the fixture decodes")
    if let glance {
      expect(glance.running.count == 2, "two sessions at work, got \(glance.running.count)")
      if glance.running.count == 2 {
        let first = glance.running[0]
        expect(first.id == "sess_a1", "the first session keeps its id")
        expect(first.title == "Refactor the voice pipeline", "the first session keeps its title")
        expect(first.agent == "claude", "the first session keeps its agent")
        expect(first.projectName == "ThinnyTT", "the first session keeps its project")
        expect(first.since == fixtureSeconds.firstSince, "the first session keeps its moment")
        expect(
          glance.running[1].since == fixtureSeconds.secondSince,
          "the second session keeps its moment"
        )
      }
      expect(glance.waiting == 1, "one approval waiting, got \(glance.waiting)")
      expect(glance.failed == 1, "one session failed, got \(glance.failed)")
      expect(glance.last != nil, "the fixture holds a last result")
      if let last = glance.last {
        expect(last.id == "sess_c3", "the last result keeps its id")
        expect(last.agent == "thinny", "the last result keeps its agent")
        expect(last.state == "completed", "the last result keeps its state")
        expect(last.at == fixtureSeconds.lastAt, "the last result keeps its moment")
      }
      expect(glance.nextRun != nil, "the fixture holds a next run")
      if let nextRun = glance.nextRun {
        expect(nextRun.id == "sched_d4", "the next run keeps its id")
        expect(nextRun.title == "Morning digest", "the next run keeps its title")
        expect(nextRun.at == fixtureSeconds.nextRunAt, "the next run keeps its moment")
      }
      expect(glance.generatedAt == fixtureSeconds.generatedAt, "the fixture keeps its moment")
    }
  } else {
    expect(false, "the fixture glance.json is missing")
  }

  // MARK: The lenient decoder

  if let glance = Glance.decode(jsonData("{}")) {
    expect(glance.running.isEmpty, "a missing list reads empty")
    expect(glance.waiting == 0, "a missing count reads zero")
    expect(glance.failed == 0, "a missing failed count reads zero")
    expect(glance.last == nil, "a missing last result reads nil")
    expect(glance.nextRun == nil, "a missing next run reads nil")
    expect(glance.generatedAt == nil, "a missing date reads nil")
  } else {
    expect(false, "an empty object still decodes")
  }

  if let glance = Glance.decode(jsonData(
    #"{"generatedAt": "2026-12-25T10:30:00Z", "running": [{"id": "s1", "title": "One", "agent": "marc"}]}"#
  )) {
    expect(glance.running.count == 1, "a short entry still decodes")
    if let session = glance.running.first {
      expect(session.agent == "marc", "an unknown agent is kept as its word, got \(session.agent)")
      expect(session.projectName.isEmpty, "a missing project reads empty")
      expect(session.since == nil, "a missing date in an entry reads nil")
    }
    expect(
      glance.generatedAt == fixtureSeconds.generatedAt,
      "a date without fractional seconds reads the same instant"
    )
  } else {
    expect(false, "an answer with a short entry decodes")
  }

  // The parser itself, against known values and known junk.
  expect(Glance.parseISO8601("2026-12-25T10:30:00Z") == fixtureSeconds.generatedAt, "the parser reads a plain moment")
  expect(Glance.parseISO8601("2026-12-25T10:30:00.000Z") == fixtureSeconds.generatedAt, "the parser reads a fractional moment")
  expect(Glance.parseISO8601("not a date") == nil, "the parser refuses junk")

  if let glance = Glance.decode(jsonData(
    #"{"waiting": "3", "failed": "not a number", "last": null, "nextRun": null}"#
  )) {
    expect(glance.waiting == 3, "a count as a string of digits reads the number, got \(glance.waiting)")
    expect(glance.failed == 0, "a count as a wrong string reads zero, got \(glance.failed)")
    expect(glance.last == nil, "a null last result reads nil")
    expect(glance.nextRun == nil, "a null next run reads nil")
  } else {
    expect(false, "an answer with string counts decodes")
  }

  expect(Glance.decode(jsonData("not json at all")) == nil, "a body that is not JSON does not decode")
  expect(Glance.decode(jsonData("[1, 2, 3]")) == nil, "a body that is not an object does not decode")

  // MARK: The line of a session at work

  let session = GlanceSession(id: "s", title: "Build the app", agent: "claude", projectName: "ThinnyTT", since: nil)
  expect(session.line == "Build the app - ThinnyTT", "the line names the session and the project")
  let bare = GlanceSession(id: "s", title: "Build the app", agent: "claude", projectName: "", since: nil)
  expect(bare.line == "Build the app", "the line without a project is the title")

  // MARK: The texts of the widget

  let idle = Glance(generatedAt: nil, running: [], waiting: 0, failed: 0, last: nil, nextRun: nil)
  expect(idle.countsText(.english) == "Idle", "no count reads Idle, got \(idle.countsText(.english))")
  expect(idle.countsText(.french) == "Au repos", "no count reads Au repos, got \(idle.countsText(.french))")
  expect(idle.lastStateText(.english) == "No result", "no result in English")
  expect(idle.lastStateText(.french) == "Aucun résultat", "no result in French")

  let busy = Glance(
    generatedAt: nil,
    running: [session, bare],
    waiting: 1,
    failed: 2,
    last: GlanceLastResult(id: "l", title: "T", agent: "claude", state: "error", at: nil),
    nextRun: nil
  )
  expect(busy.countsText(.english) == "2 running, 1 waiting, 2 failed", "the counts in English, got \(busy.countsText(.english))")
  expect(busy.countsText(.french) == "2 en cours, 1 en attente, 2 échecs", "the counts in French, got \(busy.countsText(.french))")
  expect(busy.lastStateText(.english) == "Failed", "the state error in English")
  expect(busy.lastStateText(.french) == "Échec", "the state error in French")

  let one = Glance(generatedAt: nil, running: [session], waiting: 0, failed: 1, last: nil, nextRun: nil)
  expect(one.countsText(.english) == "1 running, 1 failed", "the zero counts are left out, got \(one.countsText(.english))")

  let oddState = Glance(
    generatedAt: nil,
    running: [],
    waiting: 0,
    failed: 0,
    last: GlanceLastResult(id: "l", title: "T", agent: "claude", state: "stopped", at: nil),
    nextRun: nil
  )
  expect(oddState.lastStateText(.english) == "stopped", "an unknown state is kept as its word")

  let done = Glance(
    generatedAt: nil,
    running: [],
    waiting: 0,
    failed: 0,
    last: GlanceLastResult(id: "l", title: "T", agent: "claude", state: "completed", at: nil),
    nextRun: nil
  )
  expect(done.lastStateText(.english) == "Completed", "the state completed in English")
  expect(done.lastStateText(.french) == "Terminé", "the state completed in French")
}
