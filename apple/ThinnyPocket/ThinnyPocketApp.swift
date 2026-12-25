// ThinnyPocket: the application of the iPhone that pairs with the daemon and shows the
// glance. SwiftUI for iOS: not compiled on this machine, which has no Xcode (2026-12-25).

import SwiftUI

@main
struct ThinnyPocketApp: App {
  @Environment(\.scenePhase) private var scenePhase
  @StateObject private var state = PocketState()

  var body: some Scene {
    WindowGroup {
      PocketRootView()
        .environmentObject(state)
        .onOpenURL { url in
          state.openedFromWidget(url: url)
        }
        .onChange(of: scenePhase) { _, phase in
          // A tap on an accessory widget opens the application without a URL: the session
          // it chose rides in the shared defaults, and this is where the application
          // reads it.
          if phase == .active {
            state.consumePendingSession()
          }
        }
    }
  }
}

/// The root of the application: the screen of pairing until the device holds a token,
/// then the glance. The link to the watch is woken here, so the pairing rides to the
/// watch as soon as the application opens.
struct PocketRootView: View {
  @EnvironmentObject private var state: PocketState

  var body: some View {
    NavigationStack {
      switch state.route {
      case .pairing:
        PairingView()
      case .glance:
        GlanceView()
      }
    }
    .task {
      await state.restore()
      await state.linkWithWatch()
    }
  }
}
