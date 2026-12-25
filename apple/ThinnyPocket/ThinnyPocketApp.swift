// ThinnyPocket: the application of the iPhone that pairs with the daemon and shows the
// glance. SwiftUI for iOS: not compiled on this machine, which has no Xcode (2026-12-25).

import SwiftUI

@main
struct ThinnyPocketApp: App {
  @StateObject private var state = PocketState()

  var body: some Scene {
    WindowGroup {
      PocketRootView()
        .environmentObject(state)
        .onOpenURL { url in
          state.openedFromWidget(url: url)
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
    .onAppear {
      state.linkWithWatch()
    }
  }
}
