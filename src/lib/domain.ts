/**
 * Shared domain taxonomy, workflow states, built-in roles, and 22 RBAC permissions for DocuPulse.
 */

export const DOC_TYPES = ['QM', 'PM', 'WI', 'SD', 'FM', 'Other'] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const DOC_TYPE_LABELS: Record<DocType, { en: string; th: string }> = {
  QM: { en: 'Quality Manual', th: 'คู่มือคุณภาพ (QM)' },
  PM: { en: 'Procedure Manual', th: 'ระเบียบปฏิบัติ (PM)' },
  WI: { en: 'Work Instruction', th: 'วิธีปฏิบัติงาน (WI)' },
  SD: { en: 'Supporting Document', th: 'เอกสารสนับสนุน (SD)' },
  FM: { en: 'Form', th: 'แบบฟอร์ม (FM)' },
  Other: { en: 'Other', th: 'เอกสารอื่นๆ (Other)' },
};

export const SD_SUBTYPES = ['SD', 'MN', 'RF', 'PI', 'CF', 'Other'] as const;
export type SdSubtype = (typeof SD_SUBTYPES)[number];

export const FM_SUBTYPES = ['Internal Form', 'External Form', 'Electronic Form'] as const;
export type FmSubtype = (typeof FM_SUBTYPES)[number];

export const DOC_CATEGORIES = [
  'Management',
  'Chemistry',
  'Hematology',
  'Immunology',
  'Microscopy',
  'Microbiology',
  'Blood Bank',
  'Molecular Biology',
  'Other',
] as const;
export type DocCategory = (typeof DOC_CATEGORIES)[number];

export const WORKFLOW_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'REVIEWED',
  'PENDING_APPROVED',
  'APPROVED',
  'ACTIVE',
  'REJECTED',
  'CANCELLED',
  'DESTROYED',
] as const;
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export const STATUS_LABELS_TH: Record<WorkflowStatus, string> = {
  DRAFT: 'ฉบับร่าง',
  PENDING_REVIEW: 'รอทบทวน',
  REVIEWED: 'ทบทวนแล้ว',
  PENDING_APPROVED: 'รออนุมัติ',
  APPROVED: 'อนุมัติแล้ว',
  ACTIVE: 'ใช้งาน (ACTIVE)',
  REJECTED: 'ตีกลับแก้ไข',
  CANCELLED: 'ยกเลิก',
  DESTROYED: 'ทำลายแล้ว',
};

export const WORKFLOW_ACTIONS = [
  'SUBMIT_REVIEW',
  'REVIEW_PASS',
  'SUBMIT_APPROVE',
  'APPROVE',
  'REJECT',
  'REOPEN_DRAFT',
  'PUBLISH_ACTIVE',
  'CONFIRM_NO_CHANGE',
  'MANUAL_CANCEL',
  'DESTROY',
] as const;
export type WorkflowAction = (typeof WORKFLOW_ACTIONS)[number];

