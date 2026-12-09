#!/usr/bin/env bash
set -euo pipefail

# PlacementOps All-in-One Installer for Linux & macOS
# - Clones PlacementOps into ~/placementOps if run standalone (curl | bash)
# - Installs/starts Docker & Docker Compose if needed
# - Installs/verifies Antigravity CLI (`agy`) and guides one-time login
# - Provisions native host `placement` binary from Docker (zero Go/Node on host)
# - Picks first free port (80 -> 8080 -> 1708) and launches always-on container
# - Registers always-on host `placement bridge` user service (systemd / launchd)

REPO_URL="${PLACEMENT_REPO_URL:-https://github.com/RAN-GAN/placementOps.git}"
DEFAULT_INSTALL_DIR="${PLACEMENT_INSTALL_DIR:-$HOME/placementOps}"
REPO_DIR=""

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

has_tty() {
  [ -t 0 ] || (: </dev/tty) 2>/dev/null
}

ensure_git() {
  if command -v git >/dev/null 2>&1; then
    return 0
  fi
  log "Installing git..."
  if [ "$OS" = "linux" ]; then
    if command -v apt-get >/dev/null 2>&1; then
      sudo apt-get update && sudo apt-get install -y git
    elif command -v dnf >/dev/null 2>&1; then
      sudo dnf install -y git
    elif command -v pacman >/dev/null 2>&1; then
      sudo pacman -Sy --noconfirm git
    else
      err "git is required to clone the repository. Please install git and re-run."
      exit 1
    fi
  else
    if command -v brew >/dev/null 2>&1; then
      brew install git
    else
      err "git is required. Run 'xcode-select --install' (or install Homebrew/git) and re-run."
      exit 1
    fi
  fi
}

resolve_repo() {
  local self_path="${BASH_SOURCE[0]:-}"
  if [ -n "$self_path" ] && [ -f "$self_path" ]; then
    local script_dir candidate
    script_dir="$(cd "$(dirname "$self_path")" && pwd)"
    candidate="$(cd "$script_dir/.." && pwd)"
    if [ -f "$candidate/docker-compose.yml" ] && [ -f "$candidate/Dockerfile" ]; then
      REPO_DIR="$candidate"
      cd "$REPO_DIR"
      return 0
    fi
  fi

  if [ -f "$PWD/docker-compose.yml" ] && [ -f "$PWD/Dockerfile" ]; then
    REPO_DIR="$PWD"
    cd "$REPO_DIR"
    return 0
  fi

  ensure_git
  REPO_DIR="$DEFAULT_INSTALL_DIR"
  if [ -d "$REPO_DIR/.git" ]; then
    log "Updating existing checkout in $REPO_DIR..."
    if [ -z "$(git -C "$REPO_DIR" status --porcelain 2>/dev/null || true)" ]; then
      git -C "$REPO_DIR" pull --ff-only || warn "Could not fast-forward $REPO_DIR; using existing files."
    else
      info "Local changes present in $REPO_DIR; skipping git pull."
    fi
  elif [ -e "$REPO_DIR" ] && [ -n "$(ls -A "$REPO_DIR" 2>/dev/null || true)" ]; then
    err "Target directory $REPO_DIR already exists and is not a git repo. Set PLACEMENT_INSTALL_DIR to another path."
    exit 1
  else
    log "Cloning PlacementOps into $REPO_DIR..."
    git clone "$REPO_URL" "$REPO_DIR"
  fi
  cd "$REPO_DIR"
}

USE_SUDO_DOCKER=0
docker_cmd() {
  if [ "$USE_SUDO_DOCKER" -eq 1 ]; then
    sudo docker "$@"
  else
    docker "$@"
  fi
}

dc_cmd() {
  if [ "$USE_SUDO_DOCKER" -eq 1 ]; then
    sudo docker compose "$@"
  else
    docker compose "$@"
  fi
}

