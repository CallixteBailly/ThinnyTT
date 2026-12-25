// ThinnyPocketCore: the types of the answer of GET /api/glance on the daemon of ThinnyTT,
// decoded leniently, and the small texts a widget draws. Foundation alone, so the same
// sources compile for macOS, iOS and watchOS.

import Foundation

/// The language of the small texts a widget draws. Plain words, no framework of translation.
public enum GlanceLanguage: String, Sendable {
  case english
  case french
}

/// One main session at work, as the glance lists it.
public struct GlanceSession: Equatable, Sendable {
  public let id: String
  public let title: String
  /// The agent of the session. An unknown word is kept as its word.
  public let agent: String
  public let projectName: String
  /// When the session entered its run, in UTC. Nil when unknown.
  public let since: Date?

  public init(id: String, title: String, agent: String, projectName: String, since: Date?) {
    self.id = id
    self.title = title
    self.agent = agent
    self.projectName = projectName
    self.since = since
  }

  /// The single line a widget draws for a session at work.
  public var line: String {
    if projectName.isEmpty {
      return title
    }
    return "\(title) - \(projectName)"
  }

  init(reader: GlanceReader) {
    self.init(
      id: reader.string("id", default: ""),
      title: reader.string("title", default: ""),
      agent: reader.string("agent", default: ""),
      projectName: reader.string("projectName", default: ""),
      since: reader.date("since")
    )
  }
}

/// The main session that ended `completed` or `error` the most recently.
public struct GlanceLastResult: Equatable, Sendable {
  public let id: String
  public let title: String
  /// The agent of the session. An unknown word is kept as its word.
  public let agent: String
  /// The final state as the daemon spells it: "completed", "error", or another word.
  public let state: String
  /// When the session entered its final state, in UTC. Nil when unknown.
  public let at: Date?

  public init(id: String, title: String, agent: String, state: String, at: Date?) {
    self.id = id
    self.title = title
    self.agent = agent
    self.state = state
    self.at = at
  }

  init(reader: GlanceReader) {
    self.init(
      id: reader.string("id", default: ""),
      title: reader.string("title", default: ""),
      agent: reader.string("agent", default: ""),
      state: reader.string("state", default: ""),
      at: reader.date("at")
    )
  }
}

/// The enabled scheduled task that runs next.
public struct GlanceNextRun: Equatable, Sendable {
  public let id: String
  public let title: String
  /// When the task runs, in UTC. Nil when unknown.
  public let at: Date?

  public init(id: String, title: String, at: Date?) {
    self.id = id
    self.title = title
    self.at = at
  }

  init(reader: GlanceReader) {
    self.init(
      id: reader.string("id", default: ""),
      title: reader.string("title", default: ""),
      at: reader.date("at")
    )
  }
}

/// The glance of the daemon: the state of its sessions at work, the approvals waiting, the
/// sessions in error, the last result and the next planned run. The decoder is lenient: a
/// missing count reads zero, a missing list reads empty, a missing date reads nil, a count
/// written as a string of digits reads the number.
public struct Glance: Equatable, Sendable {
  public let generatedAt: Date?
  public let running: [GlanceSession]
  /// How many approvals wait for the owner.
  public let waiting: Int
  /// How many open main sessions are in error.
  public let failed: Int
  public let last: GlanceLastResult?
  public let nextRun: GlanceNextRun?

  public init(
    generatedAt: Date?,
    running: [GlanceSession],
    waiting: Int,
    failed: Int,
    last: GlanceLastResult?,
    nextRun: GlanceNextRun?
  ) {
    self.generatedAt = generatedAt
    self.running = running
    self.waiting = waiting
    self.failed = failed
    self.last = last
    self.nextRun = nextRun
  }

  /// Decodes the answer of the daemon. Returns nil when the body is not a JSON object.
  public static func decode(_ data: Data) -> Glance? {
    guard let reader = GlanceReader(data: data) else {
      return nil
    }
    let running = reader.list("running").map { GlanceSession(reader: GlanceReader($0)) }
    let last = reader.object("last").map { GlanceLastResult(reader: GlanceReader($0)) }
    let nextRun = reader.object("nextRun").map { GlanceNextRun(reader: GlanceReader($0)) }
    return Glance(
      generatedAt: reader.date("generatedAt"),
      running: running,
      waiting: reader.count("waiting"),
      failed: reader.count("failed"),
      last: last,
      nextRun: nextRun
    )
  }

  // MARK: Dates

  private static let isoWithFraction: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()

  private static let isoPlain: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime]
    return formatter
  }()

  /// Reads an ISO 8601 moment in UTC, with or without fractional seconds. Nil when the word
  /// is not a date.
  public static func parseISO8601(_ text: String) -> Date? {
    isoWithFraction.date(from: text) ?? isoPlain.date(from: text)
  }
}

// MARK: What a widget draws

public extension Glance {
  /// The counts without the zero ones, in the language asked. "Idle" when nothing is open.
  func countsText(_ language: GlanceLanguage) -> String {
    var parts: [String] = []
    if running.count > 0 {
      parts.append(language == .french
        ? "\(running.count) en cours"
        : "\(running.count) running")
    }
    if waiting > 0 {
      parts.append(language == .french ? "\(waiting) en attente" : "\(waiting) waiting")
    }
    if failed > 0 {
      if language == .french {
        parts.append(failed > 1 ? "\(failed) échecs" : "\(failed) échec")
      } else {
        parts.append("\(failed) failed")
      }
    }
    if parts.isEmpty {
      return language == .french ? "Au repos" : "Idle"
    }
    return parts.joined(separator: ", ")
  }

  /// The words of the state of the last result, or "no result" when there is none. An
  /// unknown state is kept as its word.
  func lastStateText(_ language: GlanceLanguage) -> String {
    guard let last else {
      return language == .french ? "Aucun résultat" : "No result"
    }
    switch last.state {
    case "completed":
      return language == .french ? "Terminé" : "Completed"
    case "error":
      return language == .french ? "Échec" : "Failed"
    default:
      return last.state
    }
  }
}

/// Reads the values of a JSON object leniently. Every reader answers a fallback instead of
/// throwing, so a field the daemon omits never breaks the glance.
struct GlanceReader {
  let object: [String: Any]

  init(_ object: [String: Any]) {
    self.object = object
  }

  init?(data: Data) {
    guard let any = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
      let object = any as? [String: Any]
    else {
      return nil
    }
    self.object = object
  }

  /// The word of a key, or the fallback when it is missing or not a word.
  func string(_ key: String, default fallback: String) -> String {
    object[key] as? String ?? fallback
  }

  /// A count. A number reads itself, a string of digits reads the number, anything else
  /// (missing, null, another type) reads zero.
  func count(_ key: String) -> Int {
    let any = object[key]
    if let number = any as? NSNumber {
      return number.intValue
    }
    if let text = any as? String, let number = Int(text.trimmingCharacters(in: .whitespaces)) {
      return number
    }
    return 0
  }

  /// A moment in UTC, or nil when the key is missing or its word is not a date.
  func date(_ key: String) -> Date? {
    guard let text = object[key] as? String else {
      return nil
    }
    return Glance.parseISO8601(text)
  }

  /// A list of objects, empty when the key is missing or holds something else.
  func list(_ key: String) -> [[String: Any]] {
    (object[key] as? [Any])?.compactMap { $0 as? [String: Any] } ?? []
  }

  /// An object, nil when the key is missing, null or holds something else.
  func object(_ key: String) -> [String: Any]? {
    object[key] as? [String: Any]
  }
}
