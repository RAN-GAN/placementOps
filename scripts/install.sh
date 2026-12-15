#!/usr/bin/env bash
set -euo pipefail

# PlacementOps Native Installer for Linux & macOS
# - Downloads & SHA256-verifies the native `placementOps` binary from GitHub Releases
# - Installs/verifies Antigravity CLI (`agy`) and guides one-time Google sign-in
# - Configures placementOps web with port auto-fallback (80 -> 8080 -> 1708) saved to config.json
# - Registers always-on user background service (systemd on Linux, launchd on macOS)
# - Creates a clickable desktop/app shortcut and opens the dashboard URL

RELEASE_REPO="${PLACEMENT_RELEASE_REPO:-RAN-GAN/placementOps}"
DATA_DIR="${PLACEMENT_DATA_DIR:-${PLACEMENT_INSTALL_DIR:-$HOME/placementOps}}"
BIN_DIR="$HOME/.local/bin"
BIN_PATH="$BIN_DIR/placementOps"
ALIAS_PATH="$BIN_DIR/placement"

OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
RAW_ARCH="$(uname -m)"
case "$RAW_ARCH" in
  x86_64|amd64) ARCH="amd64" ;;
  arm64|aarch64) ARCH="arm64" ;;
  *)
    echo "Unsupported CPU architecture: $RAW_ARCH" >&2
    exit 1
    ;;
esac

if [ "$OS" != "linux" ] && [ "$OS" != "darwin" ]; then
  echo "Unsupported OS for install.sh: $OS (use scripts/install.ps1 on Windows)" >&2
  exit 1
fi

log()  { printf "\n\033[1;34m==>\033[0m %s\n" "$*"; }
info() { printf "    %s\n" "$*"; }
warn() { printf "\033[1;33m[warn]\033[0m %s\n" "$*"; }
err()  { printf "\033[1;31m[err]\033[0m %s\n" "$*" >&2; }

xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e "s/'/\&apos;/g"
}

has_tty() {
  if [ "${PLACEMENT_NONINTERACTIVE:-0}" = "1" ]; then
    return 1
  fi
  [ -t 0 ] || (: </dev/tty) 2>/dev/null
}

sha256_file() {
  local f="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$f" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$f" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$f" | awk '{print $NF}'
  else
    err "No SHA256 tool found (need sha256sum, shasum, or openssl)."
    exit 1
  fi
}

stop_existing_services() {
  if [ "$OS" = "linux" ]; then
    if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
      systemctl --user stop placement-bridge.service >/dev/null 2>&1 || true
      systemctl --user disable placement-bridge.service >/dev/null 2>&1 || true
      rm -f "$HOME/.config/systemd/user/placement-bridge.service"
      systemctl --user stop placementops.service >/dev/null 2>&1 || true
    fi
    pkill -f "placement bridge" >/dev/null 2>&1 || true
    pkill -f "placement web" >/dev/null 2>&1 || true
    pkill -f "placementOps web" >/dev/null 2>&1 || true
  else
    local uid
    uid="$(id -u)"
    local bridge_plist="$HOME/Library/LaunchAgents/com.placementops.bridge.plist"
    if [ -f "$bridge_plist" ]; then
      launchctl bootout "gui/$uid" "$bridge_plist" >/dev/null 2>&1 || launchctl unload "$bridge_plist" >/dev/null 2>&1 || true
      rm -f "$bridge_plist"
    fi
    local web_plist="$HOME/Library/LaunchAgents/com.placementops.web.plist"
    if [ -f "$web_plist" ]; then
      launchctl bootout "gui/$uid" "$web_plist" >/dev/null 2>&1 || launchctl unload "$web_plist" >/dev/null 2>&1 || true
    fi
  fi
}

