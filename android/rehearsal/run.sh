#!/usr/bin/env bash
# The script of the rehearsal: it drives by hand, in order, the daemon of rehearsal, an
# emulator, the application and the instrumented tests through the real journey, one line per
# step, and stops at the first failure with a message.
#
#   run.sh phone [--attached] [--locale fr|en] [--night] [--captures]
#   run.sh wear  [--attached]
#   run.sh apk
#
# --locale defaults to fr (spelled --locale fr or --locale=fr). --attached uses the emulator
# that already runs and never stops it. The identity of the emulator is proven before
# anything is written to it: its AVD must be thinny_pocket (phone) or thinny_watch (wear),
# never the AVD of another session. The token of the daemon is read from out/state.json and
# stays in this shell: it is never echoed and never written in a committed file.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="$REPO_ROOT/android/rehearsal/out"
STATE="$OUT_DIR/state.json"
# The two values of this machine, suggested when the environment is not set.
JAVA_HOME_SUGGESTED="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
ANDROID_HOME_SUGGESTED="/opt/homebrew/share/android-commandlinetools"

ADB=""
EMULATOR=""
AVDMANAGER=""
SDKMANAGER=""
SERIAL=""
DAEMON_PID=0
EMULATOR_PID=0
STOP_EMULATOR=false
EAR_PORT=""
MAIN_PORT=""
TOKEN=""
CODE=""

say() { echo "run.sh: $*"; }
die() { echo "run.sh: $*" >&2; exit 1; }

# Step 10: whatever the exit, stop the emulator and the daemon the script started and remove
# out/state.json. An emulator given with --attached is left alone.
cleanup() {
  if [ "$STOP_EMULATOR" = "true" ] && [ "$EMULATOR_PID" -ne 0 ]; then
    kill "$EMULATOR_PID" 2>/dev/null || true
    wait "$EMULATOR_PID" 2>/dev/null || true
  fi
  if [ "$DAEMON_PID" -ne 0 ]; then
    kill "$DAEMON_PID" 2>/dev/null || true
  fi
  rm -f "$STATE"
}
trap cleanup EXIT

# Step 1: the environment and the tools. The tools of android are taken under ANDROID_HOME
# when they are not on the PATH.
check_tools() {
  [ -n "${JAVA_HOME:-}" ] || die "JAVA_HOME is not set, for example: export JAVA_HOME=$JAVA_HOME_SUGGESTED"
  [ -n "${ANDROID_HOME:-}" ] || die "ANDROID_HOME is not set, for example: export ANDROID_HOME=$ANDROID_HOME_SUGGESTED"
  command -v bun >/dev/null 2>&1 || die "bun is missing"
  command -v jq >/dev/null 2>&1 || die "jq is missing"
  ADB="$(command -v adb || true)"
  [ -n "$ADB" ] || ADB="$ANDROID_HOME/platform-tools/adb"
  [ -x "$ADB" ] || die "adb is missing (looked on the PATH and under ANDROID_HOME/platform-tools)"
  EMULATOR="$(command -v emulator || true)"
  [ -n "$EMULATOR" ] || EMULATOR="$ANDROID_HOME/emulator/emulator"
  [ -x "$EMULATOR" ] || die "emulator is missing (looked on the PATH and under ANDROID_HOME/emulator)"
  AVDMANAGER="$(command -v avdmanager || true)"
  [ -n "$AVDMANAGER" ] || AVDMANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/avdmanager"
  [ -x "$AVDMANAGER" ] || die "avdmanager is missing (looked on the PATH and under ANDROID_HOME/cmdline-tools/latest/bin)"
  SDKMANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
}

# Step 2: the daemon of rehearsal in the background, its log under out/, then out/state.json
# within twenty seconds at most.
start_daemon() {
  mkdir -p "$OUT_DIR"
  rm -f "$STATE"
  bun "$REPO_ROOT/android/rehearsal/daemon.ts" >"$OUT_DIR/daemon.log" 2>&1 &
  DAEMON_PID=$!
  local waited=0
  while [ ! -f "$STATE" ]; do
    waited=$((waited + 1))
    [ "$waited" -le 20 ] || die "the daemon wrote no out/state.json in twenty seconds, read $OUT_DIR/daemon.log"
    sleep 1
  done
}

