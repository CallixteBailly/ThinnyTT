// ThinnyPocketWatch: the application of the watch, with the glance as a list. Compiled
// for macOS; not compiled for watchOS on 2026-12-25 (no Xcode here).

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