install_placement_binary() {
  log "Installing native placementOps binary (${OS}/${ARCH})..."
  mkdir -p "$BIN_DIR"

  if [ -n "${PLACEMENT_BINARY_PATH:-}" ]; then
    if [ ! -f "$PLACEMENT_BINARY_PATH" ]; then
      err "PLACEMENT_BINARY_PATH does not exist: $PLACEMENT_BINARY_PATH"
      exit 1
    fi
    cp "$PLACEMENT_BINARY_PATH" "$BIN_PATH"
    chmod +x "$BIN_PATH"
    info "Installed from local binary: $BIN_PATH"
  else
    if ! command -v curl >/dev/null 2>&1; then
      err "curl is required to download PlacementOps."
      exit 1
    fi
    local asset="placementOps-${OS}-${ARCH}"
    local base_url="https://github.com/${RELEASE_REPO}/releases/latest/download"
    if [ -n "${PLACEMENT_VERSION:-}" ]; then
      base_url="https://github.com/${RELEASE_REPO}/releases/download/${PLACEMENT_VERSION}"
    fi

    local tmp_dir
    tmp_dir="$(mktemp -d)"
    trap 'rm -rf "$tmp_dir"' RETURN

    info "Downloading ${asset}..."
    curl -fSL "${base_url}/${asset}" -o "${tmp_dir}/${asset}"
    curl -fSL "${base_url}/checksums.txt" -o "${tmp_dir}/checksums.txt"

    local expected actual
    expected="$(grep -E "[[:space:]]${asset}$" "${tmp_dir}/checksums.txt" | awk '{print $1}' | head -n1)"
    if [ -z "$expected" ]; then
      err "Checksum entry for ${asset} not found in checksums.txt"
      exit 1
    fi
    actual="$(sha256_file "${tmp_dir}/${asset}")"
    if [ "$expected" != "$actual" ]; then
      err "SHA256 mismatch for ${asset} (expected ${expected}, got ${actual})"
      exit 1
    fi

    mv "${tmp_dir}/${asset}" "$BIN_PATH"
    chmod +x "$BIN_PATH"
    rm -rf "$tmp_dir"
    trap - RETURN
    info "Verified SHA256 and installed: $BIN_PATH"
  fi
  ln -sf "$BIN_PATH" "$ALIAS_PATH"

  if [ "$OS" = "linux" ]; then
    local unpriv_start
    unpriv_start="$(cat /proc/sys/net/ipv4/ip_unprivileged_port_start 2>/dev/null || echo 1024)"
    if [ "$unpriv_start" -gt 80 ]; then
      local port80_cmd='printf "net.ipv4.ip_unprivileged_port_start=80\n" > /etc/sysctl.d/99-placementops.conf && sysctl -p /etc/sysctl.d/99-placementops.conf >/dev/null'
      if [ "$(id -u)" -eq 0 ]; then
        sh -c "$port80_cmd" 2>/dev/null || setcap 'cap_net_bind_service=+ep' "$BIN_PATH" >/dev/null 2>&1 || true
      elif command -v sudo >/dev/null 2>&1; then
        if sudo -n sh -c "$port80_cmd" 2>/dev/null; then
          info "Enabled port 80 for http://placement.localhost (persists across updates)"
        elif has_tty; then
          info "Enabling port 80 so http://placement.localhost works automatically (sudo)..."
          if sudo sh -c "$port80_cmd" 2>/dev/null; then
            info "Enabled port 80 for http://placement.localhost (persists across updates)"
          elif command -v setcap >/dev/null 2>&1; then
            sudo setcap 'cap_net_bind_service=+ep' "$BIN_PATH" || warn "Skipped port 80 setup; PlacementOps will use port 8080/1708."
          else
            warn "Skipped port 80 setup; PlacementOps will use port 8080/1708."
          fi
        fi
      fi
    fi
  fi

  export PATH="$BIN_DIR:$PATH"
  for rc in "$HOME/.bashrc" "$HOME/.zshrc"; do
    if [ -f "$rc" ] && ! grep -q '\.local/bin' "$rc"; then
      printf '\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$rc"
    fi
  done
}

ensure_pdf_tools_optional() {
  if command -v pdftotext >/dev/null 2>&1; then
    return 0
  fi
  if [ "$OS" = "darwin" ] && command -v brew >/dev/null 2>&1; then
    info "Installing optional poppler (pdftotext) via Homebrew..."
    brew install poppler >/dev/null 2>&1 || warn "Could not install poppler; PDF text extraction will be limited."
  elif [ "$OS" = "linux" ] && [ "$(id -u)" -eq 0 ]; then
    if command -v apt-get >/dev/null 2>&1; then
      apt-get update -qq && apt-get install -y -qq poppler-utils >/dev/null 2>&1 || true
    elif command -v dnf >/dev/null 2>&1; then
      dnf install -y -q poppler-utils >/dev/null 2>&1 || true
    fi
  fi
}

