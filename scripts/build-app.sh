#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
# One version for the app, its extension and the stamp of the build: an extension whose
# version differs from its containing app can be refused at the launch path.
APP_VERSION="0.1.0"
APP_BUILD="1"
# THINNY_BUILD_DIR builds a rehearsal bundle somewhere else than dist/. The rehearsal carries
# the same identifiers as the app in service, so it is never registered with LaunchServices nor
# with pluginkit: a second registered copy could make the system open the rehearsal when the
# owner calls ThinnyTT. The script also drops a marker into the rehearsal bundle, so its shell
# never registers itself nor reloads the widget, even if someone launches it by hand.
REGISTER_BUNDLE=1
if [ -n "${THINNY_BUILD_DIR:-}" ]; then
  mkdir -p "$THINNY_BUILD_DIR"
  DIST_DIR="$(cd "$THINNY_BUILD_DIR" && pwd)"
  REGISTER_BUNDLE=0
fi
APP_BUNDLE="$DIST_DIR/ThinnyTT.app"
CONTENTS_DIR="$APP_BUNDLE/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"

echo "[ThinnyTT] Checking required tools (zero Xcode required)..."
for tool in clang bun codesign iconutil; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Error: required tool '$tool' not found in PATH." >&2
    exit 1
  fi
done

echo "[ThinnyTT] Preparing bundle layout at $APP_BUNDLE..."
rm -rf "$APP_BUNDLE"
mkdir -p "$MACOS_DIR" "$RESOURCES_DIR" "$DIST_DIR"

# The overlay of the file system that hides the second module map of SwiftBridging in the
# Command Line Tools (their folder usr/include/swift holds two of them). Written only when the
# duplicate is there; every swiftc compile of this script takes it then.
WIDGET_OVERLAY_DIR="$DIST_DIR/widget-clt-overlay"
WIDGET_OVERLAY_JSON="$WIDGET_OVERLAY_DIR/clt-bridge-overlay.json"
OVERLAY_FLAGS=()
bun "$ROOT_DIR/scripts/build-widget-overlay.ts" "$WIDGET_OVERLAY_DIR"
if [ -f "$WIDGET_OVERLAY_JSON" ]; then
  OVERLAY_FLAGS=(-Xcc -ivfsoverlay -Xcc "$WIDGET_OVERLAY_JSON")
fi

echo "[ThinnyTT] Building thinny-ui..."
bun run --cwd "$ROOT_DIR/packages/ui" build

echo "[ThinnyTT] Compiling thinny-daemon standalone binary..."
bun build --compile "$ROOT_DIR/packages/daemon/src/index.ts" --outfile "$DIST_DIR/thinny-daemon"
chmod +x "$DIST_DIR/thinny-daemon"

echo "[ThinnyTT] Compiling native macOS ThinnyShell with clang..."
# The reload of the widget timelines goes through WidgetCenter, exposed to Swift only. A small
# helper (WidgetReload.swift) is compiled by swiftc into an object the shell links; the call
# site holds a weak symbol, so a machine without swiftc builds the shell without the reload.
SHELL_SWIFT_OBJECT=""
if command -v swiftc >/dev/null 2>&1; then
  SDK_PATH="$(xcrun --show-sdk-path 2>/dev/null)"
  if [ -n "$SDK_PATH" ]; then
    rm -f "$DIST_DIR/ThinnyWidgetReload.o"
    if swiftc -c -parse-as-library -target arm64-apple-macos13.0 -sdk "$SDK_PATH" "${OVERLAY_FLAGS[@]+"${OVERLAY_FLAGS[@]}"}" \
      -O -framework WidgetKit -framework Foundation \
      "$ROOT_DIR/macos/ThinnyShell/src/WidgetReload.swift" \
      -o "$DIST_DIR/ThinnyWidgetReload.o"; then
      SHELL_SWIFT_OBJECT="$DIST_DIR/ThinnyWidgetReload.o"
    else
      echo "[ThinnyTT] Warning: the Swift helper of the widget reload did not compile, the shell will not reload the widget."
    fi
  else
    echo "[ThinnyTT] Warning: no SDK found, the shell will not reload the widget."
  fi
else
  echo "[ThinnyTT] swiftc not found: the shell is built without the reload of the widget."
