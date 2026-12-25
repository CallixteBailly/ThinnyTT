// ThinnyPocketWidget: the widget of the glance, one extension for the home screen of the
// iPhone and for the watch (complications and Smart Stack cards). WidgetKit: not compiled
// on this machine, which has no Xcode (2026-12-25).

import SwiftUI
import WidgetKit

@main
struct ThinnyPocketWidgetBundle: WidgetBundle {
  var body: some Widget {
    GlanceWidget()
  }
}

/// What one timeline entry draws: the glance, or the reason it has none.
enum GlanceContent {
  case glance(Glance)
  case unpaired
  case failure(String)

  /// The glance, when the entry holds one.
  var glance: Glance? {
    if case .glance(let value) = self {
      return value
    }
    return nil
  }

  /// The words shown when the entry holds no glance.
  var message: String? {
    switch self {
    case .glance:
      return nil
    case .unpaired:
      return "Pair the phone first."
    case .failure(let words):
      return words
    }
  }
}

struct GlanceEntry: TimelineEntry {
  let date: Date
  let content: GlanceContent
}

/// The provider of the timeline. It reads the pairing of the device (the address in the
/// shared defaults of the app group, the token in the Keychain under the group shared
/// with the application) and asks the daemon for a new glance. The timeline asks for a
/// new reading in fifteen minutes, whatever the answer was.
struct GlanceProvider: TimelineProvider {
  func placeholder(in context: Context) -> GlanceEntry {
    GlanceEntry(date: Date(), content: .unpaired)
  }

  func getSnapshot(in context: Context) async -> GlanceEntry {
    GlanceEntry(date: Date(), content: await read())
  }

  func getTimeline(in context: Context) async -> Timeline<GlanceEntry> {
    let date = Date()
    let content = await read()
    return Timeline(
      entries: [GlanceEntry(date: date, content: content)],
      policy: .after(date.addingTimeInterval(15 * 60))
    )
  }

  /// One reading of the daemon, or the words of the reason there is none.
  private func read() async -> GlanceContent {
    guard let defaults = UserDefaults(suiteName: PocketConfiguration.appGroup),
      let base = defaults.string(forKey: PocketConfiguration.baseKey),
      !base.isEmpty,
      let accessGroup = PocketConfiguration.keychainAccessGroup()
    else {
      return .unpaired
    }
    let store = KeychainTokenStore(accessGroup: accessGroup)
    guard store.read(base: base) != nil else {
      return .unpaired
    }
    let client = GlanceClient(base: base, tokenStore: store)
    do {
      return .glance(try await client.glance())
    } catch let error as GlanceError {
      return .failure(PocketConfiguration.words(for: error))
    } catch {
      return .failure("The glance could not be read.")
    }
  }
}

/// Opens the application. The session to show rides on the URL of the widget
/// (`thinnytt://session/<id>`), which the application reads when it opens.
struct OpenGlanceIntent: AppIntent {
  static let title: LocalizedStringResource = "Open the glance"
  static let openAppWhenRun = true

  func perform() async throws -> some IntentResult {
    .result()
  }
}

struct GlanceWidget: Widget {
  private let kind = "ThinnyGlance"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: GlanceProvider()) { entry in
      GlanceWidgetView(entry: entry)
        // The system draws the chrome of the widget; the families carry no background of
        // their own, so the surface stays what the system gives.
        .containerBackground(for: .widget) { Color.clear }
    }
    .configurationDisplayName("Thinny glance")
    .description("The sessions at work, what waits for you and what failed.")
    .supportedFamilies([
      .systemSmall,
      .systemMedium,
      .accessoryCircular,
      .accessoryRectangular,
      .accessoryInline,
      .accessoryCorner,
    ])
  }
}