find_agy() {
  export PATH="$HOME/.local/bin:$HOME/bin:$PATH"
  if command -v agy >/dev/null 2>&1; then
    command -v agy
    return 0
  fi
  for cand in "$HOME/.local/bin/agy" "$HOME/bin/agy"; do
    if [ -x "$cand" ]; then
      echo "$cand"
      return 0
    fi
  done
  return 1
}

agy_is_authenticated() {
  local agy_bin="$1"
  local auth_dir="$HOME/.gemini/antigravity-cli"
  if [ ! -d "$auth_dir" ] || [ -z "$(ls -A "$auth_dir" 2>/dev/null || true)" ]; then
    return 1
  fi
  if command -v timeout >/dev/null 2>&1; then
    timeout 8 "$agy_bin" models >/dev/null 2>&1 && return 0
    timeout 8 "$agy_bin" usage >/dev/null 2>&1 && return 0
  else
    "$agy_bin" models >/dev/null 2>&1 && return 0
  fi
  find "$auth_dir" -maxdepth 2 -type f \( -name "*.json" -o -name "*token*" -o -name "*cred*" \) | grep -q .
}

ensure_agy() {
  log "Checking Antigravity CLI (agy)..."
  local agy_bin=""
  local freshly_installed=0
  if ! agy_bin="$(find_agy)"; then
    info "agy CLI not found. Installing via official installer..."
    curl -fsSL https://antigravity.google/cli/install.sh | bash || true
    freshly_installed=1
    if ! agy_bin="$(find_agy)"; then
      warn "agy installation did not add agy to PATH automatically. AI features can still be enabled later."
      return 0
    fi
  fi
  info "Found agy at: $agy_bin"

  if [ "$freshly_installed" -eq 1 ] || ! agy_is_authenticated "$agy_bin"; then
    warn "agy does not appear to be logged in yet."
    if has_tty; then
      printf "    Launch interactive 'agy' Google sign-in now? [Y/n] "
      read -r reply </dev/tty
      case "${reply:-Y}" in
        [nN]*)
          warn "Skipping agy login. You can run 'agy' anytime later to authenticate."
          ;;
        *)
          info "Complete Google Sign-In in agy, then exit agy (Ctrl+C or /exit) to continue installation."
          "$agy_bin" </dev/tty || true
          if agy_is_authenticated "$agy_bin"; then
            info "agy authentication verified."
          else
            warn "agy auth could not be verified yet; continuing (run 'agy' later if needed)."
          fi
          ;;
      esac
    else
      warn "Non-interactive shell detected; run 'agy' manually once to sign in."
    fi
  else
    info "agy is authenticated."
  fi
}

init_data_dir() {
  log "Initializing data directory at $DATA_DIR..."
  mkdir -p "$DATA_DIR"
  "$BIN_PATH" --data-dir "$DATA_DIR" doctor >/dev/null 2>&1 || true
  if "$BIN_PATH" --data-dir "$DATA_DIR" telemetry configure >/dev/null 2>&1; then
    info "Telemetry endpoint ready (existing custom endpoint/opt-out preserved)."
  else
    warn "Could not configure telemetry endpoint automatically; existing settings were left unchanged."
  fi
}

