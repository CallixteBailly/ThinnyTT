#!/usr/bin/env bash
# The captures of the application as it was before the shell of the telephone (plan 3): it
# builds the application of the sha given as argument in a detached worktree, installs it on
# the emulator that runs, pairs it by typing the address and a fresh code, captures its two
# screens (pairing, glance) under docs/screenshots/android/before/, then uninstalls the
# application and removes the worktree.
#
#   capture-before.sh <sha>          (for the application of main today: origin/main)
#
# What it removes: the detached worktree /private/tmp/thinny-before (built by itself from the
# sha, nothing unique lives in it, the sources stay in git) and the installation of the
# application on the emulator. Both are undone by the trap when the run stops in the middle,
# and both are undone by the end when it goes through. To have the worktree back, run the
# script again with the same sha, or: git worktree add --detach /private/tmp/thinny-before
# <sha>
#
# The emulator: it must already run and be booted, the script never boots one, and its AVD
# must be thinny_pocket or thinny_watch, the two of the rehearsal: nothing is written to an
# emulator of another session. The daemon of rehearsal is reused when out/state.json is
# there, started otherwise, and stopped only when the script started it. The token stays in
# this shell: it is never echoed and never written in a committed file.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT_DIR="$REPO_ROOT/android/rehearsal/out"
STATE="$OUT_DIR/state.json"
WORKTREE="/private/tmp/thinny-before"
JAVA_HOME_SUGGESTED="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
ANDROID_HOME_SUGGESTED="/opt/homebrew/share/android-commandlinetools"

ADB=""
SERIAL=""
DAEMON_PID=0
EAR_PORT=""
MAIN_PORT=""
TOKEN=""
CODE=""
SHA=""
WORKTREE_READY=false
APP_INSTALLED=false

say() { echo "capture-before.sh: $*"; }
die() { echo "capture-before.sh: $*" >&2; exit 1; }

# Whatever the exit: the application is uninstalled and the worktree removed when the run did
# not go through its own end (the end does both and lowers the flags), and the daemon is
# stopped only when this script started it.
cleanup() {
  if [ "$APP_INSTALLED" = "true" ]; then
    "$ADB" -s "$SERIAL" uninstall com.thinnytt.pocket.app >/dev/null 2>&1 || true
  fi
  if [ "$WORKTREE_READY" = "true" ]; then
    git worktree remove --force "$WORKTREE" 2>/dev/null || true
    git worktree prune || true
  fi
  if [ "$DAEMON_PID" -ne 0 ]; then
    kill "$DAEMON_PID" 2>/dev/null || true
    rm -f "$STATE"
  fi
}
trap cleanup EXIT

# The environment and the tools. The adb of android is taken under ANDROID_HOME when it is
# not on the PATH.
check_tools() {
  [ -n "${JAVA_HOME:-}" ] || die "JAVA_HOME is not set, for example: export JAVA_HOME=$JAVA_HOME_SUGGESTED"
  [ -n "${ANDROID_HOME:-}" ] || die "ANDROID_HOME is not set, for example: export ANDROID_HOME=$ANDROID_HOME_SUGGESTED"
  command -v bun >/dev/null 2>&1 || die "bun is missing"
  command -v jq >/dev/null 2>&1 || die "jq is missing"
  command -v git >/dev/null 2>&1 || die "git is missing"
  ADB="$(command -v adb || true)"
  [ -n "$ADB" ] || ADB="$ANDROID_HOME/platform-tools/adb"
  [ -x "$ADB" ] || die "adb is missing (looked on the PATH and under ANDROID_HOME/platform-tools)"
}

# The identity of the emulator is proven before anything is written to it: the name of its
# AVD, the first line of `emu avd name`, must be one of the two of the rehearsal. An
# emulator of another session (fm_test for one) is never written to.
check_avd_any() {
  local found
  # The command itself may fail (an adb that exits non-zero): under pipefail the assignment
  # would end the script without a word, so the failure is caught and said like the rest.
  if ! found="$("$ADB" -s "$SERIAL" emu avd name 2>/dev/null | head -1 | tr -d "\r")"; then
    die "the name of the AVD of $SERIAL is not readable"
  fi
  [ -n "$found" ] || die "the name of the AVD of $SERIAL is not readable"
  case "$found" in
    thinny_pocket|thinny_watch) ;;
    *) die "$SERIAL holds the AVD $found: nothing is written to an emulator of another session" ;;
  esac
  say "the emulator $SERIAL holds the AVD $found"
}

