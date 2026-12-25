#!/usr/bin/env bash
# Compiles the three targets of apple/ for macOS, in the Swift 6 language mode, with the
# four sources of ThinnyPocketCore in the same module as the views, to an object
# (`-emit-object`), so the generation of code runs to the end: a `-typecheck` stops
# before it, and the refusal of a C function pointer that captures context is raised
# only there. Run from the root of the repository or from any folder:
#   bash scripts/apple-views-check.sh
# Nothing of iOS or of watchOS is compiled: this check uses the macOS SDK alone, in a
# temporary folder that is removed at the end, and exits with the exit code of the last
# group.
#
# What exists on iOS or watchOS alone is replaced on the stream, for this check alone:
# - `import UIKit` is dropped and `UIDevice.current.name` becomes a literal in
#   PocketState.swift (UIKit is not on macOS);
# - the two `keyboardType` lines and the `textInputAutocapitalization` line are dropped
#   in PairingView.swift (keyboard modifiers of iOS);
# - the three accessory families of the `supportedFamilies` array are dropped in
#   ThinnyPocketWidget.swift (macOS refuses every accessory family, as iOS refuses the
#   corner and watchOS refuses the home families);
# - PhoneLink and WatchLink are replaced by stubs of their names (WatchConnectivity is
#   not on macOS).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/thinny-pocket-views.XXXXXX")"
trap 'rm -rf "$OUT"' EXIT

SDK="$(xcrun --show-sdk-path)"
TARGET="arm64-apple-macos14.0"

# The Command Line Tools 26.3 hold two module maps of the module SwiftBridging in
# /Library/Developer/CommandLineTools/usr/include/swift/, which breaks swiftc as soon as
# Foundation is imported. A file system overlay hides module.modulemap behind an empty file
# while bridging.modulemap stays. A machine without the duplicate (Xcode, or later tools)
# has no bridging.modulemap and compiles without the overlay; THINNYTT_CORE_CHECK_NO_OVERLAY
# forces that path.
OVERLAY_ARGS=()
if [ -f /Library/Developer/CommandLineTools/usr/include/swift/bridging.modulemap ] && [ -z "${THINNYTT_CORE_CHECK_NO_OVERLAY:-}" ]; then
  : > "$OUT/empty.modulemap"
  printf '{"version": 0, "case-sensitive": "false", "roots": [{"name": "/Library/Developer/CommandLineTools/usr/include/swift", "type": "directory", "contents": [{"name": "module.modulemap", "type": "file", "external-contents": "%s/empty.modulemap"}]}]}\n' "$OUT" > "$OUT/overlay.json"
  OVERLAY_ARGS=(-Xcc -ivfsoverlay -Xcc "$OUT/overlay.json")
fi
# "${A[@]+"${A[@]}"}" expands an empty array to nothing even under `set -u`, where plain
# "${A[@]}" is an unbound variable on the Bash 3.2 of macOS, and keeps each element as one
# word when the array is filled.

CORE=(
  "$ROOT"/apple/ThinnyPocketCore/Sources/*.swift
  "$ROOT/apple/PocketCommon/PocketConfiguration.swift"
)

compile() {
  local name="$1"
  shift
  echo "compiling $name..."
  swiftc \
    -parse-as-library \
    -swift-version 6 \
    -whole-module-optimization \
    -emit-object \
    -o "$OUT/$name.o" \
    -target "$TARGET" \
    -sdk "$SDK" \
    "${OVERLAY_ARGS[@]+"${OVERLAY_ARGS[@]}"}" \
    "$@"
}

# The widget extension. macOS refuses the accessory families, so their three names leave
# the supportedFamilies array on the stream.
sed -e '/^      .accessoryCircular,$/d' \
  -e '/^      .accessoryRectangular,$/d' \
  -e '/^      .accessoryInline,$/d' \
  "$ROOT/apple/ThinnyPocketWidget/ThinnyPocketWidget.swift" > "$OUT/ThinnyPocketWidget.macos.swift"
compile "the widget extension" \
  "${CORE[@]}" \
  "$OUT/ThinnyPocketWidget.macos.swift" \
  "$ROOT/apple/ThinnyPocketWidget/WidgetViews.swift"

# The application of the iPhone. PhoneLink is stubbed, the two UIKit uses of PocketState
# and the three keyboard lines of PairingView are replaced on the stream.
cat > "$OUT/PhoneLinkStub.swift" <<'EOF'
// The stub of PhoneLink for the macOS check: the three names PocketState uses.
final class PhoneLink: Sendable {
  static let shared = PhoneLink()
  func activate() {}
  func send(address: String, token: String) {}
}
EOF
sed -e '/^import UIKit$/d' -e 's/UIDevice\.current\.name/"Thinny test device"/' \
  "$ROOT/apple/ThinnyPocket/PocketState.swift" > "$OUT/PocketState.macos.swift"
sed -e '/^          \.keyboardType(/d' \
  -e '/^          \.textInputAutocapitalization(\.never)$/d' \
  "$ROOT/apple/ThinnyPocket/PairingView.swift" > "$OUT/PairingView.macos.swift"
compile "the application of the iPhone" \
  "${CORE[@]}" \
  "$OUT/PhoneLinkStub.swift" \
  "$ROOT/apple/ThinnyPocket/ThinnyPocketApp.swift" \
  "$OUT/PairingView.macos.swift" \
  "$ROOT/apple/ThinnyPocket/GlanceView.swift" \
  "$OUT/PocketState.macos.swift"

# The application of the watch. WatchLink is stubbed.
cat > "$OUT/WatchLinkStub.swift" <<'EOF'
// The stub of WatchLink for the macOS check: the two names the watch views use.
final class WatchLink: Sendable {
  static let shared = WatchLink()
  func activate() {}
}
EOF
compile "the application of the watch" \
  "${CORE[@]}" \
  "$OUT/WatchLinkStub.swift" \
  "$ROOT/apple/ThinnyPocketWatch/ThinnyPocketWatchApp.swift" \
  "$ROOT/apple/ThinnyPocketWatch/WatchGlanceView.swift"

# PocketConfiguration alone with the core: it uses the core, and it is the file whose
# listener of the Darwin center once refused at the generation of code.
compile "PocketConfiguration with the core" \
  "${CORE[@]}"

echo "views check: four groups compiled for macOS, 0 error"
