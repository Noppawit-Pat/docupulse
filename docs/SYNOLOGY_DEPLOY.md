# Synology NAS Deployment & Operations Guide

This guide deploys **DocuPulse** (*Quality Document Control System* / ระบบควบคุมเอกสารคุณภาพ) on a Synology NAS using **Container Manager** and **Synology Reverse Proxy (HTTPS)**, matching the single-container `Peak Dashboard` deployment pattern (`mem_limit: 384m`, `127.0.0.1:3000`, `USER node`).

---

## 1. Prerequisites

- Synology **DSM 7.2+** with **Container Manager** installed (Docker Engine + Docker Compose v2).
- Recommended NAS working directory: `/volume1/docker/docupulse`.
- Internal DNS hostname or NAS LAN IP (e.g., `docs.yourlab.local`) and an SSL/TLS certificate installed in **Control Panel → Security → Certificate**.
- An offline password vault / secure admin custody location for `FILE_ENCRYPTION_KEY` and `SESSION_SECRET` (never commit `.env` to Git).

---

## 2. Quick Pull & Deploy Options (GitHub → Synology)

Choose either **Option A (Git Pull + Build on NAS)** or **Option B (Pull Prebuilt GHCR Image)** — both create `./data` with `chown -R 1000:1000`, validate `.env`, back up any running container before updating, and verify `/api/health`.

> **Port Coexistence Note (Same NAS as `Peak Dashboard`):**
> `Peak Dashboard` binds `127.0.0.1:3000` by default. If port `3000` is already in use on your Synology NAS, set `APP_PORT=3001` in `.env` (or let `scripts/deploy-synology.sh` auto-detect it on first setup) and point Synology Reverse Proxy to `127.0.0.1:3001`.

### Option A: Git Pull + Auto-Deploy (`scripts/deploy-synology.sh`) — Recommended

First-time setup over SSH on your Synology NAS:

```bash
mkdir -p /volume1/docker
cd /volume1/docker
git clone https://github.com/Noppawit-Pat/docupulse.git docupulse
cd /volume1/docker/docupulse
sudo bash ./scripts/deploy-synology.sh
```

After editing `APP_BASE_URL` (e.g. `https://docs.yourlab.local`) and initial passwords in `.env`, apply and deploy updates anytime with one command:

```bash
cd /volume1/docker/docupulse
sudo bash ./scripts/deploy-synology.sh
```

### Option B: Pull Prebuilt Image from GitHub Container Registry (`docker-compose.ghcr.yml`)

GitHub Actions (`.github/workflows/docker-publish.yml`) builds `ghcr.io/noppawit-pat/docupulse:latest` (`linux/amd64`) automatically on every push to `main` so your Synology NAS does not have to run `npm ci && npm run build`.

1. *(Only if the GitHub repository/package is private)* Sign in once on the Synology NAS using a GitHub Personal Access Token (`read:packages` scope):
   ```bash
   echo "<GITHUB_PAT_READ_PACKAGES>" | sudo docker login ghcr.io -u Noppawit-Pat --password-stdin
   ```
2. Deploy or update using `--ghcr`:
   ```bash
   cd /volume1/docker/docupulse
   sudo bash ./scripts/deploy-synology.sh --ghcr
   ```
   *(Or in **Synology Container Manager UI → Project → Create**, select `/volume1/docker/docupulse/docker-compose.ghcr.yml` after `.env` and `chown -R 1000:1000 ./data` are in place.)*

---

## 3. Manual Directory & `.env` Setup Reference

SSH into your Synology NAS (or use File Station + terminal) and create the persistent data and backup folders:

```bash
mkdir -p /volume1/docker/docupulse/data/db \
         /volume1/docker/docupulse/data/uploads \
         /volume1/docker/docupulse/data/backups \
         /volume1/docker/docupulse/backups
chown -R 1000:1000 /volume1/docker/docupulse/data
chmod 700 /volume1/docker/docupulse/data
cd /volume1/docker/docupulse
```

> **Note:** The `docupulse-app` container runs as non-root `USER node` (`1000:1000` in `node:22-alpine`). Setting `chown -R 1000:1000 /volume1/docker/docupulse/data` ensures SQLite WAL writes (`docupulse.db`, `-wal`, `-shm`) and encrypted file writes (`uploads/*.enc`) succeed on first start.

