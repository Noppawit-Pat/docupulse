import { z, type ZodError } from 'zod';
import { parseBuddhistDateToIso } from './dates';
import {
  DOC_CATEGORIES,
  DOC_TYPES,
  FM_SUBTYPES,
  PERMISSION_CODES,
  SD_SUBTYPES,
  WORKFLOW_ACTIONS,
} from './domain';

function requiredTrimmedString(requiredMsg: string) {
  return z
    .string({
      required_error: requiredMsg,
      invalid_type_error: requiredMsg,
    })
    .trim()
    .min(1, requiredMsg);
}

function optionalTrimmedNullableString() {
  return z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null));
}

function optionalUpdateNullableString() {
  return z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v && v.length > 0 ? v : null));
}

function buddhistOrIsoDateField(requiredMsg: string, invalidMsg: string) {
  return z
    .string({
      required_error: requiredMsg,
      invalid_type_error: requiredMsg,
    })
    .trim()
    .min(1, requiredMsg)
    .transform((val, ctx) => {
      const iso = parseBuddhistDateToIso(val);
      if (!iso) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: invalidMsg,
        });
        return z.NEVER;
      }
      return iso;
    });
}

function optionalBuddhistOrIsoDateField(invalidMsg: string) {
  return z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((val, ctx) => {
      if (!val || val.length === 0) {
        return undefined;
      }
      const iso = parseBuddhistDateToIso(val);
      if (!iso) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: invalidMsg,
        });
        return z.NEVER;
      }
      return iso;
    });
}

/**
 * Validates and normalizes controlled document metadata with plain Thai error copy.
 */
export const documentMetadataSchema = z
  .object({
    docNumber: requiredTrimmedString('กรุณาระบุเลขที่เอกสาร'),
    title: requiredTrimmedString('กรุณาระบุชื่อเอกสาร'),
    docType: z.enum(DOC_TYPES, {
      required_error: 'กรุณาเลือกประเภทเอกสารหลัก',
      invalid_type_error: 'กรุณาเลือกประเภทเอกสารหลัก',
    }),
    docSubtype: optionalTrimmedNullableString(),
    category: z.enum(DOC_CATEGORIES, {
      required_error: 'กรุณาเลือกหมวดหมู่เอกสาร',
      invalid_type_error: 'กรุณาเลือกหมวดหมู่เอกสาร',
    }),
    effectiveDate: buddhistOrIsoDateField(
      'กรุณาระบุวันที่เริ่มใช้เอกสาร',
      'รูปแบบวันที่เริ่มใช้เอกสารไม่ถูกต้อง (ตัวอย่าง 09/12/2569)'
    ),
    nextReviewDate: buddhistOrIsoDateField(
      'กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป',
      'รูปแบบวันที่ทบทวนเอกสารครั้งถัดไปไม่ถูกต้อง (ตัวอย่าง 09/12/2570)'
    ),
    notes: optionalTrimmedNullableString(),
  })
  .superRefine((data, ctx) => {
    if (data.docType === 'SD') {
      if (!data.docSubtype || !(SD_SUBTYPES as readonly string[]).includes(data.docSubtype)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['docSubtype'],
          message: 'กรุณาเลือกประเภทย่อยสำหรับเอกสารประเภทนี้',
        });
      }
    } else if (data.docType === 'FM') {
      if (!data.docSubtype || !(FM_SUBTYPES as readonly string[]).includes(data.docSubtype)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['docSubtype'],
          message: 'กรุณาเลือกประเภทย่อยสำหรับเอกสารประเภทนี้',
        });
      }
    }

    if (data.nextReviewDate <= data.effectiveDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nextReviewDate'],
        message: 'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร',
      });
    }
  });

/**
 * Validates workflow transition requests including rejection/cancellation reasons and publish dates.
 */