enable_macos_docker_silent_autostart() {
  local group_dir="$HOME/Library/Group Containers/group.com.docker"
  local store_file="$group_dir/settings-store.json"
  local legacy_file="$group_dir/settings.json"

  if ! command -v python3 >/dev/null 2>&1; then
    return 0
  fi

  mkdir -p "$group_dir"
  python3 - "$store_file" "$legacy_file" <<'PY' >/dev/null 2>&1 || true
import json, os, sys

def patch(path, create_if_missing):
    if not os.path.exists(path) and not create_if_missing:
        return
    data = {}
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as f:
            raw = f.read().strip()
            if raw:
                data = json.loads(raw)
    if not isinstance(data, dict):
        data = {}
    data["autoStart"] = True
    data["openUIOnStartupDisabled"] = True
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
        f.write("\n")

patch(sys.argv[1], True)
patch(sys.argv[2], False)
PY
  info "Configured Docker Desktop for silent menu-bar startup and auto-start on login."
}

ensure_docker() {
  log "Checking Docker & Docker Compose..."
  if ! command -v docker >/dev/null 2>&1; then
    if [ "$OS" = "linux" ]; then
      info "Docker not found. Installing Docker Engine & Compose plugin..."
      if command -v curl >/dev/null 2>&1; then
        curl -fsSL https://get.docker.com | sudo sh
      elif command -v apt-get >/dev/null 2>&1; then
        sudo apt-get update && sudo apt-get install -y docker.io docker-compose-plugin
      elif command -v dnf >/dev/null 2>&1; then
        sudo dnf install -y docker docker-compose-plugin
      elif command -v pacman >/dev/null 2>&1; then
        sudo pacman -Sy --noconfirm docker docker-compose
      else
        err "Could not auto-install Docker. Please install Docker Engine + Compose and re-run."
        exit 1
      fi
    else
      info "Docker not found. Installing Docker Desktop via Homebrew..."
      if ! command -v brew >/dev/null 2>&1; then
        err "Homebrew is required to auto-install Docker Desktop on macOS. Install Homebrew or Docker Desktop first."
        exit 1
      fi
      brew install --cask docker
    fi
  fi

  if [ "$OS" = "linux" ]; then
    if command -v systemctl >/dev/null 2>&1; then
      sudo systemctl enable --now docker >/dev/null 2>&1 || true
    elif command -v service >/dev/null 2>&1; then
      sudo service docker start >/dev/null 2>&1 || true
    fi
    if [ "$(id -u)" -ne 0 ] && id -nG "$USER" 2>/dev/null | grep -qwv docker; then
      sudo usermod -aG docker "$USER" >/dev/null 2>&1 || true
    fi
    if docker info >/dev/null 2>&1; then
      USE_SUDO_DOCKER=0
    elif sudo docker info >/dev/null 2>&1; then
      USE_SUDO_DOCKER=1
      info "Using sudo for Docker during this shell session (new shells will use the docker group)."
    else
      err "Docker daemon is not running. Start Docker and re-run this script."
      exit 1
    fi
  else
    if ! docker info >/dev/null 2>&1; then
      enable_macos_docker_silent_autostart
      info "Launching Docker Desktop quietly in menu bar..."
      open -g -j -a Docker >/dev/null 2>&1 || open -g -a Docker >/dev/null 2>&1 || open -a Docker || true
      local waited=0
      while ! docker info >/dev/null 2>&1; do
        if [ "$waited" -ge 90 ]; then
          err "Timed out waiting for Docker Desktop to start. Open Docker Desktop and re-run."
          exit 1
        fi
        sleep 3
        waited=$((waited + 3))
      done
    else
      local store_file="$HOME/Library/Group Containers/group.com.docker/settings-store.json"
      if [ -f "$store_file" ] && command -v python3 >/dev/null 2>&1; then
        if ! python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); sys.exit(0 if d.get("autoStart") is True else 1)' "$store_file" 2>/dev/null; then
          info "Tip: Enable 'Start Docker Desktop when you sign in' (and uncheck 'Open Docker Dashboard when Docker Desktop starts') in Docker Desktop Settings -> General so PlacementOps runs silently after reboot."
        fi
      fi
    fi
  fi

  if ! dc_cmd version >/dev/null 2>&1; then
    err "'docker compose' plugin is missing. Please install Docker Compose v2 and re-run."
    exit 1
  fi
  info "Docker is ready."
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
  # Fall back to checking auth files if offline or timeout unavailable
  find "$auth_dir" -maxdepth 2 -type f \( -name "*.json" -o -name "*token*" -o -name "*cred*" \) | grep -q .
}

