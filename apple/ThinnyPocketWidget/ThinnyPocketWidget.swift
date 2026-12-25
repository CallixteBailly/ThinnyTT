// ThinnyPocketWidget: the widget of the glance, one extension for the home screen of the
// iPhone and for the watch (complications and Smart Stack cards). WidgetKit: not compiled
// on this machine, which has no Xcode (2026-12-25).

import AppIntents
import SwiftUI
import WidgetKit
#if canImport(UIKit)
import UIKit
#endif

@main
struct ThinnyPocketWidgetBundle: WidgetBundle {
  var body: some Widget {
    GlanceWidget()
  }
}

/// What one timeline entry draws: the glance, or the reason it has none.
enum GlanceContent: Sendable {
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

struct GlanceEntry: TimelineEntry, Sendable {
  let date: Date
  let content: GlanceContent
}

/// The provider of the timeline. It reads the pairing of the device (the address in the
/// shared defaults of the app group, the token in the Keychain under the group shared
/// with the application) and asks the daemon for a new glance. The timeline asks for a
/// new reading in fifteen minutes, whatever the answer was.
///
/// The two reads take the completion form the `TimelineProvider` protocol declares on
/// every platform: the completion is a requirement of the protocol, the asynchronous
/// sugar of the SDK is not, and a provider written with it alone does not conform on
/// this toolchain. Each read runs in a task of its own, which is not isolated to any
/// actor, so the Keychain is read and the daemon is asked away from the main thread.
struct GlanceProvider: TimelineProvider {
  func placeholder(in context: Context) -> GlanceEntry {
    GlanceEntry(date: Date(), content: .unpaired)
  }

  func getSnapshot(in context: Context, completion: @escaping @Sendable (GlanceEntry) -> Void) {
    Task {
      completion(GlanceEntry(date: Date(), content: await read()))
    }
  }

  func getTimeline(in context: Context, completion: @escaping @Sendable (Timeline<GlanceEntry>) -> Void) {
    Task {
      let date = Date()
      let content = await read()
      completion(Timeline(
        entries: [GlanceEntry(date: date, content: content)],
        policy: .after(date.addingTimeInterval(15 * 60))
      ))
    }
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

/// Opens the application on the session a tap on the widget chose. The system opens the
/// containing application because `openAppWhenRun` is true. The framework hands no URL
/// to the application on the run of an intent, so the session rides in the parameter:
/// the widget presets it when it builds the button (widgets do not resolve parameters),
/// and `perform` leaves it in the shared defaults of the app group, where the
/// application reads it and forgets it when it opens.
struct OpenGlanceIntent: AppIntent {
  static let title: LocalizedStringResource = "Open the glance"
  static let openAppWhenRun = true

  /// The identifier of the session to open, or empty for the glance alone.
  @Parameter(title: "Session")
  var sessionID: String

  init() {}

  init(sessionID: String) {
    self.sessionID = sessionID
  }

  func perform() async throws -> some IntentResult {
    if !sessionID.isEmpty,
      let defaults = UserDefaults(suiteName: PocketConfiguration.appGroup)
    {
      defaults.set(sessionID, forKey: PocketConfiguration.pendingSessionKey)
    }
    return .result()
  }
}

struct GlanceWidget: Widget {
  private let kind = "ThinnyGlance"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: GlanceProvider()) { entry in
      GlanceWidgetView(entry: entry)
        // The home screen families draw their own opaque surface, the system background
        // in the current scheme, so the wallpaper never shows through. The accessory
        // families stay clear: the watch and the Lock Screen draw the platter behind
        // them, and the surface of the platter is what the system gives.
        .containerBackground(for: .widget) {
          #if canImport(UIKit)
          Color(uiColor: .systemBackground)
          #else
          Color.clear
          #endif
        }
    }
    .configurationDisplayName("Thinny glance")
    .description("The sessions at work, what waits for you and what failed.")
    #if os(watchOS)
    // The home screen families do not exist on watchOS, and the corner accessory does
    // not exist on iOS: one family names only what its platform declares.
    .supportedFamilies([
      .accessoryCircular,
      .accessoryRectangular,
      .accessoryInline,
      .accessoryCorner,
    ])
    #else
    .supportedFamilies([
      .systemSmall,
      .systemMedium,
      .accessoryCircular,
      .accessoryRectangular,
      .accessoryInline,
    ])
    #endif
  }
}
