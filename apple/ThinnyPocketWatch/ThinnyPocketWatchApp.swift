// ThinnyPocketWatch: the application of the watch, with the glance as a list.
// SwiftUI for watchOS: not compiled on this machine, which has no Xcode (2026-12-25).

import SwiftUI

@main
struct ThinnyPocketWatchApp: App {
  @StateObject private var state = WatchGlanceModel()

  var body: some Scene {
    WindowGroup {
      NavigationStack {
        WatchGlanceView()
          .environmentObject(state)
      }
    }
  }
}
