#!/usr/bin/env bash
set -euo pipefail

BRANCH="main"
USE_GHCR=0
NO_PULL=0
NO_BACKUP=0

usage() {
  cat <<'EOF'
DocuPulse Synology NAS Pull & Deploy Script

Usage:
  sudo bash ./scripts/deploy-synology.sh [options]

Options:
  --branch <name>   Git branch to pull from origin (default: main)
  --ghcr            Pull prebuilt image via docker-compose.ghcr.yml instead of building locally
  --no-pull         Skip git fetch/pull step
  --no-backup       Skip pre-deploy atomic backup of a running container
  -h, --help        Show this help message
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --branch)
      if [ "$#" -lt 2 ] || [ -z "${2:-}" ]; then
        echo "[deploy-synology] ERROR: --branch requires a branch name." >&2
        exit 1
      fi
      BRANCH="$2"
      shift 2
      ;;
    --ghcr)
      USE_GHCR=1
      shift
      ;;
    --no-pull)
      NO_PULL=1
      shift
      ;;
    --no-backup)
      NO_BACKUP=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[deploy-synology] ERROR: Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${APP_DIR}"

echo "=== DocuPulse Synology NAS Deploy (${APP_DIR}) ==="

read_env_var() {
  local key="$1"
  local file="$2"
  local line=""
  line="$(grep -E "^[[:space:]]*${key}=" "${file}" | tail -n 1 || true)"
  if [ -z "${line}" ]; then
    return 0
  fi
  local val="${line#*=}"
  val="${val%$'\r'}"
  val="$(printf '%s' "${val}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  if [[ "${val}" =~ ^\".*\"$ ]] || [[ "${val}" =~ ^\'.*\'$ ]]; then
    val="${val:1:${#val}-2}"
  fi
  printf '%s' "${val}"
}

set_env_var() {
  local key="$1"
  local value="$2"
  local file="$3"
  local tmp_file="${file}.tmp"
  if grep -qE "^[[:space:]]*${key}=" "${file}"; then
    awk -v k="${key}" -v v="${value}" '
      BEGIN { replaced = 0 }
      $0 ~ "^[[:space:]]*" k "=" { print k "=" v; replaced = 1; next }
      { print }
    ' "${file}" > "${tmp_file}"
    mv "${tmp_file}" "${file}"
  else
    printf '\n%s=%s\n' "${key}" "${value}" >> "${file}"
  fi
}

generate_hex_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
    return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 -c "import secrets; print(secrets.token_hex(32))"
    return 0
  fi
  od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
  printf '\n'
}

is_valid_hex_secret() {
  local val="$1"
  [[ "${val}" =~ ^[0-9a-fA-F]{64}$ ]] && [[ ! "${val}" =~ ^0{64}$ ]] && [[ "${val}" != replace-with-* ]]
}

is_port_listening() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    if ss -ltn 2>/dev/null | grep -qE ":${port}([[:space:]]|$)"; then
      return 0
    fi
  elif command -v netstat >/dev/null 2>&1; then
    if netstat -ltn 2>/dev/null | grep -qE ":${port}([[:space:]]|$)"; then
      return 0
    fi
  fi
  local hex_port
  hex_port="$(printf '%04X' "${port}")"
  if [ -r /proc/net/tcp ] && grep -qiE "^[[:space:]]*[0-9]+:[[:space:]]*[0-9A-Fa-f]+:${hex_port}[[:space:]].*[[:space:]]0A[[:space:]]" /proc/net/tcp 2>/dev/null; then
    return 0
  fi
  return 1
}

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  echo "[deploy-synology] ERROR: Docker and 'docker compose' v2 are required (install Synology Container Manager)." >&2
  exit 1
fi

if [ -d "${APP_DIR}/.git" ] && [ "${NO_PULL}" -eq 0 ]; then
  if ! command -v git >/dev/null 2>&1; then
    echo "[deploy-synology] ERROR: 'git' command not found. Re-run with --no-pull or install Git package on DSM." >&2
    exit 1
  fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "[deploy-synology] ERROR: Local modifications detected in tracked files. Commit, stash, or revert before pulling." >&2
    git status --short
    exit 1
  fi
  echo "[1/6] Pulling latest '${BRANCH}' from origin..."
  git fetch origin "${BRANCH}"
  git checkout "${BRANCH}"
  git pull --ff-only origin "${BRANCH}"
else
  echo "[1/6] Skipping git pull."
fi

chmod +x "${APP_DIR}/scripts/deploy-synology.sh" "${APP_DIR}/scripts/backup-synology.sh" 2>/dev/null || true

echo "[2/6] Preparing persistent data and backup directories..."
mkdir -p "${APP_DIR}/data/db" "${APP_DIR}/data/uploads" "${APP_DIR}/data/backups" "${APP_DIR}/backups"
if [ "$(id -u)" -eq 0 ]; then
  chown -R 1000:1000 "${APP_DIR}/data"
  chmod 700 "${APP_DIR}/data"
else
  echo "[deploy-synology] WARNING: Not running as root. Ensure '${APP_DIR}/data' is owned by UID/GID 1000:1000 (USER node)." >&2
fi

