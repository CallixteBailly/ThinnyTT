#!/usr/bin/env bash
# Builds ThinnyPocketCore as a Swift module plus a library, builds the tests as one
# executable linked with that library, and runs them. Only the Command Line Tools are
# needed: no Xcode, no Swift package, no XCTest. The module is compiled in Swift 6 language
# mode, so its concurrency is checked on every run. Run from the root of the repository:
#   bash scripts/apple-core-check.sh
# The Swift of this program keeps two spaces of indentation, like the TypeScript of the
# repository (the Objective-C of macos/ keeps four). Setting THINNYTT_CORE_CHECK_NO_OVERLAY
# to a nonempty word skips the overlay below, for a machine that compiles without it.
# Everything is built in a temporary folder that is removed at the end; the script exits
# with the exit code of the tests.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/thinny-pocket-core.XXXXXX")"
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

echo "building ThinnyPocketCore..."
swiftc \
  -parse-as-library \
  -swift-version 6 \
  -emit-module \
  -emit-module-path "$OUT/ThinnyPocketCore.swiftmodule" \
  -emit-library \
  -o "$OUT/libThinnyPocketCore.dylib" \
  -module-name ThinnyPocketCore \
  -target "$TARGET" \
  -sdk "$SDK" \
  "${OVERLAY_ARGS[@]+"${OVERLAY_ARGS[@]}"}" \
  "$ROOT"/apple/ThinnyPocketCore/Sources/*.swift

echo "building tests..."
swiftc \
  -parse-as-library \
  -I "$OUT" \
  -L "$OUT" \
  -lThinnyPocketCore \
  -Xlinker -rpath -Xlinker "$OUT" \
  -target "$TARGET" \
  -sdk "$SDK" \
  "${OVERLAY_ARGS[@]+"${OVERLAY_ARGS[@]}"}" \
  "$ROOT"/apple/ThinnyPocketCore/Tests/TestSupport.swift \
  "$ROOT"/apple/ThinnyPocketCore/Tests/GlanceTests.swift \
  "$ROOT"/apple/ThinnyPocketCore/Tests/GlanceClientTests.swift \
  "$ROOT"/apple/ThinnyPocketCore/Tests/PairingTests.swift \
  "$ROOT"/apple/ThinnyPocketCore/Tests/main.swift \
  -o "$OUT/pocket-tests"

echo "running tests..."
"$OUT/pocket-tests"
