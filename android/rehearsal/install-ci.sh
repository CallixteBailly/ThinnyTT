#!/usr/bin/env bash
# The install of the SDK for the job android-functional of the continuous integration: the
# runner of GitHub holds only the command line tools, so this script installs what the build
# and the emulator of the rehearsal need, and the licenses are accepted on the way. The watch
# is not installed here: its x86_64 image was not verified, the rehearsal of the watch runs on
# the machine of the owner with `run.sh wear`.
set -euo pipefail

IMAGE="system-images;android-34;default;x86_64"

say() { echo "install-ci.sh: $*"; }
die() { echo "install-ci.sh: $*" >&2; exit 1; }

[ -n "${ANDROID_HOME:-}" ] || die "ANDROID_HOME is not set (android-actions/setup-android exports it)"
command -v sdkmanager >/dev/null 2>&1 || die "sdkmanager is missing (android-actions/setup-android puts it on the PATH)"

# The script of the rehearsal counts its test results with bc, and the image of the runner
# does not always ship it: the tool is installed when it is missing.
if ! command -v bc >/dev/null 2>&1; then
  say "bc is missing on this image, apt installs it"
  sudo apt-get update -qq
  sudo apt-get install -y -qq bc >/dev/null
fi

# The licenses are accepted first, then the packages the job needs are installed: platform
# tools (adb), the emulator, the platform and the build tools the project builds against,
# and the image of the phone. A finite input: `yes` never exits by itself and dies of SIGPIPE
# when the sdkmanager closes the pipe, which pipefail would turn into a failure of the whole
# pipeline. The status of the sdkmanager alone decides.
say "the licenses of the SDK are accepted, then the packages are installed (this takes a while)"
set +o pipefail
printf 'y\n%.0s' {1..20} | sdkmanager --licenses >/dev/null
sdkmanager "platform-tools" "emulator" "platforms;android-37.0" "build-tools;36.0.0" "$IMAGE"
set -o pipefail

# Nothing else runs before the proof: the emulator of the action needs the three binaries the
# script of the rehearsal looks for, and the image must hold the ABI the AVD asks.
[ -d "$ANDROID_HOME/system-images/android-34/default/x86_64" ] \
  || die "the image $IMAGE is missing after the install"
[ -x "$ANDROID_HOME/platform-tools/adb" ] || die "adb is missing under ANDROID_HOME/platform-tools"
[ -x "$ANDROID_HOME/emulator/emulator" ] || die "emulator is missing under ANDROID_HOME/emulator"
say "the SDK holds the image of the rehearsal, adb and the emulator"
