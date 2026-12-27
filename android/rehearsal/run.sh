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
# that already runs and never stops it, and changes its locale and its night mode only when
# --locale or --night is written (what is applied there stays after the run). The identity of the emulator is proven before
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
# The power settings the wear step changes so the watch stays awake. They are read before
# the change and given back at the exit: an emulator the script booted takes the values
# away with it, an emulator given with --attached keeps what it held.
WATCH_POWER_CHANGED=false
SCREEN_OFF_BEFORE=""
SLEEP_BEFORE=""
STAYON_BEFORE=""
EAR_PORT=""
MAIN_PORT=""
CONTROL_PORT=""
TOKEN=""
CODE=""

say() { echo "run.sh: $*"; }
die() { echo "run.sh: $*" >&2; exit 1; }

# Puts a system setting back to the value it held before the run. A value read as "null"
# or empty was not set before: the key is deleted instead of written with a wrong number.
restore_setting() {
  local namespace="$1" key="$2" value="$3"
  [ -n "${SERIAL:-}" ] || return 0
  if [ -z "$value" ] || [ "$value" = "null" ]; then
    "$ADB" -s "$SERIAL" shell settings delete "$namespace" "$key" >/dev/null 2>&1 || true
  else
    "$ADB" -s "$SERIAL" shell settings put "$namespace" "$key" "$value" >/dev/null 2>&1 || true
  fi
}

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
  # The reverses are removed by their names: an emulator the script booted takes them
  # away with it, an emulator given with --attached would keep them pointed at dead ports.
  if [ -n "${SERIAL:-}" ]; then
    "$ADB" -s "$SERIAL" reverse --remove tcp:47423 >/dev/null 2>&1 || true
    "$ADB" -s "$SERIAL" reverse --remove tcp:47421 >/dev/null 2>&1 || true
    "$ADB" -s "$SERIAL" reverse --remove tcp:47425 >/dev/null 2>&1 || true
    # The power settings the wear step changed go back to what they held before it. A
    # setting read as "null" was not set before: the key is deleted instead of written.
    if [ "$WATCH_POWER_CHANGED" = "true" ]; then
      "$ADB" -s "$SERIAL" shell dumpsys battery reset >/dev/null 2>&1 || true
      restore_setting global stay_on_while_plugged_in "$STAYON_BEFORE"
      restore_setting system screen_off_timeout "$SCREEN_OFF_BEFORE"
      restore_setting secure sleep_timeout "$SLEEP_BEFORE"
    fi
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