Copy the project files here (or `git pull` on the NAS), then create `.env` from `.env.example`:

```bash
cp .env.example .env
chmod 600 .env
```

Generate cryptographically strong 64-character hex secrets (`openssl rand -hex 32`):

```bash
openssl rand -hex 32   # Paste into SESSION_SECRET
openssl rand -hex 32   # Paste into FILE_ENCRYPTION_KEY
```

Edit `.env` and verify these key values:

```env
DATA_DIR=/app/data
PORT=3000
HOST=0.0.0.0
TZ=Asia/Bangkok
APP_BASE_URL=https://docs.yourlab.local

SESSION_SECRET=<64_hex_chars>
FILE_ENCRYPTION_KEY=<64_hex_chars>
SESSION_IDLE_MINUTES=60
COOKIE_SECURE=true

# Initial 4-role bootstrap credentials (seeded once when users table is empty)
INITIAL_ADMIN_USERNAME=admin
INITIAL_ADMIN_PASSWORD=<strong_initial_password>
INITIAL_APPROVER_USERNAME=approver
INITIAL_APPROVER_PASSWORD=<strong_initial_password>
INITIAL_EDITOR_USERNAME=editor
INITIAL_EDITOR_PASSWORD=<strong_initial_password>
INITIAL_VIEWER_USERNAME=viewer
INITIAL_VIEWER_PASSWORD=<strong_initial_password>
```

> **CRITICAL — Offline `FILE_ENCRYPTION_KEY` Custody:**
> All uploaded document binaries in `./data/uploads/*.enc` are encrypted at rest with **AES-256-GCM** using `FILE_ENCRYPTION_KEY`. Automated `.zip` backups **deliberately exclude `.env` and `FILE_ENCRYPTION_KEY`** so stolen backup archives cannot be decrypted without the key. Save a verified offline copy of `.env` (especially `FILE_ENCRYPTION_KEY`) in a secure password vault or encrypted admin safe. **Losing `FILE_ENCRYPTION_KEY` makes encrypted `.enc` files permanently unrecoverable.**

---

## 4. Configure Synology Reverse Proxy (HTTPS)

1. Open **DSM Control Panel → Login Portal → Advanced → Reverse Proxy → Create**.
2. Configure:
   - **Reverse Proxy Name:** `DocuPulse QMS`
   - **Source:**
     - Protocol: `HTTPS`
     - Hostname: `docs.yourlab.local` (or `*` for LAN IP access)
     - Port: `443`
     - Enable **HSTS** if appropriate for your domain
   - **Destination:**
     - Protocol: `HTTP`
     - Hostname: `127.0.0.1` (matches the `127.0.0.1:${APP_PORT:-3000}:3000` compose binding)
     - Port: `3000` *(or `3001` if `APP_PORT=3001` is set to coexist with `Peak Dashboard`)*
3. Open the **Custom Header** tab → **Create → WebSocket**, and verify these headers are forwarded:
   - `Upgrade`: `$http_upgrade`
   - `Connection`: `$connection_upgrade`
   - `X-Forwarded-Proto`: `https`
4. Save. DocuPulse derives `Secure` session cookies and same-origin CSRF checks from `X-Forwarded-Proto: https` and `Host` / `X-Forwarded-Host`.

*(If your reverse proxy runs on a separate host instead of the NAS itself, change `ports:` in `docker-compose.yml` from `127.0.0.1:${APP_PORT:-3000}:3000` to `${APP_PORT:-3000}:3000` and restrict port `3000` via DSM Firewall.)*

---

## 5. Manual Build & Start Reference

From `/volume1/docker/docupulse`:

```bash
docker compose up -d --build
```

Verify `docupulse-app` reports `healthy` and memory stays within **384 MB**:

```bash
docker compose ps
docker stats --no-stream docupulse-app
curl -fsS http://127.0.0.1:3000/api/health
# Expected: {"status":"ok","db":"connected"}
```

On first boot, `src/instrumentation.ts` (`register()`) automatically:
1. Initializes SQLite WAL mode (`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`) and runs schema DDL migrations in `/app/data/db/docupulse.db`.
2. Seeds the 4 built-in RBAC roles (`ADMIN`, `APPROVER`, `EDITOR_REVIEWER`, `VIEWER`) and default `app_settings`.
3. Seeds the 4 initial accounts (`admin`, `approver`, `editor`, `viewer`) with `mustChangePassword = true` when the `users` table is empty (`VIEWER` defaults to `canDownload = false`).