# The emulator: it must already run and be booted, one minute of grace at most. The serial
# resolved here is the one every call of adb uses from then on.
wait_emulator_running() {
  local waited=0
  until SERIAL="$("$ADB" devices 2>/dev/null | awk 'NR>1 && $1 ~ /^emulator-/ && $2 == "device" {print $1; exit}')" \
    && [ -n "$SERIAL" ] \
    && [ "$("$ADB" -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")" = "1" ]; do
    waited=$((waited + 1))
    [ "$waited" -le 12 ] || die "no emulator runs and booted: start one first, for example emulator -avd thinny_pocket (run.sh phone boots one)"
    sleep 5
  done
  check_avd_any
}

# The daemon of rehearsal: reused when out/state.json is there, started otherwise.
start_or_reuse_daemon() {
  if [ -f "$STATE" ]; then
    say "the daemon of rehearsal is reused (out/state.json is there)"
    return 0
  fi
  mkdir -p "$OUT_DIR"
  bun "$REPO_ROOT/android/rehearsal/daemon.ts" >"$OUT_DIR/daemon.log" 2>&1 &
  DAEMON_PID=$!
  local waited=0
  while [ ! -f "$STATE" ]; do
    waited=$((waited + 1))
    [ "$waited" -le 20 ] || die "the daemon wrote no out/state.json in twenty seconds, read $OUT_DIR/daemon.log"
    sleep 1
  done
}

# The two ports really held by the daemon and its token, out of out/state.json.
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

# The detached worktree: built again from the sha. A worktree left behind by an earlier run is
# removed first. The flag says the trap has a worktree to remove.
make_worktree() {
  git worktree remove --force "$WORKTREE" 2>/dev/null || true
  git worktree prune
  git worktree add --detach "$WORKTREE" "$SHA"
  WORKTREE_READY=true
}

# The application of the worktree is built by gradle.
build_apk() {
  say "the application of $SHA is built (this takes a while)"
  wait_gradle_free
  (cd "$WORKTREE/android" && ./gradlew :app:assembleDebug)
}

# The application is installed, and the two ears are reversed: the application on the device
# always talks to 127.0.0.1:47423 and 127.0.0.1:47421, the reversal sends them to the two
# ports the daemon really holds, read from out/state.json. The flag says the trap has an
# installation to undo.
install_and_reverse() {
  "$ADB" -s "$SERIAL" uninstall com.thinnytt.pocket.app >/dev/null 2>&1 || true
  "$ADB" -s "$SERIAL" install "$WORKTREE/android/app/build/outputs/apk/debug/app-debug.apk"
  # The flag is raised as soon as the application is on the device: a failure of a reverse
  # below must still leave the trap an installation to undo.
  APP_INSTALLED=true
  "$ADB" -s "$SERIAL" reverse tcp:47423 "tcp:$EAR_PORT"
  "$ADB" -s "$SERIAL" reverse tcp:47421 "tcp:$MAIN_PORT"
}

# A fresh code of pairing, asked on the port the first ear really holds. The token stays in
# this shell, nothing of it is printed.
fresh_code() {
  CODE="$(curl -s -X POST -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:$MAIN_PORT/api/remote" | jq -r ".remote.pairing.code")"
  if [ -z "$CODE" ] || [ "$CODE" = "null" ]; then
    die "the daemon gave no fresh code of pairing, read $OUT_DIR/daemon.log"
  fi
}

# The hierarchy of the interface, as uiautomator sees it (Compose speaks through the tree of
# accessibility). One retry at a time: the first dump sometimes comes too early.
ui_dump() {
  local xml=""
  local tried=0
  while true; do
    "$ADB" -s "$SERIAL" shell uiautomator dump /sdcard/thinny-ui.xml >/dev/null 2>&1 || true
    xml="$("$ADB" -s "$SERIAL" shell cat /sdcard/thinny-ui.xml 2>/dev/null | tr -d "\r")"
    case "$xml" in
      *"<hierarchy"*) printf "%s" "$xml"; return 0 ;;
    esac
    tried=$((tried + 1))
    [ "$tried" -le 5 ] || die "the hierarchy of the interface is not readable"
    sleep 1
  done
}

# The center of the Nth (1-based) node of the given class in the dump, as "x y".
node_center() {
  local xml="$1" class="$2" nth="$3"
  local line bounds first rest
  line="$(printf "%s" "$xml" | tr "<" "\n" | grep "class=\"$class\"" | sed -n "${nth}p")"
  bounds="$(printf "%s" "$line" | grep -o "bounds=\"\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]\"" | head -1)"
  [ -n "$bounds" ] || return 1
  first="${bounds#*\[}"
  first="${first%%\]*}"
  rest="${bounds#*\]}"
  rest="${rest#*\[}"
  rest="${rest%%\]*}"
  echo "$(( ( ${first%%,*} + ${rest%%,*} ) / 2 )) $(( ( ${first##*,} + ${rest##*,} ) / 2 ))"
}

