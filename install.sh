#!/usr/bin/env bash
# Fruvvo installer for Mac.
#
# Paste this into Terminal and press Return:
#   curl -fsSL https://raw.githubusercontent.com/tirthak-doola/fruvvo/main/install.sh | bash
#
# What it does, step by step:
#   1. Checks your Mac (macOS 13 or newer).
#   2. Installs Claude Code if you don't have it (Anthropic's official installer).
#   3. Downloads Fruvvo's app engine (Electron) and the Fruvvo app.
#   4. Puts Fruvvo.app in the Applications folder inside your home folder.
#   5. Signs you in to Claude if needed, then opens Fruvvo.
# It never asks for your Mac password and changes nothing outside your home folder.
# Running it again updates Fruvvo and keeps your bots and files.

set -Eeuo pipefail

main() {
  local REPO="${FRUVVO_REPO:-tirthak-doola/fruvvo}"
  local REF="${FRUVVO_REF:-main}"
  local ELECTRON_VERSION="45.6.1"
  local APPS_DIR="${FRUVVO_APPS_DIR:-$HOME/Applications}"
  local APP="$APPS_DIR/Fruvvo.app"
  local PLISTBUDDY="${PLISTBUDDY:-/usr/libexec/PlistBuddy}"
  local CLAUDE_INSTALL_URL="${FRUVVO_CLAUDE_INSTALL_URL:-https://claude.ai/install.sh}"
  TMP="$(mktemp -d "${TMPDIR:-/tmp}/fruvvo.XXXXXX")"
  trap cleanup EXIT
  trap 'oops $LINENO' ERR

  bold=""; dim=""; green=""; red=""; reset=""
  if [ -t 1 ]; then bold=$'\033[1m'; dim=$'\033[2m'; green=$'\033[32m'; red=$'\033[31m'; reset=$'\033[0m'; fi

  echo
  echo "${bold}  Installing Fruvvo${reset}  ${dim}(about 3 minutes)${reset}"

  # ---------- 1. Check this Mac ----------
  step 1 "Checking your Mac"
  [ "$(uname -s)" = "Darwin" ] || fail "This installer is for Mac. On Windows, use the Windows line from the guide."
  local major
  major="$(sw_vers -productVersion | cut -d. -f1)"
  [ "${major:-0}" -ge 13 ] || fail "Fruvvo needs macOS 13 Ventura or newer. This Mac has macOS $(sw_vers -productVersion)."
  local ARCH
  case "$(uname -m)" in
    arm64) ARCH="arm64" ;;
    x86_64) ARCH="x64" ;;
    *) fail "This Mac's processor ($(uname -m)) isn't supported." ;;
  esac
  # A Terminal running under Rosetta reports x86_64 on Apple silicon Macs.
  if [ "$ARCH" = "x64" ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then ARCH="arm64"; fi
  ok "macOS $(sw_vers -productVersion), $([ "$ARCH" = arm64 ] && echo 'Apple silicon' || echo 'Intel')"

  # ---------- 2. Claude Code ----------
  step 2 "Claude Code"
  local CLAUDE
  CLAUDE="$(find_claude)"
  if [ -z "$CLAUDE" ]; then
    say "Installing Claude Code with Anthropic's installer..."
    curl -fsSL "$CLAUDE_INSTALL_URL" | bash
    CLAUDE="$(find_claude)"
    [ -n "$CLAUDE" ] || fail "Claude Code didn't install. Check your internet connection and paste the install line again."
  fi
  ok "Claude Code is ready"

  # ---------- 3. Download ----------
  step 3 "Downloading Fruvvo (about 120 MB)"
  local ENGINE_URL="${FRUVVO_ENGINE_URL:-https://github.com/electron/electron/releases/download/v$ELECTRON_VERSION/electron-v$ELECTRON_VERSION-darwin-$ARCH.zip}"
  local SOURCE_URL="${FRUVVO_SOURCE_URL:-https://github.com/$REPO/archive/refs/heads/$REF.tar.gz}"
  curl -fL --retry 3 --progress-bar -o "$TMP/engine.zip" "$ENGINE_URL" \
    || fail "The download didn't finish. Check your internet connection and paste the install line again."
  curl -fsSL --retry 3 -o "$TMP/source.tar.gz" "$SOURCE_URL" \
    || fail "The download didn't finish. Check your internet connection and paste the install line again."
  mkdir -p "$TMP/engine" "$TMP/source"
  ditto -x -k "$TMP/engine.zip" "$TMP/engine"
  tar -xzf "$TMP/source.tar.gz" -C "$TMP/source" --strip-components 1
  [ -d "$TMP/engine/Electron.app" ] || fail "The app engine download looks broken. Paste the install line again."
  [ -f "$TMP/source/app/main.js" ] || fail "The Fruvvo download looks broken. Paste the install line again."
  ok "Downloaded"

  # ---------- 4. Build and install Fruvvo.app ----------
  step 4 "Installing Fruvvo"
  local B="$TMP/Fruvvo.app"
  mv "$TMP/engine/Electron.app" "$B"
  rm -f "$B/Contents/Resources/default_app.asar"
  cp -R "$TMP/source/app" "$B/Contents/Resources/app"
  cp "$TMP/source/assets/fruvvo.icns" "$B/Contents/Resources/electron.icns"
  local P="$B/Contents/Info.plist"
  plist_set "$P" CFBundleName string Fruvvo
  plist_set "$P" CFBundleDisplayName string Fruvvo
  plist_set "$P" LSUIElement bool true
  # Changing the app means signing it again, on this Mac only.
  codesign --force --deep --sign - "$B" >/dev/null 2>&1 || say "${dim}(Couldn't re-sign the app; it usually still opens.)${reset}"
  xattr -cr "$B" 2>/dev/null || true

  # Close a running Fruvvo before replacing it.
  pkill -f "$APP/Contents/MacOS/" 2>/dev/null || true
  sleep 1
  mkdir -p "$APPS_DIR"
  rm -rf "$APP"
  mv "$B" "$APP"
  ok "Installed in $(pretty "$APP")"

  # ---------- 5. Sign in and open ----------
  step 5 "Signing in and opening Fruvvo"
  if "$CLAUDE" auth status >/dev/null 2>&1; then
    ok "You're signed in to Claude"
  elif [ -z "${FRUVVO_SKIP_SIGNIN:-}" ] && (: </dev/tty) 2>/dev/null; then
    say "Your browser will open so you can sign in to Claude. Approve it, then come back here."
    if "$CLAUDE" auth login </dev/tty >/dev/tty 2>&1; then ok "Signed in"; else say "Sign-in didn't finish. You can do it later from Fruvvo: click Sign in."; fi
  else
    say "Sign in later from Fruvvo: click Sign in at the top of the panel."
  fi
  if [ -z "${FRUVVO_NO_OPEN:-}" ]; then open "$APP"; fi

  trap - ERR
  echo
  echo "${green}${bold}  All done!${reset}"
  echo "  Look for the smiling face in your menu bar, top right of the screen. Click it."
  echo "  ${dim}Can't see it? On a MacBook with a notch it may be hidden; quit a menu bar app or two.${reset}"
  echo "  ${dim}Later, open Fruvvo from Spotlight (Command + Space, type Fruvvo).${reset}"
  echo
}

TMP=""
cleanup() { if [ -n "${TMP:-}" ]; then rm -rf "$TMP"; fi; }
step() { echo; echo "${bold}  [$1/5] $2${reset}"; }
say() { echo "        $*"; }
ok() { echo "        ${green}✓${reset} $*"; }
fail() {
  trap - ERR
  echo
  echo "${red}${bold}  Fruvvo couldn't be installed.${reset}"
  echo "  $*"
  echo
  exit 1
}
oops() {
  fail "Something went wrong (line $1). Take a screenshot of this window and send it to your workshop host."
}
pretty() { echo "${1/#$HOME/~}"; }

find_claude() {
  local c
  for c in "$(command -v claude 2>/dev/null || true)" "$HOME/.local/bin/claude" /opt/homebrew/bin/claude /usr/local/bin/claude "$HOME/.claude/local/claude"; do
    if [ -n "$c" ] && [ -x "$c" ]; then echo "$c"; return 0; fi
  done
  echo ""
}

plist_set() {
  "$PLISTBUDDY" -c "Set :$2 $4" "$1" >/dev/null 2>&1 || "$PLISTBUDDY" -c "Add :$2 $3 $4" "$1" >/dev/null
}

main "$@"