ENV_FILE="${APP_DIR}/.env"
if [ ! -f "${ENV_FILE}" ]; then
  if [ ! -f "${APP_DIR}/.env.example" ]; then
    echo "[deploy-synology] ERROR: Missing both '.env' and '.env.example' in '${APP_DIR}'." >&2
    exit 1
  fi
  echo "[3/6] Creating initial '.env' with generated 64-char hex secrets..."
  cp "${APP_DIR}/.env.example" "${ENV_FILE}"
  chmod 600 "${ENV_FILE}"
  set_env_var "DATA_DIR" "/app/data" "${ENV_FILE}"
  set_env_var "HOST" "0.0.0.0" "${ENV_FILE}"
  set_env_var "SESSION_SECRET" "$(generate_hex_secret)" "${ENV_FILE}"
  set_env_var "FILE_ENCRYPTION_KEY" "$(generate_hex_secret)" "${ENV_FILE}"

  if is_port_listening 3000; then
    echo "[deploy-synology] Port 3000 is already in use (e.g., Peak Dashboard); setting APP_PORT=3001 in .env."
    set_env_var "APP_PORT" "3001" "${ENV_FILE}"
  else
    set_env_var "APP_PORT" "3000" "${ENV_FILE}"
  fi
  echo "[deploy-synology] IMPORTANT: Review APP_BASE_URL and initial passwords in '${ENV_FILE}', and back up FILE_ENCRYPTION_KEY offline."
else
  echo "[3/6] Validating existing '.env' configuration..."
  chmod 600 "${ENV_FILE}" 2>/dev/null || true
fi

SESSION_SECRET_VAL="$(read_env_var "SESSION_SECRET" "${ENV_FILE}")"
FILE_KEY_VAL="$(read_env_var "FILE_ENCRYPTION_KEY" "${ENV_FILE}")"
if ! is_valid_hex_secret "${SESSION_SECRET_VAL}" || ! is_valid_hex_secret "${FILE_KEY_VAL}"; then
  echo "[deploy-synology] ERROR: SESSION_SECRET and FILE_ENCRYPTION_KEY in '${ENV_FILE}' must be valid non-placeholder 64-char hex strings." >&2
  echo "Generate with: openssl rand -hex 32" >&2
  exit 1
fi

APP_PORT_VAL="$(read_env_var "APP_PORT" "${ENV_FILE}")"
if [ -z "${APP_PORT_VAL}" ]; then
  APP_PORT_VAL="3000"
fi
APP_BASE_URL_VAL="$(read_env_var "APP_BASE_URL" "${ENV_FILE}")"
if [ -z "${APP_BASE_URL_VAL}" ]; then
  APP_BASE_URL_VAL="https://localhost"
fi

if [ "${NO_BACKUP}" -eq 0 ] && docker inspect -f '{{.State.Running}}' docupulse-app 2>/dev/null | grep -q '^true$'; then
  echo "[4/6] Running pre-deploy atomic backup via scripts/backup-synology.sh..."
  BACKUP_DIR="${APP_DIR}/backups" bash "${APP_DIR}/scripts/backup-synology.sh"
else
  echo "[4/6] Skipping pre-deploy backup (no running 'docupulse-app' container or --no-backup set)."
fi

COMPOSE_FILE="docker-compose.yml"
if [ "${USE_GHCR}" -eq 1 ]; then
  COMPOSE_FILE="docker-compose.ghcr.yml"
  echo "[5/6] Pulling prebuilt GHCR image and starting container (${COMPOSE_FILE})..."
  docker compose -f "${COMPOSE_FILE}" pull
  docker compose -f "${COMPOSE_FILE}" up -d --remove-orphans
else
  echo "[5/6] Building and starting container (${COMPOSE_FILE})..."
  docker compose -f "${COMPOSE_FILE}" up -d --build --remove-orphans
fi

echo "[6/6] Waiting for http://127.0.0.1:${APP_PORT_VAL}/api/health ..."
HEALTHY=0
for _ in $(seq 1 30); do
  if command -v curl >/dev/null 2>&1; then
    if curl -fsS "http://127.0.0.1:${APP_PORT_VAL}/api/health" >/dev/null 2>&1; then
      HEALTHY=1
      break
    fi
  elif command -v wget >/dev/null 2>&1; then
    if wget -qO- "http://127.0.0.1:${APP_PORT_VAL}/api/health" >/dev/null 2>&1; then
      HEALTHY=1
      break
    fi
  elif docker exec docupulse-app node -e "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    HEALTHY=1
    break
  fi
  sleep 2
done

if [ "${HEALTHY}" -ne 1 ]; then
  echo "[deploy-synology] ERROR: Health check did not report ready within 60s. Recent logs:" >&2
  docker compose -f "${COMPOSE_FILE}" logs --tail=50 >&2 || true
  exit 1
fi

echo ""
echo "=== DocuPulse Deployed Successfully ==="
docker compose -f "${COMPOSE_FILE}" ps
docker stats --no-stream docupulse-app || true
echo ""
echo "Synology Reverse Proxy Destination : http://127.0.0.1:${APP_PORT_VAL}"
echo "Configured APP_BASE_URL            : ${APP_BASE_URL_VAL}"
echo "Reminder                           : Copy ${ENV_FILE} (especially FILE_ENCRYPTION_KEY) to your offline vault."
