// ThinnyPocket: the screen that shows the glance of the daemon. Compiled for macOS;
// not compiled for iOS on 2026-12-25 (no Xcode here).

import SwiftUI

struct GlanceView: View {
  @EnvironmentObject private var state: PocketState
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    List {
      if let glance = state.glance {
        Section("Now") {
          Text(glance.countsText(language))
          ForEach(glance.running, id: \.id) { session in
            row(for: session)
          }
          if glance.running.isEmpty {
            Text("No session at work.")
              .foregroundStyle(.secondary)
          }
        }
        Section("Waiting and failed") {
          LabeledContent("Waiting", value: String(glance.waiting))
          LabeledContent("Failed", value: String(glance.failed))
        }
        Section("Last result") {
          if let last = glance.last {
            Text(last.title)
            LabeledContent("State", value: glance.lastStateText(language))
            if let at = last.at {
              LabeledContent("At", value: Self.time(at))
            }
          } else {
            Text("No result yet.")
              .foregroundStyle(.secondary)
          }
        }
        Section("Next run") {
          if let nextRun = glance.nextRun {
            Text(nextRun.title)
            if let at = nextRun.at {
              LabeledContent("At", value: Self.time(at))
            }
          } else {
            Text("Nothing planned.")
              .foregroundStyle(.secondary)
          }
        }
      } else if let failure = state.failure {
        Section {
          Text(failure)
        }
      } else {
        Section {
          Text("Reading the glance...")
            .foregroundStyle(.secondary)
        }
      }
      Section {
        // The glance is read on the opening and on the signal of the widget alone: the
        // owner reads it again by hand when the app stays open.
        Button("Read again") {
          Task { await state.refresh() }
        }
        .disabled(state.busy)
        Button("Unpair", role: .destructive) {
          Task { await state.unpair() }
        }
        .disabled(state.busy)
      }
    }
    .navigationTitle("Glance")
    .task {
      if state.glance == nil {
        await state.refresh()
      }
    }
  }

  /// One session at work. The session the widget opened carries a small caption, so the
  /// tap of the widget lands on a visible place.
  private func row(for session: GlanceSession) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      if session.id == state.openedSessionID {
        Text("From the widget")
          .font(.caption2)
          .foregroundStyle(.secondary)
      }
      Text(session.line)
      HStack(spacing: 8) {
        Text(session.agent)
        if let since = session.since {
          Text(Self.time(since))
        }
      }
      .font(.footnote)
      .foregroundStyle(.secondary)
    }
  }

  /// A short time, built per call: a date formatter is a mutable object and is not kept
  /// in a static of a view.
  private static func time(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.dateStyle = .none
    formatter.timeStyle = .short
    return formatter.string(from: date)
  }
}