# The two ports really held by the daemon and its token, out of out/state.json. The main port
# is chosen by the system: the support of the rehearsal cannot hold a fixed one.
read_state() {
  EAR_PORT="$(jq -r ".ear.port" "$STATE")"
  MAIN_PORT="$(jq -r ".main.port" "$STATE")"
  TOKEN="$(jq -r ".token" "$STATE")"
  if [ -z "$EAR_PORT" ] || [ "$EAR_PORT" = "null" ] || [ -z "$MAIN_PORT" ] || [ "$MAIN_PORT" = "null" ] || [ -z "$TOKEN" ] || [ "$TOKEN" = "null" ]; then
    die "out/state.json holds no port or no token"
  fi
}

# One build of gradle at a time on this machine: when another session builds, wait for it,
# thirty seconds at a time, ten minutes at most. An idle daemon of gradle does not match.
wait_gradle_free() {
  local waited=0
  while pgrep -f "java .*(GradleWrapperMain|GradleWorkerMain)" >/dev/null 2>&1; do
    waited=$((waited + 1))
    [ "$waited" -le 20 ] || die "a build of gradle from another session still runs after ten minutes"
    sleep 30
  done
}

gradle() {
  wait_gradle_free
  (cd "$REPO_ROOT/android" && ./gradlew "$@")
}

# The image of the system asked, installed by sdkmanager when it is missing (this takes a
# while, and the licenses are accepted on the way). The input is finite on purpose: `yes`
# never exits by itself and dies of SIGPIPE when the sdkmanager closes the pipe, which
# pipefail would turn into a failure of the whole pipeline. The status of the sdkmanager
# alone decides, and a failure dies with a message.
install_image_when_missing() {
  local image="$1" dir="$2"
  if [ -d "$ANDROID_HOME/system-images/$dir" ]; then
    return 0
  fi
  say "the image $image is missing, sdkmanager installs it (this takes a while)"
  [ -x "$SDKMANAGER" ] || die "sdkmanager is missing under ANDROID_HOME/cmdline-tools/latest/bin"
  local status=0
  set +o pipefail
  printf 'y\ny\ny\ny\ny\ny\ny\ny\n' | "$SDKMANAGER" "$image" >/dev/null || status=1
  set -o pipefail
  [ "$status" -eq 0 ] || die "the install of the image $image by sdkmanager failed"
}

# Step 3: the AVD, created only when missing (asked to avdmanager, so ANDROID_AVD_HOME is
# honored, and the AVD of another session is never touched), then the emulator, headless and
# cold, with the locale asked through the flag of this emulator.
boot_emulator() {
  local avd="$1" image="$2" profile="$3" locale_tag="$4"
  if ! "$AVDMANAGER" list avd 2>/dev/null | grep -qE "Name: ${avd}\$"; then
    say "the AVD $avd is missing, avdmanager creates it"
    echo no | "$AVDMANAGER" create avd -n "$avd" -k "$image" -d "$profile"
  fi
  local -a locale_args=()
  if [ -n "$locale_tag" ]; then
    # The emulator of this machine takes no -locale flag and refuses every -prop but qemu.*:
    # -change-locale is its way to set the locale of the system at the start.
    locale_args=(-change-locale "$locale_tag")
  fi
  # The locale arguments are split by the shell on purpose: none holds a space.
  "$EMULATOR" -avd "$avd" -no-window -no-audio -no-boot-anim -no-snapshot \
    -gpu swiftshader_indirect -memory 1536 ${locale_args[@]+"${locale_args[@]}"} &
  EMULATOR_PID=$!
  STOP_EMULATOR=true
}

# The identity of the emulator is proven before anything is written to it: the name of its
# AVD, the first line of `emu avd name`, must be the one of the rehearsal. An emulator of
# another session (fm_test for one) is never written to.
check_avd() {
  local expected="$1" found
  # The command itself may fail (an adb that exits non-zero): under pipefail the assignment
  # would end the script without a word, so the failure is caught and said like the rest.
  if ! found="$("$ADB" -s "$SERIAL" emu avd name 2>/dev/null | head -1 | tr -d "\r")"; then
    die "the name of the AVD of $SERIAL is not readable"
  fi
  [ -n "$found" ] || die "the name of the AVD of $SERIAL is not readable"
  if [ "$found" != "$expected" ]; then
    die "$SERIAL holds the AVD $found and not $expected: nothing is written to an emulator of another session"
  fi
  say "the emulator $SERIAL holds the AVD $expected"
}

