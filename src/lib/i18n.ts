import {
  DOC_TYPE_LABELS,
  STATUS_LABELS_TH,
  type DocType,
  type PermissionCode,
  type PermissionGroupKey,
  type WorkflowStatus,
} from '@/lib/domain';

export type AppLocale = 'th' | 'en';

export const LOCALE_STORAGE_KEY = 'docupulse-locale';

export const STATUS_LABELS_EN: Record<WorkflowStatus, string> = {
  DRAFT: 'Draft',
  PENDING_REVIEW: 'Pending Review',
  REVIEWED: 'Reviewed',
  PENDING_APPROVED: 'Pending Approval',
  APPROVED: 'Approved',
  ACTIVE: 'Active',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
  DESTROYED: 'Destroyed',
};

export function getStatusLabel(status: string, locale: AppLocale): string {
  if (locale === 'en' && status in STATUS_LABELS_EN) {
    return STATUS_LABELS_EN[status as WorkflowStatus];
  }
  if (status in STATUS_LABELS_TH) {
    return STATUS_LABELS_TH[status as WorkflowStatus];
  }
  return status;
}

export function getDocTypeLabel(
  docType: string,
  locale: AppLocale,
  fallbackTh?: string
): string {
  if (docType in DOC_TYPE_LABELS) {
    const entry = DOC_TYPE_LABELS[docType as DocType];
    return locale === 'en' ? `${entry.en} (${docType})` : fallbackTh ?? entry.th;
  }
  return fallbackTh ?? docType;
}

const ROLE_LABELS_EN: Record<string, string> = {
  ADMIN: 'Administrator',
  APPROVER: 'Approver',
  EDITOR_REVIEWER: 'Editor / Reviewer',
  VIEWER: 'Viewer',
};

export function getRoleDisplayLabel(
  roleCode: string,
  roleNameFromServer: string | undefined,
  locale: AppLocale
): string {
  if (locale === 'en' && roleCode in ROLE_LABELS_EN) {
    return ROLE_LABELS_EN[roleCode];
  }
  return roleNameFromServer ?? roleCode;
}

const PERMISSION_GROUP_LABELS_EN: Record<PermissionGroupKey, string> = {
  documents_view: 'Document Access & Viewing',
  documents_lifecycle: 'Document Authoring, Review & Lifecycle',
  copies_reads: 'Controlled Copies & Read Logs',
  reports_audit: 'Reports & Audit Trail',
  admin_settings: 'Administration & System Settings',
};

const PERMISSION_LABELS_EN: Record<
  PermissionCode,
  { label: string; description: string }
