// ThinnyPocketWatch: the list of the glance, its state, and the control to read it
// again. SwiftUI for watchOS: not compiled on this machine, which has no Xcode
// (2026-12-25).

import SwiftUI

/// The reads of the Keychain, away from the main actor. The store is Sendable, and a
/// nonisolated asynchronous function runs on the global executor, so the synchronous
/// wait on the Keychain daemon never runs on the main thread the interface lives on.
/// That is a rule of the default isolation of the project: the note beside
/// `SWIFT_VERSION` in apple/project.yml says what to do if that default ever changes.
private enum TokenWork {
  static func read(base: String, store: KeychainTokenStore) async -> String? {
    store.read(base: base)
  }
}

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
    // No read of the Keychain here: restore() reads it off the main actor.
    self.paired = false
    WatchLink.shared.activate()
    // A tap on an accessory of the watch can leave a session in the shared defaults: the
    // signal of the intent tells the watch application, in the front, to read it.
    PendingSession.listen { [weak self] in
      self?.consumePendingSession()
    }
  }

  /// Reads the pairing off the main actor and says whether the watch holds one. Called
  /// before the first refresh, when the application opens.
  func restore() async {
    consumePendingSession()
    guard let defaults,
      let base = defaults.string(forKey: PocketConfiguration.baseKey),
      !base.isEmpty
    else {
      paired = false
      return
    }
    paired = await TokenWork.read(base: base, store: store) != nil
  }

  /// Reads the glance again, straight from the daemon over the network of the watch.
  func refresh() async {
    guard let base = await currentBase() else {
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

  /// The session an accessory widget of the watch left in the shared defaults: read and
  /// forgotten at once. The watch shows no session of its own, so the read only clears
  /// the key, and nothing stale waits for a later activation.
  func consumePendingSession() {
    PendingSession.take()
  }

  /// The address the token is kept under. The read of the Keychain runs off the main
  /// actor.
  private func currentBase() async -> String? {
    guard let defaults,
      let base = defaults.string(forKey: PocketConfiguration.baseKey),
      !base.isEmpty,
      await TokenWork.read(base: base, store: store) != nil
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
      await state.restore()
      if state.paired, state.glance == nil {
        await state.refresh()
      }
    }
  }
}