export const transitionSchema = z
  .object({
    targetAction: z.enum(WORKFLOW_ACTIONS, {
      required_error: 'กรุณาระบุคำสั่งเปลี่ยนสถานะเอกสาร',
      invalid_type_error: 'คำสั่งเปลี่ยนสถานะเอกสารไม่ถูกต้อง',
    }),
    comment: optionalTrimmedNullableString(),
    cancellationReason: optionalTrimmedNullableString(),
    effectiveDate: optionalBuddhistOrIsoDateField(
      'รูปแบบวันที่เริ่มใช้เอกสารไม่ถูกต้อง (ตัวอย่าง 09/12/2569)'
    ),
    nextReviewDate: optionalBuddhistOrIsoDateField(
      'รูปแบบวันที่ทบทวนเอกสารครั้งถัดไปไม่ถูกต้อง (ตัวอย่าง 09/12/2570)'
    ),
  })
  .superRefine((data, ctx) => {
    if (data.targetAction === 'REJECT' && !data.comment) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comment'],
        message: 'กรุณาระบุเหตุผลในการตีกลับหรือไม่อนุมัติเอกสาร',
      });
    }

    if (data.targetAction === 'MANUAL_CANCEL') {
      const reason = data.cancellationReason ?? data.comment;
      if (!reason) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['cancellationReason'],
          message: 'กรุณาระบุเหตุผลในการยกเลิกเอกสาร',
        });
      }
    }

    if (data.targetAction === 'PUBLISH_ACTIVE') {
      if (!data.effectiveDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['effectiveDate'],
          message: 'กรุณาระบุวันที่เริ่มใช้เอกสาร',
        });
      }
      if (!data.nextReviewDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['nextReviewDate'],
          message: 'กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป',
        });
      }
      if (data.effectiveDate && data.nextReviewDate && data.nextReviewDate <= data.effectiveDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['nextReviewDate'],
          message: 'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร',
        });
      }
    }

    if (data.targetAction === 'CONFIRM_NO_CHANGE') {
      if (!data.nextReviewDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['nextReviewDate'],
          message: 'กรุณาระบุวันที่ทบทวนเอกสารครั้งถัดไป',
        });
      } else if (data.effectiveDate && data.nextReviewDate <= data.effectiveDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['nextReviewDate'],
          message: 'วันครบกำหนดทบทวนต้องมากกว่าวันที่เริ่มใช้เอกสาร',
        });
      }
    }
  });

/**
 * Validates controlled copy distribution records.
 */
export const controlledCopySchema = z.object({
  revisionId: requiredTrimmedString('กรุณาเลือกเอกสารที่ต้องการบันทึกสำเนา'),
  copyNumber: requiredTrimmedString('กรุณาระบุเลขที่สำเนา'),
  copyCount: z.coerce
    .number({
      required_error: 'กรุณาระบุจำนวนชุดสำเนา',
      invalid_type_error: 'จำนวนชุดสำเนาต้องเป็นตัวเลขจำนวนเต็ม',
    })
    .int('จำนวนชุดสำเนาต้องเป็นตัวเลขจำนวนเต็ม')
    .min(1, 'จำนวนชุดสำเนาต้องมากกว่าหรือเท่ากับ 1'),
  departmentOrLocation: requiredTrimmedString('กรุณาระบุแผนกหรือที่อยู่ผู้รับสำเนา'),
  recipientName: requiredTrimmedString('กรุณาระบุชื่อผู้รับสำเนา'),
  copiedAt: buddhistOrIsoDateField(
    'กรุณาระบุวันที่ทำสำเนา',
    'รูปแบบวันที่ทำสำเนาไม่ถูกต้อง (ตัวอย่าง 09/12/2569)'
  ),
  notes: optionalTrimmedNullableString(),
});

/**
 * Validates user creation payloads with dynamic role slug support.
 */
export const userCreateSchema = z.object({
  username: requiredTrimmedString('กรุณาระบุชื่อผู้ใช้')
    .min(3, 'ชื่อผู้ใช้ต้องมีอย่างน้อย 3 ตัวอักษร')
    .regex(
      /^[a-zA-Z0-9._-]+$/,
      'ชื่อผู้ใช้ต้องประกอบด้วยตัวอักษรภาษาอังกฤษ ตัวเลข หรือ . _ - เท่านั้น'
    ),
  fullName: requiredTrimmedString('กรุณาระบุชื่อ-นามสกุล'),
  email: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && v.length > 0 ? v : null))
    .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
      message: 'รูปแบบอีเมลไม่ถูกต้อง',
    }),
  department: optionalTrimmedNullableString(),
  role: requiredTrimmedString('กรุณาเลือกบทบาทผู้ใช้งาน').regex(
    /^[A-Z][A-Z0-9_]{1,49}$/,
    'รหัสบทบาทผู้ใช้งานไม่ถูกต้อง'
  ),
  canDownload: z.boolean().default(false),
  isActive: z.boolean().optional().default(true),
  password: z
    .string({
      required_error: 'กรุณาระบุรหัสผ่าน',
      invalid_type_error: 'กรุณาระบุรหัสผ่าน',
    })
    .min(8, 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร')
    .max(256, 'รหัสผ่านต้องมีความยาวไม่เกิน 256 ตัวอักษร')
    .refine((v) => v.trim().length > 0, {
      message: 'รหัสผ่านต้องไม่เป็นช่องว่างทั้งหมด',
    }),
});