ensure_agy() {
  log "Checking Antigravity CLI (agy)..."
  local agy_bin=""
  local freshly_installed=0
  if ! agy_bin="$(find_agy)"; then
    info "agy CLI not found. Installing via official installer..."
    curl -fsSL https://antigravity.google/cli/install.sh | bash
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

install_host_placement_binary() {
  log "Provisioning native host 'placement' binary (${OS}/${ARCH}) from Docker..."
  local dest_dir="$HOME/.local/bin"
  local dest_bin="$dest_dir/placement"
  mkdir -p "$dest_dir"

  local build_version="dev"
  if command -v git >/dev/null 2>&1 && [ -d .git ]; then
    build_version="$(git describe --tags --exact-match 2>/dev/null || echo dev)"
  fi

  docker_cmd build --target host-binaries \
    --build-arg "HOST_OS=${OS}" \
    --build-arg "HOST_ARCH=${ARCH}" \
    --build-arg "VERSION=${build_version}" \
    -t placement-host-bin .

  local cid
  cid="$(docker_cmd create placement-host-bin)"
  trap 'docker_cmd rm -f "$cid" >/dev/null 2>&1 || true' RETURN
  docker_cmd cp "${cid}:/host-bin/placement-${OS}-${ARCH}" "$dest_bin"
  chmod +x "$dest_bin"
  docker_cmd rm -f "$cid" >/dev/null 2>&1 || true
  trap - RETURN

  export PATH="$dest_dir:$PATH"
  for rc in "$HOME/.bashrc" "$HOME/.zshrc"; do
    if [ -f "$rc" ] && ! grep -q '\.local/bin' "$rc"; then
      printf '\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$rc"
    fi
  done
  info "Installed host binary: $dest_bin"
}

port_in_use() {
  local port="$1"
  # If our own container already holds this port, consider it reusable.
  if docker_cmd ps --format '{{.Names}} {{.Ports}}' 2>/dev/null | grep -q "placement-tracker.*:${port}->8080"; then
    return 1
  fi
  if command -v ss >/dev/null 2>&1; then
    ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]${port}$" && return 0
  elif command -v lsof >/dev/null 2>&1; then
    lsof -iTCP:"$port" -sTCP:LISTEN -n -P >/dev/null 2>&1 && return 0
  elif command -v nc >/dev/null 2>&1; then
    nc -z 127.0.0.1 "$port" >/dev/null 2>&1 && return 0
  fi
  return 1
}

read_env_var() {
  local key="$1"
  if [ -f .env ]; then
    grep -E "^${key}=" .env | head -n1 | cut -d= -f2- | tr -d '\r' || true
  fi
}

generate_token() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  elif [ -r /dev/urandom ]; then
    od -An -tx1 -N32 /dev/urandom | tr -d ' \n'
  else
    date +%s%N | sha256sum | awk '{print $1}'
  fi
}

write_env_file() {
  local port="$1"
  local token="$2"
  local tz_val
  tz_val="$(read_env_var TZ)"
  if [ -z "$tz_val" ]; then
    tz_val="${TZ:-UTC}"
  fi
  cat > .env <<EOF
PLACEMENT_DOMAIN=placement.localhost
PLACEMENT_PORT=${port}
PLACEMENT_DATA_DIR=./placement-data
AGY_BRIDGE_URL=http://host.docker.internal:8091
AGY_BRIDGE_PORT=8091
AGY_BRIDGE_TOKEN=${token}
PUID=$(id -u)
PGID=$(id -g)
TZ=${tz_val}
EOF
}

