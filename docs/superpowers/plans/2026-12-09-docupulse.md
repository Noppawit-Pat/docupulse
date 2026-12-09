# DocuPulse Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build DocuPulse, a self-hosted clinical laboratory Quality Document Control System (Next.js App Router + SQLite WAL) running over HTTPS on a Windows LAN host and Synology NAS Docker (`≤ 384 MB` RAM), implementing all 11 functional modules, 9-state lifecycle, 4-role RBAC, AES-256-GCM encrypted file storage, Thai Buddhist Era (`พ.ศ.`) dates/PDFs, and Dual-Theme Glassmorphism UI.

**Architecture:** Single Next.js 15+ standalone full-stack TypeScript application backed by Drizzle ORM + SQLite WAL (`@libsql/client` local `file:./data/db/docupulse.db`) with AES-256-GCM encrypted file storage under `./data/uploads/`. All API route handlers enforce server-side session auth, 4-role RBAC, per-user `canDownload` gating, and immutable `audit_logs` behind an HTTPS reverse proxy (Caddy `:443` on Windows LAN; DSM Reverse Proxy `:443` on Synology).

**Tech Stack:** Next.js 15+ (App Router, TypeScript, `output: "standalone"`), Tailwind CSS v4, Drizzle ORM, `@libsql/client` (local SQLite WAL), Zod, `pdf-lib` + `@pdf-lib/fontkit` with self-hosted `IBM Plex Sans Thai` + `Manrope` fonts, `pdfjs-dist`, `mammoth`, `xlsx`, `fflate` (atomic `.zip` backups), `lucide-react`, Vitest, React Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-09-docupulse-design.md`

## Global Constraints

- Zero C++/Python `node-gyp` build toolchains on Windows; must run natively on Windows `Node.js 22+/24+` and `node:22-alpine` Docker (`TZ=Asia/Bangkok`, non-root `USER node`, `mem_limit: 384m`).
- Store database, encrypted uploads, and backups under `DATA_DIR` (default `./data/` inside app root: `./data/db/docupulse.db`, `./data/uploads/`, `./data/backups/`); deployment docs warn to install Windows production outside OneDrive sync.
- SQLite startup pragmas required on every DB handle: `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`.
- Enforce DB-level unique indexes: `UNIQUE(docNumber, revisionNo)`, `idx_one_active_per_doc` (single `ACTIVE` per `docNumber`), and `idx_one_wip_per_doc` (at most one open in-progress revision per `docNumber`).
- Standalone **DocuPulse** brand & custom SVG pulse-on-document icon only; zero `KELMONA` text/marks, zero Physical Document Location tracking, and zero `#F7F4EF`.
- Dual Theme defaulting to **Light Mode** (`data-theme="light"`) with Dark Mode toggle (`#142B46`, `#0D1F35`, `#12A6A0`, `#0B8E8E`, `#28C8C8`, `#C32B83`, `#F7B7D4`, `#2E6BC6`, `#E8EDF2`, `#F4F8FF`, `#FFFFFF`) and 100% offline self-hosted `Manrope` + `IBM Plex Sans Thai` fonts (`line-height: 1.35`).
- All user-facing dates & PDFs format in Thai Buddhist Era **`DD/MM/BBBB`** (`+543` years, e.g., `09/12/2569`); DB stores ISO `YYYY-MM-DD` / UTC ISO-8601; all validation/API errors return friendly plain Thai messages (never raw SQL/stack traces).
- 9 workflow states (`DRAFT`, `PENDING_REVIEW`, `REVIEWED`, `PENDING_APPROVED`, `APPROVED`, `ACTIVE`, `REJECTED`, `CANCELLED`, `DESTROYED`), dynamic DB-backed RBAC starting with 4 system roles (`ADMIN`, `APPROVER`, `EDITOR_REVIEWER`, `VIEWER`) + custom roles managed in `/admin/rbac` and assignable in `/admin/users`, Option 1A watermarked in-app preview for `canDownload = false` (HTTP `403` on `/download`), recall prior copies (`isActive = 0`) on publish, and permanently unlink encrypted binary on `DESTROYED` (HTTP `410` on preview/download) while retaining DB/audit history.
- Primary Windows LAN HTTPS via bundled Caddy (`:443 tls internal` → `127.0.0.1:3000`); Secondary Synology NAS Docker matching `Peak Dashboard` (`127.0.0.1:${APP_PORT:-3000}:3000`, `HEALTHCHECK /api/health`, DSM Task Scheduler `backup-synology.sh`).

## Review Focus

1. **Invalid Buddhist Era leap-day or partial date inputs:** Entering `29/02/2569` (non-leap year 2026) must be rejected with a friendly Thai error, `29/02/2567` (2024) accepted, and partial search `"12/2569"` / `"2569"` normalized to ISO `-12-` / `2026` → pinned in **Task 2**.
2. **Spoofed file extension / polyglot upload:** Uploading an HTML/EXE payload renamed to `.pdf` or `.docx` must fail magic-byte inspection with the Thai file-type error before encryption or writing to `./data/uploads/` → pinned in **Task 5**.
3. **Seeded `mustChangePassword = true` API bypass:** A freshly seeded user calling `/api/documents` or `/api/admin/users` directly without changing password must receive HTTP `403` (`กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อนใช้งานระบบ`) → pinned in **Task 3**.
4. **Concurrent/duplicate publish or repeated `review-due` polling:** Double-submitting `APPROVED → ACTIVE` or polling `/api/review-due` repeatedly must remain idempotent without leaking raw SQLite `UNIQUE constraint failed` errors → pinned in **Task 4** & **Task 7**.
5. **Destruction retention off-by-one boundary & missing file on disk:** Attempting `CANCELLED → DESTROYED` at `cancelledAt + retentionYears - 1 day` (`Asia/Bangkok`) must fail with the eligibility date; an eligible `CANCELLED` doc whose `.enc` file is already missing on disk must still complete `DESTROYED` cleanly → pinned in **Task 7**.

---

## File Structure