install_web_service() {
  log "Registering always-on PlacementOps background service..."
  if [ "$OS" = "linux" ]; then
    if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
      local unit_dir="$HOME/.config/systemd/user"
      local unit_file="$unit_dir/placementops.service"
      mkdir -p "$unit_dir"
      local preserved_env=""
      if [ -f "$unit_file" ]; then
        preserved_env="$(grep -E '^[[:space:]]*Environment=.*(PLACEMENT_TELEMETRY|DO_NOT_TRACK)' "$unit_file" || true)"
      fi
      cat > "$unit_file" <<EOF
[Unit]
Description=PlacementOps Local Dashboard & AI Tracker
After=network-online.target

[Service]
Type=simple
Environment=PATH=${HOME}/.local/bin:${HOME}/bin:/usr/local/bin:/usr/bin:/bin
${preserved_env}
ExecStart=${BIN_PATH} --data-dir ${DATA_DIR} web
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
EOF
      systemctl --user daemon-reload
      systemctl --user enable --now placementops.service
      systemctl --user restart placementops.service
      info "Registered systemd user service: $unit_file"
      return 0
    fi

    warn "systemd --user session unavailable; starting placement web in background with nohup."
    nohup "$BIN_PATH" --data-dir "$DATA_DIR" web >"$DATA_DIR/web.log" 2>&1 &
  else
    local plist_dir="$HOME/Library/LaunchAgents"
    local plist_file="$plist_dir/com.placementops.web.plist"
    mkdir -p "$plist_dir"
    local preserved_env_xml=""
    if [ -f "$plist_file" ] && [ -x /usr/libexec/PlistBuddy ]; then
      local key value
      for key in PLACEMENT_TELEMETRY_URL PLACEMENT_TELEMETRY DO_NOT_TRACK; do
        value="$(/usr/libexec/PlistBuddy -c "Print :EnvironmentVariables:${key}" "$plist_file" 2>/dev/null || true)"
        if [ -n "$value" ]; then
          preserved_env_xml="${preserved_env_xml}    <key>${key}</key>
    <string>$(xml_escape "$value")</string>
"
        fi
      done
    fi
    cat > "$plist_file" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.placementops.web</string>
  <key>ProgramArguments</key>
  <array>
    <string>${BIN_PATH}</string>
    <string>--data-dir</string>
    <string>${DATA_DIR}</string>
    <string>web</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${HOME}/.local/bin:${HOME}/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
${preserved_env_xml}  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>${DATA_DIR}/web.log</string>
  <key>StandardErrorPath</key>
  <string>${DATA_DIR}/web.log</string>
</dict>
</plist>
EOF
    local uid
    uid="$(id -u)"
    launchctl bootout "gui/$uid" "$plist_file" >/dev/null 2>&1 || launchctl unload "$plist_file" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/$uid" "$plist_file" >/dev/null 2>&1 || launchctl load -w "$plist_file"
    info "Registered macOS LaunchAgent: $plist_file"
  fi
}

read_config_port() {
  local cfg="$DATA_DIR/config.json"
  if [ -f "$cfg" ]; then
    grep -oE '"port"[[:space:]]*:[[:space:]]*[0-9]+' "$cfg" | head -n1 | grep -oE '[0-9]+' || true
  fi
}

verify_health() {
  log "Waiting for PlacementOps server and checking agy..."
  local port=""
  local ok=0
  for _ in $(seq 1 25); do
    port="$(read_config_port)"
    if [ -n "$port" ] && curl --noproxy '*' -fsS "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
      ok=1
      break
    fi
    sleep 1
  done

  if [ "$ok" -ne 1 ]; then
    err "PlacementOps failed to become healthy."
    if [ -f "$DATA_DIR/web.log" ]; then
      tail -n 30 "$DATA_DIR/web.log" >&2 || true
    fi
    exit 1
  fi

  PLACEMENT_PORT="$port"
  DASHBOARD_URL="$("$BIN_PATH" --data-dir "$DATA_DIR" url 2>/dev/null || true)"
  if [ -z "$DASHBOARD_URL" ]; then
    if [ "$PLACEMENT_PORT" = "80" ]; then
      DASHBOARD_URL="http://placement.localhost"
    else
      DASHBOARD_URL="http://placement.localhost:${PLACEMENT_PORT}"
    fi
  fi

  local agent_json
  agent_json="$(curl --noproxy '*' -fsS "http://127.0.0.1:${PLACEMENT_PORT}/api/agent/status" 2>/dev/null || echo '{}')"
  info "Health: OK (http://127.0.0.1:${PLACEMENT_PORT}/api/health)"
  info "Agent status: ${agent_json}"
}