export const USER_ROLES = ['ADMIN', 'APPROVER', 'EDITOR_REVIEWER', 'VIEWER'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const PERMISSION_CODES = [
  'documents:view_active',
  'documents:view_non_active',
  'documents:create',
  'documents:edit_draft',
  'documents:revise',
  'documents:submit_review',
  'documents:review',
  'documents:submit_approve',
  'documents:approve',
  'documents:publish',
  'documents:confirm_continue',
  'documents:cancel_manual',
  'documents:destroy',
  'copies:manage',
  'reads:view_all',
  'reports:export_master',
  'reports:export_all',
  'audit:view',
  'users:manage',
  'rbac:manage',
  'settings:manage',
  'backup:export',
] as const;
export type PermissionCode = (typeof PERMISSION_CODES)[number];

export type PermissionGroupKey =
  | 'documents_view'
  | 'documents_lifecycle'
  | 'copies_reads'
  | 'reports_audit'
  | 'admin_settings';

export interface PermissionCatalogItem {
  code: PermissionCode;
  group: PermissionGroupKey;
  groupLabelTh: string;
  labelTh: string;
  descriptionTh: string;
}

export const PERMISSION_CATALOG: readonly PermissionCatalogItem[] = [
  // Group 1: การเข้าถึงและดูเอกสาร
  {
    code: 'documents:view_active',
    group: 'documents_view',
    groupLabelTh: 'การเข้าถึงและดูเอกสาร',
    labelTh: 'ดูทะเบียนเอกสารและเอกสารใช้งาน (ACTIVE)',
    descriptionTh: 'ค้นหาและเปิดดูเอกสารสถานะ ACTIVE ในระบบและทะเบียนเอกสารหลัก',
  },
  {
    code: 'documents:view_non_active',
    group: 'documents_view',
    groupLabelTh: 'การเข้าถึงและดูเอกสาร',
    labelTh: 'ดูเอกสารฉบับร่างและประวัติฉบับอื่น',
    descriptionTh: 'เข้าถึงเอกสารที่ไม่อยู่ในสถานะ ACTIVE เช่น ฉบับร่าง รอทบทวน หรือยกเลิก',
  },

  // Group 2: การจัดทำ ทบทวน อนุมัติ และประกาศใช้เอกสาร
  {
    code: 'documents:create',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'สร้างเอกสารใหม่',
    descriptionTh: 'เพิ่มเอกสารควบคุมใหม่เข้าสู่สถานะฉบับร่าง (DRAFT)',
  },
  {
    code: 'documents:edit_draft',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'แก้ไขเอกสารฉบับร่างและอัปโหลดไฟล์',
    descriptionTh: 'แก้ไขข้อมูลเมตาและอัปโหลดไฟล์แนบในสถานะ DRAFT',
  },
  {
    code: 'documents:revise',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'สร้าง Revision ใหม่จากฉบับใช้งาน',
    descriptionTh: 'เปิดฉบับแก้ไขใหม่ (Rev ถัดไป) จากเอกสารที่กำลังใช้งานอยู่',
  },
  {
    code: 'documents:submit_review',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'ส่งทบทวนเอกสาร',
    descriptionTh: 'ส่งเอกสารจากสถานะ DRAFT ไปยัง PENDING_REVIEW',
  },
  {
    code: 'documents:review',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'ทบทวนเอกสาร',
    descriptionTh: 'ตรวจสอบและลงความเห็นผ่านการทบทวนหรือตีกลับเอกสาร',
  },
  {
    code: 'documents:submit_approve',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'ส่งอนุมัติเอกสาร',
    descriptionTh: 'ส่งเอกสารที่ผ่านการทบทวนแล้วเข้าสู่คิวรออนุมัติ',
  },
  {
    code: 'documents:approve',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'อนุมัติเอกสาร',
    descriptionTh: 'พิจารณาอนุมัติหรือไม่อนุมัติเอกสารในสถานะรออนุมัติ',
  },
  {
    code: 'documents:publish',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'บันทึกประกาศใช้เอกสาร (ACTIVE)',
    descriptionTh: 'ประกาศใช้เอกสารที่อนุมัติแล้วและยกเลิกฉบับก่อนหน้าอัตโนมัติ',
  },
  {
    code: 'documents:confirm_continue',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'ยืนยันคงใช้เอกสารต่อ',
    descriptionTh: 'ต่ออายุวันครบกำหนดทบทวนสำหรับเอกสารที่ไม่มีการแก้ไขเนื้อหา',
  },
  {
    code: 'documents:cancel_manual',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'ยกเลิกเอกสารด้วยตนเอง',
    descriptionTh: 'เปลี่ยนสถานะเอกสารจาก APPROVED หรือ ACTIVE เป็น CANCELLED',
  },
  {
    code: 'documents:destroy',
    group: 'documents_lifecycle',
    groupLabelTh: 'การจัดทำ ทบทวน อนุมัติ และประกาศใช้',
    labelTh: 'บันทึกทำลายเอกสาร',
    descriptionTh: 'ลบไฟล์เอกสารที่ครบกำหนดระยะเวลาเก็บรักษาและบันทึกสถานะ DESTROYED',
  },

  // Group 3: สำเนาควบคุมและบันทึกการอ่าน
  {
    code: 'copies:manage',
    group: 'copies_reads',
    groupLabelTh: 'สำเนาควบคุมและบันทึกการอ่าน',
    labelTh: 'จัดการบันทึกการทำสำเนาควบคุม',
    descriptionTh: 'บันทึกการแจกจ่ายสำเนาเอกสารควบคุมไปยังแผนกและผู้รับ',
  },
  {
    code: 'reads:view_all',
    group: 'copies_reads',
    groupLabelTh: 'สำเนาควบคุมและบันทึกการอ่าน',
    labelTh: 'ดูบันทึกการอ่านและการรับทราบเอกสารทั้งหมด',
    descriptionTh: 'ตรวจสอบประวัติการเปิดดูและรับทราบเอกสารของบุคลากรทั้งหมด',
  },

  // Group 4: รายงานและประวัติตรวจสอบ
  {
    code: 'reports:export_master',
    group: 'reports_audit',
    groupLabelTh: 'รายงานและประวัติตรวจสอบ',
    labelTh: 'ส่งออกรายงานทะเบียนเอกสาร (Master List PDF)',
    descriptionTh: 'พิมพ์และส่งออกไฟล์ PDF ของทะเบียนเอกสารที่ใช้งานอยู่',
  },
  {
    code: 'reports:export_all',
    group: 'reports_audit',
    groupLabelTh: 'รายงานและประวัติตรวจสอบ',
    labelTh: 'ดูและส่งออกรายงานสรุปทั้งหมด',
    descriptionTh: 'เข้าถึงรายงานสรุปตามสถานะ ประเภท และรายการเอกสารทั้งหมด',
  },
  {
    code: 'audit:view',
    group: 'reports_audit',
    groupLabelTh: 'รายงานและประวัติตรวจสอบ',
    labelTh: 'ดูบันทึกการตรวจสอบระบบ (Audit Log)',
    descriptionTh: 'ตรวจสอบประวัติกิจกรรมด้านความปลอดภัยและการเปลี่ยนแปลงข้อมูล',
  },

  // Group 5: การจัดการระบบและผู้ดูแล
  {
    code: 'users:manage',
    group: 'admin_settings',
    groupLabelTh: 'การจัดการระบบและผู้ดูแล',
    labelTh: 'จัดการผู้ใช้งาน',
    descriptionTh: 'สร้าง แก้ไข ระงับบัญชี รีเซ็ตรหัสผ่าน และกำหนดสิทธิ์ดาวน์โหลด',
  },
  {
    code: 'rbac:manage',
    group: 'admin_settings',
    groupLabelTh: 'การจัดการระบบและผู้ดูแล',
    labelTh: 'จัดการบทบาทและสิทธิ์ (RBAC)',
    descriptionTh: 'สร้าง แก้ไข ลบ Role และกำหนดสิทธิ์การใช้งานรายความสามารถ',
  },
  {
    code: 'settings:manage',
    group: 'admin_settings',
    groupLabelTh: 'การจัดการระบบและผู้ดูแล',
    labelTh: 'ตั้งค่าระบบ',
    descriptionTh: 'ปรับแต่งขนาดไฟล์สูงสุด วันแจ้งเตือนทบทวน และอายุการเก็บรักษาเอกสาร',
  },
  {
    code: 'backup:export',
    group: 'admin_settings',
    groupLabelTh: 'การจัดการระบบและผู้ดูแล',
    labelTh: 'สำรองข้อมูลระบบ (.zip)',
    descriptionTh: 'สร้างและดาวน์โหลดไฟล์สำรองฐานข้อมูลและไฟล์แนบเข้ารหัส',
  },
] as const;

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, readonly PermissionCode[]> = {
  ADMIN: [...PERMISSION_CODES],
  APPROVER: [
    'documents:view_active',
    'documents:view_non_active',
    'documents:approve',
    'documents:confirm_continue',
    'reads:view_all',
    'reports:export_master',
    'reports:export_all',
    'audit:view',
  ],
  EDITOR_REVIEWER: [
    'documents:view_active',
    'documents:view_non_active',
    'documents:create',
    'documents:edit_draft',
    'documents:revise',
    'documents:submit_review',
    'documents:review',
    'documents:submit_approve',
    'documents:publish',
    'documents:confirm_continue',
    'copies:manage',
    'reads:view_all',
    'reports:export_master',
    'reports:export_all',
  ],
  VIEWER: ['documents:view_active', 'reports:export_master'],
};

export interface AppSettings {
  maxUploadSizeMb: number;
  reviewReminderDays: number[];
  retentionYears: Record<DocType, number>;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  maxUploadSizeMb: 25,
  reviewReminderDays: [30, 7, 1],
  retentionYears: {
    QM: 10,
    PM: 5,
    WI: 5,
    SD: 5,
    FM: 3,
    Other: 3,
  },
};
