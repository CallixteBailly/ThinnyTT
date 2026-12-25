// ThinnyPocketWidget: the views of the widget, one per family. The families of the home
// screen (systemSmall, systemMedium) and the families of the watch (accessoryCircular,
// accessoryRectangular, accessoryInline, accessoryCorner). SwiftUI and WidgetKit: not
// compiled on this machine, which has no Xcode (2026-12-25).

import SwiftUI
import WidgetKit

/// Chooses the view of the family.
struct GlanceWidgetView: View {
  @Environment(\.widgetFamily) private var family
  let entry: GlanceEntry

  var body: some View {
    switch family {
    case .systemMedium:
      HomeMediumView(content: entry.content)
    case .accessoryCircular:
      CircularView(content: entry.content)
    case .accessoryRectangular:
      RectangularView(content: entry.content)
    case .accessoryInline:
      InlineView(content: entry.content)
    case .accessoryCorner:
      CornerView(content: entry.content)
    default:
      // systemSmall, and any family added later, reads like the small one.
      HomeSmallView(content: entry.content)
    }
  }
}

/// The small widget: the counts, the first session at work, the last result. The whole
/// surface is one button that opens the application on the session.
struct HomeSmallView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      Button(intent: OpenGlanceIntent()) {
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
      }
      .buttonStyle(.plain)
      .widgetURL(PocketConfiguration.sessionURL(for: glance))
    } else {
      Text(content.message ?? "")
        .font(.caption)
    }
  }
}

/// The medium widget: the counts and the last result on the left, the next run on the
/// right. The whole surface is one button, like the small one.
struct HomeMediumView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      Button(intent: OpenGlanceIntent()) {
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
      }
      .buttonStyle(.plain)
      .widgetURL(PocketConfiguration.sessionURL(for: glance))
    } else {
      Text(content.message ?? "")
        .font(.caption)
    }
  }
}

/// The round accessory: a gauge of the share of sessions at work among those open, the
/// count in the middle.
struct CircularView: View {
  let content: GlanceContent

  var body: some View {
    if let glance = content.glance {
      Gauge(value: Self.share(glance), in: 0...1) {
      } currentValueLabel: {
        Text(String(glance.running.count))
      }
      .gaugeStyle(.accessoryCircular)
    } else {
      Text(content.message ?? "")
        .font(.caption2)
    }
  }

  /// The share of sessions at work among those open: at work over at work plus waiting.
  /// Zero when nothing is open.
  private static func share(_ glance: Glance) -> Double {
    let open = glance.running.count + glance.waiting
    guard open > 0 else {
      return 0
    }
    return Double(glance.running.count) / Double(open)
  }
}

/// The rectangular accessory: three lines, one per idea.
struct RectangularView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      VStack(alignment: .leading, spacing: 2) {
        Text(glance.running.first?.line ?? "No session at work")
          .lineLimit(1)
        Text(glance.countsText(language))
          .lineLimit(1)
        Text(glance.lastStateText(language))
          .lineLimit(1)
          .foregroundStyle(.secondary)
      }
    } else {
      Text(content.message ?? "")
        .font(.caption2)
    }
  }
}

/// The inline accessory: one line.
struct InlineView: View {
  let content: GlanceContent

  var body: some View {
    if let glance = content.glance {
      Text(glance.countsText(language))
    } else {
      Text(content.message ?? "")
    }
  }
}

/// The corner accessory of the watch: the counts at the corner, the session at work on
/// the curved label under it.
struct CornerView: View {
  let content: GlanceContent
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    if let glance = content.glance {
      Text(glance.countsText(language))
        .widgetLabel {
          Text(glance.running.first?.line ?? glance.lastStateText(language))
        }
    } else {
      Text(content.message ?? "")
    }
  }
}
