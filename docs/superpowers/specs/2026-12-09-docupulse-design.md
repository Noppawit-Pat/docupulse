# DocuPulse — System Design Document

- **Product Name:** DocuPulse (*Quality Document Control System* / ระบบควบคุมเอกสารคุณภาพ)
- **Date:** 2026-12-09
- **Status:** Draft — Pending Approval
- **Source Requirements:** [จัดการระบบเอกสาร B2.docx](../../%E0%B8%88%E0%B8%B1%E0%B8%94%E0%B8%81%E0%B8%B2%E0%B8%A3%E0%B8%A3%E0%B8%B0%E0%B8%9A%E0%B8%9A%E0%B9%80%E0%B8%AD%E0%B8%81%E0%B8%AA%E0%B8%B2%E0%B8%A3%20B2.docx)
- **Deployment Pattern Reference:** [Peak Dashboard Synology Deploy](../../../Peak%20Dashboard/docs/SYNOLOGY_DEPLOY.md)

---

## 1. Intent & Why

DocuPulse is an internal clinical/medical laboratory Quality Management System (QMS) document control web application built for 20–30 concurrent internal staff and several thousand controlled documents and revisions.

Currently, tracking quality manuals, procedures, work instructions, supporting documents, and forms across multiple laboratory sections carries risks of using obsolete revisions, missing periodic reviews, losing copy-distribution traceability, and leaking confidential files via ad-hoc file sharing. DocuPulse replaces manual tracking with:
1. A strict **9-state document lifecycle** and **non-destructive revision control** (`Rev 00 → Rev 01`, auto-cancelling the prior active revision upon publication).
2. A **searchable, Thai-safe Master List** of `ACTIVE` documents with live department copy aggregation and clean Thai PDF export.
3. **Confidential-grade internal security** (HTTPS on LAN from day 1, AES-256-GCM at-rest file encryption, no public file URLs, in-app watermarked preview when download is disabled, and immutable audit logging).
4. **Lightweight self-hosted portability**: runs natively on a Windows LAN host as the primary runtime, while shipping an identical single-container Docker setup aligned with `Peak Dashboard` for Synology NAS Container Manager.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Implement all **11 functional modules/screens** specified in `จัดการระบบเอกสาร B2.docx` (Login, Dashboard, Master List, Document Detail + Create/Edit, บันทึกประกาศใช้, บันทึกการแก้ไข, บันทึกการทำสำเนา, บันทึกการอ่านเอกสาร, บันทึกยกเลิก/ทำลายเอกสาร, เอกสารครบกำหนดทบทวน, รายงาน/พิมพ์ + Audit Log, User Management, Settings + Backup + Quick Manual).
- Enforce the **9-state workflow** (`DRAFT`, `PENDING_REVIEW`, `REVIEWED`, `PENDING_APPROVED`, `APPROVED`, `ACTIVE`, `REJECTED`, `CANCELLED`, `DESTROYED`) and **4-role RBAC** (`ADMIN`, `APPROVER`, `EDITOR_REVIEWER`, `VIEWER`) plus per-user `canDownload` permission.
- Seed **4 initial user accounts** (one per role) on first boot with mandatory first-login password change.
- Deliver a **Mobile-First Dual-Theme Glassmorphism UI** (Light Mode default, Dark Mode toggle) under the **DocuPulse** identity with a **Collapsible Desktop Sidebar**, persistent **Global Command Search (`Ctrl + K`)**, and **Floating Mobile Bottom Dock**.
- Support **Windows LAN HTTPS** as the immediate runtime and **Synology NAS Docker + Reverse Proxy** (`Peak Dashboard` pattern) with zero architectural changes.
- Guarantee zero technical jargon in user-facing validation/error messages (friendly Thai messages everywhere).

### Non-Goals
- **Physical Document Location tracking:** Explicitly excluded per user decision. Controlled copy tracking retains only *"แผนกหรือที่อยู่ผู้รับสำเนา"* (department/recipient location text) and recipient/count/date fields.
- **Company-specific branding (`KELMONA`):** Explicitly excluded per user decision. DocuPulse uses its own standalone name and custom SVG icon.
- **Public cloud / SaaS hosting or external object storage:** All data and encrypted documents remain strictly on local/NAS storage (`./data/`).
- **External SSO/LDAP or external messaging channels (LINE/Email/SMS) in v1:** Authentication uses local accounts and review-due alerts are handled in-app in v1 *(Our call: cleanly extensible later without changing core data model)*.

### Anti-Goals
- **Never expose raw uploaded files via static paths** (`/uploads/...`) or predictable URLs; all file reads/downloads must pass authenticated API routes checking role and `canDownload`.
- **Never expose direct download endpoints or raw static URLs to `canDownload = false` users** (strict HTTP `403` on `/api/documents/[id]/download` + audit log); render in-app preview with dynamic user/timestamp watermark overlay and `Cache-Control: no-store` while keeping single-container RAM `≤ 384 MB` and zero external native PDF rasterizers.
- **Never delete historical database revision rows or audit trails** when revising, rejecting, cancelling, or destroying documents; upon `CANCELLED → DESTROYED`, only the encrypted binary on disk is permanently deleted while all metadata and proof-of-destruction records remain intact.
- **Never render garbled Thai upper/lower vowels or tone marks** in exported PDFs.
- **Never leak raw SQL/stack traces/library exceptions** to the UI.
- **Never copy SQLite files directly while live** (risks WAL corruption) or recommend running live production inside a OneDrive-synced folder.

---

## 3. Constraints & Technical Calls

