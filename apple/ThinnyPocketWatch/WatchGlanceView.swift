// ThinnyPocketWatch: the list of the glance, its state, and the control to read it
// again. SwiftUI for watchOS: not compiled on this machine, which has no Xcode
// (2026-12-25).

import SwiftUI

/// The state of the watch application. The pairing is not made here: the phone sends it
/// over WatchConnectivity, and the watch keeps it in its own Keychain under the group
/// shared with the widget extension of the watch.
@MainActor
final class WatchGlanceModel: ObservableObject {
  @Published private(set) var glance: Glance?
  @Published private(set) var failure: String?
  @Published private(set) var busy = false
  /// True when the watch holds a pairing sent by the phone.
  @Published private(set) var paired = false

  private let store: KeychainTokenStore
  private let defaults: UserDefaults?

  init() {
    let accessGroup = PocketConfiguration.keychainAccessGroup()
    let defaults = UserDefaults(suiteName: PocketConfiguration.appGroup)
    let store = KeychainTokenStore(accessGroup: accessGroup)
    self.store = store
    self.defaults = defaults
    let base = defaults?.string(forKey: PocketConfiguration.baseKey) ?? ""
    self.paired = !base.isEmpty && store.read(base: base) != nil
    WatchLink.shared.activate()
  }

  /// Reads the glance again, straight from the daemon over the network of the watch.
  func refresh() async {
    guard let base = currentBase() else {
      return
    }
    busy = true
    defer { busy = false }
    let client = GlanceClient(base: base, tokenStore: store)
    do {
      glance = try await client.glance()
      failure = nil
    } catch let error as GlanceError {
      failure = PocketConfiguration.words(for: error)
    } catch {
      failure = "The glance could not be read."
    }
  }

  /// The address the token is kept under.
  private func currentBase() -> String? {
    guard let defaults,
      let base = defaults.string(forKey: PocketConfiguration.baseKey),
      !base.isEmpty,
      store.read(base: base) != nil
    else {
      return nil
    }
    return base
  }
}

struct WatchGlanceView: View {
  @EnvironmentObject private var state: WatchGlanceModel
  private let language = PocketConfiguration.preferredLanguage()

  var body: some View {
    List {
      if let glance = state.glance {
        Section {
          Text(glance.countsText(language))
            .font(.headline)
          ForEach(glance.running, id: \.id) { session in
            VStack(alignment: .leading, spacing: 2) {
              Text(session.line)
              Text(session.agent)
                .font(.caption2)
                .foregroundStyle(.secondary)
            }
          }
          if glance.running.isEmpty {
            Text("No session at work.")
              .foregroundStyle(.secondary)
          }
        }
        Section {
          LabeledContent("Last", value: glance.lastStateText(language))
          if let nextRun = glance.nextRun {
            Text(nextRun.title)
              .font(.caption)
          }
        }
      } else if let failure = state.failure {
        Section {
          Text(failure)
        }
      } else if !state.paired {
        Section {
          Text("Pair the iPhone first. The phone sends the pairing to the watch when it opens.")
            .foregroundStyle(.secondary)
        }
      } else {
        Section {
          Text("Reading the glance...")
            .foregroundStyle(.secondary)
        }
      }
      Section {
        Button("Read again") {
          Task { await state.refresh() }
        }
        .disabled(state.busy || !state.paired)
      }
    }
    .navigationTitle("Glance")
    .task {
      if state.paired, state.glance == nil {
        await state.refresh()
      }
    }
  }
}
