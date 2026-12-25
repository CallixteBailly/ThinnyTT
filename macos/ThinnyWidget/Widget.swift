import Foundation
import SwiftUI
import WidgetKit

// The widget of the Mac: the glance of the sessions of ThinnyTT, drawn by a WidgetKit
// extension built with the Command Line Tools. The daemon writes the glance into the
// container of this extension (packages/daemon/src/widget-glance.ts), the shell asks WidgetKit
// to look again when the state changes, and the system asks this provider for a timeline.

// MARK: - The glance as the daemon writes it (GlancePayload in packages/shared)

struct GlanceSession: Decodable {
  let id: String
  let title: String
  let agent: String
  let projectName: String
  let since: String?
}

struct GlanceLastResult: Decodable {
  let id: String
  let title: String
  let agent: String
  let state: String
  let at: String?
}

struct GlanceNextRun: Decodable {
  let id: String
  let title: String
  let at: String
}

struct Glance: Decodable {
  let generatedAt: String
  let running: [GlanceSession]
  let waiting: Int
  let failed: Int
  let last: GlanceLastResult?
  let nextRun: GlanceNextRun?
}

// MARK: - Reading the glance

enum GlanceReader {
  // Inside the sandbox, applicationSupportDirectory is the Application Support folder of the
  // container Data directory: exactly where the daemon writes the glance.
  static func url() -> URL? {
    FileManager.default
      .urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
      .appendingPathComponent("ThinnyTT", isDirectory: true)
      .appendingPathComponent("glance.json", isDirectory: false)
  }

  /// Nil when the daemon is not there: the file is missing or cannot be read.
  static func load() -> Glance? {
    guard let url = url(), let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(Glance.self, from: data)
  }

  /// The state of demonstration the gallery draws, redacted by the system.
  static func demonstration() -> Glance {
    Glance(
      generatedAt: "",
      running: [
        GlanceSession(id: "demo-1", title: "Example session", agent: "claude", projectName: "Example", since: nil),
        GlanceSession(id: "demo-2", title: "Another session", agent: "zcode", projectName: "Example", since: nil),
      ],
      waiting: 1,
      failed: 0,
      last: GlanceLastResult(id: "demo-0", title: "Finished session", agent: "claude", state: "completed", at: nil),
      nextRun: GlanceNextRun(id: "demo-r", title: "Scheduled task", at: "")
    )
  }
}

// MARK: - The words of the console, in French and in English

struct GlanceWords {
  let running: String
  let waiting: String
  let failed: String
  let last: String
  let next: String
  let conversationsAtWork: String
  let nothingAtWork: String
  let daemonMissing: String
  let galleryDescription: String

  // The console is French by default and English when the system runs in English.
  static func current() -> GlanceWords {
    let prefersEnglish = Locale.preferredLanguages.first.map { $0.lowercased().hasPrefix("en") } ?? false
    if prefersEnglish {
      return GlanceWords(
        running: "Running",
        waiting: "Waiting",
        failed: "Failed",
        last: "Last",
        next: "Next",
        conversationsAtWork: "Conversations at work",
        nothingAtWork: "Nothing running.",
        daemonMissing: "The daemon is not there. ThinnyTT is not running.",
        galleryDescription: "The glance of the sessions of ThinnyTT."
      )
    }
    return GlanceWords(
      running: "En cours",
      waiting: "En attente",
      failed: "Échec",
      last: "Dernier",
      next: "Prochaine",
      conversationsAtWork: "Conversations en cours",
      nothingAtWork: "Rien en cours.",
      daemonMissing: "Le daemon n'est pas là. ThinnyTT ne tourne pas.",
      galleryDescription: "Le coup d'oeil des sessions de ThinnyTT."
    )
  }
}

// MARK: - The timeline

struct GlanceEntry: TimelineEntry {
  let date: Date
  let glance: Glance?
  // The placeholder and the snapshot draw the demonstration state, blurred by the system.
  let isPlaceholder: Bool
}

struct GlanceProvider: TimelineProvider {
  func placeholder(in context: Context) -> GlanceEntry {
    GlanceEntry(date: Date(), glance: GlanceReader.demonstration(), isPlaceholder: true)
  }

  func getSnapshot(in context: Context, completion: @escaping (GlanceEntry) -> Void) {
    completion(GlanceEntry(date: Date(), glance: GlanceReader.demonstration(), isPlaceholder: true))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<GlanceEntry>) -> Void) {
    let entry = GlanceEntry(date: Date(), glance: GlanceReader.load(), isPlaceholder: false)
    let refresh = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
    completion(Timeline(entries: [entry], policy: .after(refresh)))
  }
}

// MARK: - The deep link

enum GlanceLink {
  // The shell opens a session when the URL names one (thinnytt://open?session=...) and the
  // console otherwise. The small widget opens the last result, the medium one the first
  // session at work.
  static func url(runningId: String?, lastId: String?) -> URL {
    var components = URLComponents()
    components.scheme = "thinnytt"
    components.host = "open"
    let sessionId = runningId ?? lastId
    if let sessionId {
      components.queryItems = [URLQueryItem(name: "session", value: sessionId)]
    }
    return components.url ?? URL(string: "thinnytt://open")!
  }
}