### Scale & Environment Constraints
- **Concurrency & Volume:** 20–30 internal users across PC, tablet, and smartphone; 3,000–10,000+ document revision rows and tens of thousands of read/audit records.
- **Primary Runtime (Windows LAN):** Windows OS host with Node.js (`v22+`/`v24+`) accessible by all LAN devices over **HTTPS (`:443`)** from day 1 via bundled **Caddy** (`tls internal`) reverse proxy forwarding to `127.0.0.1:3000`.
- **Secondary Runtime (Synology NAS):** Synology DSM 7.2+ Container Manager using the `Peak Dashboard` deployment pattern:
  - Single container `docupulse-app` built on `node:22-alpine` (`tzdata`, `TZ=Asia/Bangkok`, non-root `USER node`, `mem_limit: 384m`).
  - Published exclusively on `127.0.0.1:${APP_PORT:-3000}:3000` behind **Synology Control Panel → Login Portal → Reverse Proxy (HTTPS `:443`)** forwarding `X-Forwarded-Proto: https` and WebSocket headers.
- **Data Directory (`./data/` inside app root):**
  - Default `DATA_DIR=./data` storing `./data/db/docupulse.db`, `./data/uploads/`, and `./data/backups/`.
  - Overridable via `DATA_DIR` env var (e.g., `/app/data` in Docker mapped to `/volume1/docker/docupulse/data`).
  - *Operational rule:* Install live Windows production in a local non-synced directory (e.g., `C:\Apps\DocuPulse`) rather than inside OneDrive sync to avoid SQLite WAL file-locking conflicts.

### Stack Decisions *(Our calls for Windows Node v24 + Alpine Docker parity)*
- **Framework:** **Next.js 15+ (App Router, TypeScript)** with `output: "standalone"` for clean production packaging on both Windows and Alpine Linux.
- **ORM & Database:** **Drizzle ORM** + **SQLite (WAL mode)** via `@libsql/client` (`file:./data/db/docupulse.db` local file URL), avoiding native C++/Python `node-gyp` build toolchains on Windows while remaining portable to Docker Alpine.
  - Startup pragmas: `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`.
- **Authentication & Crypto:** Node built-in `crypto.scryptSync` / `crypto.timingSafeEqual` for password hashing + HMAC-SHA256 signed session tokens stored in database `sessions` table + AES-256-GCM (`crypto.createCipheriv('aes-256-gcm', ...)`) for file encryption at rest.
- **Fonts (100% Offline LAN):** Self-hosted `Manrope` (`400, 500, 600, 700, 800`) and `IBM Plex Sans Thai` (`400, 500, 600, 700`) bundled locally in `public/fonts/` and `assets/fonts/` (no Google Fonts CDN dependency on isolated LAN).
- **Thai PDF Export:** `pdfmake` (or `pdf-lib` + `@pdf-lib/fontkit`) running server-side in pure JS with embedded `IBM Plex Sans Thai` TTF fonts so Thai diacritics render accurately on every client without needing headless Chromium inside the 384 MB container.
- **In-App Document Preview:**
  - `PDF`: `pdfjs-dist` rendered to `<canvas>` inside an authenticated in-app viewer (prevents native browser PDF toolbar "Save" button when `canDownload = false`).
  - `JPG / PNG`: Authenticated inline `<img>` stream inside the watermarked viewer frame.
  - `DOC / DOCX`: Server-side extraction via `mammoth` into sanitized HTML rendered inside the watermarked viewer *(legacy `.doc` converted/extracted cleanly with graceful fallback message if binary `.doc` formatting cannot be parsed, prompting authorized download if allowed)*.
  - `XLS / XLSX`: Server-side parsing via `xlsx` (SheetJS) rendered as tabbed read-only glass tables inside the watermarked viewer.

---

## 4. Approaches Considered & Selected

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **1. Next.js + PostgreSQL (2 Containers)** | Separate `app` and `postgres:16-alpine` containers | High write concurrency, enterprise DB standard; requires PostgreSQL running on Windows host & consumes ~450–700 MB RAM on NAS | Not selected |
| **2. Next.js + SQLite WAL (1 Container / Single App)** | Single Next.js full-stack process + embedded SQLite WAL + `./data/` folder | Lightest footprint (`≤ 384 MB` RAM), zero external DB setup on Windows, atomic 1-folder backup; less suited for hundreds of simultaneous writers (not needed for 20–30 users) | **Selected by User** |
| **3. FastAPI + React + PostgreSQL (3 Containers)** | Separate Python API, Nginx/React SPA, PostgreSQL | Clean API separation for Python ecosystems; requires Python toolchain on Windows, 3 containers to maintain | Not selected |

---

## 5. Document Taxonomy & Data Model

### Document Types & Subtypes (Exact Spec Values)
- **Primary Types (`docType`):**
  1. `QM` — Quality Manual
  2. `PM` — Procedure Manual
  3. `WI` — Work Instruction
  4. `SD` — Supporting Document *(requires `docSubtype`)*
     - Subtypes: `SD` (Supporting Document), `MN` (Manual), `RF` (Reference), `PI` (Package Insert), `CF` (Card File), `Other`
  5. `FM` — Form *(requires `docSubtype`)*
     - Subtypes: `Internal Form`, `External Form`, `Electronic Form`
  6. `Other`
- **Categories (`category`):** `Management`, `Chemistry`, `Hematology`, `Immunology`, `Microscopy`, `Microbiology`, `Blood Bank`, `Molecular Biology`, `Other`.

### Database Schema (SQLite via Drizzle ORM)

