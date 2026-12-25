// ThinnyPocket: the screen that pairs the phone with the daemon.
// SwiftUI for iOS: not compiled on this machine, which has no Xcode (2026-12-25).

import SwiftUI

struct PairingView: View {
  @EnvironmentObject private var state: PocketState

  var body: some View {
    Form {
      Section {
        TextField("https://mac.example.com:47322", text: $state.address)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
        TextField("Code", text: $state.code)
          .keyboardType(.numberPad)
          .onChange(of: state.code) { _, newValue in
            let digits = newValue.filter { $0.isNumber }
            if digits != newValue || digits.count > 6 {
              state.code = String(digits.prefix(6))
            }
          }
        TextField("Name of the device", text: $state.deviceName)
      } header: {
        Text("Pair with the daemon")
      } footer: {
        Text("Type the address of the Mac and the six digits shown on it. The address must be https:, or http: on the Mac alone.")
      }
      Section {
        Button("Pair") {
          Task { await state.pair() }
        }
        .disabled(state.busy || state.code.count != 6 || state.address.isEmpty)
        if let failure = state.failure {
          Text(failure)
            .foregroundStyle(.secondary)
        }
      }
    }
    .navigationTitle("Thinny Pocket")
  }
}