start_container_with_fallback() {
  log "Selecting port (80 -> 8080 -> 1708) and starting PlacementOps container..."
  mkdir -p "$REPO_DIR/placement-data"

  local token
  token="$(read_env_var AGY_BRIDGE_TOKEN)"
  if [ -z "$token" ]; then
    token="$(generate_token)"
  fi
  BRIDGE_TOKEN="$token"

  local selected_port=""
  for candidate in 80 8080 1708; do
    if port_in_use "$candidate"; then
      info "Port $candidate is already in use; trying next..."
      continue
    fi
    write_env_file "$candidate" "$token"
    info "Trying port $candidate..."
    if dc_cmd up -d --build; then
      selected_port="$candidate"
      break
    else
      warn "Failed to bind port $candidate; trying fallback..."
      dc_cmd down >/dev/null 2>&1 || true
    fi
  done

  if [ -z "$selected_port" ]; then
    err "Could not bind any of ports 80, 8080, or 1708."
    exit 1
  fi

  PLACEMENT_PORT="$selected_port"
  info "Container running on port $PLACEMENT_PORT"
}

configure_hosts_best_effort() {
  log "Checking placement.localhost resolution..."
  if grep -qE '^[[:space:]]*127\.0\.0\.1[[:space:]].*\bplacement\.localhost\b' /etc/hosts 2>/dev/null; then
    info "placement.localhost already present in /etc/hosts."
    return 0
  fi

  local resolved=0
  if command -v getent >/dev/null 2>&1 && getent hosts placement.localhost >/dev/null 2>&1; then
    resolved=1
  fi
  if [ "$resolved" -eq 1 ]; then
    info "placement.localhost already resolves locally."
    return 0
  fi

  if has_tty; then
    printf "    Add '127.0.0.1 placement.localhost' to /etc/hosts (optional; modern browsers resolve *.localhost natively)? [y/N] "
    read -r reply </dev/tty
    case "${reply:-N}" in
      [yY]*)
        if printf "\n127.0.0.1 placement.localhost\n" | sudo tee -a /etc/hosts >/dev/null; then
          info "Added placement.localhost to /etc/hosts."
        else
          warn "Could not update /etc/hosts; modern browsers still resolve *.localhost natively."
        fi
        ;;
      *)
        info "Skipped /etc/hosts edit (Chrome/Edge/Firefox/Safari resolve *.localhost natively)."
        ;;
    esac
  else
    info "Skipping /etc/hosts edit in non-interactive mode (*.localhost resolves natively in modern browsers)."
  fi
}

install_bridge_service() {
  log "Installing always-on host 'placement bridge' service..."
  local bin_path="$HOME/.local/bin/placement"
  local data_dir="$REPO_DIR/placement-data"
  local api_url="http://127.0.0.1:${PLACEMENT_PORT}"

  if [ "$OS" = "linux" ]; then
    if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1; then
      local unit_dir="$HOME/.config/systemd/user"
      local unit_file="$unit_dir/placement-bridge.service"
      mkdir -p "$unit_dir"
      cat > "$unit_file" <<EOF
[Unit]
Description=PlacementOps Host agy Bridge
After=network-online.target

[Service]
Type=simple
Environment=PATH=${HOME}/.local/bin:${HOME}/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=${bin_path} bridge --host 0.0.0.0 --port 8091 --data-dir ${data_dir} --api-url ${api_url} --token ${BRIDGE_TOKEN}
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF
      systemctl --user daemon-reload
      systemctl --user enable --now placement-bridge.service
      systemctl --user restart placement-bridge.service
      info "Registered systemd user service: $unit_file"
      return 0
    fi

    warn "systemd --user session unavailable; starting placement bridge in background with nohup."
    pkill -f "placement bridge" >/dev/null 2>&1 || true
    nohup "$bin_path" bridge --host 0.0.0.0 --port 8091 --data-dir "$data_dir" --api-url "$api_url" --token "$BRIDGE_TOKEN" \
      >"$data_dir/bridge.log" 2>&1 &
  else
    local plist_dir="$HOME/Library/LaunchAgents"
    local plist_file="$plist_dir/com.placementops.bridge.plist"
    mkdir -p "$plist_dir"
    cat > "$plist_file" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.placementops.bridge</string>
  <key>ProgramArguments</key>
  <array>
    <string>${bin_path}</string>
    <string>bridge</string>
    <string>--host</string>
    <string>0.0.0.0</string>
    <string>--port</string>
    <string>8091</string>
    <string>--data-dir</string>
    <string>${data_dir}</string>
    <string>--api-url</string>
    <string>${api_url}</string>
    <string>--token</string>
    <string>${BRIDGE_TOKEN}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${HOME}/.local/bin:${HOME}/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${data_dir}/bridge.log</string>
  <key>StandardErrorPath</key>
  <string>${data_dir}/bridge.log</string>
</dict>
</plist>
EOF
    launchctl bootout "gui/$(id -u)" "$plist_file" >/dev/null 2>&1 || launchctl unload "$plist_file" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/$(id -u)" "$plist_file" >/dev/null 2>&1 || launchctl load -w "$plist_file"
    info "Registered macOS LaunchAgent: $plist_file"
  fi
}