> = {
  'documents:view_active': {
    label: 'View Master List & Active Documents',
    description: 'Search and view ACTIVE controlled documents across the register.',
  },
  'documents:view_non_active': {
    label: 'View Draft & Non-Active Revisions',
    description: 'Access pre-active drafts, review queues, cancelled, and destroyed records.',
  },
  'documents:create': {
    label: 'Create New Documents',
    description: 'Register new controlled documents starting in DRAFT status.',
  },
  'documents:edit_draft': {
    label: 'Edit Draft Metadata & Upload Files',
    description: 'Update metadata fields and attach files while a revision is in DRAFT.',
  },
  'documents:revise': {
    label: 'Create New Revision from Active',
    description: 'Open a new draft revision (next Rev) from a currently ACTIVE document.',
  },
  'documents:submit_review': {
    label: 'Submit for Review',
    description: 'Transition a document from DRAFT to PENDING_REVIEW.',
  },
  'documents:review': {
    label: 'Review Documents',
    description: 'Approve review pass or reject back to draft (cannot review own submission).',
  },
  'documents:submit_approve': {
    label: 'Submit for Final Approval',
    description: 'Send a REVIEWED revision into the PENDING_APPROVED queue.',
  },
  'documents:approve': {
    label: 'Approve / Reject Documents',
    description: 'Make final approval or rejection decisions on PENDING_APPROVED items.',
  },
  'documents:publish': {
    label: 'Publish Active Document',
    description: 'Publish an APPROVED document to ACTIVE and supersede prior revisions.',
  },
  'documents:confirm_continue': {
    label: 'Confirm Periodic Review Continuation',
    description: 'Extend next review date without modifying document content.',
  },
  'documents:cancel_manual': {
    label: 'Manually Cancel Document',
    description: 'Transition an APPROVED or ACTIVE document to CANCELLED.',
  },
  'documents:destroy': {
    label: 'Destroy Expired Document Files',
    description: 'Permanently delete encrypted files past retention and record DESTROYED.',
  },
  'copies:manage': {
    label: 'Manage Controlled Copies',
    description: 'Record controlled copy distribution to departments and recall completions.',
  },
  'reads:view_all': {
    label: 'View All Read & Acknowledgment Logs',
    description: 'Inspect document view and acknowledgment records across all staff.',
  },
  'reports:export_master': {
    label: 'Export Master List PDF',
    description: 'View and export the Master List of ACTIVE controlled documents as PDF.',
  },
  'reports:export_all': {
    label: 'View & Export All Summary Reports',
    description: 'Access status summary, type summary, and filtered document reports.',
  },
  'audit:view': {
    label: 'View Security Audit Log',
    description: 'Inspect system security events, authentication logs, and audit trails.',
  },
  'users:manage': {
    label: 'Manage User Accounts',
    description: 'Create, edit, lock/unlock, deactivate users, reset passwords, and toggle download access.',
  },
  'rbac:manage': {
    label: 'Manage Roles & Permissions (RBAC)',
    description: 'Create, edit, or delete custom roles and configure granular permission matrices.',
  },
  'settings:manage': {
    label: 'Configure System Settings',
    description: 'Adjust max upload size, review reminder lead days, and retention years.',
  },
  'backup:export': {
    label: 'Export System Backup (.zip)',
    description: 'Generate and download encrypted database and uploads backup archives.',
  },
};

export function getPermissionGroupLabel(
  group: PermissionGroupKey,
  locale: AppLocale,
  fallbackTh: string
): string {
  return locale === 'en' ? PERMISSION_GROUP_LABELS_EN[group] ?? fallbackTh : fallbackTh;
}

export function getPermissionLabel(
  code: PermissionCode,
  locale: AppLocale,
  fallbackTh: string
): string {
  return locale === 'en' ? PERMISSION_LABELS_EN[code]?.label ?? fallbackTh : fallbackTh;
}

export function getPermissionDesc(
  code: PermissionCode,
  locale: AppLocale,
  fallbackTh: string
): string {
  return locale === 'en' ? PERMISSION_LABELS_EN[code]?.description ?? fallbackTh : fallbackTh;
}

const WORKFLOW_ACTION_LABELS: Record<string, { th: string; en: string }> = {
  CREATE: { th: 'สร้างเอกสารใหม่', en: 'Created Document' },
  CREATE_DRAFT: { th: 'สร้างฉบับร่าง', en: 'Created Draft' },
  UPDATE_DRAFT: { th: 'แก้ไขฉบับร่าง', en: 'Updated Draft' },
  UPLOAD: { th: 'อัปโหลดไฟล์แนบ', en: 'Uploaded File' },
  REVISE: { th: 'สร้าง Revision ใหม่', en: 'Opened New Revision' },
  SUBMIT_REVIEW: { th: 'ส่งทบทวน', en: 'Submitted for Review' },
  REVIEW_PASS: { th: 'ทบทวนผ่าน', en: 'Review Passed' },
  SUBMIT_APPROVE: { th: 'ส่งอนุมัติ', en: 'Submitted for Approval' },
  APPROVE: { th: 'อนุมัติเอกสาร', en: 'Approved' },
  REJECT: { th: 'ไม่อนุมัติ / ตีกลับ', en: 'Rejected' },
  REOPEN_DRAFT: { th: 'นำกลับมาแก้ไข', en: 'Reopened Draft' },
  PUBLISH_ACTIVE: { th: 'ประกาศใช้ (ACTIVE)', en: 'Published Active' },
  CONFIRM_NO_CHANGE: { th: 'ยืนยันคงใช้เอกสารต่อ', en: 'Confirmed Continuation' },
  MANUAL_CANCEL: { th: 'ยกเลิกเอกสารด้วยตนเอง', en: 'Cancelled Manually' },
  AUTO_CANCEL: { th: 'ยกเลิกฉบับเดิมอัตโนมัติ', en: 'Superseded Automatically' },
  DESTROY: { th: 'ทำลายเอกสาร', en: 'Destroyed' },
};

