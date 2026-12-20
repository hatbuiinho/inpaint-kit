#!/bin/bash
# TTPQ AI Studio installer for macOS: private Node runtime, Connector, Photoshop plugin,
# "TTPQ Connector" app and (optionally) start at login. No admin rights needed.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
INSTALL="$HOME/Library/Application Support/TTPQ AI Studio"
RUNTIME="$INSTALL/runtime"
APP="$HOME/Applications/TTPQ Connector.app"
AGENT_ID="vn.ttpq.connector"
AGENT="$HOME/Library/LaunchAgents/$AGENT_ID.plist"
PACKAGE="$SCRIPT_DIR/TTPQ AI Studio.ccx"
PAYLOAD="$SCRIPT_DIR/payload"
UPIA="/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent"
LOG="${TMPDIR:-/tmp}/TTPQ-install-$(date +%Y%m%d-%H%M%S).log"

say() { printf '\n▸ %s\n' "$1"; printf '[%s] %s\n' "$(date +%H:%M:%S)" "$1" >> "$LOG"; }
finish() {
  local code=$?
  if [ "$code" -ne 0 ]; then
    printf '\n✗ Cài đặt chưa xong. Nhật ký: %s\n' "$LOG"
  fi
  printf '\nNhấn Enter để đóng cửa sổ này.'
  read -r _ || true
  exit "$code"
}
trap finish EXIT
fail() { printf '\n✗ %s\n' "$1"; printf 'ERROR: %s\n' "$1" >> "$LOG"; exit 1; }

printf '=== Cài đặt TTPQ AI Studio cho macOS ===\n'
[ -f "$PACKAGE" ] && [ -d "$PAYLOAD" ] || fail 'Hãy giải nén toàn bộ file ZIP rồi chạy lại bộ cài từ thư mục vừa giải nén.'
VERSION="$(/usr/bin/plutil -extract version raw -o - "$PAYLOAD/version.json" 2>/dev/null || echo '?')"
say "Phiên bản $VERSION"
mkdir -p "$INSTALL"

# 1. Private Node.js 22 (verified against nodejs.org SHA-256 list).
case "$(uname -m)" in
  arm64) ARCH=arm64 ;;
  x86_64) ARCH=x64 ;;
  *) fail "Máy $(uname -m) chưa được hỗ trợ." ;;