/**
 * Validates partial or full user updates including dynamic role slug and optional admin password reset.
 */
export const userUpdateSchema = z
  .object({
    fullName: requiredTrimmedString('กรุณาระบุชื่อ-นามสกุล').optional(),
    email: z
      .string()
      .trim()
      .nullable()
      .optional()
      .transform((v) => (v === undefined ? undefined : v && v.length > 0 ? v : null))
      .refine((v) => v === undefined || v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
        message: 'รูปแบบอีเมลไม่ถูกต้อง',
      }),
    department: optionalUpdateNullableString(),
    role: requiredTrimmedString('กรุณาเลือกบทบาทผู้ใช้งาน')
      .regex(/^[A-Z][A-Z0-9_]{1,49}$/, 'รหัสบทบาทผู้ใช้งานไม่ถูกต้อง')
      .optional(),
    canDownload: z
      .boolean({ invalid_type_error: 'สิทธิ์ดาวน์โหลดต้องเป็นค่าจริงหรือเท็จ' })
      .optional(),
    isActive: z
      .boolean({ invalid_type_error: 'สถานะผู้ใช้งานต้องเป็นค่าจริงหรือเท็จ' })
      .optional(),
    mustChangePassword: z
      .boolean({ invalid_type_error: 'สถานะบังคับเปลี่ยนรหัสผ่านต้องเป็นค่าจริงหรือเท็จ' })
      .optional(),
    password: z
      .string({ invalid_type_error: 'รหัสผ่านไม่ถูกต้อง' })
      .min(8, 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร')
      .max(256, 'รหัสผ่านต้องมีความยาวไม่เกิน 256 ตัวอักษร')
      .refine((v) => v.trim().length > 0, {
        message: 'รหัสผ่านต้องไม่เป็นช่องว่างทั้งหมด',
      })
      .optional(),
    unlock: z
      .boolean({ invalid_type_error: 'คำสั่งปลดล็อกบัญชีต้องเป็นค่าจริงหรือเท็จ' })
      .optional(),
  })
  .refine(
    (val) =>
      val.fullName !== undefined ||
      val.email !== undefined ||
      val.department !== undefined ||
      val.role !== undefined ||
      val.canDownload !== undefined ||
      val.isActive !== undefined ||
      val.mustChangePassword !== undefined ||
      val.password !== undefined ||
      val.unlock !== undefined,
    { message: 'กรุณาระบุข้อมูลที่ต้องการแก้ไข' }
  );

const permissionsArraySchema = z
  .array(
    z.enum(PERMISSION_CODES, {
      invalid_type_error: 'รหัสสิทธิ์การใช้งานไม่ถูกต้อง',
    }),
    {
      required_error: 'กรุณาเลือกสิทธิ์การใช้งาน',
      invalid_type_error: 'รายการสิทธิ์การใช้งานไม่ถูกต้อง',
    }
  )
  .min(1, 'กรุณาเลือกสิทธิ์การใช้งานอย่างน้อย 1 รายการ')
  .transform((arr) => Array.from(new Set(arr)));

/**
 * Validates creation of a new RBAC role.
 */
export const roleCreateSchema = z.object({
  code: requiredTrimmedString('กรุณาระบุรหัส Role').regex(
    /^[A-Z][A-Z0-9_]{1,49}$/,
    'รหัส Role ต้องขึ้นต้นด้วยตัวอักษรภาษาอังกฤษพิมพ์ใหญ่ และใช้ได้เฉพาะตัวพิมพ์ใหญ่ ตัวเลข หรือ _'
  ),
  name: requiredTrimmedString('กรุณาระบุชื่อ Role'),
  description: optionalTrimmedNullableString(),
  permissions: permissionsArraySchema,
});

/**
 * Validates partial or full updates to an RBAC role.
 */
