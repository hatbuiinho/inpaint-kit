#!/bin/bash
# Removes the TTPQ AI Studio plugin, Connector, private Node runtime and login item.
# Keeps the ChatGPT sign-in (~/.codex) and, unless asked, the connection folder.
set -uo pipefail

INSTALL="$HOME/Library/Application Support/TTPQ AI Studio"
APP="$HOME/Applications/TTPQ Connector.app"
AGENT_ID="vn.ttpq.connector"
AGENT="$HOME/Library/LaunchAgents/$AGENT_ID.plist"
CONNECTION="$HOME/TTPQ AI Studio Connection"
UPIA="/Library/Application Support/Adobe/Adobe Desktop Common/RemoteComponents/UPI/UnifiedPluginInstallerAgent/UnifiedPluginInstallerAgent.app/Contents/MacOS/UnifiedPluginInstallerAgent"

printf '=== Gỡ TTPQ AI Studio ===\n'
printf 'Gỡ plugin, Connector và Node riêng của TTPQ AI Studio? [y/N] '
read -r ANSWER
case "$ANSWER" in y|Y|yes|YES) ;; *) printf 'Đã hủy.\n'; exit 0 ;; esac

if [ -x "$INSTALL/runtime/bin/node" ] && [ -f "$INSTALL/connector-launch.mjs" ]; then
  "$INSTALL/runtime/bin/node" "$INSTALL/connector-launch.mjs" --stop >/dev/null 2>&1 || true
fi
launchctl bootout "gui/$(id -u)/$AGENT_ID" >/dev/null 2>&1 || true
rm -f "$AGENT"
if [ -x "$UPIA" ]; then
  "$UPIA" --remove "TTPQ AI Studio" >/dev/null 2>&1 && printf '▸ Đã gỡ plugin khỏi Photoshop.\n' \
    || printf '▸ Không gỡ được plugin tự động. Gỡ trong Creative Cloud → Plugins → Manage plugins.\n'
fi
rm -rf "$APP" "$INSTALL"
printf '▸ Đã xóa Connector và Node riêng.\n'

printf 'Xóa luôn thư mục kết nối (%s)? [y/N] ' "$CONNECTION"
read -r ANSWER
case "$ANSWER" in y|Y|yes|YES) rm -rf "$CONNECTION"; printf '▸ Đã xóa thư mục kết nối.\n' ;; esac
printf '\n✓ Đã gỡ xong. Phiên đăng nhập ChatGPT của Codex (~/.codex) được giữ lại.\n'
printf 'Nhấn Enter để đóng.'
read -r _ || true
