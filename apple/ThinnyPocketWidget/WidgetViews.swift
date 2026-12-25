// ThinnyPocketWidget: the views of the widget, one per family. The families of the home
// screen (systemSmall, systemMedium) and the families of the watch (accessoryCircular,
// accessoryRectangular, accessoryInline, accessoryCorner). SwiftUI and WidgetKit: not
// compiled on this machine, which has no Xcode (2026-12-25).

import SwiftUI
import WidgetKit
#if os(iOS)
import UIKit
#endif

/// Chooses the view of the family, and the surface the family draws on.
struct GlanceWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: GlanceEntry

  /// The surface behind the content, chosen per family: on the two families of the home
  /// screen an opaque colour, the system background in the current scheme, the only
  /// families drawn straight on the wallpaper; on the five accessory families clear,
  /// because the system draws what sits behind them itself (vibrant on the Lock Screen,
  /// full colour or accented on the watch, says `WidgetRenderingMode`) and the widget
  /// adds nothing behind them unless it places `AccessoryWidgetBackground` itself.
  private var surface: Color {
    #if os(watchOS)
    // The watch declares only accessory families.
    return .clear
    #elseif os(iOS)
    if family == .systemSmall || family == .systemMedium {
      return Color(uiColor: .systemBackground)
    }
    return .clear
    #else
    return .clear
    #endif
  }

  var body: some View {
    Group {
      switch family {
      #if !os(watchOS)
      case .systemSmall:
        HomeSmallView(content: entry.content)
      case .systemMedium:
        HomeMediumView(content: entry.content)
      #endif
      case .accessoryCircular:
        CircularView(content: entry.content)
      case .accessoryRectangular:
        RectangularView(content: entry.content)
      case .accessoryInline:
        InlineView(content: entry.content)
      #if os(watchOS)
      case .accessoryCorner:
        CornerView(content: entry.content)
      #endif
      default:
        // A family added later reads like the small one at home, like the rectangular
        // one on the watch.
        #if os(watchOS)
        RectangularView(content: entry.content)
        #else
        HomeSmallView(content: entry.content)
        #endif
      }
    }
    .containerBackground(for: .widget) { surface }
  }
}

/// The small widget: the counts, the first session at work, the last result. The whole
/// surface is one tappable region: the URL of the widget, which the system hands to the
/// application (`thinnytt://session/<id>`).
struct HomeSmallView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      VStack(alignment: .leading, spacing: 4) {
        Text(glance.countsText(language))
          .font(.headline)
          .lineLimit(2)
          .multilineTextAlignment(.leading)
        Spacer()
        if let session = glance.running.first {
          Text(session.line)
            .font(.caption)
            .lineLimit(2)
            .multilineTextAlignment(.leading)
        }
        Text(glance.lastStateText(language))
          .font(.caption2)
          .foregroundStyle(.secondary)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      .widgetURL(PocketConfiguration.sessionURL(for: glance))
    } else {
      Text(content.message ?? "")
        .font(.caption)
    }
  }
}

/// The medium widget: the counts and the last result on the left, the next run on the
/// right. The whole surface is one tappable region, like the small one.
struct HomeMediumView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      HStack(alignment: .top, spacing: 16) {
        VStack(alignment: .leading, spacing: 4) {
          Text(glance.countsText(language))
            .font(.headline)
            .lineLimit(2)
            .multilineTextAlignment(.leading)
          Spacer()
          if let session = glance.running.first {
            Text(session.line)
              .font(.caption)
              .lineLimit(1)
          } else {
            Text("No session at work.")
              .font(.caption)
              .foregroundStyle(.secondary)
          }
          Text(glance.lastStateText(language))
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        VStack(alignment: .leading, spacing: 4) {
          Text("Next")
            .font(.caption2)
            .foregroundStyle(.secondary)
          Text(glance.nextRun?.title ?? "Nothing planned")
            .font(.caption)
            .lineLimit(2)
            .multilineTextAlignment(.leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .widgetURL(PocketConfiguration.sessionURL(for: glance))
    } else {
      Text(content.message ?? "")
        .font(.caption)
    }
  }
}

/// The round accessory: a gauge of the share of sessions at work among those open, the
/// count in the middle. The gauge is a button whose intent opens the application on the
/// session: of the accessory families, the round and the rectangular one are the two the
/// documentation gives a button on the iPhone, and a surface the system renders without
/// interaction (a complication of the watch face) keeps the default of a tap, the
/// application alone.
struct CircularView: View {
  let content: GlanceContent

  var body: some View {
    if let glance = content.glance {
      Button(intent: OpenGlanceIntent(sessionID: PocketConfiguration.sessionID(for: glance))) {
        Gauge(value: Self.share(glance), in: 0...1) {
        } currentValueLabel: {
          Text(String(glance.running.count))
        }
        .gaugeStyle(.accessoryCircular)
      }
      .buttonStyle(.plain)
    } else {
      Text(content.message ?? "")
        .font(.caption2)
    }
  }

  /// The share of sessions at work among those open: at work over at work plus waiting
  /// plus in error, the three counts of open sessions the glance carries. Zero when
  /// nothing is open.
  private static func share(_ glance: Glance) -> Double {
    let open = glance.running.count + glance.waiting + glance.failed
    guard open > 0 else {
      return 0
    }
    return Double(glance.running.count) / Double(open)
  }
}

/// The rectangular accessory: three lines, one per idea. The lines are a link to the
/// session: the rectangular family is the one accessory the documentation gives a link
/// to, and a tap on it hands the URL to the application.
struct RectangularView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      if let url = PocketConfiguration.sessionURL(for: glance) {
        Link(destination: url) {
          lines(glance)
        }
      } else {
        lines(glance)
      }
    } else {
      Text(content.message ?? "")
        .font(.caption2)
    }
  }

  private func lines(_ glance: Glance) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(glance.running.first?.line ?? "No session at work")
        .lineLimit(1)
      Text(glance.countsText(language))
        .lineLimit(1)
      Text(glance.lastStateText(language))
        .lineLimit(1)
        .foregroundStyle(.secondary)
    }
  }
}

/// The inline accessory: one line. Neither a link nor a button is documented for the
/// inline family, so the line is plain: a tap opens the application.
struct InlineView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      Text(glance.countsText(language))
    } else {
      Text(content.message ?? "")
    }
  }
}

/// The corner accessory of the watch: the counts at the corner, the session at work on
/// the curved label under it. `widgetLabel` belongs to the corner accessory, which the
/// watch alone declares, so it sits behind the same condition as the family.
struct CornerView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      #if os(watchOS)
      Text(glance.countsText(language))
        .widgetLabel {
          Text(glance.running.first?.line ?? glance.lastStateText(language))
        }
      #else
      Text(glance.countsText(language))
      #endif
    } else {
      Text(content.message ?? "")
    }
  }
}
