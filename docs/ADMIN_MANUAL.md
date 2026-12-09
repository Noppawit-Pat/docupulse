# คู่มือการใช้งานระบบ DocuPulse — ฉบับผู้ดูแลระบบ (Admin Manual)

คู่มือนี้จัดทำขึ้นสำหรับผู้ดูแลระบบ (**System Administrator / Document Control Admin**) เพื่อบริหารจัดการบัญชีผู้ใช้งาน, การกำหนดสิทธิ์รายความสามารถ (RBAC), การตั้งค่านโยบายเอกสาร, การควบคุมเอกสารระดับสูง (ยกเลิก/ทำลาย), การสำรองและกู้คืนข้อมูล, การตรวจสอบความปลอดภัย (Audit Log), และการดูแลเซิร์ฟเวอร์ทั้ง **Synology NAS Docker** และ **Windows LAN HTTPS**

---

## สารบัญ

1. [ภาพรวมสถาปัตยกรรมและเช็กลิสต์ตั้งค่าวันแรก](#1-ภาพรวมสถาปัตยกรรมและเช็กลิสต์ตั้งค่าวันแรก)
2. [การจัดการผู้ใช้งาน (/admin/users)](#2-การจัดการผู้ใช้งาน-adminusers)
3. [การจัดการบทบาทและสิทธิ์แบบละเอียด RBAC (/admin/rbac)](#3-การจัดการบทบาทและสิทธิ์แบบละเอียด-rbac-adminrbac)
4. [การตั้งค่าระบบ (/settings)](#4-การตั้งค่าระบบ-settings)
5. [การยกเลิกเอกสารและการทำลายไฟล์ถาวร (Governance Operations)](#5-การยกเลิกเอกสารและการทำลายไฟล์ถาวร-governance-operations)
6. [การสำรองข้อมูล นโยบายคีย์เข้ารหัส และการกู้คืนระบบ](#6-การสำรองข้อมูล-นโยบายคีย์เข้ารหัส-และการกู้คืนระบบ)
7. [การตรวจสอบความปลอดภัยและ Audit Log](#7-การตรวจสอบความปลอดภัยและ-audit-log)
8. [การดูแลระบบ อัปเดตเวอร์ชัน และแก้ปัญหา (Synology NAS & Windows LAN)](#8-การดูแลระบบ-อัปเดตเวอร์ชัน-และแก้ปัญหา-synology-nas--windows-lan)

---

## 1. ภาพรวมสถาปัตยกรรมและเช็กลิสต์ตั้งค่าวันแรก

### 1.1 สถาปัตยกรรมสำคัญที่ผู้ดูแลต้องทราบ
- **Single-Container / Native Node + SQLite WAL:** ข้อมูลทั้งหมดเก็บในโฟลเดอร์ `./data/` (หรือ `DATA_DIR`) ได้แก่:
  - `db/docupulse.db` (+ `-wal`, `-shm`) — ฐานข้อมูลเอกสาร, ผู้ใช้งาน, RBAC, ประวัติอ่าน และ Audit Log
  - `uploads/<uuid>.enc` — ไฟล์เอกสารต้นฉบับที่ถูกเข้ารหัสด้วย **AES-256-GCM**
  - `backups/` — พื้นที่พักไฟล์ Snapshot ชั่วคราวขณะ Export `.zip`
- **ไฟล์ความลับ `.env`:** เก็บ `SESSION_SECRET` (คีย์เซ็น Session Cookie) และ `FILE_ENCRYPTION_KEY` (คีย์ถอดรหัสไฟล์ `.enc` ทั้งระบบ)

### 1.2 เช็กลิสต์วันแรกหลัง Deploy ระบบสำเร็จ
- [ ] **1. เปลี่ยนรหัสผ่านเริ่มต้นของบัญชี Seed ทั้ง 4 บัญชี** (`admin`, `approver`, `editor`, `viewer`) ผ่าน `/login` → `/change-password` ทันที (หรือปิดการใช้งานบัญชีที่ไม่ใช้ใน `/admin/users`)
- [ ] **2. สำรองไฟล์ `.env` โดยเฉพาะ `FILE_ENCRYPTION_KEY` เก็บไว้นอกเซิร์ฟเวอร์** (เช่น Password Manager หรือ Admin Safe) — หากไม่มีคีย์นี้ ไฟล์ `.enc` ใน Backup จะกู้คืนไม่ได้
- [ ] **3. ตรวจสอบค่า `/settings`:** กำหนดขนาดไฟล์อัปโหลดสูงสุด (`maxUploadSizeMb`), วันแจ้งเตือนทบทวน (`reviewReminderDays`), และอายุการเก็บรักษา (`retentionYears`) ตาม SOP ขององค์กร
- [ ] **4. ตรวจบทบาท RBAC (`/admin/rbac`):** ตรวจสอบ/ปรับแต่งสิทธิ์ หรือสร้าง Role เพิ่มเติมหากมีบทบาทเฉพาะ
- [ ] **5. สร้างบัญชีพนักงานรายบุคคล (`/admin/users`):** ระบุแผนกให้ครบ (เพื่อใช้ใน Read Logs) และตั้งสิทธิ์ `canDownload` เฉพาะผู้ที่จำเป็น
- [ ] **6. ตั้งตารางสำรองข้อมูลอัตโนมัติรายวันเวลา `02:00`:** ตามคู่มือ [SYNOLOGY_DEPLOY.md](./SYNOLOGY_DEPLOY.md) หรือ [WINDOWS_LAN_DEPLOY.md](./WINDOWS_LAN_DEPLOY.md)

---

## 2. การจัดการผู้ใช้งาน (`/admin/users`)

เข้าผ่าน **เมนูผู้ใช้งานมุมขวาบน (ชื่อบัญชีผู้ใช้) → จัดการผู้ใช้งาน** (ต้องมีสิทธิ์ `users:manage`)

### 2.1 การค้นหาและดูสถานะบัญชี
- ค้นหาได้จาก **ชื่อผู้ใช้ (`username`)**, **ชื่อ–นามสกุล**, **อีเมล**, หรือ **แผนก** และกรองตาม **บทบาท (Role)**
- **สถานะที่แสดง:**
  - `ใช้งาน`: บัญชีพร้อมเข้าสู่ระบบ
  - `ปิดใช้งาน`: บัญชีถูกระงับ (`isActive = false`) จะถูกตัด Session ทันทีที่ Request ถัดไปและเข้าสู่ระบบไม่ได้
  - `ล็อกชั่วคราว`: บัญชีติดล็อก 15 นาทีหลังกรอกรหัสผ่านผิดครบ 5 ครั้ง *(ระบบตรวจสอบเวลาจริงตาม `lockedUntil` เมื่อพ้น 15 นาทีสถานะนี้จะหายไปเอง หรือกดปุ่ม **ปลดล็อกบัญชี** ได้ทันที)*

### 2.2 การสร้างผู้ใช้งานใหม่
กดปุ่ม **+ เพิ่มผู้ใช้งาน** แล้วกรอกข้อมูล:
- **ชื่อผู้ใช้ (`username`):** ตัวอักษรภาษาอังกฤษ/ตัวเลข (ไม่ซ้ำกับผู้ใช้ที่มีอยู่)
- **ชื่อ–นามสกุล (`fullName`)**, **อีเมล** *(ถ้ามี)*, **แผนก (`department`)** *(ใช้แสดงในประวัติการอ่านและ Audit Log)*
- **บทบาท (`role`):** ดึงรายการ Role แบบ Dynamic จาก `/admin/rbac` (มีทั้ง 4 Built-in Roles และ Custom Roles ทั้งหมดที่คุณสร้างไว้ — ค่าเริ่มต้นเลือกเป็น `VIEWER`)
- **รหัสผ่านเริ่มต้น (`password`):** ยาว 8–256 ตัวอักษร (ห้ามช่องว่างล้วน) — **ผู้ใช้ใหม่ทุกคนจะถูกตั้ง `mustChangePassword = true` เพื่อให้เปลี่ยนรหัสผ่านเมื่อ Login ครั้งแรก**
- **อนุญาตดาวน์โหลดไฟล์ต้นฉบับ (`canDownload`):**
  - **ปิด (ค่าเริ่มต้นสำหรับ VIEWER):** ผู้ใช้เปิดอ่านใน Viewer พร้อมลายน้ำได้ แต่ปุ่มดาวน์โหลดถูกซ่อนและบล็อก `403`
  - **เปิด:** ผู้ใช้ดาวน์โหลดไฟล์ต้นฉบับได้
- **เปิดใช้งานบัญชี (`isActive`):** เปิด/ปิดสิทธิ์การเข้าใช้งาน

### 2.3 การแก้ไข, รีเซ็ตรหัสผ่าน, ปลดล็อก และลบผู้ใช้
- **แก้ไขข้อมูล:** เปลี่ยนชื่อ–นามสกุล, แผนก, อีเมล, Role, สิทธิ์ `canDownload`, หรือสลับ `isActive` *(การเปลี่ยน Role หรือปิดใช้งานมีผลทันทีที่ Request ถัดไปของผู้นั้น)*
- **รีเซ็ตรหัสผ่าน:** กำหนดรหัสผ่านชั่วคราวใหม่ให้ผู้ใช้ และระบบจะบังคับเปลี่ยนรหัสผ่านเมื่อ Login ครั้งถัดไป
- **ปลดล็อกบัญชี:** เคลียร์ตัวนับ `failedLoginAttempts = 0` และยกเลิก `lockedUntil` ทันทีสำหรับบัญชีที่ติด Lockout
- **ลบผู้ใช้:** กดปุ่มถังขยะแล้ว **ยืนยันในหน้าต่าง Modal** *(ระบบป้องกันการลบบัญชี Admin คนสุดท้ายหรือบัญชีตัวเองที่กำลังล็อกอินอยู่)*

---

## 3. การจัดการบทบาทและสิทธิ์แบบละเอียด RBAC (`/admin/rbac`)

เข้าผ่าน **เมนูผู้ใช้งานมุมขวาบน (ชื่อบัญชีผู้ใช้) → จัดการสิทธิ์ RBAC** (ต้องมีสิทธิ์ `rbac:manage`)

### 3.1 ตารางอ้างอิง 22 Permissions ทั้ง 5 กลุ่ม

| กลุ่ม | รหัสสิทธิ์ (`PermissionCode`) | คำอธิบายความสามารถ | ADMIN | APPROVER | EDITOR_REVIEWER | VIEWER |
|---|---|---|---|---|---|---|
| **1. เข้าถึงและดูเอกสาร** | `documents:view_active` | ดูทะเบียนเอกสารและเอกสารใช้งาน (`ACTIVE`) | ✅ | ✅ | ✅ | ✅ |
| | `documents:view_non_active` | ดูฉบับร่าง รอตรวจ อนุมัติแล้ว ยกเลิก และทำลายแล้ว | ✅ | ✅ | ✅ | — |
| **2. วงจรชีวิตเอกสาร** | `documents:create` | สร้างเอกสารใหม่ (`DRAFT`) | ✅ | — | ✅ | — |
| | `documents:edit_draft` | แก้ไขข้อมูลเมตาและอัปโหลดไฟล์ใน `DRAFT` | ✅ | — | ✅ | — |
| | `documents:revise` | สร้าง Revision ใหม่จากเอกสาร `ACTIVE` | ✅ | — | ✅ | — |
| | `documents:submit_review` | ส่งเอกสารจาก `DRAFT` → `PENDING_REVIEW` | ✅ | — | ✅ | — |
| | `documents:review` | ทบทวนเอกสาร (`REVIEWED` / `REJECTED`) *(ห้ามตรวจของตนเอง ยกเว้น ADMIN)* | ✅ | — | ✅ | — |
| | `documents:submit_approve` | ส่งเอกสาร `REVIEWED` → `PENDING_APPROVED` | ✅ | — | ✅ | — |
| | `documents:approve` | อนุมัติหรือไม่อนุมัติเอกสาร (`APPROVED` / `REJECTED`) | ✅ | ✅ | — | — |
| | `documents:publish` | ประกาศใช้เอกสาร `APPROVED` → `ACTIVE` | ✅ | — | ✅ | — |
| | `documents:confirm_continue` | ยืนยันคงใช้ต่อสำหรับเอกสารครบกำหนดทบทวน | ✅ | ✅ | ✅ | — |
| | `documents:cancel_manual` | ยกเลิกเอกสาร `APPROVED`/`ACTIVE` → `CANCELLED` | ✅ | — | — | — |
| | `documents:destroy` | สั่งลบไฟล์ถาวรเมื่อครบอายุเก็บรักษา → `DESTROYED` | ✅ | — | — | — |
| **3. สำเนาและประวัติอ่าน** | `copies:manage` | บันทึกแจกจ่าย/เรียกคืนสำเนาควบคุม (`/copies`) | ✅ | — | ✅ | — |
| | `reads:view_all` | ดูประวัติการเปิดดูและรับทราบเอกสาร (`/reads`) | ✅ | ✅ | ✅ | — |
| **4. รายงานและ Audit** | `reports:export_master` | Export รายงานทะเบียนเอกสาร (Master List PDF) | ✅ | ✅ | ✅ | ✅ |
| | `reports:export_all` | ดูและ Export รายงานสรุปทุกประเภท | ✅ | ✅ | ✅ | — |
| | `audit:view` | ดูรายงาน Audit Log ความปลอดภัย (`/reports`) | ✅ | ✅ | — *(เปิดเพิ่มได้)* | — |
| **5. ผู้ดูแลและระบบ** | `users:manage` | จัดการบัญชีผู้ใช้งาน (`/admin/users`) | ✅ | — | — | — |
| | `rbac:manage` | จัดการบทบาทและสิทธิ์ (`/admin/rbac`) | ✅ | — | — | — |
| | `settings:manage` | ตั้งค่าระบบ (`/settings`) | ✅ | — | — | — |
| | `backup:export` | สร้างและดาวน์โหลดไฟล์สำรองข้อมูล `.zip` | ✅ | — | — | — |

### 3.2 การสร้าง Custom Role, การแก้ไข และการป้องกันความผิดพลาด
1. **สร้าง Role ใหม่:** กด **+ สร้าง Role ใหม่**, ระบุ **รหัส Role** (ตัวพิมพ์ใหญ่/ตัวเลข/`_`, เช่น `QUALITY_AUDITOR`), **ชื่อแสดงผล**, และ **คำอธิบาย** จากนั้นติ๊กเลือก Permissions จากทั้ง 5 กลุ่มแล้วบันทึก — Role ใหม่จะปรากฏใน Dropdown หน้า `/admin/users` ทันที
2. **การมีผลทันที (Live Permission Hydration):** ทุก Request API จะดึงสิทธิ์ล่าสุดของ Role จากฐานข้อมูลโดยตรง ผู้ใช้ที่กำลังล็อกอินอยู่จะได้รับสิทธิ์ใหม่ทันทีโดยไม่ต้อง Logout
3. **รีเซ็ต Role พื้นฐาน:** Built-in Roles (`ADMIN`, `APPROVER`, `EDITOR_REVIEWER`, `VIEWER`) มีปุ่ม **รีเซ็ตค่าเริ่มต้น** เพื่อคืน Matrix กลับตามค่ามาตรฐานได้ตลอดเวลา
4. **กลไกป้องกันของระบบ:**
   - ระบบ **ห้ามถอดสิทธิ์ `rbac:manage` และ `users:manage` ออกจาก Role `ADMIN`** เพื่อป้องกันผู้ดูแลระบบล็อกตัวเองออกจากระบบถาวร
   - **ห้ามลบ System Role** ทั้ง 4 Role เริ่มต้น
   - **ห้ามลบ Custom Role ที่ยังมีผู้ใช้ผูกอยู่** (HTTP `409`) — ต้องย้ายผู้ใช้ใน `/admin/users` ไป Role อื่นก่อนจึงจะลบผ่าน Modal ยืนยันได้

---

## 4. การตั้งค่าระบบ (`/settings`)

เข้าผ่าน **เมนูผู้ใช้งานมุมขวาบน (ชื่อบัญชีผู้ใช้) → ตั้งค่า & Backup** (ต้องมีสิทธิ์ `settings:manage` เพื่อบันทึกค่า หรือ `backup:export` เพื่อดาวน์โหลด Backup)

| การตั้งค่า | ค่าเริ่มต้น | เกณฑ์ที่ระบบรับรอง | คำแนะนำสำหรับ Production |
|---|---|---|---|
| **ขนาดไฟล์สูงสุดต่อการอัปโหลด (`maxUploadSizeMb`)** | `25 MB` | `1 – 500 MB` (จำนวนเต็ม) | บน **Synology Docker (`mem_limit: 384m`)** แนะนำไม่เกิน **`25 – 50 MB`** เพื่อป้องกัน RAM พุ่งขณะสแกน/เข้ารหัสไฟล์ |
| **วันแจ้งเตือนก่อนครบกำหนดทบทวน (`reviewReminderDays`)** | `30, 7, 1` วัน | คั่นด้วยเครื่องหมายจุลภาค, ค่าละ `1 – 365` วัน (อย่างน้อย 1 ค่า) | ระบบจะสร้าง Alert อัตโนมัติใน `/review-due` ไม่ซ้ำรอบสำหรับแต่ละเอกสาร |
| **อายุการเก็บรักษาหลังยกเลิก (`retentionYears`)** | `QM: 10`<br>`PM: 5`, `WI: 5`, `SD: 5`<br>`FM: 3`, `Other: 3` ปี | `1 – 100` ปี ต่อประเภทเอกสาร | ใช้คำนวณวันปลดล็อกปุ่มทำลายถาวรใน `/cancellations` นับจาก `cancelledAt` |

---

## 5. การยกเลิกเอกสารและการทำลายไฟล์ถาวร (Governance Operations)

### 5.1 การยกเลิกเอกสารด้วยตนเอง (`MANUAL_CANCEL`)
- เอกสารที่อยู่ในสถานะ `APPROVED` หรือ `ACTIVE` สามารถถูกยกเลิกได้โดยผู้มีสิทธิ์ `documents:cancel_manual` (`ADMIN` โดยค่าเริ่มต้น)
- เปิดหน้าเอกสาร → กด **ยกเลิกเอกสาร** → กรอก **เหตุผลในการยกเลิก (บังคับ)** → ยืนยัน
- ระบบจะเปลี่ยนสถานะเป็น `CANCELLED`, บันทึก `cancelledAt` / `cancelledById`, และปิดสถานะสำเนาควบคุม (`isActive = 0`) ของฉบับนั้นทั้งหมด

### 5.2 การทำลายเอกสารเมื่อครบอายุเก็บรักษา (`DESTROY`)
- เปิดเมนู **ยกเลิก / ทำลาย (`/cancellations`)**
- เฉพาะเอกสารสถานะ `CANCELLED` ที่ผ่านมาจน **ครบกำหนด `retentionYears`** ตามประเภทเอกสารจึงจะปลดล็อกปุ่ม **บันทึกทำลาย (`DESTROYED`)**
- กดปุ่มและยืนยันในหน้าต่าง Modal (ระบุหมายเหตุเพิ่มเติมได้)
- **ผลของการทำลาย:**
  1. **ลบไฟล์เข้ารหัส `./data/uploads/<uuid>.enc` ออกจากดิสก์ถาวร** (กู้คืนจากไฟล์ระบบที่รันอยู่ไม่ได้)
  2. อัปเดตสถานะเป็น `DESTROYED` พร้อมบันทึก `destroyedAt`, `destroyedById`, และ `destructionNotes`
  3. **คงข้อมูลเมตา ประวัติการเปลี่ยนสถานะ และ Audit Log ไว้ครบถ้วน** เพื่อให้ผู้ตรวจประเมินตรวจสอบได้ว่าเอกสารใดถูกทำลายเมื่อใด โดยใคร
  4. หากมีผู้เปิดดูหรือดาวน์โหลดไฟล์ของฉบับนี้ ระบบจะตอบ HTTP **`410 Gone`** พร้อมแสดงหลักฐานการทำลาย

---

## 6. การสำรองข้อมูล นโยบายคีย์เข้ารหัส และการกู้คืนระบบ

### 6.1 การสำรองข้อมูลแบบ 1-Click จาก Web UI (`/settings`)
- ผู้มีสิทธิ์ `backup:export` กดปุ่ม **ดาวน์โหลด Backup (.zip)** ในหน้า `/settings`
- ระบบทำงานแบบ **Streaming (ประหยัด RAM ปลอดภัยบน Synology 384 MB)**:
  1. รัน SQLite `VACUUM INTO` สร้าง Snapshot ฐานข้อมูลที่สมบูรณ์และไม่บล็อกผู้ใช้ที่กำลังเปิดเอกสารอยู่
  2. รวมไฟล์ Snapshot `docupulse.db`, ไฟล์เข้ารหัสทั้งหมดใน `uploads/*.enc`, และ `manifest.json` (ระบุเวลา, เวอร์ชัน และ SHA-256 checksums ของทุกไฟล์)
  3. Stream ออกมาเป็นไฟล์ `docupulse-backup-YYYYMMDD-HHMMSS.zip` พร้อมบันทึกลง Audit Log

### 6.2 การสำรองข้อมูลอัตโนมัติรายวัน `02:00`
- **Synology NAS:** ใช้ [backup-synology.sh](./SYNOLOGY_DEPLOY.md#7-automated-backups--restore) ผ่าน **DSM Task Scheduler** (User `root`) และแนะนำให้ใช้ **Synology Hyper Backup** สำรองโฟลเดอร์ `/volume1/docker/docupulse/backups` ไปยังคลาวด์/NAS อีกเครื่อง/External USB (กฎ 3-2-1)
- **Windows LAN:** ใช้ [backup-windows.ps1](./WINDOWS_LAN_DEPLOY.md#b-daily-atomic-backup-at-0200) ผ่าน **Windows Task Scheduler** เพื่อสำรองลงดิสก์ภายในและคัดลอกข้ามเครื่อง (`-OffsiteDir`) ไปยัง Synology SMB ได้อัตโนมัติ

### 6.3 นโยบายการเก็บรักษา `FILE_ENCRYPTION_KEY` (สำคัญสูงสุด)
> **คำเตือน:** ไฟล์ `.zip` ที่สำรองได้ **ตั้งใจไม่รวม `.env` และ `FILE_ENCRYPTION_KEY` ไว้ภายใน** เพื่อความปลอดภัยกรณีไฟล์ Backup หลุดรั่วไปยังบุคคลภายนอก
- ดังนั้น **Admin ต้องเก็บรักษาสำเนา `.env` (`SESSION_SECRET` และ `FILE_ENCRYPTION_KEY`) ไว้ใน Password Manager / USB เข้ารหัส นอกเซิร์ฟเวอร์เสมอ**
- หากนำไฟล์ Backup `.zip` ไปกู้คืนบนเครื่องใหม่โดยใช้ `FILE_ENCRYPTION_KEY` คนละตัวกับตอนอัปโหลด ระบบจะไม่สามารถถอดรหัสไฟล์ใน `uploads/*.enc` ได้

### 6.4 สรุปขั้นตอนการกู้คืนระบบ (Disaster Recovery)
1. **หยุดเซิร์ฟเวอร์ / Container ก่อนทุกครั้ง** (`docker compose stop app` บน Synology หรือปิด PowerShell/Node บน Windows — ห้ามทับไฟล์ SQLite ขณะแอปกำลังทำงาน)
2. สำรองโฟลเดอร์ `data/` เดิมไว้ชั่วคราว แล้วแตกไฟล์ Backup `.zip` ไปตรวจ SHA-256 ของ `docupulse.db` เทียบกับ `manifest.json`
3. นำ `docupulse.db` วางที่ `data/db/docupulse.db` และคัดลอก `uploads/*` ไปที่ `data/uploads/` *(บน Synology ให้รัน `chown -R 1000:1000 /volume1/docker/docupulse/data`)*
4. ตรวจสอบไฟล์ `.env` ว่ามี `FILE_ENCRYPTION_KEY` ตัวเดียวกับชุดข้อมูลนั้น
5. เปิดเซิร์ฟเวอร์ใหม่ ตรวจ `/api/health` (`{"status":"ok","db":"connected"}`) และทดลองเปิด Preview เอกสาร 1 ฉบับเพื่อยืนยันการถอดรหัสผ่าน 100%

*(ดูคำสั่ง Copy-Paste แบบเต็มใน [SYNOLOGY_DEPLOY.md](./SYNOLOGY_DEPLOY.md) และ [WINDOWS_LAN_DEPLOY.md](./WINDOWS_LAN_DEPLOY.md))*

---

## 7. การตรวจสอบความปลอดภัยและ Audit Log

### 7.1 การดู Audit Log (`/reports` → แท็บ `บันทึกตรวจสอบระบบ (Audit Log)`)
ผู้ใช้ที่มีสิทธิ์ `audit:view` สามารถค้นหา กรองช่วงวันที่ พ.ศ. และ Export เป็น PDF เพื่อใช้แนบการตรวจประเมิน (ISO 15189 / ISO 9001 / HA) ได้ เหตุการณ์สำคัญที่ระบบบันทึกไว้ครบถ้วนได้แก่:
- **Authentication & Security:** `LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGIN_LOCKED`, `LOGOUT`, `CHANGE_PASSWORD`, **`DOWNLOAD_DENIED`**
- **Document Lifecycle & Files:** การสร้าง/แก้ไขเอกสาร, การอัปโหลดไฟล์, การเปลี่ยนสถานะทุกขั้นตอน (`SUBMIT_REVIEW`, `REVIEW_PASS`, `REJECT`, `PUBLISH_ACTIVE`, `CONFIRM_NO_CHANGE`, `MANUAL_CANCEL`), และการทำลายไฟล์ (`DESTROY`)
- **Governance & Admin:** การสร้าง/แก้ไข/ลบผู้ใช้และ RBAC Role, การแก้ Settings, การ Export Backup, และการ Export รายงาน PDF

### 7.2 สรุปมาตรการความปลอดภัยระดับระบบ
- **Password Hashing:** `scrypt` แบบสุ่ม Salt รายบัญชี (จำกัดความยาวขาเข้าไม่เกิน 256 ตัวอักษรป้องกัน DoS)
- **Session & CSRF:** Session token เก็บใน DB + เซ็น HMAC บน Cookie แบบ `HttpOnly; Secure; SameSite=Lax` + ตรวจ `Origin` / `Referer` ทุก Request ที่แก้ไขข้อมูล (`POST`, `PATCH`, `DELETE`)
- **HTTP Security Headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` และ **Per-Request Nonce Content-Security-Policy** ผ่าน `src/proxy.ts`
- **File Security:** เข้ารหัส AES-256-GCM บนดิสก์ (IV + AuthTag เฉพาะไฟล์), ตรวจ Magic Bytes + โครงสร้าง OOXML Zip ก่อนรับไฟล์, และ `500` ตอบเป็นข้อความภาษาไทยโดยไม่เปิดเผย Stack Trace สู่ผู้ใช้

---

## 8. การดูแลระบบ อัปเดตเวอร์ชัน และแก้ปัญหา (Synology NAS & Windows LAN)

### 8.1 การตรวจสอบสุขภาพระบบประจำวัน/สัปดาห์
- **API Health:** เปิด `https://<โดเมนของคุณ>/api/health` ต้องได้ HTTP `200` `{"status":"ok","db":"connected"}`
- **ทรัพยากรบน Synology:** เช็กใน Container Manager ว่า `docupulse-app` ใช้ RAM อยู่ในเกณฑ์ (จำกัดไว้ที่ `mem_limit: 384m`, สถานะปกติช่วง ~100–220 MB)
- **พื้นที่ดิสก์:** ตรวจพื้นที่ว่างของ Volume ที่เก็บ `./data/uploads` และโฟลเดอร์ `backups/`

### 8.2 การอัปเดตเวอร์ชันและการโหลด `.env` ใหม่
- **บน Synology NAS (SSH / Task Scheduler user `root`):**
  ```bash
  cd /volume1/docker/docupulse && sudo bash ./scripts/deploy-synology.sh
  # หรือแบบ Pull Image สำเร็จรูปจาก GHCR:
  cd /volume1/docker/docupulse && sudo bash ./scripts/deploy-synology.sh --ghcr
  ```
- **สำคัญ — หลังแก้ไขไฟล์ `.env` บน Synology Container Manager UI:**
  - การกด **Restart** ที่ตัว Container อย่างเดียวจะ **ไม่โหลด `.env` ใหม่**
  - ต้องไปที่ **Project → `docupulse` → Action → Build** (หรือ Clean/Recreate Project) เพื่อสร้าง Container ใหม่ด้วยค่า `.env` ล่าสุด
- **บน Windows LAN:** รัน `git pull` แล้วเปิด `powershell -ExecutionPolicy Bypass -File .\scripts\start-windows-lan.ps1` ใหม่

### 8.3 ตารางแก้ปัญหาสำหรับผู้ดูแลระบบ (Troubleshooting)

| ปัญหา / Error ใน Log | สาเหตุ | วิธีแก้ไข |
|---|---|---|
| `SESSION_SECRET must be configured in production...` หรืออัปโหลดไฟล์ไม่ได้ | `.env` ยังเป็นค่าเริ่มต้น `replace-with-...` หรือไม่มี 64-hex หรือแก้ `.env` แล้วไม่ได้ Build Project ใหม่ | สุ่มคีย์ 64-hex จริงใส่ `SESSION_SECRET` & `FILE_ENCRYPTION_KEY` ใน `.env` แล้วกด **Project → Action → Build** บน Synology (หรือรัน `start-windows-lan.ps1` บน Windows) |
| `EACCES` / `SQLITE_CANTOPEN` / `permission denied` บน `/app/data` | Synology Container ใช้ `USER node` (`1000:1000`) แต่โฟลเดอร์ `data` เป็นสิทธิ์ root หรืออ่านอย่างเดียว | รัน `chown -R 1000:1000 /volume1/docker/docupulse/data && chmod 700 /volume1/docker/docupulse/data` (หรือเปิด Read/Write ให้ `data` ใน File Station) |
| พอร์ต `3000` ชนกับ `Peak Dashboard` บน Synology | ทั้งสองระบบใช้พอร์ต `3000` เป็นค่าเริ่มต้นเหมือนกัน | กำหนด `APP_PORT=3008` (หรือ `3001`) ใน `.env` และตั้ง Destination Reverse Proxy ไปพอร์ตนั้นแทน |
| ล็อกอินแล้ววนกลับมาหน้า `/login` ไม่เข้าสักที | `COOKIE_SECURE=true` แต่ Reverse Proxy ไม่ได้ส่ง Header `X-Forwarded-Proto: https` หรือเข้าผ่าน `http://` | บน Synology Reverse Proxy เพิ่ม Custom Header `X-Forwarded-Proto = https` หรือตรวจว่าเข้าผ่าน `https://` จริง *(บน Windows เช็กว่าเข้าผ่าน Caddy `:443`)* |
| SQLite ขึ้น `EBUSY` / ไฟล์ค้างบน Windows | รันโฟลเดอร์ `data/` อยู่ภายในโฟลเดอร์ที่ **OneDrive** กำลัง Sync | ย้ายโปรแกรมไป `C:\Apps\DocuPulse` หรือกำหนด `DATA_DIR=C:\DocuPulseData` ใน `.env` เพื่อหนี OneDrive |
| เปิดเอกสารเก่าแล้วถอดรหัสไม่ได้หลังย้ายเครื่อง | `FILE_ENCRYPTION_KEY` ใน `.env` ไม่ตรงกับคีย์ตอนที่อัปโหลดไฟล์นั้น | นำค่า `FILE_ENCRYPTION_KEY` เดิมจากที่สำรองไว้มาใส่ใน `.env` แล้ว Recreate/Restart เซิร์ฟเวอร์ |