export const roleUpdateSchema = z
  .object({
    name: requiredTrimmedString('กรุณาระบุชื่อ Role').optional(),
    description: optionalUpdateNullableString(),
    permissions: permissionsArraySchema.optional(),
  })
  .refine(
    (val) =>
      val.name !== undefined || val.description !== undefined || val.permissions !== undefined,
    { message: 'กรุณาระบุข้อมูลที่ต้องการแก้ไข' }
  );

const retentionYearField = z.coerce
  .number({
    required_error: 'กรุณาระบุจำนวนปีเก็บรักษาเอกสาร',
    invalid_type_error: 'จำนวนปีเก็บรักษาเอกสารต้องเป็นตัวเลขจำนวนเต็ม',
  })
  .int('จำนวนปีเก็บรักษาเอกสารต้องเป็นตัวเลขจำนวนเต็ม')
  .min(1, 'จำนวนปีเก็บรักษาเอกสารต้องอยู่ระหว่าง 1 ถึง 100 ปี')
  .max(100, 'จำนวนปีเก็บรักษาเอกสารต้องอยู่ระหว่าง 1 ถึง 100 ปี');

/**
 * Validates system settings updates (upload limit, review reminder days, retention years per docType).
 */
export const settingsUpdateSchema = z.object({
  maxUploadSizeMb: z.coerce
    .number({
      required_error: 'กรุณาระบุขนาดไฟล์สูงสุด',
      invalid_type_error: 'ขนาดไฟล์สูงสุดต้องเป็นตัวเลขจำนวนเต็ม',
    })
    .int('ขนาดไฟล์สูงสุดต้องเป็นตัวเลขจำนวนเต็ม')
    .min(1, 'ขนาดไฟล์สูงสุดต้องอยู่ระหว่าง 1 ถึง 500 MB')
    .max(500, 'ขนาดไฟล์สูงสุดต้องอยู่ระหว่าง 1 ถึง 500 MB'),
  reviewReminderDays: z
    .array(
      z.coerce
        .number({ invalid_type_error: 'จำนวนวันแจ้งเตือนต้องเป็นตัวเลขจำนวนเต็ม' })
        .int('จำนวนวันแจ้งเตือนต้องเป็นตัวเลขจำนวนเต็ม')
        .min(1, 'จำนวนวันแจ้งเตือนต้องอยู่ระหว่าง 1 ถึง 365 วัน')
        .max(365, 'จำนวนวันแจ้งเตือนต้องอยู่ระหว่าง 1 ถึง 365 วัน'),
      {
        required_error: 'กรุณาระบุวันแจ้งเตือนล่วงหน้า',
        invalid_type_error: 'รูปแบบวันแจ้งเตือนล่วงหน้าไม่ถูกต้อง',
      }
    )
    .min(1, 'กรุณาระบุวันแจ้งเตือนล่วงหน้าอย่างน้อย 1 ค่า')
    .transform((days) => Array.from(new Set(days)).sort((a, b) => b - a)),
  retentionYears: z.object(
    {
      QM: retentionYearField,
      PM: retentionYearField,
      WI: retentionYearField,
      SD: retentionYearField,
      FM: retentionYearField,
      Other: retentionYearField,
    },
    {
      required_error: 'กรุณาระบุอายุการเก็บรักษาเอกสารให้ครบทุกประเภท',
      invalid_type_error: 'รูปแบบอายุการเก็บรักษาเอกสารไม่ถูกต้อง',
    }
  ),
});

const GENERIC_ZOD_PREFIXES = /^(Required|Invalid|Expected|String must|Number must|Array must)/i;

/**
 * Formats a ZodError into clean, friendly Thai text without technical field paths or Zod jargon.
 */
export function formatZodErrorThai(err: ZodError): string {
  const uniqueMessages: string[] = [];
  for (const issue of err.issues) {
    const raw = issue.message?.trim() ?? '';
    const clean =
      raw.length === 0 || GENERIC_ZOD_PREFIXES.test(raw)
        ? 'กรุณาตรวจสอบข้อมูลที่กรอกให้ครบถ้วนและถูกต้อง'
        : raw;
    if (!uniqueMessages.includes(clean)) {
      uniqueMessages.push(clean);
    }
  }
  return uniqueMessages.join(', ') || 'กรุณาตรวจสอบข้อมูลที่กรอกให้ครบถ้วนและถูกต้อง';
}
