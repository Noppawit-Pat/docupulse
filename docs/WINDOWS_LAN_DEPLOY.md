# Windows LAN HTTPS Deployment & Operations Guide

This guide runs **DocuPulse** (*Quality Document Control System* / ระบบควบคุมเอกสารคุณภาพ) natively on a **Windows host** as the primary runtime, serving all laboratory PCs, tablets, and smartphones over **HTTPS (`:443`)** via **Caddy** reverse proxy (`deploy/Caddyfile`) forwarding to the Next.js standalone server on `127.0.0.1:3000`.

---

## 1. Prerequisites

- **OS:** Windows 10/11 Pro or Windows Server 2019/2022 on the lab LAN.
- **Node.js:** `v22+` or `v24+` LTS installed (`node -v`).
- **Caddy v2:** `caddy.exe` installed via `winget install CaddyServer.Caddy` or downloaded from [caddyserver.com/download](https://caddyserver.com/download) and placed at `deploy\caddy.exe`.

---

## 2. OneDrive Exclusion Warning (CRITICAL)

> **NEVER run live DocuPulse `./data/` inside a OneDrive-synced folder!**
> OneDrive background sync locks files (`docupulse.db`, `docupulse.db-wal`, `docupulse.db-shm`), causing SQLite `EBUSY`/`EPERM` errors, delayed WAL checkpoints, or sync conflict copies.

Install DocuPulse in a dedicated local non-synced directory such as:

```powershell
C:\Apps\DocuPulse
```

*(If your source checkout remains under OneDrive, set `DATA_DIR=C:\DocuPulseData` in `.env` so the live SQLite database, encrypted `.enc` uploads, and backups stay outside OneDrive.)*

---

## 3. Configure `.env` & Generate Secrets

In `C:\Apps\DocuPulse`:

```powershell
Copy-Item .env.example .env
```

Generate two distinct 64-character hex secrets using Node CSPRNG (works in any Windows terminal):

```powershell
node -e "console.log('SESSION_SECRET=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('FILE_ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
```

Edit `.env`:

```env
DATA_DIR=./data
PORT=3000
HOST=127.0.0.1
TZ=Asia/Bangkok
APP_BASE_URL=https://192.168.1.50

SESSION_SECRET=<64_hex_chars>
FILE_ENCRYPTION_KEY=<64_hex_chars>
SESSION_IDLE_MINUTES=60
COOKIE_SECURE=true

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
> Automated `.zip` backups exclude `.env` and `FILE_ENCRYPTION_KEY` so stolen backups cannot be decrypted without the key. Store a copy of `.env` / `FILE_ENCRYPTION_KEY` in an offline password manager or encrypted admin USB vault.

---

## 4. Start DocuPulse over LAN HTTPS

Open PowerShell **as Administrator** (needed on first run to bind `:443` / open Firewall TCP 443 and trust Caddy's root CA):

```powershell
cd C:\Apps\DocuPulse
npm ci
powershell -ExecutionPolicy Bypass -File .\scripts\start-windows-lan.ps1 -OpenFirewall
```

What `start-windows-lan.ps1` does:
1. Validates `.env` exists and fails fast if `SESSION_SECRET` or `FILE_ENCRYPTION_KEY` is missing, placeholder, or not a valid 64-character hex string.
2. Warns immediately if the app or `DATA_DIR` sits inside a OneDrive folder.
3. Builds the Next.js standalone production server (`npm run build`) and syncs `.next\static` and `public\` (including offline `IBM Plex Sans Thai` / `Manrope` fonts and `pdf.worker.min.mjs`).
4. Opens Windows Firewall inbound rule **`DocuPulse HTTPS (TCP 443)`** for Private/Domain networks when `-OpenFirewall` is passed.
5. Starts `node .next\standalone\server.js` bound strictly to `127.0.0.1:3000` (which triggers `src/instrumentation.ts` auto-migration and 4-role initial seeding) and waits for `/api/health`.
6. Generates `<DATA_DIR>\caddy\Caddyfile` with explicit static SAN bindings (`localhost`, `127.0.0.1`, computer hostname, `APP_BASE_URL` host, and all detected LAN IPv4 addresses using `tls internal` without `on_demand`, compatible with Caddy v2.10+) and launches `caddy.exe` (`:80 → :443` redirect + `X-Forwarded-Proto: https`). *(See `deploy\Caddyfile` for the static template.)*

---

## 5. Trust Caddy `root.crt` on LAN Client Devices

Because LAN servers without a public domain use Caddy's local internal CA (`tls internal`), install Caddy's Root CA certificate **once** on each lab device so browsers display a trusted padlock with no security warning.

After starting Caddy once, locate Caddy's root certificate on the Windows server:

```text
%APPDATA%\Caddy\pki\authorities\local\root.crt
```

*(If Caddy runs under the Windows `SYSTEM` account via Task Scheduler, look in `C:\Windows\System32\config\systemprofile\AppData\Roaming\Caddy\pki\authorities\local\root.crt`.)*

### On the Windows Server Itself
```powershell
.\deploy\caddy.exe trust
# Or via PowerShell (Admin):
Import-Certificate -FilePath "$env:APPDATA\Caddy\pki\authorities\local\root.crt" -CertStoreLocation Cert:\LocalMachine\Root
```

### On Windows Lab PCs (Clients)
1. Copy `root.crt` to the client PC.
2. Double-click `root.crt` → **Install Certificate...**
3. Select **Local Machine** → **Place all certificates in the following store** → **Trusted Root Certification Authorities** → **Finish**.
4. Restart Chrome / Edge and visit `https://<SERVER_LAN_IP>`.

### On iOS / iPadOS Tablets
1. AirDrop or share `root.crt` to the iPad/iPhone → tap **Allow** to download the configuration profile.
2. Open **Settings → General → VPN & Device Management** → select the **Caddy Local Authority** profile → **Install**.
3. **Crucial final step:** Open **Settings → General → About → Certificate Trust Settings** → toggle ON full trust for **Caddy Local Authority**.

### On Android Tablets / Phones
1. Copy `root.crt` to the device's Downloads folder.
2. Open **Settings → Security & privacy → More security settings → Encryption & credentials → Install a certificate → CA certificate** → choose `root.crt`.

---

## 6. First Login & Initial Setup Checklist

1. Visit `https://<SERVER_LAN_IP>/login`.
2. Sign in with each of the 4 seeded accounts (`admin`, `approver`, `editor`, `viewer`) using their initial `.env` password and complete the mandatory `/change-password` flow.
3. Verify `/settings` (`maxUploadSizeMb`, `reviewReminderDays`, `retentionYears`) and create individual staff accounts in `/admin/users`.

---

## 7. Automated Startup & Daily `02:00` Backups (Windows Task Scheduler)

### A. Auto-Start DocuPulse on Windows Boot
1. Open **Task Scheduler → Create Task...**
   - **Name:** `DocuPulse LAN HTTPS Server`
   - **Security options:** Run whether user is logged on or not; run with highest privileges.
   - **Trigger:** At startup.
   - **Action:** Start a program:
     - **Program/script:** `powershell.exe`
     - **Add arguments:** `-NoProfile -ExecutionPolicy Bypass -File "C:\Apps\DocuPulse\scripts\start-windows-lan.ps1" -SkipBuild`
     - **Start in:** `C:\Apps\DocuPulse`

*(Note: After running the initial build once manually, `-SkipBuild` ensures fast restarts on reboot. When upgrading DocuPulse code, run `npm run build` or run the launcher once without `-SkipBuild`.)*

### B. Daily Atomic Backup at `02:00`
1. Open **Task Scheduler → Create Task...**
   - **Name:** `DocuPulse Daily Backup`
   - **Security options:** Run whether user is logged on or not.
   - **Trigger:** Daily at `02:00`.
   - **Action:** Start a program:
     - **Program/script:** `powershell.exe`
     - **Add arguments:** `-NoProfile -ExecutionPolicy Bypass -File "C:\Apps\DocuPulse\scripts\backup-windows.ps1" -OffsiteDir "\\SYNOLOGY-NAS\Backup\DocuPulse"`
     - **Start in:** `C:\Apps\DocuPulse`

What `backup-windows.ps1` does:
- Calls `node scripts\backup-cli.mjs` to run SQLite `VACUUM INTO` into a temporary snapshot, bundles `docupulse.db`, encrypted `uploads/*.enc`, and `manifest.json` (with SHA-256 checksums, zero secrets), and atomically renames `.tmp` → `docupulse-backup-YYYYMMDD-HHMMSS.zip`.
- Retains backups for `30` days (`-RetentionDays 30`) and prunes older archives.
- Optionally mirrors the `.zip` archive atomically to an external drive or Synology NAS SMB share (`-OffsiteDir`).

---

## 8. Restore Runbook

> Never overwrite a live SQLite database while DocuPulse is running. Always stop the Node server first.

1. Stop the `DocuPulse LAN HTTPS Server` task (or press `Ctrl+C` in the launcher window) and verify no `node.exe` is running `server.js`.
2. Rename the existing live data directory as a safety backup:
   ```powershell
   Rename-Item C:\Apps\DocuPulse\data "data.pre-restore-$(Get-Date -Format yyyyMMdd-HHmmss)"
   ```
3. Extract the verified `.zip` backup archive into a temporary folder and inspect `manifest.json`:
   ```powershell
   Expand-Archive -Path C:\Backups\docupulse-backup-20261209-020000.zip -DestinationPath C:\Temp\docupulse-restore -Force
   Get-Content C:\Temp\docupulse-restore\manifest.json
   Get-FileHash C:\Temp\docupulse-restore\docupulse.db -Algorithm SHA256
   ```
4. Recreate the `./data/` folders and copy the restored database and encrypted uploads:
   ```powershell
   New-Item -ItemType Directory -Path C:\Apps\DocuPulse\data\db, C:\Apps\DocuPulse\data\uploads, C:\Apps\DocuPulse\data\backups -Force | Out-Null
   Copy-Item C:\Temp\docupulse-restore\docupulse.db C:\Apps\DocuPulse\data\db\docupulse.db -Force
   if (Test-Path C:\Temp\docupulse-restore\uploads) {
       Copy-Item C:\Temp\docupulse-restore\uploads\* C:\Apps\DocuPulse\data\uploads\ -Force
   }
   ```
5. Confirm `C:\Apps\DocuPulse\.env` contains the **matching `FILE_ENCRYPTION_KEY`** used when those `.enc` files were encrypted.
6. Start DocuPulse again (`start-windows-lan.ps1 -SkipBuild`), verify `https://<SERVER_LAN_IP>/api/health` returns `{"status":"ok","db":"connected"}`, and open a document preview to confirm decryption succeeds.
7. Clean up `C:\Temp\docupulse-restore`.
