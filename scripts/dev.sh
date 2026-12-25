#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEV_APP="$ROOT_DIR/dist/ThinnyTT-dev.app"
DEV_MACOS="$DEV_APP/Contents/MacOS"
DEV_RES="$DEV_APP/Contents/Resources"

for tool in clang bun; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Error: required tool '$tool' not found in PATH." >&2
    exit 1
  fi
done

mkdir -p "$DEV_MACOS" "$DEV_RES"

echo "[ThinnyTT dev] Compiling ThinnyShell..."
clang -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter \
  -mmacosx-version-min=13.0 \
  "$ROOT_DIR"/macos/ThinnyShell/src/*.m \
  -framework Cocoa \
  -framework QuartzCore \
  -framework WebKit \
  -framework AVFoundation \
  -framework Speech \
  -framework Carbon \
  -framework Security \
  -o "$DEV_MACOS/ThinnyShell"
chmod +x "$DEV_MACOS/ThinnyShell"

cat > "$DEV_APP/Contents/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDisplayName</key>
  <string>ThinnyTT Dev</string>
  <key>CFBundleExecutable</key>
  <string>ThinnyShell</string>
  <key>CFBundleIdentifier</key>
  <string>com.thinnytt.app.dev</string>
  <key>CFBundleName</key>
  <string>ThinnyTT Dev</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0-dev</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>ThinnyTT uses the microphone to capture the voice commands of its assistant, in French and English.</string>
  <key>NSSpeechRecognitionUsageDescription</key>
  <string>ThinnyTT uses on-device speech recognition to transcribe the voice orders given to its assistant.</string>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

DAEMON_PID=""
cleanup() {
  if [ -n "$DAEMON_PID" ] && kill -0 "$DAEMON_PID" 2>/dev/null; then
    echo "[ThinnyTT dev] Stopping dev daemon (PID $DAEMON_PID)..."
    kill "$DAEMON_PID" 2>/dev/null || true
    wait "$DAEMON_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "[ThinnyTT dev] Starting thinny-daemon in dev mode..."
bun run --cwd "$ROOT_DIR/packages/daemon" dev &
DAEMON_PID=$!

# Give daemon a brief moment to write ~/.thinnytt/daemon.json
sleep 1

echo "[ThinnyTT dev] Launching ThinnyShell..."
"$DEV_MACOS/ThinnyShell"