1. **`roles`** *(Dynamic RBAC role & permission registry)*
   - `code` (TEXT PK uppercase slug e.g. `ADMIN`, `APPROVER`, `EDITOR_REVIEWER`, `VIEWER`, or custom role `QA_OFFICER`)
   - `name` (TEXT NOT NULL — ชื่อ Role ที่แสดงผล)
   - `description` (TEXT NULL)
   - `isSystem` (INTEGER/BOOL NOT NULL DEFAULT 0 — built-in 4 roles cannot be deleted)
   - `permissionsJson` (TEXT NOT NULL — JSON array of `PermissionCode[]` across 22 fine-grained capabilities)
   - `createdAt`, `updatedAt`.

2. **`users`**
   - `id` (TEXT PK UUID), `username` (TEXT UNIQUE NOT NULL), `fullName` (TEXT NOT NULL), `email` (TEXT UNIQUE), `department` (TEXT), `role` (TEXT NOT NULL REFERENCES `roles(code)` ON UPDATE CASCADE ON DELETE RESTRICT — default built-in `ADMIN | APPROVER | EDITOR_REVIEWER | VIEWER` or any custom role created in `/admin/rbac`), `canDownload` (INTEGER/BOOL NOT NULL DEFAULT 0), `isActive` (INTEGER/BOOL NOT NULL DEFAULT 1), `mustChangePassword` (INTEGER/BOOL NOT NULL DEFAULT 1), `passwordHash` (TEXT NOT NULL), `failedLoginAttempts` (INTEGER NOT NULL DEFAULT 0), `lockedUntil` (TEXT NULL), `createdAt`, `updatedAt`.

3. **`sessions`**
   - `id` (TEXT PK), `userId` (FK → `users.id` ON DELETE CASCADE), `tokenHash` (TEXT UNIQUE NOT NULL), `expiresAt` (TEXT NOT NULL), `lastActivityAt` (TEXT NOT NULL), `ipAddress` (TEXT), `userAgent` (TEXT), `createdAt` (TEXT NOT NULL).

3. **`document_revisions`** *(Each row represents a specific Revision of a controlled document; covers all 20+ required metadata fields)*
   - `id` (TEXT PK UUID)
   - `docNumber` (TEXT NOT NULL — e.g., `QM-MGT-001`)
   - `title` (TEXT NOT NULL — ชื่อเอกสาร)
   - `revisionNo` (TEXT NOT NULL — zero-padded 2-digit string e.g. `00`, `01`, `02`)
   - `docType` (TEXT NOT NULL — `QM | PM | WI | SD | FM | Other`)
   - `docSubtype` (TEXT NULL — required for `SD` and `FM`)
   - `category` (TEXT NOT NULL)
   - `status` (TEXT NOT NULL — one of 9 workflow states)
   - `recordedById` (FK → `users.id`), `recordedByName` (TEXT), `recordedAt` (TEXT NOT NULL)
   - `reviewedById` (FK → `users.id` NULL), `reviewedByName` (TEXT NULL), `reviewedAt` (TEXT NULL)
   - `approvedById` (FK → `users.id` NULL), `approvedByName` (TEXT NULL), `approvedAt` (TEXT NULL)
   - `effectiveDate` (TEXT NOT NULL — ISO `YYYY-MM-DD`, วันที่เริ่มใช้/วันประกาศใช้)
   - `nextReviewDate` (TEXT NOT NULL — ISO `YYYY-MM-DD`, กำหนดวันที่ทบทวนเอกสารครั้งถัดไป)
   - `lastEditedById` (FK → `users.id`), `lastEditedByName` (TEXT), `lastEditedAt` (TEXT NOT NULL)
   - `fileUrl` (TEXT NULL — internal virtual reference `/api/documents/:id/preview` for UI parity; never exposes raw disk path), `storedFileKey` (TEXT NULL — UUID filename in `./data/uploads/`), `originalFileName` (TEXT NULL), `fileMimeType` (TEXT NULL), `fileSizeBytes` (INTEGER NULL), `fileIv` (TEXT NULL), `fileAuthTag` (TEXT NULL), `fileSha256` (TEXT NULL)
   - `notes` (TEXT NULL — หมายเหตุ)
   - `rejectionReason` (TEXT NULL), `cancelledAt` (TEXT NULL), `cancelledById` (FK NULL), `destroyedAt` (TEXT NULL), `destroyedById` (FK NULL), `destructionNotes` (TEXT NULL)
   - `previousRevisionId` (TEXT NULL — links `Rev 01` back to `Rev 00`)
   - **Constraints & Indexes:**
     - `UNIQUE(docNumber, revisionNo)`
     - Partial unique index `CREATE UNIQUE INDEX idx_one_active_per_doc ON document_revisions(docNumber) WHERE status = 'ACTIVE'` *(enforces at DB level that at most one revision per document number is `ACTIVE` at any instant)*.
     - Partial unique index `CREATE UNIQUE INDEX idx_one_wip_per_doc ON document_revisions(docNumber) WHERE status IN ('DRAFT','PENDING_REVIEW','REVIEWED','PENDING_APPROVED','APPROVED','REJECTED')` *(Our call: `/documents/new` rejects existing `docNumber` and directs staff to "สร้าง Revision ใหม่" on the existing document; at most one open in-progress revision may exist per `docNumber` at a time to prevent competing revision numbers)*.
     - Indexes on `(status)`, `(docType, category)`, `(nextReviewDate)`, `(docNumber)`.

4. **`document_workflow_logs`** *(Powers "บันทึกการแก้ไข" timeline)*
   - `id` (TEXT PK), `revisionId` (FK → `document_revisions.id`), `docNumber` (TEXT), `revisionNo` (TEXT), `action` (`CREATE_DRAFT | CREATE_REVISION | SUBMIT_REVIEW | REVIEW_PASS | SUBMIT_APPROVE | APPROVE | REJECT | PUBLISH_ACTIVE | AUTO_CANCEL_PREVIOUS | MANUAL_CANCEL | CONFIRM_NO_CHANGE | DESTROY`), `fromStatus` (TEXT NULL), `toStatus` (TEXT NOT NULL), `actorId` (FK → `users.id`), `actorName` (TEXT), `comment` (TEXT NULL), `createdAt` (TEXT NOT NULL).