verify_health() {
  log "Verifying container health and host agy bridge..."
  local base="http://127.0.0.1:${PLACEMENT_PORT}"
  local ok=0
  for _ in $(seq 1 20); do
    if curl -fsS "${base}/api/health" >/dev/null 2>&1; then
      ok=1
      break
    fi
    sleep 2
  done
  if [ "$ok" -ne 1 ]; then
    err "Container health check failed at ${base}/api/health"
    dc_cmd logs --tail=30
    exit 1
  fi

  local agent_json
  agent_json="$(curl -fsS "${base}/api/agent/status" 2>/dev/null || echo '{}')"
  info "Health: OK (${base}/api/health)"
  info "Agent bridge status: ${agent_json}"
}

dashboard_url() {
  if [ "$PLACEMENT_PORT" = "80" ]; then
    printf "http://placement.localhost"
  else
    printf "http://placement.localhost:%s" "$PLACEMENT_PORT"
  fi
}

open_dashboard_url() {
  if [ "${PLACEMENT_NO_OPEN:-0}" = "1" ]; then
    return 0
  fi
  local url
  url="$(dashboard_url)"
  if [ "$OS" = "darwin" ]; then
    if command -v open >/dev/null 2>&1; then
      info "Opening $url in your browser..."
      open "$url" >/dev/null 2>&1 || true
    fi
  elif [ "$OS" = "linux" ]; then
    if [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
      if command -v xdg-open >/dev/null 2>&1; then
        info "Opening $url in your browser..."
        nohup xdg-open "$url" >/dev/null 2>&1 &
      elif command -v gio >/dev/null 2>&1; then
        info "Opening $url in your browser..."
        nohup gio open "$url" >/dev/null 2>&1 &
      fi
    fi
  fi
}

print_summary() {
  local url
  url="$(dashboard_url)"

  printf "\n\033[1;32mPlacementOps is installed and running!\033[0m\n\n"
  printf "  Dashboard URL : %s\n" "$url"
  printf "  Fallback URL  : http://127.0.0.1:%s\n" "$PLACEMENT_PORT"
  printf "  Data folder   : %s/placement-data\n" "$REPO_DIR"
  printf "  Host CLI      : %s/.local/bin/placement\n\n" "$HOME"
  printf "  To migrate existing data from a local checkout:\n"
  printf "    ./placement export --out backup.zip\n"
  printf "    placement --data-dir %s/placement-data import --in backup.zip\n" "$REPO_DIR"
  printf "    docker compose restart\n\n"
}

main() {
  resolve_repo
  ensure_docker
  ensure_agy
  install_host_placement_binary
  start_container_with_fallback
  configure_hosts_best_effort
  install_bridge_service
  verify_health
  print_summary
  open_dashboard_url
}

main "$@"