# Waits for the end of the boot of the emulator, five minutes at most, then proves its
# identity: nothing is written before the check. The serial resolved here is the one every
# call of adb uses from then on.
wait_boot() {
  local expected="$1" waited=0
  until SERIAL="$("$ADB" devices 2>/dev/null | awk 'NR>1 && $1 ~ /^emulator-/ && $2 == "device" {print $1; exit}')" \
    && [ -n "$SERIAL" ] \
    && [ "$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")" = "1" ]; do
    waited=$((waited + 1))
    [ "$waited" -le 60 ] || die "no emulator of the rehearsal finished its boot in five minutes"
    sleep 5
  done
  check_avd "$expected"
}

# Step 5: the APK of debug, built first when absent.
install_apk() {
  local module="$1"
  local apk="$REPO_ROOT/android/${module#:}/build/outputs/apk/debug/app-debug.apk"
  if [ ! -f "$apk" ]; then
    say "the APK is absent, gradle builds it"
    gradle "$module:assembleDebug"
  fi
  "$ADB" -s "$SERIAL" install -r "$apk"
}

# Step 6, first half, before any code of pairing is asked: the instrumented tests are
# compiled and the APK of debug is up to date, because a code of pairing expires two minutes
# after it was issued and a cold build of the tests can take longer than that. The tests come
# with task 3; until they exist, the run stops here with a clear message instead of an
# obscure failure of gradle.
warm_phone_tests() {
  local captures="$1"
  if [ -z "$(find "$REPO_ROOT/android/app/src/androidTest" -name "*.kt" 2>/dev/null | head -1)" ]; then
    die "no instrumented test exists yet under android/app/src/androidTest (they come with task 3): the run stops here, before the steps of pairing"
  fi
  if [ "$captures" = "true" ] && [ ! -f "$REPO_ROOT/android/app/src/androidTest/java/com/thinnytt/pocket/app/CaptureTest.kt" ]; then
    die "--captures asks for CaptureTest, which does not exist yet under android/app/src/androidTest (it comes with task 3)"
  fi
  gradle ":app:assembleDebugAndroidTest" ":app:assembleDebug"
}

# Step 6, first half, for the watch: the same warm build before the code of pairing.
warm_wear_tests() {
  if [ -z "$(find "$REPO_ROOT/android/wear/src/androidTest" -name "*.kt" 2>/dev/null | head -1)" ]; then
    die "no instrumented test exists yet under android/wear/src/androidTest (they come with task 3): the run stops here"
  fi
  gradle ":wear:assembleDebugAndroidTest" ":wear:assembleDebug"
}

# Step 6, second half: the application is reset, then the daemon is asked for a fresh code of
# pairing, against a build already up to date. The code is asked on the port the first ear
# really holds, read from out/state.json. The token and the code stay in this shell, nothing
# of them is printed.
fresh_code() {
  local app_id="$1"
  "$ADB" -s "$SERIAL" shell pm clear "$app_id" >/dev/null
  CODE="$(curl -s -X POST -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:$MAIN_PORT/api/remote" | jq -r ".remote.pairing.code")"
  if [ -z "$CODE" ] || [ "$CODE" = "null" ]; then
    die "the daemon gave no fresh code of pairing, read $OUT_DIR/daemon.log"
  fi
}

# Step 7 of the phone: the instrumented tests, run against a build already up to date.
run_phone_tests() {
  local captures="$1"
  local -a select=()
  if [ "$captures" = "true" ]; then
    select=(-Pandroid.testInstrumentationRunnerArguments.class=com.thinnytt.pocket.app.CaptureTest)
  fi
  gradle ":app:connectedDebugAndroidTest" \
    -Pandroid.testInstrumentationRunnerArguments.pairBase=http://127.0.0.1:47423 \
    -Pandroid.testInstrumentationRunnerArguments.pairCode="$CODE" \
    -Pandroid.testInstrumentationRunnerArguments.mainBase=http://127.0.0.1:47421 \
    -Pandroid.testInstrumentationRunnerArguments.daemonToken="$TOKEN" \
    ${select[@]+"${select[@]}"}
}

