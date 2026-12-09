import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLE_PERMISSIONS,
  DOC_CATEGORIES,
  DOC_TYPES,
  FM_SUBTYPES,
  PERMISSION_CATALOG,
  SD_SUBTYPES,
  STATUS_LABELS_TH,
  USER_ROLES,
  WORKFLOW_STATUSES,
} from '../src/lib/domain';
import {
  addYearsIso,
  formatBuddhistDate,
  formatBuddhistDateTime,
  normalizeDateSearchQuery,
  parseBuddhistDateToIso,
  todayBangkokIso,
} from '../src/lib/dates';
import {
  controlledCopySchema,
  documentMetadataSchema,
  formatZodErrorThai,
  roleCreateSchema,
  roleUpdateSchema,
  settingsUpdateSchema,
  transitionSchema,
  userCreateSchema,
} from '../src/lib/validation';

describe('Domain taxonomy and RBAC defaults', () => {
  it('exposes exact document taxonomy, workflow statuses, and 22 permissions across 5 Thai groups', () => {
    expect(DOC_TYPES).toEqual(['QM', 'PM', 'WI', 'SD', 'FM', 'Other']);
    expect(SD_SUBTYPES).toEqual(['SD', 'MN', 'RF', 'PI', 'CF', 'Other']);
    expect(FM_SUBTYPES).toEqual(['Internal Form', 'External Form', 'Electronic Form']);
    expect(DOC_CATEGORIES).toEqual([
      'Management',
      'Chemistry',
      'Hematology',
      'Immunology',
      'Microscopy',
      'Microbiology',
      'Blood Bank',
      'Molecular Biology',
      'Other',
    ]);
    expect(WORKFLOW_STATUSES).toHaveLength(9);
    for (const status of WORKFLOW_STATUSES) {
      expect(STATUS_LABELS_TH[status]).toBeTruthy();
    }
    expect(USER_ROLES).toEqual(['ADMIN', 'APPROVER', 'EDITOR_REVIEWER', 'VIEWER']);

    expect(PERMISSION_CATALOG).toHaveLength(22);
    const groups = new Set(PERMISSION_CATALOG.map((p) => p.groupLabelTh));
    expect(groups.size).toBe(5);

    expect(DEFAULT_ROLE_PERMISSIONS.ADMIN).toHaveLength(22);
    expect(DEFAULT_ROLE_PERMISSIONS.APPROVER).toEqual([
      'documents:view_active',
      'documents:view_non_active',
      'documents:approve',
      'documents:confirm_continue',
      'reads:view_all',
      'reports:export_master',
      'reports:export_all',
      'audit:view',
    ]);
    expect(DEFAULT_ROLE_PERMISSIONS.EDITOR_REVIEWER).toEqual([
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
    ]);
    expect(DEFAULT_ROLE_PERMISSIONS.VIEWER).toEqual([
      'documents:view_active',
      'reports:export_master',
    ]);
  });
});