5. **`controlled_copies`** *(Powers "บันทึกการทำสำเนา" and Master List "แผนกที่มีสำเนาเอกสาร" column)*
   - `id` (TEXT PK), `revisionId` (FK → `document_revisions.id`), `copyNumber` (TEXT NOT NULL — เลขที่สำเนา e.g. `CP-01`), `copyCount` (INTEGER NOT NULL DEFAULT 1 — จำนวนชุด), `departmentOrLocation` (TEXT NOT NULL — แผนกหรือที่อยู่ผู้รับสำเนา), `recipientName` (TEXT NOT NULL — ผู้รับ), `copiedAt` (TEXT NOT NULL — ISO `YYYY-MM-DD`, วันที่ทำสำเนา), `recordedById` (FK → `users.id`), `notes` (TEXT NULL), `isActive` (INTEGER/BOOL NOT NULL DEFAULT 1 — automatically flipped to `0` on `previousRevisionId` when a newer revision is published to `ACTIVE`), `createdAt` (TEXT NOT NULL).

6. **`document_read_logs`** *(Powers "บันทึกการอ่านเอกสาร")*
   - `id` (TEXT PK), `revisionId` (FK → `document_revisions.id`), `userId` (FK → `users.id`), `userName` (TEXT NOT NULL), `department` (TEXT NULL), `actionType` (`VIEW | ACKNOWLEDGE` — opening viewer logs `VIEW`; user can optionally click "รับทราบเอกสาร" to upgrade/record `ACKNOWLEDGE`), `readAt` (TEXT NOT NULL).

7. **`review_alert_logs`** *(Anti-duplicate review alert tracker)*
   - `id` (TEXT PK), `revisionId` (FK → `document_revisions.id`), `thresholdDays` (INTEGER NOT NULL — e.g. `30`, `7`, `1`, or `-1` for overdue), `targetReviewDate` (TEXT NOT NULL — the `nextReviewDate` snapshot when alerted), `triggeredAt` (TEXT NOT NULL).
   - **Constraint:** `UNIQUE(revisionId, thresholdDays, targetReviewDate)` ensures each document revision only triggers each reminder threshold once per review cycle.

8. **`audit_logs`** *(Immutable append-only log for all security & business events)*
   - `id` (TEXT PK), `actorId` (TEXT NULL), `actorName` (TEXT NOT NULL), `actorRole` (TEXT NULL), `action` (TEXT NOT NULL — login, logout, failed login, create/edit doc, status transition, file upload/preview/download/denied download, copy log, read log, destroy, user/role/download-permission change, settings change, backup export), `entityType` (TEXT NOT NULL), `entityId` (TEXT NULL), `summary` (TEXT NOT NULL), `metadataJson` (TEXT NULL), `ipAddress` (TEXT NULL), `createdAt` (TEXT NOT NULL).

9. **`app_settings`** *(Singleton row `id = 1`)*
   - `id` (INTEGER PK DEFAULT 1), `maxUploadSizeMb` (INTEGER NOT NULL DEFAULT 25), `reviewReminderDaysJson` (TEXT NOT NULL DEFAULT '[30,7,1]'), `retentionYearsJson` (TEXT NOT NULL DEFAULT '{"QM":10,"PM":5,"WI":5,"SD":5,"FM":3,"Other":3}'), `updatedById` (TEXT NULL), `updatedAt` (TEXT NOT NULL).

### Date & Calendar Standard (Buddhist Era `พ.ศ.`)
- **Storage:** SQLite stores dates as ISO `YYYY-MM-DD` and timestamps as ISO-8601 UTC (evaluated in `Asia/Bangkok` timezone) for deterministic sorting, indexing, and retention-year arithmetic.
- **Display & PDF Exports:** All user-facing dates across tables, forms, tooltips, status badges, and exported Thai PDFs format strictly in Thai Buddhist Era **`DD/MM/BBBB`** (`+543` years, e.g., `09/12/2569`; timestamps `DD/MM/BBBB HH:mm`).
- **Date Inputs & Search Normalization:** Date pickers and inputs present/accept Buddhist Era (`DD/MM/BBBB`). Partial date search on `effectiveDate` and date filters accepts Buddhist Era strings (e.g., `09/12/2569`, `12/2569`, `2569`) as well as ISO `YYYY-MM-DD`, converting `พ.ศ.` years (`-543`) before matching stored ISO columns.

### Validation Rules (Friendly Thai Messages Only)
- No technical error codes, SQLite errors, or stack traces shown to end users.
- Mandatory fields on Create/Edit:
  - `เลขที่เอกสาร`: *"กรุณาระบุเลขที่เอกสาร"*
  - `ชื่อเอกสาร`: *"กรุณาระบุชื่อเอกสาร"*
  - `ประเภทเอกสารหลัก`: *"กรุณาเลือกประเภทเอกสารหลัก"*
  - `ประเภทย่อย` (when `docType` is `SD` or `FM`): *"กรุณาเลือกประเภทย่อยสำหรับเอกสารประเภทนี้"*
  - `หมวดหมู่`: *"กรุณาเลือกหมวดหมู่เอกสาร"*
  - `วันที่เริ่มใช้ / วันประกาศใช้`: *"กรุณาระบุวันที่เริ่มใช้เอกสาร"*
  - `วันที่ทบทวนครั้งถัดไป`: *"วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร"*
