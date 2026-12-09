#!/usr/bin/env bash
set -euo pipefail

CONTAINER_NAME="${CONTAINER_NAME:-docupulse-app}"
BACKUP_DIR="${BACKUP_DIR:-/volume1/docker/docupulse/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"

TIMESTAMP="$(TZ=Asia/Bangkok date +%Y%m%d-%H%M%S)"
BACKUP_FILE="${BACKUP_DIR}/docupulse-backup-${TIMESTAMP}.zip"
TMP_FILE="${BACKUP_FILE}.tmp"

cleanup() {
  if [ -f "${TMP_FILE}" ]; then
    rm -f "${TMP_FILE}"
  fi
}
trap cleanup EXIT

mkdir -p "${BACKUP_DIR}"

if ! docker inspect -f '{{.State.Running}}' "${CONTAINER_NAME}" 2>/dev/null | grep -q '^true$'; then
  echo "[backup-synology] ERROR: Container '${CONTAINER_NAME}' is not running." >&2
  exit 1
fi

echo "[backup-synology] Creating atomic SQLite VACUUM INTO + uploads .zip backup from '${CONTAINER_NAME}'..."
docker exec "${CONTAINER_NAME}" node /app/scripts/backup-cli.mjs --stdout > "${TMP_FILE}"

if [ ! -s "${TMP_FILE}" ]; then
  echo "[backup-synology] ERROR: Backup file is empty; aborting." >&2
  exit 1
fi

mv "${TMP_FILE}" "${BACKUP_FILE}"
chmod 600 "${BACKUP_FILE}"

echo "[backup-synology] Created backup: ${BACKUP_FILE} ($(wc -c < "${BACKUP_FILE}") bytes)"

echo "[backup-synology] Pruning .zip backups older than ${RETENTION_DAYS} days in ${BACKUP_DIR}..."
find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'docupulse-backup-*.zip' -mtime +"${RETENTION_DAYS}" -delete

echo "[backup-synology] Completed successfully."