---

## 6. Initial Setup Checklist (In-App)

1. **First Login & Mandatory Password Change (All 4 Seeded Roles):**
   - Open `https://docs.yourlab.local/login`.
   - Sign in with each seeded account (`admin`, `approver`, `editor`, `viewer`) using the initial passwords configured in `.env`.
   - Every seeded account is redirected immediately to `/change-password` before accessing any documents or APIs.
2. **Review System Settings (`/settings`):**
   - Verify **Max Upload Size (MB)** (default `25 MB`), **Review Reminder Days** (default `30, 7, 1`), and **Retention Years per Document Type** (`QM: 10`, `PM: 5`, `WI: 5`, `SD: 5`, `FM: 3`, `Other: 3`).
3. **Configure Staff Accounts & RBAC (`/admin/users` & `/admin/rbac`):**
   - Create real laboratory staff accounts, set department names (used for Read Logs), toggle `canDownload` per user, or define custom RBAC roles as needed.

---

## 7. Automated Backups & Restore

### Daily Backup via DSM Task Scheduler (`02:00`)

Ensure the backup script is executable:

```bash
chmod +x /volume1/docker/docupulse/scripts/backup-synology.sh
```

In **DSM Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script**:
- **User:** `root` (required to run `docker exec`)
- **Schedule:** Daily at `02:00` (`Asia/Bangkok`)
- **Run command:**
  ```bash
  /bin/bash /volume1/docker/docupulse/scripts/backup-synology.sh >> /volume1/docker/docupulse/backups/backup.log 2>&1
  ```

What `backup-synology.sh` does:
- Invokes `node /app/scripts/backup-cli.mjs --stdout` inside the running `docupulse-app` container.
- Executes SQLite `VACUUM INTO` to produce a consistent WAL-safe snapshot without blocking live readers/writers.
- Packages `docupulse.db`, all encrypted `uploads/*.enc` files, and `manifest.json` (with SHA-256 checksums, excluding all `.env`/keys) atomically via `.tmp` → `.zip` (`chmod 600`).
- Automatically prunes backups older than `30` days (`RETENTION_DAYS=30`).

### Off-NAS Redundancy with Synology Hyper Backup

Pair `/volume1/docker/docupulse/backups` (and your offline `.env` key vault) with **Synology Hyper Backup** targeting an external USB drive, secondary Synology NAS, or encrypted S3/C2 destination for 3-2-1 backup resilience.

### Restore Runbook

> Never copy live SQLite `.db`/`.wal` files while `docupulse-app` is running. Always stop the container first.

```bash
cd /volume1/docker/docupulse

# 1. Stop the running container
docker compose stop app

# 2. Extract the verified backup archive into a temporary staging folder
mkdir -p /tmp/docupulse-restore
unzip -q /volume1/docker/docupulse/backups/<BACKUP_FILE>.zip -d /tmp/docupulse-restore

# 3. Verify SHA-256 checksums against manifest.json
cat /tmp/docupulse-restore/manifest.json
sha256sum /tmp/docupulse-restore/docupulse.db

# 4. Back up current ./data/ just in case, then restore db & encrypted uploads
mv /volume1/docker/docupulse/data /volume1/docker/docupulse/data.pre-restore-$(date +%Y%m%d-%H%M%S)
mkdir -p /volume1/docker/docupulse/data/db /volume1/docker/docupulse/data/uploads /volume1/docker/docupulse/data/backups
cp /tmp/docupulse-restore/docupulse.db /volume1/docker/docupulse/data/db/docupulse.db
cp -a /tmp/docupulse-restore/uploads/. /volume1/docker/docupulse/data/uploads/ 2>/dev/null || true
chown -R 1000:1000 /volume1/docker/docupulse/data

# 5. Confirm .env contains the matching FILE_ENCRYPTION_KEY used when those .enc files were created
grep '^FILE_ENCRYPTION_KEY=' /volume1/docker/docupulse/.env

# 6. Start the container and verify health + document preview
docker compose start app
curl -fsS http://127.0.0.1:3000/api/health
rm -rf /tmp/docupulse-restore
```

Open `https://docs.yourlab.local`, sign in, and verify that Master List counts, Audit Logs, and a sample document preview decrypt cleanly.