- File upload validation:
  - Allowed types: `PDF, DOC, DOCX, XLS, XLSX, JPG, PNG` verified by **both extension and magic bytes**. Mismatch returns *"รองรับเฉพาะไฟล์ PDF, Word (DOC/DOCX), Excel (XLS/XLSX) และรูปภาพ (JPG/PNG) เท่านั้น"*.
  - Size check against `app_settings.maxUploadSizeMb`: *"ไฟล์มีขนาดใหญ่เกินกว่าที่ระบบกำหนด (สูงสุด X MB)"*.

---

## 6. Workflow State Machine & 4-Role RBAC

### 9-State Document Lifecycle

```text
[DRAFT] ──ส่งทบทวน──▶ [PENDING_REVIEW] ──ทบทวนผ่าน──▶ [REVIEWED]
   ▲                         │                            │
   │                    (ตีกลับ)                       ส่งอนุมัติ
   │                         ▼                            ▼
   └──แก้ไขกลับเป็นร่าง── [REJECTED] ◀──(ไม่อนุมัติ)── [PENDING_APPROVED]
                                                          │
                                                       (อนุมัติ)
                                                          ▼
[DESTROYED] ◀──(ครบกำหนดปีตาม Settings)── [CANCELLED] ◀── [APPROVED] ──ประกาศใช้──▶ [ACTIVE]
                                                ▲                                      │
                                                └────(Rev ใหม่ประกาศใช้เป็น ACTIVE)─────┘
```

*(Note: Spec spelling `PENDING APPORVE` is normalized internally and in UI pills to `PENDING_APPROVED` / `PENDING APPROVED`.)*

### Exact Rules & Role Matrix

| Action / Transition | `ADMIN` | `APPROVER` | `EDITOR_REVIEWER` | `VIEWER` | Guards & Side Effects |
|---|---|---|---|---|---|
| View Master List / Search / View `ACTIVE` Docs | Yes | Yes | Yes | Yes | Auto-logs `document_read_logs` (`VIEW`) when opening viewer |
| View Non-Active Docs (`DRAFT`..`CANCELLED`) | Yes | Yes | Yes | No *(Our call: `VIEWER` sees only `ACTIVE` controlled docs)* | Prevents draft leakage |
| Create `DRAFT` / Edit `DRAFT` | Yes | No | Yes | No | Sets `recordedBy`, `lastEditedBy` |
| `DRAFT → PENDING_REVIEW` | Yes | No | Yes | No | Requires uploaded file or valid `fileUrl` |
| `PENDING_REVIEW → REVIEWED` or `REJECTED` | Yes | No | Yes | No | **Self-review guard:** `EDITOR_REVIEWER` cannot review their own `recordedById` doc (`ADMIN` can override with audit note); `REJECTED` requires reason |
| `REVIEWED → PENDING_APPROVED` | Yes | No | Yes | No | Sends to Approver queue |
| `PENDING_APPROVED → APPROVED` or `REJECTED` | Yes | Yes | No | No | Sets `approvedBy` + `approvedAt`; `REJECTED` requires reason |
| `REJECTED → DRAFT` | Yes | No | Yes | No | Re-opens rejected revision for editing |
| `APPROVED → ACTIVE` (บันทึกประกาศใช้) | Yes | No | Yes *(Proposed & agreed)* | No | Requires `effectiveDate` & `nextReviewDate > effectiveDate`. **Atomically** flips prior `ACTIVE` revision of same `docNumber` to `CANCELLED`, marks all `controlled_copies` of that `previousRevisionId` as `isActive = 0`, and logs `AUTO_CANCEL_PREVIOUS` |
| Edit an `ACTIVE` Document (Create New Revision) | Yes | No | Yes | No | Clones metadata into new `revisionNo` (`00 → 01`) in `DRAFT` with `previousRevisionId`; old `ACTIVE` remains live until new Rev is published |
| Review Due: **ยืนยันคงใช้ต่อ** (No Content Change) | Yes | Yes | Yes | No | Updates `nextReviewDate` on current `ACTIVE` revision without incrementing `revisionNo`; resets `review_alert_logs` applicability via new `targetReviewDate` |
| Log Controlled Copies (`controlled_copies`) | Yes | No | Yes | No | Aggregates unique departments from `isActive = 1` copies of the current `ACTIVE` revision onto Master List |
| `ACTIVE` or `APPROVED` → `CANCELLED` (Manual Cancel) | Yes | No | No | No | Requires `cancellationReason` (plain Thai check), sets `isActive = 0` on any copies of that revision, and logs `MANUAL_CANCEL` |
| `CANCELLED → DESTROYED` | Yes | No | No | No | **Retention Gate:** Allowed only when `today >= cancelledAt + retentionYears[docType]` from `app_settings`. **Physically deletes** `./data/uploads/<storedFileKey>.enc` from disk, clears `storedFileKey`/`fileUrl`/`fileIv`/`fileAuthTag`, and retains `originalFileName`, `fileSha256`, `destroyedAt`, `destroyedById`, `destructionNotes`, and all audit/revision rows permanently |
| Export Master List / Reports / Audit Log PDF | Yes | Yes | Yes | Master List only | Embedded Thai font PDF |
| Download Original File | Only if `canDownload=1` | Only if `canDownload=1` | Only if `canDownload=1` | Only if `canDownload=1` | Checked server-side on every request |
| User Management & System Settings / Backup | Yes | No | No | No | Full audit trail |