// MARK: - The views

struct GlanceCount: View {
  let label: String
  let value: Int
  let highlighted: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text("\(value)")
        .font(.system(.body, design: .default).weight(.semibold))
        .monospacedDigit()
        .foregroundStyle(highlighted ? Color.orange : Color.primary)
      Text(label)
        .font(.caption2)
        .foregroundStyle(.secondary)
        .lineLimit(1)
    }
  }
}

struct GlanceMissingView: View {
  let words: GlanceWords

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("ThinnyTT")
        .font(.caption)
        .foregroundStyle(.secondary)
      Text(words.daemonMissing)
        .font(.caption)
        .foregroundStyle(.secondary)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
  }
}

struct GlanceSmallView: View {
  let entry: GlanceEntry
  let words: GlanceWords

  var body: some View {
    Group {
      if let glance = entry.glance {
        VStack(alignment: .leading, spacing: 6) {
          HStack(alignment: .top, spacing: 10) {
            GlanceCount(label: words.running, value: glance.running.count, highlighted: false)
            GlanceCount(label: words.waiting, value: glance.waiting, highlighted: glance.waiting > 0)
            GlanceCount(label: words.failed, value: glance.failed, highlighted: glance.failed > 0)
          }
          Spacer(minLength: 0)
          if let last = glance.last {
            VStack(alignment: .leading, spacing: 1) {
              Text(words.last)
                .font(.caption2)
                .foregroundStyle(.secondary)
              Text(last.title)
                .font(.caption)
                .lineLimit(2)
                .foregroundStyle(last.state == "error" ? Color.red : Color.primary)
            }
          }
        }
        .redacted(reason: entry.isPlaceholder ? .placeholder : [])
      } else {
        GlanceMissingView(words: words)
      }
    }
  }
}

struct GlanceMediumView: View {
  let entry: GlanceEntry
  let words: GlanceWords

  var body: some View {
    Group {
      if let glance = entry.glance {
        HStack(alignment: .top, spacing: 12) {
          VStack(alignment: .leading, spacing: 4) {
            Text(words.conversationsAtWork)
              .font(.caption2)
              .foregroundStyle(.secondary)
            if glance.running.isEmpty {
              Text(words.nothingAtWork)
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            ForEach(glance.running.prefix(4), id: \.id) { session in
              HStack(alignment: .firstTextBaseline, spacing: 4) {
                Circle()
                  .fill(Color.accentColor)
                  .frame(width: 5, height: 5)
                Text(session.title)
                  .font(.caption)
                  .lineLimit(1)
                Text(session.agent)
                  .font(.caption2)
                  .foregroundStyle(.secondary)
                  .lineLimit(1)
              }
            }
          }
          Spacer(minLength: 0)
          VStack(alignment: .trailing, spacing: 8) {
            HStack(alignment: .top, spacing: 10) {
              GlanceCount(label: words.running, value: glance.running.count, highlighted: false)
              GlanceCount(label: words.waiting, value: glance.waiting, highlighted: glance.waiting > 0)
              GlanceCount(label: words.failed, value: glance.failed, highlighted: glance.failed > 0)
            }
            if let nextRun = glance.nextRun {
              VStack(alignment: .trailing, spacing: 1) {
                Text(words.next)
                  .font(.caption2)
                  .foregroundStyle(.secondary)
                Text(nextRun.title)
                  .font(.caption2)
                  .lineLimit(1)
              }
            }
          }
        }
        .redacted(reason: entry.isPlaceholder ? .placeholder : [])
      } else {
        GlanceMissingView(words: words)
      }
    }
  }
}

struct GlanceEntryView: View {
  @Environment(\.widgetFamily) private var family
  let entry: GlanceEntry

  private var tapUrl: URL {
    if family == .systemMedium {
      return GlanceLink.url(runningId: entry.glance?.running.first?.id, lastId: nil)
    }
    return GlanceLink.url(runningId: nil, lastId: entry.glance?.last?.id ?? entry.glance?.running.first?.id)
  }

  var body: some View {
    Group {
      if family == .systemMedium {
        GlanceMediumView(entry: entry, words: GlanceWords.current())
      } else {
        GlanceSmallView(entry: entry, words: GlanceWords.current())
      }
    }
    .widgetURL(tapUrl)
    // macOS 14 asks for a container background; the system draws the material behind it.
    .containerBackground(for: .widget) { Color.clear }
  }
}

// MARK: - The widget

@main
struct ThinnyGlance: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "ThinnyGlance", provider: GlanceProvider()) { entry in
      GlanceEntryView(entry: entry)
    }
    .configurationDisplayName("ThinnyTT")
    .description(GlanceWords.current().galleryDescription)
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}