describe('Buddhist Era dates and Thai validation', () => {
  it('formats ISO dates to DD/MM/BBBB and parses valid leap days while rejecting invalid ones', () => {
    expect(formatBuddhistDate('2026-12-09')).toBe('09/12/2569');
    expect(formatBuddhistDateTime('2026-12-09T07:30:00.000Z')).toBe('09/12/2569 14:30');
    expect(parseBuddhistDateToIso('09/12/2569')).toBe('2026-12-09');
    expect(parseBuddhistDateToIso('2026-12-09')).toBe('2026-12-09');
    expect(parseBuddhistDateToIso('29/02/2567')).toBe('2024-02-29'); // leap year
    expect(parseBuddhistDateToIso('29/02/2569')).toBeNull(); // Review Focus #1: non-leap 2026
    expect(parseBuddhistDateToIso('2026-02-29')).toBeNull();
    expect(parseBuddhistDateToIso('31/04/2569')).toBeNull();
    expect(normalizeDateSearchQuery('09/12/2569')).toContain('2026-12-09');
    expect(normalizeDateSearchQuery('12/2569')).toContain('2026-12');
    expect(normalizeDateSearchQuery('2569')).toContain('2026');
  });

  it('computes todayBangkokIso and addYearsIso accurately including leap-day boundaries', () => {
    const today = todayBangkokIso();
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parseBuddhistDateToIso(today)).toBe(today);

    expect(addYearsIso('2023-12-10', 3)).toBe('2026-12-10');
    expect(addYearsIso('2024-02-29', 1)).toBe('2025-02-28');
    expect(addYearsIso('2024-02-29', 4)).toBe('2028-02-29');
    expect(() => addYearsIso('2026-02-29', 1)).toThrow();
  });

  it('rejects missing subtype on SD/FM and nextReviewDate <= effectiveDate with plain Thai messages', () => {
    const missingSubtype = documentMetadataSchema.safeParse({
      docNumber: 'SD-CHM-001',
      title: 'คู่มือเครื่อง',
      docType: 'SD',
      category: 'Chemistry',
      effectiveDate: '2026-12-09',
      nextReviewDate: '2027-12-09',
    });
    expect(missingSubtype.success).toBe(false);
    if (!missingSubtype.success) {
      expect(formatZodErrorThai(missingSubtype.error)).toBe(
        'กรุณาเลือกประเภทย่อยสำหรับเอกสารประเภทนี้'
      );
    }

    const missingFmSubtype = documentMetadataSchema.safeParse({
      docNumber: 'FM-CHM-001',
      title: 'แบบฟอร์มบันทึก',
      docType: 'FM',
      category: 'Chemistry',
      effectiveDate: '09/12/2569',
      nextReviewDate: '09/12/2570',
    });
    expect(missingFmSubtype.success).toBe(false);
    if (!missingFmSubtype.success) {
      expect(formatZodErrorThai(missingFmSubtype.error)).toBe(
        'กรุณาเลือกประเภทย่อยสำหรับเอกสารประเภทนี้'
      );
    }

    const badReviewDate = documentMetadataSchema.safeParse({
      docNumber: 'QM-MGT-001',
      title: 'คู่มือคุณภาพ',
      docType: 'QM',
      category: 'Management',
      effectiveDate: '2026-12-09',
      nextReviewDate: '2026-12-09',
    });
    expect(badReviewDate.success).toBe(false);
    if (!badReviewDate.success) {
      expect(formatZodErrorThai(badReviewDate.error)).toBe(
        'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร'
      );
    }

    const invalidLeapInput = documentMetadataSchema.safeParse({
      docNumber: 'QM-MGT-002',
      title: 'คู่มือคุณภาพ 2',
      docType: 'QM',
      category: 'Management',
      effectiveDate: '29/02/2569',
      nextReviewDate: '01/03/2570',
    });
    expect(invalidLeapInput.success).toBe(false);
    if (!invalidLeapInput.success) {
      expect(formatZodErrorThai(invalidLeapInput.error)).not.toMatch(/Zod|Required|Invalid/i);
    }

    const validBuddhist = documentMetadataSchema.safeParse({
      docNumber: 'SD-CHM-001',
      title: 'คู่มือเครื่องวิเคราะห์เคมี',
      docType: 'SD',
      docSubtype: 'MN',
      category: 'Chemistry',
      effectiveDate: '09/12/2569',
      nextReviewDate: '09/12/2570',
    });
    expect(validBuddhist.success).toBe(true);
    if (validBuddhist.success) {
      expect(validBuddhist.data.effectiveDate).toBe('2026-12-09');
      expect(validBuddhist.data.nextReviewDate).toBe('2027-12-09');
    }
  });

  it('validates transitionSchema for REJECT, MANUAL_CANCEL, and PUBLISH_ACTIVE in plain Thai', () => {
    const missingRejectReason = transitionSchema.safeParse({
      targetAction: 'REJECT',
      comment: '   ',
    });
    expect(missingRejectReason.success).toBe(false);

    const missingCancelReason = transitionSchema.safeParse({
      targetAction: 'MANUAL_CANCEL',
    });
    expect(missingCancelReason.success).toBe(false);
    if (!missingCancelReason.success) {
      expect(formatZodErrorThai(missingCancelReason.error)).toBe(
        'กรุณาระบุเหตุผลในการยกเลิกเอกสาร'
      );
    }

    const validPublish = transitionSchema.safeParse({
      targetAction: 'PUBLISH_ACTIVE',
      effectiveDate: '09/12/2569',
      nextReviewDate: '09/12/2570',
    });
    expect(validPublish.success).toBe(true);
    if (validPublish.success) {
      expect(validPublish.data.effectiveDate).toBe('2026-12-09');
      expect(validPublish.data.nextReviewDate).toBe('2027-12-09');
    }
  });

  it('validates roleCreateSchema, roleUpdateSchema, controlledCopySchema, userCreateSchema, and settingsUpdateSchema', () => {
    // roleCreateSchema
    const badRoleCode = roleCreateSchema.safeParse({
      code: 'qa-officer',
      name: 'เจ้าหน้าที่ QA',
      permissions: ['documents:view_active'],
    });
    expect(badRoleCode.success).toBe(false);
    if (!badRoleCode.success) {
      expect(formatZodErrorThai(badRoleCode.error)).not.toMatch(/regex|pattern|Invalid/i);
    }

    const validRole = roleCreateSchema.safeParse({
      code: 'QA_OFFICER',
      name: 'เจ้าหน้าที่ประกันคุณภาพ',
      description: 'ตรวจสอบเอกสารและรายงาน',
      permissions: ['documents:view_active', 'reports:export_master'],
    });
    expect(validRole.success).toBe(true);

    // roleUpdateSchema
    const emptyRoleUpdate = roleUpdateSchema.safeParse({});
    expect(emptyRoleUpdate.success).toBe(false);
    if (!emptyRoleUpdate.success) {
      expect(formatZodErrorThai(emptyRoleUpdate.error)).toBe('กรุณาระบุข้อมูลที่ต้องการแก้ไข');
    }

    const nameOnlyRoleUpdate = roleUpdateSchema.safeParse({ name: 'New Role' });
    expect(nameOnlyRoleUpdate.success).toBe(true);
    if (nameOnlyRoleUpdate.success) {
      expect(nameOnlyRoleUpdate.data.description).toBeUndefined();
    }

    const clearedDescRoleUpdate = roleUpdateSchema.safeParse({ description: '' });
    expect(clearedDescRoleUpdate.success).toBe(true);
    if (clearedDescRoleUpdate.success) {
      expect(clearedDescRoleUpdate.data.description).toBeNull();
    }

    const emptyPermsRoleUpdate = roleUpdateSchema.safeParse({
      permissions: [],
    });
    expect(emptyPermsRoleUpdate.success).toBe(false);

    const validRoleUpdate = roleUpdateSchema.safeParse({
      name: 'เจ้าหน้าที่ QA อาวุโส',
      permissions: ['documents:view_active', 'audit:view'],
    });
    expect(validRoleUpdate.success).toBe(true);
    if (validRoleUpdate.success) {
      expect(validRoleUpdate.data.description).toBeUndefined();
    }

    // controlledCopySchema
    const invalidCopy = controlledCopySchema.safeParse({
      revisionId: 'rev-1',
      copyNumber: '',
      copyCount: 0,
      departmentOrLocation: 'Chemistry',
      recipientName: 'สมศรี',
      copiedAt: '29/02/2569',
    });
    expect(invalidCopy.success).toBe(false);
    if (!invalidCopy.success) {
      expect(formatZodErrorThai(invalidCopy.error)).not.toMatch(/Required|Too small/i);
    }

    const validCopy = controlledCopySchema.safeParse({
      revisionId: 'rev-1',
      copyNumber: 'CP-01',
      copyCount: 2,
      departmentOrLocation: 'แผนกเคมีคลินิก',
      recipientName: 'สมศรี ใจดี',
      copiedAt: '09/12/2569',
    });
    expect(validCopy.success).toBe(true);
    if (validCopy.success) {
      expect(validCopy.data.copiedAt).toBe('2026-12-09');
    }

    // userCreateSchema
    const weakPasswordUser = userCreateSchema.safeParse({
      username: 'qa01',
      fullName: 'สมชาย แล็บ',
      email: 'bad-email',
      role: 'QA_OFFICER',
      canDownload: true,
      password: '123',
    });
    expect(weakPasswordUser.success).toBe(false);

    const validUser = userCreateSchema.safeParse({
      username: 'qa.officer',
      fullName: 'สมชาย แล็บ',
      email: 'qa@lab.local',
      department: 'QA',
      role: 'QA_OFFICER',
      canDownload: false,
      password: 'StrongPassword#2569',
    });
    expect(validUser.success).toBe(true);

    // settingsUpdateSchema
    const badSettings = settingsUpdateSchema.safeParse({
      maxUploadSizeMb: 0,
      reviewReminderDays: [],
      retentionYears: { QM: 10, PM: 5, WI: 5, SD: 5, FM: 0, Other: 3 },
    });
    expect(badSettings.success).toBe(false);

    const validSettings = settingsUpdateSchema.safeParse({
      maxUploadSizeMb: 25,
      reviewReminderDays: [30, 7, 1],
      retentionYears: { QM: 10, PM: 5, WI: 5, SD: 5, FM: 3, Other: 3 },
    });
    expect(validSettings.success).toBe(true);
  });
});