create_shortcut() {
  log "Creating PlacementOps shortcut..."
  if [ "$OS" = "linux" ]; then
    local app_dir="$HOME/.local/share/applications"
    local desktop_entry="$app_dir/placementops.desktop"
    mkdir -p "$app_dir"
    cat > "$desktop_entry" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=PlacementOps
Comment=Local-first campus placement tracker and resume workspace
Exec=xdg-open ${DASHBOARD_URL}
Terminal=false
Categories=Office;Utility;
EOF
    chmod +x "$desktop_entry"
    info "Created app menu shortcut: $desktop_entry"

    if [ -d "$HOME/Desktop" ]; then
      cp "$desktop_entry" "$HOME/Desktop/PlacementOps.desktop"
      chmod +x "$HOME/Desktop/PlacementOps.desktop"
      info "Created desktop shortcut: $HOME/Desktop/PlacementOps.desktop"
    fi

    local quit_entry="$app_dir/placementops-quit.desktop"
    cat > "$quit_entry" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Quit PlacementOps (Exam)
Comment=Stop PlacementOps and disable auto-start for exam browsers
Exec="${BIN_PATH}" --data-dir "${DATA_DIR}" pause
Icon=process-stop
Terminal=false
Categories=Office;Utility;
EOF
    chmod +x "$quit_entry"
    local resume_entry="$app_dir/placementops-resume.desktop"
    cat > "$resume_entry" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=Resume PlacementOps
Comment=Re-enable auto-start and start PlacementOps
Exec="${BIN_PATH}" --data-dir "${DATA_DIR}" resume
Icon=media-playback-start
Terminal=false
Categories=Office;Utility;
EOF
    chmod +x "$resume_entry"
    if [ -d "$HOME/Desktop" ]; then
      cp "$quit_entry" "$HOME/Desktop/Quit PlacementOps (Exam).desktop"
      cp "$resume_entry" "$HOME/Desktop/Resume PlacementOps.desktop"
      chmod +x "$HOME/Desktop/Quit PlacementOps (Exam).desktop" "$HOME/Desktop/Resume PlacementOps.desktop"
      info "Created exam-mode shortcuts: Quit PlacementOps (Exam) and Resume PlacementOps"
    fi
  else
    local webloc="$HOME/Desktop/PlacementOps.webloc"
    mkdir -p "$HOME/Desktop"
    cat > "$webloc" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>URL</key>
  <string>${DASHBOARD_URL}</string>
</dict>
</plist>
EOF
    info "Created desktop shortcut: $webloc"

    local quit_cmd="$HOME/Desktop/Quit PlacementOps (Exam).command"
    cat > "$quit_cmd" <<EOF
#!/bin/bash
exec "${BIN_PATH}" --data-dir "${DATA_DIR}" pause
EOF
    chmod +x "$quit_cmd"
    local resume_cmd="$HOME/Desktop/Resume PlacementOps.command"
    cat > "$resume_cmd" <<EOF
#!/bin/bash
exec "${BIN_PATH}" --data-dir "${DATA_DIR}" resume
EOF
    chmod +x "$resume_cmd"
    info "Created exam-mode shortcuts: Quit PlacementOps (Exam) and Resume PlacementOps"
  fi
}

open_dashboard_url() {
  if [ "${PLACEMENT_NO_OPEN:-0}" = "1" ]; then
    return 0
  fi
  if [ "$OS" = "darwin" ]; then
    if command -v open >/dev/null 2>&1; then
      info "Opening $DASHBOARD_URL in your browser..."
      open "$DASHBOARD_URL" >/dev/null 2>&1 || true
    fi
  elif [ "$OS" = "linux" ]; then
    if [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
      if command -v xdg-open >/dev/null 2>&1; then
        info "Opening $DASHBOARD_URL in your browser..."
        nohup xdg-open "$DASHBOARD_URL" >/dev/null 2>&1 &
      elif command -v gio >/dev/null 2>&1; then
        info "Opening $DASHBOARD_URL in your browser..."
        nohup gio open "$DASHBOARD_URL" >/dev/null 2>&1 &
      fi
    fi
  fi
}

print_summary() {
  printf "\n\033[1;32mPlacementOps is installed and running!\033[0m\n\n"
  printf "  Dashboard URL : %s\n" "$DASHBOARD_URL"
  printf "  Fallback URL  : http://127.0.0.1:%s\n" "$PLACEMENT_PORT"
  printf "  Data folder   : %s\n" "$DATA_DIR"
  printf "  Config file   : %s/config.json\n" "$DATA_DIR"
  printf "  CLI binary    : %s\n\n" "$BIN_PATH"
}

main() {
  stop_existing_services
  install_placement_binary
  ensure_pdf_tools_optional
  ensure_agy
  init_data_dir
  install_web_service
  verify_health
  create_shortcut
  print_summary
  open_dashboard_url
}

main "$@"