# Step 7 of the watch: the same, on the wear module.
run_wear_tests() {
  gradle ":wear:connectedDebugAndroidTest" \
    -Pandroid.testInstrumentationRunnerArguments.pairBase=http://127.0.0.1:47423 \
    -Pandroid.testInstrumentationRunnerArguments.pairCode="$CODE" \
    -Pandroid.testInstrumentationRunnerArguments.mainBase=http://127.0.0.1:47421 \
    -Pandroid.testInstrumentationRunnerArguments.daemonToken="$TOKEN"
}

# Step 8: the captures the tests saved on the device, pulled, downscaled on macOS, and copied
# under docs/screenshots/android/<locale>-<day|night>/.
pull_captures() {
  local locale="$1" mode="$2"
  local pulled="$OUT_DIR/captures-$locale-$mode"
  rm -rf "$pulled"
  mkdir -p "$pulled"
  "$ADB" -s "$SERIAL" pull /sdcard/Android/data/com.thinnytt.pocket.app/files/captures "$pulled"
  if [ "$(uname)" = "Darwin" ]; then
    find "$pulled" -name "*.png" -exec sips -Z 900 {} \;
  fi
  local docs="$REPO_ROOT/docs/screenshots/android/$locale-$mode"
  mkdir -p "$docs"
  cp -R "$pulled"/. "$docs"/
}

# Step 9: the evidence of the surfaces on the emulator, after the tests. The tile of the
# quick settings comes with task 3; until it exists, say it and keep only the shortcuts. The
# widget has no capture by script: it is proven by its render in task 3, and its capture is
# left to the hand of the owner.
surface_evidence() {
  if "$ADB" -s "$SERIAL" shell dumpsys package com.thinnytt.pocket.app | grep -q "PocketTileService"; then
    "$ADB" -s "$SERIAL" shell cmd statusbar add-tile com.thinnytt.pocket.app/.PocketTileService
    "$ADB" -s "$SERIAL" shell cmd statusbar expand-settings
    sleep 1
    "$ADB" -s "$SERIAL" exec-out screencap -p >"$OUT_DIR/tile.png"
    "$ADB" -s "$SERIAL" shell cmd statusbar collapse
  else
    say "no tile of quick settings in the application yet (it comes with task 3): no tile.png"
  fi
  "$ADB" -s "$SERIAL" shell dumpsys shortcut >"$OUT_DIR/shortcuts.txt"
}

phone() {
  local attached=false locale="fr" night=false captures=false
  while [ $# -gt 0 ]; do
    case "$1" in
      --attached) attached=true ;;
      --locale)
        [ $# -ge 2 ] || die "--locale needs a value, fr or en"
        locale="$2"
        shift
        ;;
      --locale=*) locale="${1#--locale=}" ;;
      --night) night=true ;;
      --captures) captures=true ;;
      *) die "unknown option for phone: $1" ;;
    esac
    shift
  done
  case "$locale" in
    fr|en) ;;
    *) die "--locale accepts fr or en, not $locale" ;;
  esac
  local locale_tag="en-US"
  if [ "$locale" = "fr" ]; then
    locale_tag="fr-FR"
  fi
  local night_arg="no"
  if [ "$night" = "true" ]; then
    night_arg="yes"
  fi
  local mode="day"
  if [ "$night" = "true" ]; then
    mode="night"
  fi

  say "step 1: the environment and the tools"
  check_tools
  say "step 2: the daemon of rehearsal"
  start_daemon
  read_state
  say "step 3: the emulator"
  local abi="arm64-v8a"
  if [ "$(uname -m)" != "arm64" ]; then
    abi="x86_64"
  fi
  if [ "$attached" = "false" ]; then
    if pgrep -f qemu-system >/dev/null 2>&1; then
      die "an emulator already runs on this machine: stop it, or run again with --attached"
    fi
    install_image_when_missing "system-images;android-34;default;$abi" "android-34/default/$abi"
    boot_emulator "thinny_pocket" "system-images;android-34;default;$abi" "pixel_6" "$locale_tag"
  fi
  wait_boot "thinny_pocket"
  if [ "$attached" = "false" ] && [ -n "$locale_tag" ]; then
    # The locale is applied by a restart of the framework, which comes after the end of the
    # boot itself: wait for it, two minutes at most.
    local waited_locale=0
    until [ "$("$ADB" -s "$SERIAL" shell getprop persist.sys.locale 2>/dev/null | tr -d "\r")" = "$locale_tag" ]; do
      waited_locale=$((waited_locale + 1))
      [ "$waited_locale" -le 24 ] || die "the emulator never took the locale $locale_tag"
      sleep 5
    done
  fi
  if [ "$attached" = "false" ]; then
    "$ADB" -s "$SERIAL" shell "cmd uimode night $night_arg"
  fi
  say "step 4: the reverses of adb"
  # The application on the device always talks to 127.0.0.1:47423 (the ear of pairing) and
  # 127.0.0.1:47421 (the main ear). The reversal sends these two device ports to the two ports
  # the daemon really holds, read from out/state.json, because the main port cannot be fixed:
  # the support of the rehearsal opens it on a port chosen by the system.
  "$ADB" -s "$SERIAL" reverse tcp:47423 "tcp:$EAR_PORT"
  "$ADB" -s "$SERIAL" reverse tcp:47421 "tcp:$MAIN_PORT"
  say "step 5: the APK of debug"
  install_apk ":app"
  say "step 6: the build of the tests, then the fresh code of pairing"
  warm_phone_tests "$captures"
  fresh_code "com.thinnytt.pocket.app"
  say "step 7: the instrumented tests"
  run_phone_tests "$captures"
  say "step 8: the captures of the tests"
  pull_captures "$locale" "$mode"
  if [ "$attached" = "false" ]; then
    say "step 9: the evidence of the surfaces"
    surface_evidence
  fi
  say "step 10: everything the script started is stopped on the exit"
}