### Initial 4-Role User Bootstrap (Seeded Once When `users` Table Is Empty)
Configured via `.env` variables (with safe defaults in `.env.example` and `mustChangePassword = true` enforced by middleware on first login):
1. `ADMIN` (`INITIAL_ADMIN_USERNAME=admin`, `canDownload=true`)
2. `APPROVER` (`INITIAL_APPROVER_USERNAME=approver`, `canDownload=true`)
3. `EDITOR_REVIEWER` (`INITIAL_EDITOR_USERNAME=editor`, `canDownload=true`)
4. `VIEWER` (`INITIAL_VIEWER_USERNAME=viewer`, `canDownload=false`)

---

## 7. Functional Modules & API Surface

### 11 Modules / Routes
1. **`/login` & `/change-password`**: Username/password login, friendly error messages, rate-limit feedback, mandatory password change screen when `mustChangePassword = true`.
2. **`/` (Dashboard)**:
   - 5 KPI summary cards (`เอกสารทั้งหมด`, `ใช้งาน (ACTIVE)`, `รออนุมัติ`, `ครบกำหนดทบทวน`, `ยกเลิก`).
   - Breakdown strip by Quality Doc Type (`QM, PM, WI, SD, FM, Other`) linking directly to filtered views.
   - Quick action cards for pending approvals (`APPROVER`/`ADMIN`), pending reviews (`EDITOR_REVIEWER`), and due/overdue alerts.
3. **`/master-list` (ทะเบียนเอกสาร)**:
   - Strictly filters `status = 'ACTIVE'`, groupable/filterable by `docType` and `category`.
   - Columns: `เลขที่เอกสาร`, `ชื่อเอกสาร`, `ครั้งที่แก้ไข (Rev)`, `วันประกาศใช้` (`DD/MM/BBBB` พ.ศ.), `ประเภทเอกสารหลัก`, `ประเภทย่อย`, `หมวดหมู่`, `แผนกที่มีสำเนาเอกสาร` (live aggregated distinct list strictly from `isActive = 1` `controlled_copies` of the current `ACTIVE` `revisionId` — obsolete copies from prior cancelled revisions are excluded).
   - Partial Search across `docNumber`, `title`, `docType`, `category`, `recordedBy/reviewedBy/approvedBy`, `status`, and `effectiveDate` (supporting `DD/MM/BBBB` พ.ศ. search); multi-column Sort; Pagination (`20/50/100`); **Export PDF** button (clean Thai rendering with พ.ศ. dates).
4. **`/documents/[id]` & `/documents/new` (รายละเอียด / เพิ่ม-แก้ไขเอกสาร)**:
   - Full metadata view, inline **Secure Document Viewer** (`PDF.js` canvas / image / HTML Word / Excel table), dynamic watermark when `canDownload = false`, Download button (hidden/disabled & server-blocked if `canDownload = false`), explicit **"รับทราบเอกสาร" (Acknowledge)** button alongside automatic `VIEW` log, Workflow action buttons by role & state, Upload new file (when `DRAFT`), "สร้าง Revision ใหม่" (when `ACTIVE`), and full Revision History timeline. (When `status === 'DESTROYED'`, displays destruction proof metadata instead of the viewer.)
5. **`/publications` (บันทึกประกาศใช้)**: Lists `APPROVED` revisions ready to publish; form sets `effectiveDate` & `nextReviewDate` (พ.ศ.) and runs atomic `APPROVED → ACTIVE` + prior `ACTIVE → CANCELLED` + prior `controlled_copies.isActive = 0`.
6. **`/revisions` (บันทึกการแก้ไข)**: Filterable chronological ledger of `document_workflow_logs` showing new revision creation, review, approval, rejection, manual cancellation, destruction, and automatic prior-revision cancellation.
7. **`/copies` (บันทึกการทำสำเนา)**: Form & registry for `copyNumber`, `copyCount`, `departmentOrLocation`, `recipientName`, `copiedAt` linked to `ACTIVE` documents; feeds Master List instantly. When an `ACTIVE` revision has a `previousRevisionId` with prior copies, displays a clear reminder banner/panel (*"แผนกที่เคยถือสำเนาฉบับก่อนหน้า — รอเก็บคืนและแจกฉบับใหม่ทดแทน"*) with 1-click prefill to issue replacement copies for the new revision.
8. **`/reads` (บันทึกการอ่านเอกสาร)**: Searchable log of `document_read_logs` by document/revision, user, department, `VIEW`/`ACKNOWLEDGE` type, and พ.ศ. timestamp (`DD/MM/BBBB HH:mm`).
9. **`/cancellations` (บันทึกยกเลิก/ทำลายเอกสาร)**: Lists `CANCELLED` (and `DESTROYED` history) revisions, showing live eligibility countdown (`ครบกำหนดทำลายวันที่ DD/MM/BBBB` พ.ศ.) computed from `app_settings.retentionYearsJson[docType]` and locking the "บันทึกทำลาย (DESTROYED)" action until due date arrives (`ADMIN` only, with explicit confirmation warning that the encrypted file on disk will be permanently deleted while registry/audit history remains).
10. **`/review-due` (เอกสารครบกำหนดทบทวน)**: Lists `ACTIVE` documents approaching or past `nextReviewDate` using `app_settings.reviewReminderDaysJson` (default `[30, 7, 1]`), persists idempotent `review_alert_logs` records (anti-duplicate), and provides 1-click **"ยืนยันคงใช้ต่อ"** or **"เปิด Revision ใหม่"**.
11. **`/reports` (รายงาน / พิมพ์)**:
    - Printable / Thai PDF Export views for: (a) Document Count by Status, (b) Document Count by Type/Category, (c) Filtered Document List, and (d) **Audit Log Table** capturing all critical user actions.