esac
NODE="$RUNTIME/bin/node"
if [ -x "$NODE" ] && [ "$("$NODE" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 22 ]; then
  say "Dùng lại Node $("$NODE" -v) đã cài"
else
  say 'Đang tải Node.js 22…'
  DIST='https://nodejs.org/dist/latest-v22.x'
  TEMP="$(mktemp -d)"
  SUMS="$(curl -fsSL "$DIST/SHASUMS256.txt")" || fail 'Không tải được danh sách Node.js. Kiểm tra kết nối mạng.'
  LINE="$(printf '%s\n' "$SUMS" | grep -E " node-v22\.[0-9]+\.[0-9]+-darwin-$ARCH\.tar\.gz$" | head -1)"
  [ -n "$LINE" ] || fail 'Không tìm thấy bản Node.js phù hợp.'
  HASH="${LINE%% *}"
  FILE="${LINE##* }"
  curl -fL --progress-bar -o "$TEMP/$FILE" "$DIST/$FILE" || fail 'Tải Node.js thất bại.'
  [ "$(shasum -a 256 "$TEMP/$FILE" | cut -d' ' -f1)" = "$HASH" ] || fail 'Node.js tải về sai mã SHA-256.'
  tar -xzf "$TEMP/$FILE" -C "$TEMP"
  rm -rf "$RUNTIME"
  mv "$TEMP/${FILE%.tar.gz}" "$RUNTIME"
  rm -rf "$TEMP"
fi
export PATH="$RUNTIME/bin:$PATH"
NPM="$RUNTIME/lib/node_modules/npm/bin/npm-cli.js"
LAUNCHER="$INSTALL/connector-launch.mjs"

# 2. Connector files.
if [ -f "$LAUNCHER" ]; then
  say 'Dừng Connector đang chạy…'
  "$NODE" "$LAUNCHER" --stop >> "$LOG" 2>&1 || true
fi
say 'Chép Connector…'
cp -f "$PAYLOAD"/* "$INSTALL"/
cp -f "$PACKAGE" "$INSTALL/plugin.ccx"

# 3. Codex CLI (downloaded once into the npm cache).
CODEX_VERSION="$("$NODE" "$LAUNCHER" --codex-version | tail -1)"
say "Chuẩn bị Codex $CODEX_VERSION (lần đầu có thể mất vài phút)…"
"$NODE" "$NPM" exec --yes "--package=@openai/codex@$CODEX_VERSION" -- node "$INSTALL/probe.mjs" status >> "$LOG" 2>&1 \
  || fail 'Không chuẩn bị được Codex. Xem nhật ký để biết chi tiết.'

# 4. "TTPQ Connector" app in ~/Applications.
say 'Tạo ứng dụng TTPQ Connector…'
mkdir -p "$HOME/Applications"
SCRIPT="$(mktemp -t ttpq-connector).applescript"
cat > "$SCRIPT" <<APPLESCRIPT
on run
  set launchCommand to "export PATH=" & quoted form of "$RUNTIME/bin" & ":\$PATH; " & quoted form of "$NODE" & " " & quoted form of "$LAUNCHER"
  try
    set answer to do shell script launchCommand & " --open 2>&1"
    if answer does not contain "CONNECTOR_RUNNING" then return -- just started: stay out of sight
    activate
    display dialog "Connector đang chạy ở nền." & return & return & "Photoshop và InDesign tự kết nối." with title "TTPQ Connector" buttons {"Dừng", "OK"} default button "OK" giving up after 8
    if button returned of result is "Dừng" then do shell script launchCommand & " --stop 2>&1"
  on error messageText number errorNumber
    if errorNumber is not -128 then
      activate
      display alert "Không mở được TTPQ Connector" message messageText
    end if
  end try
end run
APPLESCRIPT
rm -rf "$APP"
osacompile -o "$APP" "$SCRIPT" >> "$LOG" 2>&1 || fail 'Không tạo được ứng dụng TTPQ Connector.'
rm -f "$SCRIPT"
# No Dock icon or menu bar: it only starts the Connector, which runs in the background.
/usr/bin/plutil -replace LSUIElement -bool true "$APP/Contents/Info.plist" >> "$LOG" 2>&1 || true
/usr/bin/codesign --force --sign - "$APP" >> "$LOG" 2>&1 || true
cat > "$INSTALL/install.json" <<JSON
{ "platform": "darwin", "installedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)", "macApp": "$APP" }
JSON
xattr -dr com.apple.quarantine "$INSTALL" "$APP" 2>/dev/null || true

# 5. Photoshop plugin.
say 'Cài plugin vào Photoshop…'
if [ -x "$UPIA" ] && "$UPIA" --install "$INSTALL/plugin.ccx" >> "$LOG" 2>&1; then
  say 'Đã cài plugin qua Adobe Creative Cloud.'
else
  say 'Trình cài của Adobe không chạy được; mở file .ccx để Creative Cloud cài. Bấm Install nếu được hỏi.'
  open "$INSTALL/plugin.ccx" || fail 'Không mở được file .ccx. Hãy nhấp đúp TTPQ AI Studio.ccx trong thư mục này.'
fi

# 6. Start at login.
printf '\nTự chạy Connector mỗi khi đăng nhập máy? [Y/n] '
read -r AUTOSTART || AUTOSTART=y
launchctl bootout "gui/$(id -u)/$AGENT_ID" >/dev/null 2>&1 || true
rm -f "$AGENT"
case "$AUTOSTART" in
  n|N|no|NO) say 'Không bật tự chạy. Mở ứng dụng TTPQ Connector khi cần, hoặc bấm Mở Connector trong panel.' ;;
  *)
    mkdir -p "$HOME/Library/LaunchAgents"
    cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$AGENT_ID</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$LAUNCHER</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$RUNTIME/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>AbandonProcessGroup</key><true/>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>/dev/null</string>
</dict>
</plist>
PLIST
    launchctl bootstrap "gui/$(id -u)" "$AGENT" >> "$LOG" 2>&1 || true
    say 'Đã bật tự chạy khi đăng nhập.'
    ;;
esac

# 7. Start now.
say 'Khởi động Connector…'
"$NODE" "$LAUNCHER" >> "$LOG" 2>&1 || fail 'Connector chưa khởi động được. Xem connector.log trong thư mục TTPQ AI Studio Connection.'

printf '\n✓ Đã cài TTPQ AI Studio %s.\n' "$VERSION"
printf '  1. Mở (hoặc khởi động lại) Photoshop → Plugins → TTPQ AI Studio.\n'
printf '  2. Bấm Cài đặt → Đăng nhập bằng trình duyệt.\n'