fi
SHELL_LINK_FLAGS=()
if [ -n "$SHELL_SWIFT_OBJECT" ]; then
  # The Swift runtime of macOS comes from the dyld shared cache: its symbols stay unresolved
  # at link time and dyld binds them at launch.
  SHELL_LINK_FLAGS=(-Wl,-undefined,dynamic_lookup)
fi
clang -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter \
  -mmacosx-version-min=13.0 \
  "$ROOT_DIR"/macos/ThinnyShell/src/*.m \
  ${SHELL_SWIFT_OBJECT:+"$SHELL_SWIFT_OBJECT"} \
  -framework Cocoa \
  -framework QuartzCore \
  -framework WebKit \
  -framework AVFoundation \
  -framework Speech \
  -framework Carbon \
  -framework Security \
  -framework ImageIO \
  -framework WidgetKit \
  "${SHELL_LINK_FLAGS[@]+"${SHELL_LINK_FLAGS[@]}"}" \
  -o "$MACOS_DIR/ThinnyShell"
chmod +x "$MACOS_DIR/ThinnyShell"

echo "[ThinnyTT] Compiling native macOS thinny-cua helper with clang..."
# ScreenCaptureKit is weak linked so the helper still loads on macOS 13.0 (screen-signature checks 15.2 itself).
clang -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter \
  -mmacosx-version-min=13.0 \
  "$ROOT_DIR/macos/ThinnyCUA/main.m" \
  -framework Cocoa \
  -framework ApplicationServices \
  -framework CoreGraphics \
  -framework Carbon \
  -weak_framework ScreenCaptureKit \
  -o "$DIST_DIR/thinny-cua"
chmod +x "$DIST_DIR/thinny-cua"
cp "$DIST_DIR/thinny-cua" "$RESOURCES_DIR/thinny-cua"
chmod +x "$RESOURCES_DIR/thinny-cua"

echo "[ThinnyTT] Generating AppIcon.icns..."
ICON_GEN_BIN="$(mktemp "${TMPDIR:-/tmp}/thinny-icon-gen.XXXXXX")"
trap 'rm -f "$ICON_GEN_BIN"' EXIT
clang -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter \
  -mmacosx-version-min=13.0 \
  "$ROOT_DIR/scripts/generate-icon.m" \
  -framework Cocoa \
  -framework CoreGraphics \
  -o "$ICON_GEN_BIN"
"$ICON_GEN_BIN" "$RESOURCES_DIR/AppIcon.icns"

echo "[ThinnyTT] Copying daemon binary and UI assets into Resources..."
cp "$DIST_DIR/thinny-daemon" "$RESOURCES_DIR/thinny-daemon"
chmod +x "$RESOURCES_DIR/thinny-daemon"
rm -rf "$RESOURCES_DIR/ui"
cp -R "$ROOT_DIR/packages/ui/dist" "$RESOURCES_DIR/ui"

# Bundle the skill base so the standalone daemon can brief the agents with it
rm -rf "$RESOURCES_DIR/skills"
cp -R "$ROOT_DIR/skills" "$RESOURCES_DIR/skills"

# Bundle the zcode-acp-server bridge so the standalone daemon can drive ZCode via ACP
rm -rf "$RESOURCES_DIR/zcode-acp"
ACP_SRC="$ROOT_DIR/node_modules/zcode-acp-server"
if [ -d "$ACP_SRC" ]; then
  ACP_DEST="$RESOURCES_DIR/zcode-acp"
  ACP_STAGING="$DIST_DIR/acp-stage"
  rm -rf "$ACP_STAGING"
  mkdir -p "$ACP_STAGING"
  ACP_VERSION="$(node -p "require('$ACP_SRC/package.json').version")"
  cat > "$ACP_STAGING/package.json" << ACP_PKG_EOF
{
  "name": "thinnytt-zcode-acp-bundle",
  "private": true,
  "dependencies": {
    "zcode-acp-server": "$ACP_VERSION"
  }
}
ACP_PKG_EOF
  # Install a self-contained production tree of the bridge (hoisted layout, no bun isolation links)
  (cd "$ACP_STAGING" && bun install --production --omit dev --no-save --backend=clonefile >/dev/null 2>&1) \
    || (cd "$ACP_STAGING" && bun install --production --omit dev --no-save >/dev/null 2>&1)
  if [ -f "$ACP_STAGING/node_modules/zcode-acp-server/dist/cli.js" ]; then
    mkdir -p "$ACP_DEST"
    cp -R "$ACP_STAGING/node_modules" "$ACP_DEST/node_modules"
    # ThinnyTT drives the bridge in stdio ACP mode only. The optional TUI mode pulls hundreds of MB
    # (zcode-acp-martty -> libreoffice-kit, deepseek-harness-acp, sherpa-onnx, resvg) that are never loaded here.
    rm -rf "$ACP_DEST/node_modules/zcode-acp-martty" \
           "$ACP_DEST/node_modules/zcode-acp-martty-"* \
           "$ACP_DEST/node_modules/@openma" \
           "$ACP_DEST/node_modules/@deepseek-ai" \
           "$ACP_DEST/node_modules/@lobehub" \
           "$ACP_DEST/node_modules/@resvg" \
           "$ACP_DEST/node_modules/sherpa-onnx-"* \
           "$ACP_DEST/node_modules/node-downloader-helper" \
           "$ACP_DEST/node_modules/@standard-schema" \
           "$ACP_DEST/node_modules/.bin"
    # Keep only macOS native binaries to stay lightweight
    for native_dir in "$ACP_DEST"/node_modules/@napi-rs/keyring-*; do
      [ -d "$native_dir" ] || continue
      case "$(basename "$native_dir")" in
        *darwin-arm64*|*darwin-x64*) ;;
        *) rm -rf "$native_dir" ;;
      esac
    done
    echo "[ThinnyTT] Bundled zcode-acp-server bridge (stdio ACP mode) with runtime dependencies."
  else
    echo "[ThinnyTT] Warning: could not assemble zcode-acp-server dependencies, ZCode will use legacy CLI mode."
  fi
  rm -rf "$ACP_STAGING"
else
  echo "[ThinnyTT] Warning: zcode-acp-server not found in node_modules, ZCode will use legacy CLI mode."
fi

echo "[ThinnyTT] Writing the stamp of the build..."
(cd "$ROOT_DIR" && bun scripts/build-stamp.ts "$RESOURCES_DIR/build.json" "$APP_VERSION")

if [ "$REGISTER_BUNDLE" = "0" ]; then
  # The marker a rehearsal bundle carries: the shell reads it before registering the bundle or
  # reloading the widget, and does neither (WidgetGlance.m). The bundle in service is built
  # without THINNY_BUILD_DIR and never carries it.
  cat > "$RESOURCES_DIR/rehearsal.txt" << REHEARSAL_EOF
This bundle is a rehearsal built with THINNY_BUILD_DIR. Its shell must not register it with
LaunchServices or pluginkit and must not reload the widget timelines: it carries the same
identifiers as the application in service.
REHEARSAL_EOF
fi

echo "[ThinnyTT] Writing Contents/Info.plist..."
# The version lines expand from APP_VERSION and APP_BUILD: the extension below must agree.
cat > "$CONTENTS_DIR/Info.plist" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>ThinnyTT</string>
  <key>CFBundleExecutable</key>
  <string>ThinnyShell</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>com.thinnytt.app</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>ThinnyTT</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${APP_VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${APP_BUILD}</string>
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
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>com.thinnytt.app.url</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>thinnytt</string>
      </array>
    </dict>
  </array>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

echo "[ThinnyTT] Building the widget extension (ThinnyGlance)..."
# The extension of WidgetKit: a bundle inside the bundle, sandboxed, signed before the app (a
# re-sign of the nested appex after the app would break its seal), and built with swiftc. A
# machine without swiftc builds the app alone: the line below says so.
CODESIGN_ID="${THINNY_CODESIGN_IDENTITY:--}"
WIDGET_ENTITLEMENTS="$ROOT_DIR/macos/ThinnyWidget/Widget.entitlements"
WIDGET_SOURCE="$ROOT_DIR/macos/ThinnyWidget/Widget.swift"
WIDGET_APPEX="$CONTENTS_DIR/PlugIns/ThinnyWidget.appex"
WIDGET_APPEX_BIN="$WIDGET_APPEX/Contents/MacOS/ThinnyWidget"
WIDGET_EMBEDDED=0
if command -v swiftc >/dev/null 2>&1 && [ -n "$(xcrun --show-sdk-path 2>/dev/null)" ]; then
  mkdir -p "$WIDGET_APPEX/Contents/MacOS"
  # The version lines expand from APP_VERSION and APP_BUILD, like the app plist above: the
  # launch path wants the extension at the version of its containing app.
  cat > "$WIDGET_APPEX/Contents/Info.plist" << WIDGET_PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>ThinnyTT</string>
  <key>CFBundleExecutable</key>
  <string>ThinnyWidget</string>
  <key>CFBundleIdentifier</key>
  <string>com.thinnytt.app.Widget</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>ThinnyTT</string>
  <key>CFBundlePackageType</key>
  <string>XPC!</string>
  <key>CFBundleShortVersionString</key>
  <string>${APP_VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${APP_BUILD}</string>
  <key>LSMinimumSystemVersion</key>
  <string>14.0</string>
  <key>NSExtension</key>
  <dict>
    <key>NSExtensionPointIdentifier</key>
    <string>com.apple.widgetkit-extension</string>
  </dict>
</dict>
</plist>
WIDGET_PLIST_EOF
  SDK_PATH="$(xcrun --show-sdk-path)"
  if [ ${#OVERLAY_FLAGS[@]} -gt 0 ]; then
    echo "[ThinnyTT] Compiling the widget extension with the CLT SwiftBridging overlay..."
    swiftc -parse-as-library -target arm64-apple-macos14.0 -sdk "$SDK_PATH" \
      -Xcc -ivfsoverlay -Xcc "$WIDGET_OVERLAY_JSON" \
      -O -framework WidgetKit -framework SwiftUI -framework Foundation \
      "$WIDGET_SOURCE" -o "$WIDGET_APPEX_BIN"
  else
    echo "[ThinnyTT] Compiling the widget extension without overlay (one SwiftBridging map only)..."
    swiftc -parse-as-library -target arm64-apple-macos14.0 -sdk "$SDK_PATH" \
      -O -framework WidgetKit -framework SwiftUI -framework Foundation \
      "$WIDGET_SOURCE" -o "$WIDGET_APPEX_BIN"
  fi
  chmod +x "$WIDGET_APPEX_BIN"
  # The sandbox entitlement is mandatory: pkd refuses an unsandboxed widgetkit extension.
  echo "[ThinnyTT] Signing the widget extension (${CODESIGN_ID})..."
  codesign --force --sign "$CODESIGN_ID" --entitlements "$WIDGET_ENTITLEMENTS" "$WIDGET_APPEX"
  WIDGET_EMBEDDED=1
  echo "[ThinnyTT] Widget extension embedded in the bundle at Contents/PlugIns/ThinnyWidget.appex."
else
  echo "[ThinnyTT] Widget extension NOT embedded: swiftc or the SDK is missing on this machine, the app runs without the widget."
fi

if [ "$CODESIGN_ID" = "-" ]; then
  # An ad hoc signature is new at every build, and macOS then asks again for the microphone, the
  # speech recognition, the accessibility and the screen. This requirement keeps the identity of
  # the app from one build to the next. A certificate (THINNY_CODESIGN_IDENTITY) is stronger.
  # No --deep: it would sign the extension again without its entitlements. The appex is signed
  # first, the app re-seals itself around it.
  codesign --force --sign - --requirements '=designated => identifier "com.thinnytt.app"' "$APP_BUNDLE"
else
  codesign --force --sign "$CODESIGN_ID" "$APP_BUNDLE"
fi
codesign --verify --deep --strict "$APP_BUNDLE"

if [ "$WIDGET_EMBEDDED" = "1" ] && [ "$REGISTER_BUNDLE" = "1" ]; then
  LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
  echo "[ThinnyTT] Registering the app with LaunchServices, then the extension with pluginkit..."
  "$LSREGISTER" -f "$APP_BUNDLE" || echo "[ThinnyTT] Warning: lsregister failed, the gallery may not list the widget."
  pluginkit -a "$WIDGET_APPEX" || echo "[ThinnyTT] Warning: pluginkit -a failed, the widget will not be listed."
elif [ "$WIDGET_EMBEDDED" = "1" ]; then
  echo "[ThinnyTT] THINNY_BUILD_DIR is set: the rehearsal bundle is NOT registered with LaunchServices or pluginkit (it carries the identifiers of the app in service)."
fi

APP_SIZE="$(du -sh "$APP_BUNDLE" | awk '{print $1}')"
SHELL_SIZE="$(du -sh "$MACOS_DIR/ThinnyShell" | awk '{print $1}')"
echo "[ThinnyTT] Build succeeded!"
echo "  Bundle:      $APP_BUNDLE"
echo "  Total size:  $APP_SIZE"
echo "  ThinnyShell: $SHELL_SIZE"
echo "  Signature:   ${CODESIGN_ID} verified"