12. **`/admin/users` (User Management — requires `users:manage`)**: Create/edit/deactivate users, reset passwords (sets `mustChangePassword = true`), assign **any system or custom Role** dynamically loaded from `roles`, and toggle per-user `canDownload` switch.
13. **`/admin/rbac` (จัดการสิทธิ์ RBAC — requires `rbac:manage`)**: Manage Role & Permission Matrix (`22` capabilities grouped into Document View/Lifecycle, Copies/Reads, Reports/Audit, Admin/Settings), create/edit/delete custom Roles (cannot delete a Role currently assigned to users; `ADMIN` retains protected `rbac:manage` & `users:manage`), and reset system Roles back to default permissions.
14. **`/settings` (Settings & Backup — requires `settings:manage` / `backup:export`)**: Configure `maxUploadSizeMb`, `reviewReminderDays` (e.g., `30,7,1`), `retentionYears` per document type (`QM, PM, WI, SD, FM, Other`), 1-click **Export Backup (.zip)** download, and built-in **คู่มือการใช้งานย่อ (Thai Quick Manual)** accessible to all roles via help drawer/section.

### API Endpoints (Next.js Route Handlers under `/api/**`)
- `GET /api/health` → `{ status: "ok", db: "connected" }` (unauthenticated liveness check for Docker & Caddy).
- `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/change-password`, `GET /api/auth/me`.
- `GET /api/dashboard`.
- `GET / POST /api/documents`, `GET / PATCH /api/documents/[id]`.
- `POST /api/documents/[id]/transition` (handles all 9-state transitions + atomic publish + confirm-no-change + destroy).
- `POST /api/documents/[id]/revise` (creates `Rev N+1` in `DRAFT`).
- `POST /api/documents/[id]/upload` (encrypted stream write), `GET /api/documents/[id]/preview` (returns `410 Gone` if `DESTROYED`; otherwise decrypts in memory → safe preview payload + watermark metadata + logs `VIEW`), `GET /api/documents/[id]/download` (returns `410 Gone` if `DESTROYED`; enforces `canDownload = true` + logs audit).
- `GET / POST /api/copies`, `PATCH /api/copies/[id]`.
- `GET / POST /api/reads`.
- `GET /api/review-due` (computes due items & idempotently records `review_alert_logs`).
- `GET /api/reports` & `GET /api/reports/pdf` (generates Thai PDF for Master List & Reports).
- `GET / POST /api/admin/users`, `PATCH / DELETE /api/admin/users/[id]`.
- `GET / POST /api/admin/roles`, `PATCH / DELETE /api/admin/roles/[code]`, `POST /api/admin/roles/[code]/reset`.
- `GET / PATCH /api/settings`, `POST /api/admin/backup/export`.

---

## 8. UI & Visual Design System (`DocuPulse`)

- **Brand Identity:** **DocuPulse** (*Quality Document Control System*) with custom geometric pulse-on-document SVG logo mark (`#142B46` rounded square framing crisp document outline + `#28C8C8` diagnostic pulse wave + `#C32B83` accent dot). Zero external brand marks.
- **Dual Mode (Light Default + Dark Toggle):**
  - Default on initial visit: **Light Mode** (`data-theme="light"`), stored in `localStorage` (`docupulse-theme`), applied via inline `<head>` script before hydration to prevent theme flicker.
  - **Light Mode:** Soft `#F4F8FF` / `#EEF4FA` canvas, frosted white glass cards (`rgba(255,255,255,0.82)`, `backdrop-filter: blur(18px)`, `1px solid #DCE5EF`), `#142B46` primary text, `#12A6A0` Teal primary buttons & active states, `#C32B83` Magenta strictly on urgent/approval/overdue badges (`≤ 10%`), `#28C8C8` subtle highlights (`≤ 3%`). Never `#F7F4EF`.
  - **Dark Mode:** `#091728 → #142B46` gradient canvas with restrained Teal/Magenta ambient glow behind dark frosted glass cards (`rgba(20,43,70,0.62)`, `1px solid rgba(232,237,242,0.14)`), `#FFFFFF` / `#E8EDF2` crisp typography.
- **Typography:** `Manrope` for English/document codes/KPI numbers + `IBM Plex Sans Thai` for Thai copy (`line-height: 1.35`).
- **Responsive Navigation (Mobile-First):**
  - **Desktop (`≥ 1024px`):** **Collapsible Left Sidebar** toggling smoothly between `225px` (3 clean groups covering all 9 menu items + footer `User Management` / `Settings`, persisted in `localStorage`) and `64px` (Icon Rail with Lucide SVG icons + tooltips) + persistent **Top Command Bar** (`Ctrl + K` Global Search, Light/Dark switcher, User profile pill).
  - **Mobile / Tablet (`< 1024px`):** Compact top header + search bar + stacked glass cards + **Floating Glass Bottom Dock** (Dashboard, Master List, Central `+ / Quick Action`, Review Due, and `เมนูทั้งหมด` Drawer exposing all 9 modules + Admin/Settings).
- **UX States:** Skeleton glass loaders for every table/card fetch, contextual Empty States with action hints, and non-blocking Toast notifications in friendly Thai.

---

## 9. Security Architecture (Confidential Data Protection)

1. **Transport Security:**
   - **Windows LAN:** Bundled **Caddy** listens on `:443` with `tls internal`, redirecting `:80 → :443` and reverse-proxying to `127.0.0.1:3000` with `X-Forwarded-Proto: https`. Clients on LAN install Caddy's `root.crt` once (or accept the internal cert) so credentials and documents never traverse Wi-Fi/LAN in plaintext.
   - **Synology NAS:** **Synology DSM Reverse Proxy** terminates HTTPS `:443` and proxies to `127.0.0.1:3000` with `X-Forwarded-Proto: https`.