# Taps the Nth field of text, then one line of code types into it.
tap_edittext() {
  local xml="$1" nth="$2" center
  center="$(node_center "$xml" "android.widget.EditText" "$nth")" || die "no field of text number $nth on the pairing screen"
  # The center is two numbers, split by the shell on purpose.
  "$ADB" -s "$SERIAL" shell input tap $center
}

# Taps the button of pairing, found by its class in the dump.
tap_button() {
  local xml="$1" center
  center="$(node_center "$xml" "android.widget.Button" 1)" || die "no button of pairing on the screen"
  "$ADB" -s "$SERIAL" shell input tap $center
}

# Waits until the application left the pairing screen, twenty seconds at most.
wait_glance() {
  local waited=0
  until ! printf "%s" "$(ui_dump)" | grep -q "android.widget.EditText"; do
    waited=$((waited + 1))
    [ "$waited" -le 20 ] || die "the application stayed on the pairing screen for twenty seconds (its error is on the screen, read $OUT_DIR/daemon.log)"
    sleep 1
  done
}

# Waits until the screen of pairing is drawn, twenty seconds at most.
wait_pairing() {
  local waited=0
  until printf "%s" "$(ui_dump)" | grep -q "android.widget.EditText"; do
    waited=$((waited + 1))
    [ "$waited" -le 20 ] || die "the pairing screen never came up in twenty seconds (read $OUT_DIR/daemon.log)"
    sleep 1
  done
}

# The pairing by hand: the address, the fresh code, the name of the device, then the button.
# The two captures come out of it, downscaled on macOS.
pair_and_capture() {
  local docs="$REPO_ROOT/docs/screenshots/android/before"
  mkdir -p "$docs"
  fresh_code
  "$ADB" -s "$SERIAL" shell wm dismiss-keyguard >/dev/null 2>&1 || true
  "$ADB" -s "$SERIAL" shell am start -n com.thinnytt.pocket.app/.MainActivity
  # The screen of pairing, before anything is typed into it.
  wait_pairing
  "$ADB" -s "$SERIAL" exec-out screencap -p >"$docs/pairing-light.png"
  local xml
  xml="$(ui_dump)"
  tap_edittext "$xml" 1
  "$ADB" -s "$SERIAL" shell input text "http://127.0.0.1:47423"
  xml="$(ui_dump)"
  tap_edittext "$xml" 2
  "$ADB" -s "$SERIAL" shell input text "$CODE"
  xml="$(ui_dump)"
  tap_edittext "$xml" 3
  "$ADB" -s "$SERIAL" shell input text "Emulateur"
  xml="$(ui_dump)"
  tap_button "$xml"
  wait_glance
  # A breath for the glance to be read from the daemon and drawn.
  sleep 2
  "$ADB" -s "$SERIAL" exec-out screencap -p >"$docs/glance-light.png"
  if [ "$(uname)" = "Darwin" ]; then
    sips -Z 900 "$docs/pairing-light.png" "$docs/glance-light.png" >/dev/null
  fi
  say "captures under docs/screenshots/android/before/"
}

# The application is uninstalled, the detached worktree is removed. Both flags are lowered:
# the trap has nothing left to undo. The worktree holds nothing unique: to have it back, run
# the script again with the same sha, or
# git worktree add --detach /private/tmp/thinny-before <sha>
uninstall_and_remove_worktree() {
  "$ADB" -s "$SERIAL" uninstall com.thinnytt.pocket.app >/dev/null 2>&1 || true
  git worktree remove --force "$WORKTREE"
  git worktree prune
  APP_INSTALLED=false
  WORKTREE_READY=false
}

main() {
  [ $# -eq 1 ] || die "give one sha, for example origin/main"
  SHA="$1"
  git -C "$REPO_ROOT" cat-file -e "$SHA^{commit}" 2>/dev/null || die "no commit for $SHA in this repository (git fetch origin first for a branch of origin)"
  check_tools
  say "the emulator"
  wait_emulator_running
  say "the daemon of rehearsal"
  start_or_reuse_daemon
  read_state
  # The captures are of the light mode: the mode of night is switched off for them.
  "$ADB" -s "$SERIAL" shell cmd uimode night no >/dev/null
  say "the detached worktree at $WORKTREE"
  make_worktree
  build_apk
  say "the installation and the reverses"
  install_and_reverse
  say "the pairing and the captures"
  pair_and_capture
  say "the uninstall and the removal of the worktree"
  uninstall_and_remove_worktree
}

cd "$REPO_ROOT"
main "$@"