wear() {
  local attached=false
  while [ $# -gt 0 ]; do
    case "$1" in
      --attached) attached=true ;;
      *) die "unknown option for wear: $1" ;;
    esac
    shift
  done

  say "step 1: the environment and the tools"
  check_tools
  say "step 2: the daemon of rehearsal"
  start_daemon
  read_state
  say "step 3: the emulator of the watch"
  local abi="arm64-v8a"
  if [ "$(uname -m)" != "arm64" ]; then
    abi="x86_64"
  fi
  if [ "$attached" = "false" ]; then
    if pgrep -f qemu-system >/dev/null 2>&1; then
      die "an emulator already runs on this machine: stop it, or run again with --attached"
    fi
    install_image_when_missing "system-images;android-34;android-wear;$abi" "android-34/android-wear/$abi"
    boot_emulator "thinny_watch" "system-images;android-34;android-wear;$abi" "wearos_small_round" ""
  fi
  wait_boot "thinny_watch"
  say "step 4: the reverses of adb"
  "$ADB" -s "$SERIAL" reverse tcp:47423 "tcp:$EAR_PORT"
  "$ADB" -s "$SERIAL" reverse tcp:47421 "tcp:$MAIN_PORT"
  say "step 5: the APK of debug of the watch"
  install_apk ":wear"
  say "step 6: the build of the tests, then the fresh code of pairing"
  warm_wear_tests
  fresh_code "com.thinnytt.pocket.wear"
  say "step 7: the instrumented tests of the watch"
  run_wear_tests
  say "step 10: everything the script started is stopped on the exit"
}

apk() {
  say "step 1: the environment and the tools"
  check_tools
  say "the two APKs are built"
  gradle ":app:assembleDebug" ":wear:assembleDebug"
  mkdir -p "$REPO_ROOT/dist/android"
  cp "$REPO_ROOT/android/app/build/outputs/apk/debug/app-debug.apk" "$REPO_ROOT/dist/android/thinnytt-phone-debug.apk"
  cp "$REPO_ROOT/android/wear/build/outputs/apk/debug/app-debug.apk" "$REPO_ROOT/dist/android/thinnytt-watch-debug.apk"
  say "to install: adb install -r dist/android/thinnytt-phone-debug.apk (phone) and adb install -r dist/android/thinnytt-watch-debug.apk (watch)"
}

usage() {
  cat <<'EOF'
run.sh phone [--attached] [--locale fr|en] [--night] [--captures]
run.sh wear  [--attached]
run.sh apk
EOF
}

cd "$REPO_ROOT"
case "${1:-}" in
  phone)
    shift
    phone "$@"
    ;;
  wear)
    shift
    wear "$@"
    ;;
  apk)
    apk
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    usage >&2
    die "unknown command: ${1:-}"
    ;;
esac