2. **Session & Request Hardening:**
   - Cookies set with `HttpOnly; Secure; SameSite=Lax; Path=/` (when behind HTTPS proxy; optional `COOKIE_SECURE=false` ONLY for local `localhost` HTTP dev testing).
   - Strict `Origin` / `Referer` verification on mutating requests (`POST`, `PATCH`, `DELETE`).
   - Login throttling: 5 consecutive failed attempts lock the account for 15 minutes and log `LOGIN_LOCKED` to `audit_logs`.
   - Idle session expiry (default 60 minutes, configurable via `SESSION_IDLE_MINUTES`) and absolute max lifetime (12 hours).
   - Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, strict `CSP` allowing `'self'` + PDF.js blob/worker).
3. **At-Rest Encryption & Viewer Enforcement (Approved Option 1A — Lightweight Portability):**
   - Uploaded documents are encrypted with **AES-256-GCM** using `FILE_ENCRYPTION_KEY` (32-byte hex secret stored only in `.env`, never in DB) with unique per-file 12-byte IV and auth tag before writing to `./data/uploads/<uuid>.enc`.
   - `GET /api/documents/[id]/preview` returns HTTP `410 Gone` if `status === 'DESTROYED'`; otherwise sets `Cache-Control: no-store, private` and streams decrypted preview payloads to the DocuPulse in-app viewer (`PDF.js` canvas / inline image / server-sanitized DOCX & XLSX HTML) with a **diagonal translucent watermark** (`<FullName> · <Username> · <DD/MM/BBBB HH:mm>`) whenever `user.canDownload === false` (plus `user-select: none` and context-menu suppression). This approach was chosen to stay within the `≤ 384 MB` Synology container limit without external native PDF rasterizers (accepting browser DevTools network inspection as an explicit web-viewer trade-off).
   - `GET /api/documents/[id]/download` enforces `user.canDownload === true` server-side; unauthorized requests return HTTP `403` in friendly Thai and record `DOWNLOAD_DENIED` in `audit_logs`.

---

## 10. Deployment, Backup & Recovery

### Dual-Target Deployment Parity (Matching `Peak Dashboard`)

| Aspect | Windows LAN (Primary) | Synology NAS (Secondary — `Peak Dashboard` Parity) |
|---|---|---|
| **App Process** | Node.js production server bound to `127.0.0.1:3000` | `Dockerfile` (`node:22-alpine`, `USER node`, `EXPOSE 3000`, `HEALTHCHECK /api/health`) |
| **Compose / Service** | `scripts/start-windows-lan.ps1` + Windows Task Scheduler startup | `docker-compose.yml` (`container_name: docupulse-app`, `127.0.0.1:${APP_PORT:-3000}:3000`, `mem_limit: 384m`) |
| **HTTPS Proxy** | Bundled `caddy.exe` + `deploy/Caddyfile` (`:443 tls internal`) | Synology DSM Control Panel → Reverse Proxy (`:443` + `X-Forwarded-Proto: https`) |
| **Data Folder** | `./data/` (`db/`, `uploads/`, `backups/`) outside OneDrive | `./data:/app/data` under `/volume1/docker/docupulse/data` |
| **Docs** | `docs/WINDOWS_LAN_DEPLOY.md` | `docs/SYNOLOGY_DEPLOY.md` |

### Atomic Backup & Recovery Strategy
- **Zero-Corruption SQLite Snapshot:** Every backup (scheduled or manual via Settings) executes SQLite `VACUUM INTO '<temp-db-snapshot>'` to produce a consistent standalone database file without blocking active readers/writers, packages it together with `./data/uploads/` and a `manifest.json` (app version, timestamp, SHA-256 checksums) into an atomic `.zip` (`docupulse-backup-YYYYMMDD-HHMMSS.zip`, `.tmp` → rename pattern from `Peak Dashboard`'s `backup-db.sh`).
- **Automated Schedule & Retention:**
  - Windows: `scripts/backup-windows.ps1` via Windows Task Scheduler daily at `02:00`, retaining `30` days (`RETENTION_DAYS=30`) + optional copy path to Synology/external drive.
  - Synology: `scripts/backup-synology.sh` via DSM Task Scheduler daily at `02:00`, paired with **Synology Hyper Backup** for off-NAS/3-2-1 redundancy.
  - Manual: `ADMIN` 1-click download in **Settings → Backup**.
- **Key Custody Warning:** `FILE_ENCRYPTION_KEY` is excluded from automated `.zip` backups so stolen backups cannot be decrypted without the key. Admin stores `.env` / `FILE_ENCRYPTION_KEY` in an offline password manager/vault; restoring onto a new machine requires restoring both the `.zip` into `./data/` and the matching `FILE_ENCRYPTION_KEY` in `.env`.
- **Restore Runbook:** Documented in both deployment guides (stop server/container → replace `./data/db/` and `./data/uploads/` from verified backup → verify `.env` `FILE_ENCRYPTION_KEY` → start server → verify `/api/health` and sample document preview).

---

## 11. What's Left to the Builder

The planning/implementation team has freedom to finalize:
- Exact npm package versions (`next`, `drizzle-orm`, `@libsql/client`, `pdfmake`/`pdf-lib`, `pdfjs-dist`, `mammoth`, `xlsx`, `lucide-react`, `vitest`, `playwright`).
- Internal `src/` folder organization, Drizzle schema & migration filenames, and component decomposition.
- Detailed Vitest unit/integration test cases and Playwright smoke test structure.
- Micro-animation curves, exact responsive breakpoints beyond `< 1024px` / `≥ 1024px`, and PDF column-width tuning for Thai text wrapping.