# The two ports really held by the daemon, the door of failure, and the token, out of
# out/state.json. The main port is chosen by the system: the support of the rehearsal cannot
# hold a fixed one.
read_state() {
  EAR_PORT="$(jq -r ".ear.port" "$STATE")"
  MAIN_PORT="$(jq -r ".main.port" "$STATE")"
  CONTROL_PORT="$(jq -r ".control.port" "$STATE")"
  TOKEN="$(jq -r ".token" "$STATE")"
  if [ -z "$EAR_PORT" ] || [ "$EAR_PORT" = "null" ] || [ -z "$MAIN_PORT" ] || [ "$MAIN_PORT" = "null" ] || [ -z "$CONTROL_PORT" ] || [ "$CONTROL_PORT" = "null" ] || [ -z "$TOKEN" ] || [ "$TOKEN" = "null" ]; then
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
# cold. The locale is NOT asked here: the flag of the emulator (-change-locale) restarts the
# whole framework about a minute after the boot, at a moment nobody controls, and that hidden
# restart cut an install of the tests in two ("Can't find service: package"). The locale is
# set after the boot, by hand, in apply_locale, where the one restart it asks is waited for.
boot_emulator() {
  local avd="$1" image="$2" profile="$3"
  if ! "$AVDMANAGER" list avd 2>/dev/null | grep -qE "Name: ${avd}\$"; then
    say "the AVD $avd is missing, avdmanager creates it"
    echo no | "$AVDMANAGER" create avd -n "$avd" -k "$image" -d "$profile"
  fi
  "$EMULATOR" -avd "$avd" -no-window -no-audio -no-boot-anim -no-snapshot \
    -gpu swiftshader_indirect -memory 1536 &
  EMULATOR_PID=$!
  STOP_EMULATOR=true
}

# The locale of the system, applied after the boot. When the device already carries it,
# nothing happens: no restart, no race. When it does not, the property is set and zygote is
# restarted here, and the script waits for the framework to go down and to come back before
# anything is written to the device.
apply_locale() {
  local locale_tag="$1" current waited=0
  current="$("$ADB" -s "$SERIAL" shell getprop persist.sys.locale 2>/dev/null | tr -d "\r")"
  [ "$current" = "$locale_tag" ] && return 0
  say "the locale of the device is $current, it becomes $locale_tag (a restart of the framework, waited for)"
  # The write of a persist property from the shell asks for the adbd of the emulator as
  # root: a runner of GitHub starts it as the shell user and init refuses the write there
  # ("Failed to set property"). The images of rehearsal are default images, never Play, so
  # adb root answers. When adbd already runs as root the ask is a no-op; when it restarts,
  # the device leaves adb for a moment and is waited for before the write.
  "$ADB" -s "$SERIAL" root >/dev/null 2>&1 || true
  waited=0
  until [ "$("$ADB" -s "$SERIAL" shell id -u 2>/dev/null | tr -d "\r")" = "0" ]; do
    waited=$((waited + 1))
    [ "$waited" -le 30 ] || die "the adbd of $SERIAL never came back as root for the locale"
    sleep 2
  done
  if ! "$ADB" -s "$SERIAL" shell setprop persist.sys.locale "$locale_tag" >/dev/null; then
    "$ADB" -s "$SERIAL" shell "id; getenforce; df -h /data; ls /data/property; dmesg | tail -6" 2>&1 \
      | sed 's/^/run.sh: the write of the locale was refused: /'
    die "the device refused the write of persist.sys.locale=$locale_tag"
  fi
  "$ADB" -s "$SERIAL" shell setprop ctl.restart zygote >/dev/null
  # The framework goes down first (the system server dies with zygote), then comes back.
  waited=0
  until ! "$ADB" -s "$SERIAL" shell cmd package list packages >/dev/null 2>&1; do
    waited=$((waited + 1))
    [ "$waited" -le 20 ] || die "the framework never went down for the change of locale"
    sleep 1
  done
  waited=0
  until "$ADB" -s "$SERIAL" shell cmd package list packages >/dev/null 2>&1; do
    waited=$((waited + 1))
    [ "$waited" -le 90 ] || die "the framework never came back after the change of locale"
    sleep 2
  done
  # Alive again: one breath, then one more proof, before anything is installed.
  sleep 3
  "$ADB" -s "$SERIAL" shell cmd package list packages >/dev/null 2>&1 \
    || die "the framework is not stable after the change of locale"
}

# The framework of a freshly booted emulator must answer before the first install: a boot
# that just ended can still be settling its services.
wait_framework_up() {
  local waited=0
  until "$ADB" -s "$SERIAL" shell cmd package list packages >/dev/null 2>&1; do
    waited=$((waited + 1))
    [ "$waited" -le 60 ] || die "the framework of $SERIAL never answered after the boot"
    sleep 2
  done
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

# Step 5: the APK of debug, built first when absent. The APK of a module carries the name
# of the module (app-debug.apk, wear-debug.apk).
install_apk() {
  local module="$1"
  local name="${module#:}"
  local apk="$REPO_ROOT/android/$name/build/outputs/apk/debug/$name-debug.apk"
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

# The instrumented tests must really have run: the engine of AGP once answered "success"
# while it had failed to install anything on the device, and a rehearsal with zero test is
# worth nothing. The results of the last run alone are read: everything before is removed
# first, and the XML of the run must hold at least one test.
clear_test_results() {
  local module="$1" dir results tests
  dir="$REPO_ROOT/android/${module#:}/build/outputs/androidTest-results"
  rm -rf "$dir"
}

# The count of tests the results of the last run hold; zero when none is readable.
count_test_results() {
  local module="$1" dir total=0
  dir="$REPO_ROOT/android/${module#:}/build/outputs/androidTest-results"
  if [ -d "$dir" ]; then
    # One count per record of test: the XML holds the line of the suite (tests="12")
    # beside the lines of the classes (1 + 10 + 1), and summing the attributes counts
    # every test twice. The || true holds the exit 1 of a grep that found nothing: under
    # pipefail it would end the script inside the substitution, in the very zero-test case
    # the gate after this function describes.
    total="$(find "$dir" -name "TEST-*.xml" -exec cat {} \; 2>/dev/null | grep -c "<testcase " || true)"
  fi
  echo "${total:-0}"
}

# Step 7 of the phone: the instrumented tests, run against a build already up to date.
run_phone_tests() {
  local captures="$1"
  local -a select=()
  if [ "$captures" = "true" ]; then
    select=(-Pandroid.testInstrumentationRunnerArguments.class=com.thinnytt.pocket.app.CaptureTest)
  fi
  clear_test_results ":app"
  # The folder the door writes is emptied before the run: the captures of a run before
  # would leak into the folder of this one.
  rm -rf "$OUT_DIR/captures"
  mkdir -p "$OUT_DIR/captures"
  gradle ":app:connectedDebugAndroidTest" \
    -Pandroid.testInstrumentationRunnerArguments.pairBase=http://127.0.0.1:47423 \
    -Pandroid.testInstrumentationRunnerArguments.pairCode="$CODE" \
    -Pandroid.testInstrumentationRunnerArguments.mainBase=http://127.0.0.1:47421 \
    -Pandroid.testInstrumentationRunnerArguments.daemonToken="$TOKEN" \
    ${select[@]+"${select[@]}"}
  local count
  count="$(count_test_results ":app")"
  [ "$count" -gt 0 ] || die "no instrumented test ran on the phone (the results hold 0 test): the run said nothing"
  say "$count instrumented tests ran on the phone"
}

# Step 7 of the watch: the same, on the wear module.
run_wear_tests() {
  clear_test_results ":wear"
  # The folder the door writes is emptied before the run: the captures of a run before
  # would leak into the folder of this one.
  rm -rf "$OUT_DIR/captures"
  mkdir -p "$OUT_DIR/captures"
  gradle ":wear:connectedDebugAndroidTest" \
    -Pandroid.testInstrumentationRunnerArguments.pairBase=http://127.0.0.1:47423 \
    -Pandroid.testInstrumentationRunnerArguments.pairCode="$CODE" \
    -Pandroid.testInstrumentationRunnerArguments.mainBase=http://127.0.0.1:47421 \
    -Pandroid.testInstrumentationRunnerArguments.daemonToken="$TOKEN"
  local count
  count="$(count_test_results ":wear")"
  [ "$count" -gt 0 ] || die "no instrumented test ran on the watch (the results hold 0 test): the run said nothing"
  say "$count instrumented tests ran on the watch"
}

# Step 8: the captures the tests saved on the device, pulled, downscaled on macOS, and copied
# under docs/screenshots/android/<locale>-<day|night>/.
copy_captures() {
  local locale="$1" mode="$2"
  local uploaded="$OUT_DIR/captures"
  if [ ! -d "$uploaded" ] || [ -z "$(find "$uploaded" -name "*.png" 2>/dev/null | head -1)" ]; then
    say "no captures arrived from the tests"
    return 0
  fi
  if [ "$(uname)" = "Darwin" ]; then
    find "$uploaded" -name "*.png" -exec sips -Z 900 {} \;
  fi
  # The PNGs alone travel: the door folder also holds the working files of the evidence
  # (the counts of the tile), which are evidence and not captures.
  mkdir -p "$OUT_DIR/captures-$locale-$mode"
  find "$uploaded" -name "*.png" -exec cp {} "$OUT_DIR/captures-$locale-$mode"/ \;
  mkdir -p "$REPO_ROOT/docs/screenshots/android/$locale-$mode"
  find "$uploaded" -name "*.png" -exec cp {} "$REPO_ROOT/docs/screenshots/android/$locale-$mode"/ \;
}

# Pairs the application by a link, as an owner does, for a step that needs a pairing after
# the tests: the install that follows the connected run is fresh and nothing is paired. The
# daemon is asked for a fresh code (fresh_code), then the link of pairing is opened on the
# device. The command travels as one string, with the link quoted on the device: the
# arguments of adb shell are joined without their quotes on the device, and the two & of
# the link would otherwise cut the command in three.
pair_by_link() {
  local app_id="$1"
  fresh_code "$app_id"
  if ! "$ADB" -s "$SERIAL" shell "am start -a android.intent.action.VIEW -d 'thinnytt://pair?base=http%3A%2F%2F127.0.0.1%3A47423&code=$CODE&name=Repetition' -p $app_id" >/dev/null; then
    die "the link of pairing never opened on the device"
  fi
  sleep 3
  "$ADB" -s "$SERIAL" shell am start -n "$app_id/.MainActivity" >/dev/null
  sleep 2
  if [ -z "$("$ADB" -s "$SERIAL" shell pidof "$app_id" | tr -d '\r' || true)" ]; then
    die "the process of $app_id does not run after the link of pairing"
  fi
}

# Opens the quick settings and walks its pages until the wanted words show in the dump of
# the visible page. The tile of the application is added at the end of the list of tiles,
# so it stands on the last page of the panel, not on the first: the panel is expanded, a
# page is dumped, and while the words are missing the panel is swiped to its next page,
# four pages at most. The dump of the page where the words were found is left in the file
# given, the panel is left open (the caller closes it), and the function answers 1 when no
# page showed the words (the caller says what that means).
open_qs_on_tile_page() {
  local out_xml="$1" needle="$2" page=1 waited
  "$ADB" -s "$SERIAL" shell cmd statusbar expand-settings >/dev/null || true
  while true; do
    # The dump of the page before is removed first: a dump that never came must not leave
    # the words of a page already walked in the file.
    "$ADB" -s "$SERIAL" shell rm -f /sdcard/qs-page.xml >/dev/null || true
    # The dump of a panel still settling refuses to come: a few tries on the same page.
    waited=0
    until "$ADB" -s "$SERIAL" shell uiautomator dump /sdcard/qs-page.xml >/dev/null 2>&1; do
      waited=$((waited + 1))
      [ "$waited" -le 5 ] || break
      sleep 1
    done
    "$ADB" -s "$SERIAL" pull /sdcard/qs-page.xml "$out_xml" >/dev/null 2>&1 || true
    if grep -qF -- "$needle" "$out_xml" 2>/dev/null; then
      say "the quick settings show it on page $page"
      return 0
    fi
    page=$((page + 1))
    [ "$page" -le 4 ] || return 1
    # The next page of the panel: a horizontal swipe in the area of the tiles.
    "$ADB" -s "$SERIAL" shell input swipe 900 1200 100 1200 300 >/dev/null || true
    sleep 1
  done
}

# The evidence of the tile of the quick settings after a fresh process: paired and nothing
# read, its line is empty and the name of the tile stands alone; then paired and read, the
# counts are drawn. The counts themselves are the ones the render test posted through the
# door at the end of the tests. The two dumps of the opened quick settings land in
# out/tile-empty.xml and out/tile-counts.xml, on the page of the panel that holds the tile.
# The application is paired by a link first: the install that follows the connected run
# holds no pairing, and the tile does nothing without one.
tile_fresh_process_evidence() {
  local app_id="com.thinnytt.pocket.app" tile="com.thinnytt.pocket.app/.PocketTileService"
  local counts
  pair_by_link "$app_id"
  # The render test posts its counts through the door (the uninstall of gradle takes the
  # external files of the application), so the file travels with the captures.
  counts="$(cat "$OUT_DIR/captures/tile-counts.txt" 2>/dev/null || true)"
  if [ -z "$counts" ]; then
    die "no counts of the tile arrived through the door (out/captures/tile-counts.txt is missing)"
  fi
  # The tile is added to the panel once, like an owner would. The commands that can find
  # nothing (a dump of a screen that did not open) say so with their exit code: the guard
  # holds them, and the checks below say what is missing, with their own words.
  "$ADB" -s "$SERIAL" shell cmd statusbar add-tile "$tile" >/dev/null || true
  # A fresh process that cannot reach the daemon: the reverses are cut for a moment, so the
  # first read of the glance fails and the tile keeps its empty line. The pairing survives it.
  "$ADB" -s "$SERIAL" shell am force-stop "$app_id" >/dev/null || true
  "$ADB" -s "$SERIAL" reverse --remove tcp:47423 >/dev/null 2>&1 || true
  "$ADB" -s "$SERIAL" reverse --remove tcp:47421 >/dev/null 2>&1 || true
  if ! open_qs_on_tile_page "$OUT_DIR/tile-empty.xml" "ThinnyTT"; then
    "$ADB" -s "$SERIAL" shell cmd statusbar collapse >/dev/null || true
    die "no page of the quick settings shows the name of the tile on the empty state (out/tile-empty.xml)"
  fi
  "$ADB" -s "$SERIAL" shell cmd statusbar collapse >/dev/null || true
  if grep -qF -- "$counts" "$OUT_DIR/tile-empty.xml"; then
    die "the tile drew the counts while nothing was read yet (out/tile-empty.xml)"
  fi
  # Paired and read: the reverses come back, the application reads, and the tile follows.
  "$ADB" -s "$SERIAL" reverse tcp:47423 "tcp:$EAR_PORT"
  "$ADB" -s "$SERIAL" reverse tcp:47421 "tcp:$MAIN_PORT"
  "$ADB" -s "$SERIAL" shell am start -n "$app_id/.MainActivity" >/dev/null
  sleep 2
  local waited=0
  while true; do
    if open_qs_on_tile_page "$OUT_DIR/tile-counts.xml" "$counts"; then
      "$ADB" -s "$SERIAL" shell cmd statusbar collapse >/dev/null || true
      break
    fi
    "$ADB" -s "$SERIAL" shell cmd statusbar collapse >/dev/null || true
    waited=$((waited + 1))
    [ "$waited" -le 10 ] || die "the tile never drew the counts ($counts): read out/tile-counts.xml"
    sleep 2
  done
  say "the tile kept its name on the empty state and drew the counts after the read"
}

# Step 9: the evidence of the surfaces on the emulator, after the tests. The tile of the
# quick settings is added like an owner would, then the panel is opened on the page that
# holds it, and the capture shows the tile. The dumpsys of the static shortcuts is kept as
# shortcuts.txt. The widget has no capture by script (no launcher binds a widget to a
# command): it is proven by its render in task 3, and its capture is left to the hand of
# the owner.
surface_evidence() {
  if "$ADB" -s "$SERIAL" shell dumpsys package com.thinnytt.pocket.app | grep -q "PocketTileService"; then
    "$ADB" -s "$SERIAL" shell cmd statusbar add-tile com.thinnytt.pocket.app/.PocketTileService
    if ! open_qs_on_tile_page "$OUT_DIR/tile-page.xml" "ThinnyTT"; then
      "$ADB" -s "$SERIAL" shell cmd statusbar collapse >/dev/null || true
      die "no page of the quick settings shows the tile (out/tile-page.xml)"
    fi
    sleep 1
    "$ADB" -s "$SERIAL" exec-out screencap -p >"$OUT_DIR/tile.png"
    "$ADB" -s "$SERIAL" shell cmd statusbar collapse
  else
    say "no tile of quick settings in the application yet (it comes with task 3): no tile.png"
  fi
  "$ADB" -s "$SERIAL" shell dumpsys shortcut >"$OUT_DIR/shortcuts.txt"
  copy_evidence
}

# The evidence for the documentation: the tile on its page, downscaled like the captures,
# and the dumpsys of the three static shortcuts, which holds the application alone (no
# token, no name outside the seeds). Both live under docs/screenshots/android/, and a later
# run of the launcher refreshes them.
copy_evidence() {
  local target="$REPO_ROOT/docs/screenshots/android"
  if [ -f "$OUT_DIR/tile.png" ]; then
    if [ "$(uname)" = "Darwin" ]; then
      sips -Z 900 "$OUT_DIR/tile.png" >/dev/null
    fi
    mkdir -p "$target"
    cp "$OUT_DIR/tile.png" "$target/tile.png"
  fi
  if [ -f "$OUT_DIR/shortcuts.txt" ]; then
    mkdir -p "$target"
    cp "$OUT_DIR/shortcuts.txt" "$target/shortcuts.txt"
  fi
}

phone() {
  # locale_asked and night_asked say whether their option was written on the command line:
  # on an emulator given with --attached they alone decide whether it is changed.
  local attached=false locale="fr" night=false captures=false locale_asked=false night_asked=false
  while [ $# -gt 0 ]; do
    case "$1" in
      --attached) attached=true ;;
      --locale)
        [ $# -ge 2 ] || die "--locale needs a value, fr or en"
        locale="$2"
        locale_asked=true
        shift
        ;;
      --locale=*) locale="${1#--locale=}" locale_asked=true ;;
      --night) night=true night_asked=true ;;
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
    boot_emulator "thinny_pocket" "system-images;android-34;default;$abi" "pixel_6"
  fi
  wait_boot "thinny_pocket"
  wait_framework_up
  # On an emulator the script booted, the locale and the night mode asked are applied. On an
  # emulator given with --attached they are applied only when their option was written: that
  # emulator is the one of its owner (or the one of a runner that asks for a locale), and it
  # keeps what it holds unless the command asks otherwise.
  if [ "$attached" = "false" ] || [ "$locale_asked" = "true" ]; then
    apply_locale "$locale_tag"
  fi
  if [ "$attached" = "false" ] || [ "$night_asked" = "true" ]; then
    "$ADB" -s "$SERIAL" shell "cmd uimode night $night_arg"
  fi
  say "step 4: the reverses of adb"
  # The application on the device always talks to 127.0.0.1:47423 (the ear of pairing),
  # 127.0.0.1:47421 (the main ear) and 127.0.0.1:47425 (the door of failure of the
  # rehearsal). The reversal sends these three device ports to the three ports the daemon
  # really holds, read from out/state.json, because the main port cannot be fixed: the
  # support of the rehearsal opens it on a port chosen by the system.
  "$ADB" -s "$SERIAL" reverse tcp:47423 "tcp:$EAR_PORT"
  "$ADB" -s "$SERIAL" reverse tcp:47421 "tcp:$MAIN_PORT"
  "$ADB" -s "$SERIAL" reverse tcp:47425 "tcp:$CONTROL_PORT"
  say "step 5: the APK of debug"
  install_apk ":app"
  say "step 6: the build of the tests, then the fresh code of pairing"
  warm_phone_tests "$captures"
  fresh_code "com.thinnytt.pocket.app"
  # The permission of the notifications, granted right after the clear of the application:
  # without it the page of the settings says that Android does not let the application
  # notify, with it the three switches show alone. The journey test grants the same way
  # when its turn comes, so a refusal here costs only the capture of the settings.
  "$ADB" -s "$SERIAL" shell pm grant com.thinnytt.pocket.app android.permission.POST_NOTIFICATIONS \
    || say "the grant of the notifications was refused: the settings capture keeps its note"
  say "step 7: the instrumented tests"
  run_phone_tests "$captures"
  # Gradle uninstalls the two APKs after a connected run: the application comes back, the
  # pulls and the evidence of the surfaces read the state the tests left.
  install_apk ":app"
  say "step 8: the captures of the tests (sent to the host by the tests themselves)"
  copy_captures "$locale" "$mode"
  # The evidence of the surfaces runs on an emulator the script booted alone: on an emulator
  # given with --attached it would change the quick settings of its owner.
  if [ "$attached" = "false" ]; then
    say "step 9: the evidence of the surfaces"
    surface_evidence
    if [ "$captures" = "true" ]; then
      say "step 9b: the tile after a fresh process is left out of a --captures run (the plain run proves it)"
    else
      say "step 9b: the tile after a fresh process"
      tile_fresh_process_evidence
    fi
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
    boot_emulator "thinny_watch" "system-images;android-34;android-wear;$abi" "wearos_small_round"
  fi
  wait_boot "thinny_watch"
  # The watch stays interactive for the whole suite: the ambient mode pauses the
  # application, stops the link, drops the injected touches and holds the frames back,
  # so the suite asks the system not to sleep at all.
  say "step 3b: the watch kept from the sleep and the ambient"
  # The four settings are read before they are changed: the exit gives back what they held.
  SCREEN_OFF_BEFORE="$("$ADB" -s "$SERIAL" shell settings get system screen_off_timeout | tr -d '\r' || true)"
  SLEEP_BEFORE="$("$ADB" -s "$SERIAL" shell settings get secure sleep_timeout | tr -d '\r' || true)"
  STAYON_BEFORE="$("$ADB" -s "$SERIAL" shell settings get global stay_on_while_plugged_in | tr -d '\r' || true)"
  WATCH_POWER_CHANGED=true
  "$ADB" -s "$SERIAL" shell dumpsys battery set ac 1 || true
  "$ADB" -s "$SERIAL" shell svc power stayon true || true
  "$ADB" -s "$SERIAL" shell settings put system screen_off_timeout 1800000 || true
  "$ADB" -s "$SERIAL" shell settings put secure sleep_timeout -1 || true
  say "sleep_timeout=$("$ADB" -s "$SERIAL" shell settings get secure sleep_timeout | tr -d '\r'), screen_off_timeout=$("$ADB" -s "$SERIAL" shell settings get system screen_off_timeout | tr -d '\r'), stayon=$("$ADB" -s "$SERIAL" shell settings get global stay_on_while_plugged_in 2>/dev/null | tr -d '\r')"
  say "step 4: the reverses of adb"
  "$ADB" -s "$SERIAL" reverse tcp:47423 "tcp:$EAR_PORT"
  "$ADB" -s "$SERIAL" reverse tcp:47421 "tcp:$MAIN_PORT"
  "$ADB" -s "$SERIAL" reverse tcp:47425 "tcp:$CONTROL_PORT"
  say "step 5: the APK of debug of the watch"
  install_apk ":wear"
  say "step 6: the build of the tests, then the fresh code of pairing"
  warm_wear_tests
  fresh_code "com.thinnytt.pocket.wear"
  say "step 7: the instrumented tests of the watch"
  run_wear_tests
  install_apk ":wear"
  say "step 8: the captures of the watch (sent to the host by the tests themselves)"
  mkdir -p "$OUT_DIR/captures-wear"
  cp -R "$OUT_DIR/captures"/. "$OUT_DIR/captures-wear"/
  if [ "$(uname)" = "Darwin" ]; then
    find "$OUT_DIR/captures-wear" -name "*.png" -exec sips -Z 900 {} \;
  fi
  say "step 10: everything the script started is stopped on the exit"
}

apk() {
  say "step 1: the environment and the tools"
  check_tools
  say "the two APKs are built"
  gradle ":app:assembleDebug" ":wear:assembleDebug"
  mkdir -p "$REPO_ROOT/dist/android"
  cp "$REPO_ROOT/android/app/build/outputs/apk/debug/app-debug.apk" "$REPO_ROOT/dist/android/thinnytt-phone-debug.apk"
  cp "$REPO_ROOT/android/wear/build/outputs/apk/debug/wear-debug.apk" "$REPO_ROOT/dist/android/thinnytt-watch-debug.apk"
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