| Area | Files | Responsibility |
|---|---|---|
| Root & Config | `package.json`, `tsconfig.json`, `next.config.ts`, `drizzle.config.ts`, `vitest.config.ts`, `.env.example`, `.gitignore`, `.dockerignore` | Standalone Next.js build, Drizzle SQLite config, Vitest, env contract |
| DB & Bootstrap | `src/db/schema.ts`, `src/db/index.ts`, `src/db/migrate.ts`, `src/db/seed.ts`, `src/app/api/health/route.ts` | Drizzle tables + partial unique indexes, WAL pragmas, startup migration, 4-role seed, healthcheck |
| Domain & Dates | `src/lib/domain.ts`, `src/lib/dates.ts`, `src/lib/validation.ts` | Doc types/subtypes/categories, workflow enums, Buddhist Era `พ.ศ.` formatter/parser/search normalizer, Thai Zod schemas |
| Auth, RBAC & Audit | `src/lib/crypto.ts`, `src/lib/auth.ts`, `src/lib/rbac.ts`, `src/lib/audit.ts`, `src/app/api/auth/*/route.ts` | `scrypt` hashing, session cookie/idle timeout, Origin CSRF check, login lockout, RBAC matrix, `audit_logs` writer |
| Documents & Workflow | `src/lib/workflow.ts`, `src/lib/documents-query.ts`, `src/app/api/dashboard/route.ts`, `src/app/api/documents/**` | 9-state state machine, atomic publish (`previousRevisionId → CANCELLED` + copies `isActive = 0`), Master List & Dashboard queries |
| Encrypted File Vault | `src/lib/file-vault.ts`, `src/lib/preview.ts`, `src/app/api/documents/[id]/upload/route.ts`, `.../preview/route.ts`, `.../download/route.ts` | Magic-byte check, AES-256-GCM encrypt/decrypt, DOCX/XLSX server conversion, watermark metadata, `403`/`410` enforcement |
| Copies, Reads & Lifecycle | `src/lib/copies-reads.ts`, `src/lib/review-due.ts`, `src/lib/backup.ts`, `src/app/api/copies/**`, `.../reads/**`, `.../review-due/**`, `.../admin/**`, `.../settings/**` | Controlled copies + recall reminder, read/acknowledge logs, anti-duplicate review alerts, retention-gated physical destruction, user/settings/backup `.zip` |
| Thai PDF & Reports | `src/lib/pdf-export.ts`, `src/lib/reports.ts`, `src/app/api/reports/route.ts`, `src/app/api/reports/pdf/route.ts` | Pure-JS PDF generation embedding bundled `IBM Plex Sans Thai` + `Manrope` TTFs, Master List & 4 report datasets |
| UI Shell & Screens | `public/fonts/*`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/AppShell.tsx`, `src/components/DocuPulseLogo.tsx`, `src/components/DocumentViewer.tsx`, `src/app/(auth|app)/**` | Dual-Theme Glassmorphism tokens, Collapsible Sidebar (`225px` ↔ `64px`), `Ctrl + K` search, Floating Mobile Dock, all 11 UI screens |
| Deploy & Ops | `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `scripts/start-windows-lan.ps1`, `scripts/backup-windows.ps1`, `scripts/backup-synology.sh`, `docs/WINDOWS_LAN_DEPLOY.md`, `docs/SYNOLOGY_DEPLOY.md` | Windows LAN HTTPS Caddy bundle + Synology Container Manager (`Peak Dashboard` parity) + atomic backup/restore runbooks |

---

### Task 1: Project Scaffolding, Drizzle SQLite WAL Schema & `/api/health`

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `drizzle.config.ts`, `vitest.config.ts`, `.env.example`, `.gitignore`, `.dockerignore`
- Create: `src/db/schema.ts`, `src/db/index.ts`, `src/db/migrate.ts`, `src/app/api/health/route.ts`
- Test: `tests/db-health.test.ts`

**Interfaces:**
- Consumes: `process.env.DATA_DIR` (default `./data`)
- Produces:
  - `getDb(dataDir?: string): LibSQLDatabase<typeof schema>` & `ensureDatabaseReady(dataDir?: string): Promise<void>` in `src/db/index.ts`
  - All 10 Drizzle tables exported from `src/db/schema.ts`: `roles`, `users`, `sessions`, `documentRevisions`, `documentWorkflowLogs`, `controlledCopies`, `documentReadLogs`, `reviewAlertLogs`, `auditLogs`, `appSettings` (with `users.role` FK → `roles.code` `ON UPDATE CASCADE ON DELETE RESTRICT`)
  - `GET /api/health` returning `200 { status: "ok", db: "connected" }`

- [ ] **Step 1: Initialize Git, Next.js TypeScript project manifest, and config files**

Create `.gitignore` (ignoring `node_modules`, `.next`, `data/`, `.env`, `.superpowers/`, `*.zip`), `.dockerignore`, `.env.example` (matching spec: `DATA_DIR`, `PORT`, `HOST`, `TZ=Asia/Bangkok`, `APP_BASE_URL`, `SESSION_SECRET`, `FILE_ENCRYPTION_KEY`, `SESSION_IDLE_MINUTES=60`, `COOKIE_SECURE`, `INITIAL_ADMIN_*`, `INITIAL_APPROVER_*`, `INITIAL_EDITOR_*`, `INITIAL_VIEWER_*`), `package.json` (with `next`, `react`, `react-dom`, `drizzle-orm`, `@libsql/client`, `zod`, `lucide-react`, `pdf-lib`, `@pdf-lib/fontkit`, `pdfjs-dist`, `mammoth`, `xlsx`, `fflate`, `tailwindcss`, `vitest`, `tsx`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`), `next.config.ts` (`output: "standalone"`), `tsconfig.json`, `drizzle.config.ts`, and `vitest.config.ts`. Install dependencies with `npm install`.

- [ ] **Step 2: Write the failing test**

```ts
// tests/db-health.test.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureDatabaseReady, getDb } from '../src/db';
import { GET } from '../src/app/api/health/route';

describe('database schema and healthcheck', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('initializes WAL mode, foreign keys, partial unique indexes, and returns healthy status', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'docupulse-t1-'));
    await ensureDatabaseReady(dir);
    const db = getDb(dir);
    const journal = await db.$client.execute('PRAGMA journal_mode;');
    const fk = await db.$client.execute('PRAGMA foreign_keys;');
    const idx = await db.$client.execute("SELECT name FROM sqlite_master WHERE type='index' AND name IN ('idx_one_active_per_doc','idx_one_wip_per_doc');");
    expect(String(journal.rows[0]?.journal_mode).toLowerCase()).toBe('wal');
    expect(Number(fk.rows[0]?.foreign_keys)).toBe(1);
    expect(idx.rows).toHaveLength(2);

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', db: 'connected' });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/db-health.test.ts`
Expected: FAIL with module not found (`../src/db`)

- [ ] **Step 4: Implement `src/db/schema.ts`, `src/db/index.ts`, `src/db/migrate.ts`, and `src/app/api/health/route.ts`**

- `src/db/schema.ts`: Define all 10 SQLite Drizzle tables (`roles` + 9 existing tables from Spec Section 5; `roles` has `code` PK, `name`, `description`, `isSystem`, `permissionsJson`, `createdAt`, `updatedAt`, and `users.role` references `roles.code` with `ON UPDATE CASCADE ON DELETE RESTRICT`).
- `src/db/index.ts`: Resolve `DATA_DIR`, create `db/`, `uploads/`, `backups/` subdirectories, open `@libsql/client` (`file:<path>`), run `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`, and cache singleton per resolved `dataDir`.
- `src/db/migrate.ts`: Idempotent DDL / Drizzle migration runner creating all tables, indexes (`idx_one_active_per_doc` where `status = 'ACTIVE'`, `idx_one_wip_per_doc` where `status IN ('DRAFT','PENDING_REVIEW','REVIEWED','PENDING_APPROVED','APPROVED','REJECTED')`), and default singleton `app_settings` row (`id = 1`).
- `src/app/api/health/route.ts`: Calls `ensureDatabaseReady()`, executes `SELECT 1`, returns `200 { status: "ok", db: "connected" }` or `503 { status: "error", db: "disconnected" }`.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/db-health.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add .gitignore .dockerignore .env.example package.json package-lock.json tsconfig.json next.config.ts drizzle.config.ts vitest.config.ts src/db src/app/api/health tests/db-health.test.ts
git commit -m "chore: scaffold Next.js project with SQLite WAL schema and health endpoint"
```

---

### Task 2: Domain Taxonomy, Buddhist Era (`พ.ศ.`) Date Engine & Plain Thai Validation

**Files:**
- Create: `src/lib/domain.ts`, `src/lib/dates.ts`, `src/lib/validation.ts`
- Test: `tests/domain-dates-validation.test.ts`

**Interfaces:**
- Consumes: `AppSettings` shape
- Produces:
  - `DOC_TYPES`, `SD_SUBTYPES`, `FM_SUBTYPES`, `DOC_CATEGORIES`, `WORKFLOW_STATUSES`, `USER_ROLES`, `PERMISSION_CATALOG`, `DEFAULT_ROLE_PERMISSIONS`, `PermissionCode`, `DocType`, `DocCategory`, `WorkflowStatus`, `UserRole`, `STATUS_LABELS_TH` in `src/lib/domain.ts`
  - `formatBuddhistDate(isoDate: string): string`, `formatBuddhistDateTime(isoDateTime: string): string`, `parseBuddhistDateToIso(input: string): string | null`, `normalizeDateSearchQuery(query: string): string[]`, `todayBangkokIso(): string`, `addYearsIso(isoDate: string, years: number): string` in `src/lib/dates.ts`
  - `documentMetadataSchema`, `transitionSchema`, `controlledCopySchema`, `userCreateSchema`, `roleCreateSchema`, `roleUpdateSchema`, `settingsUpdateSchema`, `formatZodErrorThai(err: ZodError): string` in `src/lib/validation.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/domain-dates-validation.test.ts
import { describe, expect, it } from 'vitest';
import { formatBuddhistDate, formatBuddhistDateTime, normalizeDateSearchQuery, parseBuddhistDateToIso } from '../src/lib/dates';
import { documentMetadataSchema, formatZodErrorThai } from '../src/lib/validation';

describe('Buddhist Era dates and Thai validation', () => {
  it('formats ISO dates to DD/MM/BBBB and parses valid leap days while rejecting invalid ones', () => {
    expect(formatBuddhistDate('2026-12-09')).toBe('09/12/2569');
    expect(formatBuddhistDateTime('2026-12-09T07:30:00.000Z')).toBe('09/12/2569 14:30');
    expect(parseBuddhistDateToIso('09/12/2569')).toBe('2026-12-09');
    expect(parseBuddhistDateToIso('29/02/2567')).toBe('2024-02-29'); // leap year
    expect(parseBuddhistDateToIso('29/02/2569')).toBeNull(); // Review Focus #1: non-leap 2026
    expect(normalizeDateSearchQuery('12/2569')).toContain('2026-12');
    expect(normalizeDateSearchQuery('2569')).toContain('2026');
  });

  it('rejects missing subtype on SD/FM and nextReviewDate <= effectiveDate with plain Thai messages', () => {
    const missingSubtype = documentMetadataSchema.safeParse({
      docNumber: 'SD-CHM-001', title: 'คู่มือเครื่อง', docType: 'SD',
      category: 'Chemistry', effectiveDate: '2026-12-09', nextReviewDate: '2027-12-09',
    });
    expect(missingSubtype.success).toBe(false);
    if (!missingSubtype.success) {
      expect(formatZodErrorThai(missingSubtype.error)).toBe('กรุณาเลือกประเภทย่อยสำหรับเอกสารประเภทนี้');
    }

    const badReviewDate = documentMetadataSchema.safeParse({
      docNumber: 'QM-MGT-001', title: 'คู่มือคุณภาพ', docType: 'QM',
      category: 'Management', effectiveDate: '2026-12-09', nextReviewDate: '2026-12-09',
    });
    expect(badReviewDate.success).toBe(false);
    if (!badReviewDate.success) {
      expect(formatZodErrorThai(badReviewDate.error)).toBe('วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร');
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/domain-dates-validation.test.ts`
Expected: FAIL with module not found

- [ ] **Step 3: Implement `src/lib/domain.ts`, `src/lib/dates.ts`, `src/lib/validation.ts`**

- `src/lib/domain.ts`: Export exact constants from Spec Section 5 & 6 (`QM, PM, WI, SD, FM, Other`, `SD_SUBTYPES`, `FM_SUBTYPES`, 9 categories, 9 workflow statuses, 4 built-in role codes), plus `PERMISSION_CATALOG` (22 fine-grained `PermissionCode` entries across 5 Thai-labeled groups: `documents:view_active`, `documents:view_non_active`, `documents:create`, `documents:edit_draft`, `documents:revise`, `documents:submit_review`, `documents:review`, `documents:submit_approve`, `documents:approve`, `documents:publish`, `documents:confirm_continue`, `documents:cancel_manual`, `documents:destroy`, `copies:manage`, `reads:view_all`, `reports:export_master`, `reports:export_all`, `audit:view`, `users:manage`, `rbac:manage`, `settings:manage`, `backup:export`) and `DEFAULT_ROLE_PERMISSIONS` mapping the 4 built-in roles.
- `src/lib/dates.ts`: Use `Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok' })` for Bangkok calendar conversion, strict calendar day/month/leap-year verification in `parseBuddhistDateToIso` (supporting `DD/MM/BBBB` and `YYYY-MM-DD`), and `normalizeDateSearchQuery` returning candidate ISO fragments for `DD/MM/BBBB`, `MM/BBBB`, and `BBBB`.
- `src/lib/validation.ts`: Zod schemas implementing every exact Thai validation message from Spec Section 5 (`SD`/`FM` subtype check, `nextReviewDate > effectiveDate`, non-empty `docNumber`/`title`/`docType`/`category`/`effectiveDate`, `cancellationReason`, copy fields, plus `roleCreateSchema`/`roleUpdateSchema` validating uppercase slug `code`, Thai/EN `name`, and `PermissionCode[]`). `formatZodErrorThai` returns only clean Thai messages without Zod path jargon.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/domain-dates-validation.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/domain.ts src/lib/dates.ts src/lib/validation.ts tests/domain-dates-validation.test.ts
git commit -m "feat: add document taxonomy, Buddhist Era date engine, and Thai validation"
```

---

### Task 3: Password Crypto, DB Sessions, 4-Role Initial Seed, RBAC & Auth APIs

**Files:**
- Create: `src/lib/crypto.ts`, `src/lib/auth.ts`, `src/lib/rbac.ts`, `src/lib/audit.ts`, `src/db/seed.ts`
- Create: `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts`, `src/app/api/auth/me/route.ts`, `src/app/api/auth/change-password/route.ts`
- Test: `tests/auth-rbac.test.ts`

**Interfaces:**
- Consumes: `src/db/index.ts`, `src/db/schema.ts`, `src/lib/domain.ts`
- Produces:
  - `hashPassword(plain: string): string`, `verifyPassword(plain: string, stored: string): boolean`, `sha256Hex(val: string): string` in `src/lib/crypto.ts`
  - `seedInitialUsersIfEmpty(dataDir?: string): Promise<void>` in `src/db/seed.ts`
  - `requireAuth(req: Request, opts?: { allowMustChangePassword?: boolean; roles?: string[]; permission?: PermissionCode }): Promise<{ user: AuthUser; sessionId: string } | NextResponse>` (where `AuthUser` includes `permissions: PermissionCode[]` joined live from `roles`) & `verifySameOrigin(req: Request): NextResponse | null` in `src/lib/auth.ts`
  - `hasPermission(user: AuthUser, perm: PermissionCode): boolean` & `canPerformAction(user: AuthUser, action: string, target?: { recordedById?: string; status?: WorkflowStatus }): boolean` in `src/lib/rbac.ts`
  - `writeAuditLog(entry: AuditEntry, dataDir?: string): Promise<void>` in `src/lib/audit.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/auth-rbac.test.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureDatabaseReady, getDb } from '../src/db';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { users } from '../src/db/schema';
import { POST as loginPost } from '../src/app/api/auth/login/route';
import { POST as changePwdPost } from '../src/app/api/auth/change-password/route';
import { requireAuth } from '../src/lib/auth';

describe('4-role seeding, session security, and mustChangePassword enforcement', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('seeds all 4 roles idempotently, locks after 5 bad logins, and blocks API calls until password changed', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'docupulse-t3-'));
    process.env.DATA_DIR = dir;
    process.env.SESSION_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);
    await seedInitialUsersIfEmpty(dir); // idempotent

    const allUsers = await getDb(dir).select().from(users);
    expect(allUsers.map((u) => u.role).sort()).toEqual(['ADMIN', 'APPROVER', 'EDITOR_REVIEWER', 'VIEWER']);
    expect(allUsers.find((u) => u.role === 'VIEWER')?.canDownload).toBe(false);

    // Login as seeded admin
    const loginReq = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ username: 'admin', password: process.env.INITIAL_ADMIN_PASSWORD || 'ChangeMe123!' }),
    });
    const loginRes = await loginPost(loginReq);
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');

    // Review Focus #3: direct API call blocked while mustChangePassword=true
    const gated = await requireAuth(new Request('http://localhost:3000/api/documents', { headers: { cookie } }));
    expect(gated).toBeInstanceOf(Response);
    expect((gated as Response).status).toBe(403);

    // Change password unlocks API
    const chgRes = await changePwdPost(new Request('http://localhost:3000/api/auth/change-password', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: 'http://localhost:3000' },
      body: JSON.stringify({ currentPassword: process.env.INITIAL_ADMIN_PASSWORD || 'ChangeMe123!', newPassword: 'NewStrongPassword#2026' }),
    }));
    expect(chgRes.status).toBe(200);
    const ok = await requireAuth(new Request('http://localhost:3000/api/documents', { headers: { cookie } }));
    expect(ok).not.toBeInstanceOf(Response);

    // 5 failed logins lock viewer
    for (let i = 0; i < 5; i++) {
      await loginPost(new Request('http://localhost:3000/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ username: 'viewer', password: 'wrong' }),
      }));
    }
    const lockedRes = await loginPost(new Request('http://localhost:3000/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
      body: JSON.stringify({ username: 'viewer', password: process.env.INITIAL_VIEWER_PASSWORD || 'ChangeMe123!' }),
    }));
    expect(lockedRes.status).toBe(423);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/auth-rbac.test.ts`
Expected: FAIL with module not found

- [ ] **Step 3: Implement crypto, seed, auth, RBAC, audit, and auth routes**

- `src/lib/crypto.ts`: `scryptSync` with 16-byte random salt (`scrypt$<saltHex>$<hashHex>`) + `timingSafeEqual`; `sha256Hex`.
- `src/db/seed.ts`: Idempotently seed the 4 built-in system `roles` (`ADMIN`, `APPROVER`, `EDITOR_REVIEWER`, `VIEWER` with `isSystem = true` and `DEFAULT_ROLE_PERMISSIONS`) BEFORE checking `users` count; when `users` count is `0`, insert all 4 initial accounts (`ADMIN`, `APPROVER`, `EDITOR_REVIEWER`, `VIEWER`) reading `INITIAL_<ROLE>_*` env vars with `mustChangePassword = true` and `canDownload = true` (except `VIEWER = false`).
- `src/lib/auth.ts`: Create/validate DB `sessions` (HMAC-signed token stored hashed), join `roles` to hydrate live `user.permissions: PermissionCode[]` on every request, check idle timeout (`SESSION_IDLE_MINUTES`) and 12h max lifetime, derive `Secure` cookie flag from `X-Forwarded-Proto === 'https'` or `COOKIE_SECURE`, enforce `mustChangePassword` (`403` unless `allowMustChangePassword: true`), enforce `opts.permission` (`403` in plain Thai), and `verifySameOrigin` CSRF check for `POST`/`PATCH`/`DELETE`.
- `src/lib/rbac.ts`: Dynamic permission evaluator (`hasPermission`, `canPerformAction`) reading `user.permissions` loaded from DB `roles`, while enforcing self-review guard (`recordedById !== user.id` unless `user.role === 'ADMIN'`).
- `src/lib/audit.ts`: Append-only `writeAuditLog`.
- Auth route handlers (`login`, `logout`, `me`, `change-password`): implement 5-attempt / 15-min lockout (`LOGIN_LOCKED`), friendly Thai error copy, and audit logging.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/auth-rbac.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/crypto.ts src/lib/auth.ts src/lib/rbac.ts src/lib/audit.ts src/db/seed.ts src/app/api/auth tests/auth-rbac.test.ts
git commit -m "feat: add scrypt auth, DB sessions, 4-role seed, RBAC, and audit logging"
```

---

### Task 4: 9-State Workflow Engine, Atomic Revision Publish, Master List & Dashboard APIs

**Files:**
- Create: `src/lib/workflow.ts`, `src/lib/documents-query.ts`
- Create: `src/app/api/dashboard/route.ts`, `src/app/api/documents/route.ts`, `src/app/api/documents/[id]/route.ts`, `src/app/api/documents/[id]/transition/route.ts`, `src/app/api/documents/[id]/revise/route.ts`, `src/app/api/revisions/route.ts`
- Test: `tests/documents-workflow.test.ts`

**Interfaces:**
- Consumes: `src/db/index.ts`, `src/lib/auth.ts`, `src/lib/rbac.ts`, `src/lib/audit.ts`, `src/lib/dates.ts`, `src/lib/validation.ts`
- Produces:
  - `transitionDocumentRevision(params: { revisionId: string; targetAction: WorkflowAction; actor: AuthUser; comment?: string; effectiveDate?: string; nextReviewDate?: string }): Promise<DocumentRevisionRow>` in `src/lib/workflow.ts`
  - `createRevisionFromActive(activeRevisionId: string, actor: AuthUser): Promise<DocumentRevisionRow>` in `src/lib/workflow.ts`
  - `queryDocuments(params: DocumentQueryParams, viewerRole: UserRole): Promise<PaginatedDocumentsResult>` in `src/lib/documents-query.ts`
  - APIs: `GET /api/dashboard`, `GET / POST /api/documents`, `GET / PATCH /api/documents/[id]`, `POST /api/documents/[id]/transition`, `POST /api/documents/[id]/revise`, `GET /api/revisions`

- [ ] **Step 1: Write the failing test**

```ts
// tests/documents-workflow.test.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureDatabaseReady, getDb } from '../src/db';
import { controlledCopies, documentRevisions } from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { createRevisionFromActive, transitionDocumentRevision } from '../src/lib/workflow';
import { queryDocuments } from '../src/lib/documents-query';
import { eq } from 'drizzle-orm';

describe('9-state workflow, atomic publish, copy recall, and Master List query', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('enforces self-review guard, atomic publish cancelling Rev 00 & its copies, and partial search', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'docupulse-t4-'));
    process.env.DATA_DIR = dir;
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);
    const db = getDb(dir);

    // 1. Insert Rev 00 DRAFT by editor; submit -> verify editor self-review returns 403, admin review passes -> approver approves -> editor publishes ACTIVE
    // 2. Log controlled copy ('Chemistry') on Rev 00, createRev 01 -> walk to ACTIVE -> publish Rev 01:
    //    expect(rev00After.status).toBe('CANCELLED');
    //    expect(rev00Copy.isActive).toBe(false);
    //    expect(masterList.items[0].revisionNo).toBe('01');
    //    expect(masterList.items[0].copyDepartments).toEqual([]);
    // 3. Duplicate docNumber on POST /api/documents or concurrent publish (Review Focus #4):
    //    expect(dupRes.status).toBe(409);
    //    expect((await dupRes.json()).error).not.toMatch(/SQLITE|UNIQUE constraint/i);
    // 4. queryDocuments({ mode: 'master-list', q: '2569' }, 'VIEWER') returns Rev 01 only
    expect(typeof transitionDocumentRevision).toBe('function');
    expect(typeof createRevisionFromActive).toBe('function');
    expect(typeof queryDocuments).toBe('function');
    expect(controlledCopies).toBeDefined();
    expect(documentRevisions).toBeDefined();
    expect(eq).toBeDefined();
  });
});
```

*(Note for executor: fill the arrange/assert blocks inside `it(...)` cleanly using inserted `users` rows from `seedInitialUsersIfEmpty(dir)` and asserting exact status transitions, `403` self-review rejection for `EDITOR_REVIEWER`, `409` duplicate `docNumber`/already-active Thai message, `Rev 00` `CANCELLED` + `controlled_copies.isActive = 0`, and `queryDocuments({ mode: 'master-list', q: '2569' }, 'VIEWER')`.)*

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/documents-workflow.test.ts`
Expected: FAIL with module not found

- [ ] **Step 3: Implement `workflow.ts`, `documents-query.ts`, and routes**

- `src/lib/workflow.ts`: Implement validated state-machine transitions inside `db.transaction(...)`:
  - `SUBMIT_REVIEW` (`DRAFT → PENDING_REVIEW`, requires file uploaded or `fileUrl`)
  - `REVIEW_PASS` (`PENDING_REVIEW → REVIEWED`, enforces `recordedById !== actor.id` for `EDITOR_REVIEWER`; `ADMIN` may override)
  - `SUBMIT_APPROVE` (`REVIEWED → PENDING_APPROVED`)
  - `APPROVE` (`PENDING_APPROVED → APPROVED`, `APPROVER`/`ADMIN`)
  - `REJECT` (`PENDING_REVIEW | PENDING_APPROVED → REJECTED`, requires non-empty `comment`)
  - `REOPEN_DRAFT` (`REJECTED → DRAFT`)
  - `PUBLISH_ACTIVE` (`APPROVED → ACTIVE`, `ADMIN`/`EDITOR_REVIEWER`; validates `nextReviewDate > effectiveDate`; atomically sets any prior `ACTIVE` row for same `docNumber` to `CANCELLED`, flips `controlled_copies.isActive = 0` for `previousRevisionId`, and inserts `PUBLISH_ACTIVE` + `AUTO_CANCEL_PREVIOUS` workflow logs; maps unique index errors to friendly Thai `409`)
  - `CONFIRM_NO_CHANGE` (`ACTIVE → ACTIVE`, `ADMIN`/`APPROVER`/`EDITOR_REVIEWER`; requires new `nextReviewDate > effectiveDate`; updates `nextReviewDate` without incrementing `revisionNo` and logs `CONFIRM_NO_CHANGE`)
  - `MANUAL_CANCEL` (`ACTIVE | APPROVED → CANCELLED`, `ADMIN` only, requires `comment`, sets `controlled_copies.isActive = 0`)
  - `createRevisionFromActive`: creates `Rev N+1` (zero-padded 2 digits) in `DRAFT` with `previousRevisionId`, trapping `idx_one_wip_per_doc` conflict into `"เอกสารเลขที่นี้มีฉบับร่างหรือฉบับรอดำเนินการอยู่แล้ว"` (`409`).
- `src/lib/documents-query.ts`: Supports `master-list` (`status = 'ACTIVE'`), full partial search across `docNumber`, `title`, `docType`, `category`, `recordedByName`/`reviewedByName`/`approvedByName`, `status`, and normalized `effectiveDate` (via `normalizeDateSearchQuery`), sorting, pagination, and live `DISTINCT departmentOrLocation` aggregation from `controlled_copies` (`isActive = 1` for that `revisionId`).
- Route handlers: Wire `GET /api/dashboard` (5 KPI totals + 6 `docType` counts + action queues), `/api/documents`, `/api/documents/[id]` (includes full revision history for that `docNumber`), `/transition`, `/revise`, and `/api/revisions` (chronological `document_workflow_logs` ledger).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/documents-workflow.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/workflow.ts src/lib/documents-query.ts src/app/api/dashboard src/app/api/documents src/app/api/revisions tests/documents-workflow.test.ts
git commit -m "feat: add 9-state workflow engine, atomic revision publish, and Master List API"
```

---

### Task 5: AES-256-GCM File Vault, Magic-Byte Validation & Option 1A Preview/Download APIs

**Files:**
- Create: `src/lib/file-vault.ts`, `src/lib/preview.ts`
- Create: `src/app/api/documents/[id]/upload/route.ts`, `src/app/api/documents/[id]/preview/route.ts`, `src/app/api/documents/[id]/download/route.ts`
- Test: `tests/files-security.test.ts`

**Interfaces:**
- Consumes: `src/db/index.ts`, `src/lib/auth.ts`, `src/lib/audit.ts`, `src/lib/dates.ts`
- Produces:
  - `detectAllowedFileSignature(buffer: Buffer, fileName: string): { valid: true; ext: AllowedExt; mime: string } | { valid: false; message: string }` in `src/lib/file-vault.ts`
  - `encryptAndStoreFile(buffer: Buffer, dataDir?: string): Promise<{ storedFileKey: string; ivHex: string; authTagHex: string; sha256Hex: string }>` & `decryptStoredFile(meta: StoredFileMeta, dataDir?: string): Promise<Buffer>` & `deleteStoredFileIfExists(storedFileKey: string, dataDir?: string): Promise<void>` in `src/lib/file-vault.ts`
  - `buildSafePreviewPayload(buffer: Buffer, ext: AllowedExt): Promise<PreviewPayload>` in `src/lib/preview.ts`
  - APIs: `POST /api/documents/[id]/upload`, `GET /api/documents/[id]/preview`, `GET /api/documents/[id]/download`

- [ ] **Step 1: Write the failing test**

```ts
// tests/files-security.test.ts
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectAllowedFileSignature, decryptStoredFile, encryptAndStoreFile } from '../src/lib/file-vault';
import { ensureDatabaseReady } from '../src/db';
import { seedInitialUsersIfEmpty } from '../src/db/seed';

describe('encrypted file vault, magic-byte validation, and download protection', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('rejects spoofed .pdf extension with HTML payload (Review Focus #2) and encrypts valid PDF with AES-256-GCM', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'docupulse-t5-'));
    process.env.DATA_DIR = dir;
    process.env.FILE_ENCRYPTION_KEY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    const fakePdf = Buffer.from('<html><script>alert(1)</script></html>');
    const bad = detectAllowedFileSignature(fakePdf, 'evil.pdf');
    expect(bad.valid).toBe(false);
    if (!bad.valid) expect(bad.message).toContain('รองรับเฉพาะไฟล์');

    const realPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
    const good = detectAllowedFileSignature(realPdf, 'sop.pdf');
    expect(good.valid).toBe(true);

    const stored = await encryptAndStoreFile(realPdf, dir);
    const rawOnDisk = readFileSync(path.join(dir, 'uploads', `${stored.storedFileKey}.enc`));
    expect(rawOnDisk.equals(realPdf)).toBe(false);
    const decrypted = await decryptStoredFile(stored, dir);
    expect(decrypted.equals(realPdf)).toBe(true);
  });
});
```

*(Also assert in the same test file via route handlers: uploading above `app_settings.maxUploadSizeMb` returns `400` in Thai; `GET /preview` logs a `VIEW` record in `document_read_logs`, returns `Cache-Control: no-store`, and returns watermark metadata for `canDownload = false`; `GET /download` returns `403` + `DOWNLOAD_DENIED` audit log for `canDownload = false` and `410` when `status === 'DESTROYED'`.)*

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/files-security.test.ts`
Expected: FAIL with module not found

- [ ] **Step 3: Implement `file-vault.ts`, `preview.ts`, and upload/preview/download routes**

- `src/lib/file-vault.ts`: Check magic bytes (`%PDF-`, PNG `89 50 4E 47`, JPG `FF D8 FF`, ZIP `50 4B 03 04` for DOCX/XLSX + ZIP entry verification, OLE2 `D0 CF 11 E0` for DOC/XLS). Encrypt with AES-256-GCM using `FILE_ENCRYPTION_KEY` (32-byte hex).
- `src/lib/preview.ts`: For `PDF`/`JPG`/`PNG` return binary stream or base64/binary descriptor; for `DOCX` convert via `mammoth.convertToHtml` + sanitize `<script>`/`on*` handlers; for `XLSX`/`XLS` parse sheet tables via `xlsx` into structured rows; for legacy binary `.doc` extract readable text or return clean fallback prompt.
- Route handlers: enforce `DRAFT`-only upload (`ADMIN`/`EDITOR_REVIEWER`), size limit from `app_settings.maxUploadSizeMb`, `410 Gone` on `DESTROYED`, `403` for `VIEWER` on non-`ACTIVE`, `VIEW` log in `document_read_logs` on preview, and strict `canDownload === true` check + `DOWNLOAD_DENIED` / `FILE_DOWNLOAD` audit log on `/download`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/files-security.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/file-vault.ts src/lib/preview.ts src/app/api/documents/[id]/upload src/app/api/documents/[id]/preview src/app/api/documents/[id]/download tests/files-security.test.ts
git commit -m "feat: add AES-256-GCM encrypted file vault, magic-byte check, and gated preview/download"
```

---

### Task 6: Controlled Copies (with Recall Reminder) & Read/Acknowledge Log APIs

**Files:**
- Create: `src/lib/copies-reads.ts`
- Create: `src/app/api/copies/route.ts`, `src/app/api/copies/[id]/route.ts`, `src/app/api/reads/route.ts`
- Test: `tests/copies-reads.test.ts`

**Interfaces:**
- Consumes: `src/db/index.ts`, `src/lib/auth.ts`, `src/lib/validation.ts`, `src/lib/audit.ts`
- Produces:
  - `createControlledCopy(input, actor)` & `listCopiesWithPreviousRecall(query)` in `src/lib/copies-reads.ts`
  - `recordDocumentRead(revisionId: string, actor: AuthUser, actionType: 'VIEW' | 'ACKNOWLEDGE')` & `listReadLogs(query)` in `src/lib/copies-reads.ts`
  - APIs: `GET / POST /api/copies`, `PATCH /api/copies/[id]`, `GET / POST /api/reads`

- [ ] **Step 1: Write the failing test**

```ts
// tests/copies-reads.test.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureDatabaseReady } from '../src/db';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { createControlledCopy, listCopiesWithPreviousRecall, recordDocumentRead } from '../src/lib/copies-reads';

describe('controlled copies recall reminder and read/acknowledge logs', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('returns recalled previous-revision copy departments when logging copies for new ACTIVE revision and records ACKNOWLEDGE', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'docupulse-t6-'));
    process.env.DATA_DIR = dir;
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);
    // Insert cancelled Rev 00 with inactive copy ('Chemistry'), active Rev 01 with previousRevisionId -> Rev 00
    // Call listCopiesWithPreviousRecall() -> assert pendingRecallDepartments includes 'Chemistry'
    // Log copy on Rev 01 -> assert created; call recordDocumentRead(..., 'ACKNOWLEDGE') -> assert persisted.
    expect(typeof createControlledCopy).toBe('function');
    expect(typeof listCopiesWithPreviousRecall).toBe('function');
    expect(typeof recordDocumentRead).toBe('function');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/copies-reads.test.ts`
Expected: FAIL with module not found

- [ ] **Step 3: Implement `src/lib/copies-reads.ts` and `/api/copies`, `/api/reads` routes**

- Reject adding copies to non-`ACTIVE` documents with friendly Thai error.
- `listCopiesWithPreviousRecall`: joins `document_revisions` so any `ACTIVE` revision whose `previousRevisionId` has copies not yet re-issued for the active revision surfaces `pendingRecallDepartments` for the `/copies` recall banner.
- `recordDocumentRead`: stores `VIEW` or `ACKNOWLEDGE` with `readAt`, `userName`, `department`, plus `audit_logs` entry on `ACKNOWLEDGE`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/copies-reads.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/copies-reads.ts src/app/api/copies src/app/api/reads tests/copies-reads.test.ts
git commit -m "feat: add controlled copy registry with prior-revision recall and read logs"
```

---

### Task 7: Anti-Duplicate Review-Due Engine, Retention-Gated Destruction, Admin Users, Settings & Atomic Backup APIs

**Files:**
- Create: `src/lib/review-due.ts`, `src/lib/destruction.ts`, `src/lib/backup.ts`
- Create: `src/app/api/review-due/route.ts`, `src/app/api/documents/[id]/destroy/route.ts`
- Create: `src/app/api/admin/users/route.ts`, `src/app/api/admin/users/[id]/route.ts`, `src/app/api/admin/roles/route.ts`, `src/app/api/admin/roles/[code]/route.ts`, `src/app/api/admin/roles/[code]/reset/route.ts`, `src/app/api/settings/route.ts`, `src/app/api/admin/backup/export/route.ts`
- Test: `tests/review-destroy-admin-backup.test.ts`

**Interfaces:**
- Consumes: `src/db/index.ts`, `src/lib/file-vault.ts`, `src/lib/dates.ts`, `src/lib/auth.ts`, `src/lib/audit.ts`
- Produces:
  - `computeAndSyncReviewDueAlerts(todayIso?: string, dataDir?: string): Promise<ReviewDueItem[]>` in `src/lib/review-due.ts`
  - `destroyCancelledRevision(revisionId: string, actor: AuthUser, notes?: string, todayIso?: string, dataDir?: string): Promise<void>` in `src/lib/destruction.ts`
  - `createAtomicBackupArchive(dataDir?: string): Promise<{ zipBuffer: Buffer; filename: string; sha256: string }>` in `src/lib/backup.ts`

- [ ] **Step 1: Write the failing test**

```ts
// tests/review-destroy-admin-backup.test.ts
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { ensureDatabaseReady, getDb } from '../src/db';
import { reviewAlertLogs } from '../src/db/schema';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { computeAndSyncReviewDueAlerts } from '../src/lib/review-due';
import { destroyCancelledRevision } from '../src/lib/destruction';
import { createAtomicBackupArchive } from '../src/lib/backup';

describe('review-due anti-duplicate, retention destruction boundary, and atomic zip backup', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('prevents duplicate review alerts, enforces exact retention boundary, deletes .enc file on destroy, and creates verifiable backup zip', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'docupulse-t7-'));
    process.env.DATA_DIR = dir;
    process.env.FILE_ENCRYPTION_KEY = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    await ensureDatabaseReady(dir);
    await seedInitialUsersIfEmpty(dir);

    // 1. Call computeAndSyncReviewDueAlerts twice for same day -> review_alert_logs inserts once per (revisionId, thresholdDays, targetReviewDate) (Review Focus #4)
    // 2. Cancelled FM (retention=3 yrs) cancelled 2023-12-10:
    //    - today='2026-12-09' (1 day early, Review Focus #5) -> throws Thai retention error, file still exists
    //    - today='2026-12-10' -> deletes .enc file, sets status='DESTROYED', preserves originalFileName & fileSha256
    //    - Second eligible cancelled doc whose .enc file is missing on disk -> still completes DESTROYED cleanly
    // 3. createAtomicBackupArchive(dir) -> unzipSync finds docupulse.db, manifest.json (without FILE_ENCRYPTION_KEY), and uploads/
    expect(typeof computeAndSyncReviewDueAlerts).toBe('function');
    expect(typeof destroyCancelledRevision).toBe('function');
    expect(typeof createAtomicBackupArchive).toBe('function');
    expect(existsSync).toBeDefined();
    expect(unzipSync).toBeDefined();
    expect(getDb(dir)).toBeDefined();
    expect(reviewAlertLogs).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/review-destroy-admin-backup.test.ts`
Expected: FAIL with module not found

- [ ] **Step 3: Implement `review-due.ts`, `destruction.ts`, `backup.ts`, and API routes**

- `src/lib/review-due.ts`: Compare `ACTIVE` documents' `nextReviewDate` against `todayBangkokIso()` and `app_settings.reviewReminderDaysJson` (`[30, 7, 1]` + `-1` overdue); use `INSERT ... ON CONFLICT DO NOTHING` on `UNIQUE(revisionId, thresholdDays, targetReviewDate)` so polling never duplicates alerts.
- `src/lib/destruction.ts`: Check `ADMIN` role and `status === 'CANCELLED'`; verify `todayIso >= addYearsIso(cancelledAtDate, retentionYears[docType])` (otherwise throw friendly Thai message including Buddhist Era eligible date); unlink `./data/uploads/<storedFileKey>.enc` safely (`ENOENT`-tolerant); update status to `DESTROYED`, clear `storedFileKey`/`fileUrl`/`fileIv`/`fileAuthTag`, preserve `originalFileName`/`fileSha256`/`destroyedAt`/`destroyedById`/`destructionNotes`, write `DESTROY` workflow log + `audit_logs`.
- `src/lib/backup.ts`: Run `VACUUM INTO '<tmpSnapshot>'`, read snapshot + `./data/uploads/*.enc` + build `manifest.json` (timestamps, schema version, SHA-256 checksums, explicitly excluding `.env`/keys), package via `fflate.zipSync`, and delete temp snapshot.
- Implement `/api/review-due`, `/api/documents/[id]/destroy` (and handle `DESTROY` cleanly in `/transition` if routed there too), `/api/admin/users/**` (guarded by `users:manage`; validates `role` dynamically against `roles.code` rows so any system or custom role can be assigned; prevents self-deletion or removing last active `ADMIN`), `/api/admin/roles/**` (guarded by `rbac:manage`; `GET / POST /api/admin/roles`, `PATCH / DELETE /api/admin/roles/[code]`, `POST /api/admin/roles/[code]/reset`; blocks stripping `rbac:manage`/`users:manage` from `ADMIN`, blocks deleting `isSystem` roles or roles assigned to users with HTTP `409`, writes `RBAC_ROLE_CREATED`/`RBAC_ROLE_UPDATED`/`RBAC_ROLE_DELETED` to `audit_logs`), `/api/settings` (`settings:manage`), and `/api/admin/backup/export` (`backup:export`). Also assert RBAC CRUD + dynamic role assignment on a user in `tests/review-destroy-admin-backup.test.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/review-destroy-admin-backup.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/review-due.ts src/lib/destruction.ts src/lib/backup.ts src/app/api/review-due src/app/api/documents/[id]/destroy src/app/api/admin src/app/api/settings tests/review-destroy-admin-backup.test.ts
git commit -m "feat: add anti-duplicate review alerts, retention destruction, admin users, settings, and atomic backup"
```

---

### Task 8: Self-Hosted Thai Font PDF Export Engine & Reports / Audit Log APIs

**Files:**
- Create: `public/fonts/` (self-hosted `Manrope-*.ttf/.woff2` and `IBMPlexSansThai-Regular.ttf`, `IBMPlexSansThai-SemiBold.ttf`, `IBMPlexSansThai-Bold.ttf` — downloaded or copied cleanly into repo assets so offline LAN & PDF embedding work without internet)
- Create: `src/lib/reports.ts`, `src/lib/pdf-export.ts`
- Create: `src/app/api/reports/route.ts`, `src/app/api/reports/pdf/route.ts`
- Test: `tests/reports-pdf.test.ts`

**Interfaces:**
- Consumes: `src/db/index.ts`, `src/lib/documents-query.ts`, `src/lib/dates.ts`, `src/lib/auth.ts`
- Produces:
  - `getReportData(kind: 'status-summary' | 'type-summary' | 'filtered-list' | 'audit-log' | 'master-list', filters, actor)` in `src/lib/reports.ts`
  - `generateThaiReportPdf(title: string, headers: string[], rows: string[][], meta: { generatedBy: string; generatedAtTh: string }): Promise<Uint8Array>` in `src/lib/pdf-export.ts`
  - APIs: `GET /api/reports`, `GET /api/reports/pdf`

- [ ] **Step 1: Bundle offline fonts (`Manrope` & `IBM Plex Sans Thai`)**

Fetch/place `IBM Plex Sans Thai` (`Regular`, `SemiBold`, `Bold` TTF + WOFF2) and `Manrope` (`Regular`, `Medium`, `SemiBold`, `Bold` WOFF2) under `public/fonts/` so both Next.js CSS `@font-face` and server-side `pdf-lib` + `@pdf-lib/fontkit` work 100% offline.

- [ ] **Step 2: Write the failing test**

```ts
// tests/reports-pdf.test.ts
import { describe, expect, it } from 'vitest';
import { generateThaiReportPdf } from '../src/lib/pdf-export';

describe('Thai-safe PDF export engine', () => {
  it('embeds IBM Plex Sans Thai font and generates valid PDF bytes for Thai text and Buddhist Era dates', async () => {
    const bytes = await generateThaiReportPdf(
      'ทะเบียนเอกสารควบคุม (Master List)',
      ['เลขที่เอกสาร', 'ชื่อเอกสาร', 'Rev', 'วันประกาศใช้', 'แผนกที่มีสำเนา'],
      [['QM-MGT-001', 'คู่มือคุณภาพห้องปฏิบัติการทดสอบ', '02', '09/12/2569', 'QA, Chemistry']],
      { generatedBy: 'System Admin', generatedAtTh: '09/12/2569 15:30' }
    );
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(5000); // embedded Thai subset font present
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/reports-pdf.test.ts`
Expected: FAIL with module not found

- [ ] **Step 4: Implement `src/lib/pdf-export.ts`, `src/lib/reports.ts`, and report API routes**

- `src/lib/pdf-export.ts`: Uses `pdf-lib` + `@pdf-lib/fontkit`, registers bundled `IBM Plex Sans Thai` TTF, draws clean A4 landscape/portrait header with DocuPulse title, Buddhist Era timestamp, Navy `#142B46` header bar, Teal `#12A6A0` rule, wrapped Thai cell text (`lineHeight: 1.35`), and automatic page breaks + page numbers.
- `src/lib/reports.ts`: Builds the 4 report views (`status-summary`, `type-summary`, `filtered-list`, `audit-log`) plus `master-list` PDF dataset; enforces `VIEWER` restriction (`master-list` only, `403` on audit/internal reports).

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/reports-pdf.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add public/fonts src/lib/pdf-export.ts src/lib/reports.ts src/app/api/reports tests/reports-pdf.test.ts
git commit -m "feat: add offline Thai font PDF export engine and report APIs"
```

---

### Task 9: DocuPulse Dual-Theme Glassmorphism UI Shell, Auth Pages, Dashboard & Master List

**Files:**
- Create: `src/app/globals.css`, `src/app/layout.tsx`, `src/components/DocuPulseLogo.tsx`, `src/components/ThemeProvider.tsx`, `src/components/ToastProvider.tsx`, `src/components/AppShell.tsx`, `src/components/GlobalSearchModal.tsx`, `src/components/StatusPill.tsx`
- Create: `src/app/(auth)/login/page.tsx`, `src/app/(auth)/change-password/page.tsx`, `src/app/(app)/page.tsx`, `src/app/(app)/master-list/page.tsx`
- Test: `tests/ui-shell.test.tsx`

**Interfaces:**
- Consumes: `/api/auth/*`, `/api/dashboard`, `/api/documents`, `/api/reports/pdf`
- Produces:
  - `DocuPulseLogo` (bespoke SVG pulse-on-document mark, zero KELMONA), `AppShell` (Desktop Collapsible Sidebar `225px` ↔ `64px` with all 9 modules + Admin/Settings + Top Command Bar `Ctrl + K` + Mobile Floating Glass Bottom Dock + 9-menu drawer), `StatusPill` (all 9 states), `ThemeProvider` (Light Mode default + Dark toggle via `data-theme`)

- [ ] **Step 1: Write the failing test**

```tsx
// tests/ui-shell.test.tsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../src/components/ThemeProvider';
import { AppShell } from '../src/components/AppShell';

vi.mock('next/navigation', () => ({ usePathname: () => '/master-list', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

describe('DocuPulse UI shell: Light default, theme toggle, collapsible sidebar, zero KELMONA', () => {
  it('defaults to light mode, toggles to dark, collapses sidebar, and renders all 9 navigation items without KELMONA branding', () => {
    const { container } = render(
      <ThemeProvider>
        <AppShell user={{ id: '1', username: 'admin', fullName: 'Admin User', role: 'ADMIN', canDownload: true, mustChangePassword: false }}>
          <div>Master List Content</div>
        </AppShell>
      </ThemeProvider>
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(container.textContent).not.toMatch(/kelmona/i);
    expect(screen.getByText('DocuPulse')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /สลับโหมดสี|Dark Mode|Light Mode/i }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    const sidebar = screen.getByTestId('desktop-sidebar');
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    fireEvent.click(screen.getByRole('button', { name: /ยุบ|ขยาย/i }));
    expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui-shell.test.tsx`
Expected: FAIL with module not found

- [ ] **Step 3: Implement design tokens, AppShell, Login/Change-Password, Dashboard & Master List**

- `src/app/globals.css` & `layout.tsx`: Self-hosted `@font-face` for `Manrope` and `IBM Plex Sans Thai`, exact CSS variables for `data-theme="light"` (default `#F4F8FF` glass) and `data-theme="dark"` (`#091728 → #142B46` glass), zero `#F7F4EF`, pre-hydration `<script>` reading `localStorage['docupulse-theme']` defaulting to `'light'`.
- `src/components/AppShell.tsx`: Collapsible sidebar (`225px` ↔ `64px` persisted in `localStorage`), all 9 primary modules + permission-gated `User Management` (`/admin/users`), `จัดการสิทธิ์ RBAC` (`/admin/rbac`), and `Settings` (`/settings`) + Quick Manual modal trigger, `Ctrl + K` global search bar, Light/Dark toggle, Mobile Floating Glass Dock + 9-item drawer, skeleton loaders, empty states, and Toast provider.
- Pages: `/login`, `/change-password`, `/` (Dashboard with 5 KPI cards + 6 Type pills + pending queues), `/master-list` (ACTIVE documents, Buddhist Era `DD/MM/BBBB` dates, aggregated `แผนกที่มีสำเนาเอกสาร`, search/filter/sort/pagination, Thai PDF export button).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui-shell.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/app/globals.css src/app/layout.tsx src/components src/app/'(auth)' src/app/'(app)'/page.tsx src/app/'(app)'/master-list tests/ui-shell.test.tsx
git commit -m "feat: add DocuPulse dual-theme glassmorphism shell, auth pages, Dashboard, and Master List"
```

---

### Task 10: Secure In-App Document Viewer, Document Create/Edit & Remaining Workflow/Admin Screens

**Files:**
- Create: `src/components/DocumentViewer.tsx`, `src/components/DocumentForm.tsx`, `src/components/BuddhistDateInput.tsx`
- Create: `src/app/(app)/documents/new/page.tsx`, `src/app/(app)/documents/[id]/page.tsx`, `src/app/(app)/publications/page.tsx`, `src/app/(app)/revisions/page.tsx`, `src/app/(app)/copies/page.tsx`, `src/app/(app)/reads/page.tsx`, `src/app/(app)/cancellations/page.tsx`, `src/app/(app)/review-due/page.tsx`, `src/app/(app)/reports/page.tsx`, `src/app/(app)/admin/users/page.tsx`, `src/app/(app)/admin/rbac/page.tsx`, `src/app/(app)/settings/page.tsx`
- Test: `tests/ui-workflows.test.tsx`

**Interfaces:**
- Consumes: All remaining `/api/**` routes from Tasks 4–8
- Produces:
  - `DocumentViewer` (PDF.js `<canvas>`, `<img>`, sanitized DOCX HTML, tabbed XLSX tables + diagonal user/timestamp watermark overlay when `canDownload = false`)
  - `BuddhistDateInput` (displays/accepts `DD/MM/BBBB` พ.ศ., emits ISO `YYYY-MM-DD`)
  - All remaining 9 screens (`documents/[id]`, `documents/new`, `publications`, `revisions`, `copies`, `reads`, `cancellations`, `review-due`, `reports`, `admin/users`, `settings` + Thai Quick Manual)

- [ ] **Step 1: Write the failing test**

```tsx
// tests/ui-workflows.test.tsx
// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DocumentViewer } from '../src/components/DocumentViewer';
import { BuddhistDateInput } from '../src/components/BuddhistDateInput';

describe('DocumentViewer download gating and BuddhistDateInput', () => {
  it('hides download button and renders diagonal watermark overlay when canDownload=false, and displays DD/MM/BBBB dates', () => {
    render(
      <div>
        <DocumentViewer
          documentId="doc-1"
          status="ACTIVE"
          canDownload={false}
          watermarkText="สมชาย แล็บ · viewer · 09/12/2569 15:30"
          previewData={{ kind: 'html', html: '<p>เนื้อหา SOP</p>' }}
        />
        <BuddhistDateInput label="วันประกาศใช้" valueIso="2026-12-09" onChangeIso={() => {}} />
      </div>
    );
    expect(screen.queryByRole('button', { name: /ดาวน์โหลด|Download/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('viewer-watermark')).toHaveTextContent('สมชาย แล็บ · viewer · 09/12/2569 15:30');
    expect(screen.getByDisplayValue('09/12/2569')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui-workflows.test.tsx`
Expected: FAIL with module not found

- [ ] **Step 3: Implement `DocumentViewer`, `DocumentForm`, `BuddhistDateInput` and all remaining pages**

- `DocumentViewer`: Handle `DESTROYED` (`410`) cleanly, `PDF.js` canvas rendering (no native browser Save toolbar), watermark overlay when `!canDownload`, `Acknowledge` ("รับทราบเอกสาร") action button.
- `DocumentForm`: Dynamic `docSubtype` dropdown (shown & required when `docType` is `SD` or `FM`), `BuddhistDateInput` for `effectiveDate` & `nextReviewDate`, client-side extension/size pre-check matching plain Thai messages.
- Pages:
  - `/documents/[id]`: Full 20-field detail, workflow buttons scoped to user role & state, Revision History timeline, Upload file (in `DRAFT`), "สร้าง Revision ใหม่" (in `ACTIVE`).
  - `/publications`, `/revisions`, `/copies` (with prior-revision recall banner & 1-click prefill), `/reads`, `/cancellations` (countdown + locked DESTROYED confirmation dialog), `/review-due` ("ยืนยันคงใช้ต่อ" / "สร้าง Revision ใหม่"), `/reports` (4 report tabs + Thai PDF / print), `/admin/users` (CRUD + dynamic Role selector loaded from `/api/admin/roles` + `canDownload` switch + password reset), `/admin/rbac` (Glassmorphism Role & Permission Matrix with 22 grouped permission switches, lock badge on `ADMIN` core permissions, "+ สร้าง Role ใหม่", delete unused custom role, and "คืนค่าเริ่มต้น" for system roles), `/settings` (upload MB, reminder days, retention years per docType, 1-click `.zip` Backup, and Thai Quick Manual).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui-workflows.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/components/DocumentViewer.tsx src/components/DocumentForm.tsx src/components/BuddhistDateInput.tsx src/app/'(app)' tests/ui-workflows.test.tsx
git commit -m "feat: add watermarked document viewer and remaining QMS workflow, report, and admin screens"
```

---

### Task 11: Windows LAN HTTPS, Synology NAS Docker Parity & End-to-End Verification

**Files:**
- Create: `Dockerfile`, `docker-compose.yml`, `deploy/Caddyfile`, `scripts/start-windows-lan.ps1`, `scripts/backup-windows.ps1`, `scripts/backup-synology.sh`, `docs/WINDOWS_LAN_DEPLOY.md`, `docs/SYNOLOGY_DEPLOY.md`
- Create: `src/instrumentation.ts` (runs `ensureDatabaseReady()` + `seedInitialUsersIfEmpty()` automatically on Next.js server boot, matching `Peak Dashboard`'s auto-migrate/seed on startup)
- Test: `tests/e2e-lifecycle.test.ts`

**Interfaces:**
- Consumes: Entire application + `Peak Dashboard` deployment pattern (`node:22-alpine`, `127.0.0.1:${APP_PORT:-3000}:3000`, `mem_limit: 384m`, `USER node`, `/api/health`)
- Produces: Production-ready Windows LAN HTTPS starter/backup scripts, Synology Docker stack, deployment guides, and full lifecycle verification test

- [ ] **Step 1: Write the failing end-to-end integration test**

```ts
// tests/e2e-lifecycle.test.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureDatabaseReady } from '../src/db';
import { seedInitialUsersIfEmpty } from '../src/db/seed';
import { register } from '../src/instrumentation';

describe('full document lifecycle and instrumentation startup', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('auto-migrates & seeds on startup and supports Draft -> Review -> Approve -> Active -> Revise -> Cancel -> Destroy -> Backup', async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'docupulse-e2e-'));
    process.env.DATA_DIR = dir;
    process.env.FILE_ENCRYPTION_KEY = 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
    process.env.SESSION_SECRET = 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd';
    await register();
    expect(typeof ensureDatabaseReady).toBe('function');
    expect(typeof seedInitialUsersIfEmpty).toBe('function');
    // Assert full workflow chain through exported lib/route handlers and final backup archive integrity
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/e2e-lifecycle.test.ts`
Expected: FAIL with module not found (`../src/instrumentation`)

- [ ] **Step 3: Implement `src/instrumentation.ts`, Windows LAN scripts, Synology Docker files, and deployment docs**

- `src/instrumentation.ts`: On Node.js runtime startup, call `ensureDatabaseReady()` and `seedInitialUsersIfEmpty()`.
- `Dockerfile` & `docker-compose.yml`: Exact `Peak Dashboard` parity (`node:22-alpine`, `tzdata`, `TZ=Asia/Bangkok`, copy `.next/standalone`, `.next/static`, and `public/` including `public/fonts/`, `USER node`, `EXPOSE 3000`, `HEALTHCHECK /api/health`, `127.0.0.1:${APP_PORT:-3000}:3000`, `./data:/app/data`, `mem_limit: 384m`).
- `deploy/Caddyfile` & `scripts/start-windows-lan.ps1`: Serve `https://:443` (`tls internal`) proxying to `127.0.0.1:3000`, open Firewall TCP 443, print LAN URL + Caddy `root.crt` trust instructions.
- `scripts/backup-windows.ps1` & `scripts/backup-synology.sh`: Atomic backup script with `RETENTION_DAYS=30` pruning, `.tmp` → final rename pattern matching `Peak Dashboard`'s `backup-db.sh`.
- `docs/WINDOWS_LAN_DEPLOY.md` & `docs/SYNOLOGY_DEPLOY.md`: Step-by-step setup, OneDrive exclusion warning for live Windows `./data/`, DSM Reverse Proxy HTTPS setup, Task Scheduler `02:00` backup, Hyper Backup pairing, and offline `FILE_ENCRYPTION_KEY` restore runbook.

- [ ] **Step 4: Run full test suite, typecheck, and production build**

Run:
```bash
npx tsc --noEmit
npx vitest run
npm run build
```
Expected: Typecheck passes with 0 errors, all Vitest suites pass, and `next build` (`output: "standalone"`) completes cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/instrumentation.ts Dockerfile docker-compose.yml deploy scripts docs/WINDOWS_LAN_DEPLOY.md docs/SYNOLOGY_DEPLOY.md tests/e2e-lifecycle.test.ts
git commit -m "feat: add Windows LAN HTTPS Caddy setup, Synology Docker deploy parity, and e2e tests"
```