export function getWorkflowActionLabel(action: string, locale: AppLocale): string {
  const entry = WORKFLOW_ACTION_LABELS[action];
  if (entry) {
    return locale === 'en' ? entry.en : entry.th;
  }
  return action;
}

const AUDIT_ACTION_LABELS: Record<string, { th: string; en: string }> = {
  LOGIN_SUCCESS: { th: 'เข้าสู่ระบบสำเร็จ', en: 'Login Succeeded' },
  LOGIN_FAILED: { th: 'เข้าสู่ระบบไม่สำเร็จ', en: 'Login Failed' },
  LOGOUT: { th: 'ออกจากระบบ', en: 'Signed Out' },
  PASSWORD_CHANGED: { th: 'เปลี่ยนรหัสผ่าน', en: 'Password Changed' },
  USER_CREATED: { th: 'สร้างบัญชีผู้ใช้', en: 'User Created' },
  USER_UPDATED: { th: 'แก้ไขบัญชีผู้ใช้', en: 'User Updated' },
  USER_DELETED: { th: 'ลบบัญชีผู้ใช้', en: 'User Deleted' },
  ROLE_CREATED: { th: 'สร้างบทบาท RBAC', en: 'Role Created' },
  ROLE_UPDATED: { th: 'แก้ไขสิทธิ์ RBAC', en: 'Role Updated' },
  ROLE_DELETED: { th: 'ลบบทบาท RBAC', en: 'Role Deleted' },
  ROLE_RESET: { th: 'รีเซ็ตสิทธิ์ RBAC', en: 'Role Reset' },
  DOCUMENT_CREATED: { th: 'สร้างเอกสารใหม่', en: 'Document Created' },
  DOCUMENT_REVISED: { th: 'เปิด Revision ใหม่', en: 'Revision Opened' },
  DOCUMENT_TRANSITION: { th: 'เปลี่ยนสถานะเอกสาร', en: 'Status Transition' },
  DOCUMENT_DESTROYED: { th: 'ทำลายไฟล์เอกสาร', en: 'Document Destroyed' },
  FILE_UPLOADED: { th: 'อัปโหลดไฟล์เอกสาร', en: 'File Uploaded' },
  FILE_DOWNLOADED: { th: 'ดาวน์โหลดไฟล์ต้นฉบับ', en: 'File Downloaded' },
  DOWNLOAD_DENIED: { th: 'ปฏิเสธการดาวน์โหลด', en: 'Download Denied' },
  PREVIEW_VIEWED: { th: 'เปิดดูเอกสาร', en: 'Preview Viewed' },
  DOCUMENT_ACKNOWLEDGED: { th: 'รับทราบเอกสาร', en: 'Document Acknowledged' },
  COPY_CREATED: { th: 'บันทึกสำเนาควบคุม', en: 'Copy Issued' },
  COPY_RECALLED: { th: 'เรียกคืนสำเนาควบคุม', en: 'Copy Recalled' },
  EXPORT_PDF: { th: 'ส่งออกรายงาน PDF', en: 'Exported PDF' },
  BACKUP_EXPORTED: { th: 'สำรองข้อมูลระบบ', en: 'Backup Exported' },
  SETTINGS_UPDATED: { th: 'บันทึกตั้งค่าระบบ', en: 'Settings Updated' },
};

export function getAuditActionLabel(action: string, locale: AppLocale): string {
  const entry = AUDIT_ACTION_LABELS[action];
  if (entry) {
    return locale === 'en' ? entry.en : entry.th;
  }
  return action;
}

export const CALENDAR_MONTHS_TH = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
] as const;

export const CALENDAR_MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const CALENDAR_WEEKDAYS_TH = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'] as const;
export const CALENDAR_WEEKDAYS_EN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
