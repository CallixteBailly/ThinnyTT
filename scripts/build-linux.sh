#!/usr/bin/env bash
set -euo pipefail

# Builds ThinnyTT for a Linux machine (a server, a NAS, a box at home): the daemon alone, with
# its console and its skills, as one folder and one archive to unpack.
#
#   bash scripts/build-linux.sh            # x64
#   bash scripts/build-linux.sh arm64      # a NAS, a box on ARM
#
# There is no floating Slime and no Computer Use there: the console is a browser or a linked
# phone, and the agents are those installed on that machine. What runs on the Mac of the owner
# (the screen, the applications) stays on the Mac.
#
# The notes of launch are in scripts/linux/README.md, and travel with the archive.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# The architecture is one of two words, and nothing else goes into a command.
ARCH="${1:-x64}"
case "$ARCH" in
  x64|arm64) ;;
  *)
    echo "Error: architecture '$ARCH' unknown. Give x64 or arm64." >&2
    exit 1
    ;;
esac
TARGET="bun-linux-$ARCH"
NAME="thinnytt-linux-$ARCH"
OUT_DIR="$ROOT_DIR/dist/linux"
PKG="$OUT_DIR/$NAME"

for tool in bun tar; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Error: required tool '$tool' not found in PATH." >&2
    exit 1
  fi
done

echo "[ThinnyTT] Building thinny-ui..."
bun run --cwd "$ROOT_DIR/packages/ui" build

echo "[ThinnyTT] Compiling thinny-daemon for $TARGET..."
rm -rf "$PKG"
mkdir -p "$PKG"
# The runtime of Bun for that machine is fetched once and kept by Bun.
bun build --compile "$ROOT_DIR/packages/daemon/src/index.ts" --target "$TARGET" --outfile "$PKG/thinny-daemon"
chmod +x "$PKG/thinny-daemon"

echo "[ThinnyTT] Packing the console, the skills and the notes..."
# The daemon looks for ui/ and skills/ next to its binary.
cp -R "$ROOT_DIR/packages/ui/dist" "$PKG/ui"
cp -R "$ROOT_DIR/skills" "$PKG/skills"
cp -R "$ROOT_DIR/scripts/linux" "$PKG/notes"

echo "[ThinnyTT] Writing the archive..."
rm -f "$OUT_DIR/$NAME.tar.gz"
tar -C "$OUT_DIR" -czf "$OUT_DIR/$NAME.tar.gz" "$NAME"

echo "[ThinnyTT] Build succeeded!"
echo "  Folder:  $PKG"
echo "  Archive: $OUT_DIR/$NAME.tar.gz ($(du -sh "$OUT_DIR/$NAME.tar.gz" | awk '{print $1}'))"
echo "  Notes:   $ROOT_DIR/scripts/linux/README.md"
