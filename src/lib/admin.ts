import { randomUUID } from 'node:crypto';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { ensureDatabaseReady, getDb } from '@/db';
import { roles, sessions, users, type RoleRow, type UserRow } from '@/db/schema';
import { writeAuditLogWithDb } from '@/lib/audit';
import { parsePermissionsJson, type AuthUser } from '@/lib/auth';
import { hashPassword } from '@/lib/crypto';
import { formatBuddhistDateTime } from '@/lib/dates';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  type PermissionCatalogItem,
  type PermissionCode,
  type UserRole,
} from '@/lib/domain';
import { hasPermission } from '@/lib/rbac';
import {
  formatZodErrorThai,
  roleCreateSchema,
  roleUpdateSchema,
  userCreateSchema,
  userUpdateSchema,
} from '@/lib/validation';
import { WorkflowError } from '@/lib/workflow';

export interface AdminOperationOptions {
  ipAddress?: string | null;
  dataDir?: string;
}

export interface PublicUserRecord {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  department: string | null;
  role: string;
  roleName: string;
  roleIsSystem: boolean;
  canDownload: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  failedLoginAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
  updatedAt: string;
  createdAtTh: string;
  updatedAtTh: string;
}

export interface AdminRoleRecord {
  code: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: PermissionCode[];
  userCount: number;
  createdAt: string;
  updatedAt: string;
  createdAtTh: string;
  updatedAtTh: string;
}

export interface ListUsersFilters {
  q?: string;
  role?: string;
  isActive?: boolean;
}

function classifySqliteConstraint(
  err: unknown
): { kind: 'unique' | 'foreign_key' | 'other'; message: string } {
  let current: unknown = err;
  let combinedMessage = '';
  for (let depth = 0; depth < 6 && current; depth++) {
    if (typeof current === 'object' && current !== null) {
      const rec = current as { code?: unknown; message?: unknown; cause?: unknown };
      const msg = typeof rec.message === 'string' ? rec.message : '';
      if (msg) {
        combinedMessage = combinedMessage ? `${combinedMessage} ${msg}` : msg;
      }
      if (
        rec.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' ||
        /FOREIGN KEY constraint failed/i.test(msg)
      ) {
        return { kind: 'foreign_key', message: combinedMessage };
      }
      if (
        rec.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
        rec.code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
        /UNIQUE constraint failed/i.test(msg)
      ) {
        return { kind: 'unique', message: combinedMessage };
      }
      current = rec.cause;
    } else {
      break;
    }
  }
  return { kind: 'other', message: combinedMessage };
}

function toPublicUserRecord(user: UserRow, role: RoleRow): PublicUserRecord {
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    email: user.email,
    department: user.department,
    role: user.role,
    roleName: role.name,
    roleIsSystem: role.isSystem,
    canDownload: user.canDownload,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    failedLoginAttempts: user.failedLoginAttempts,
    lockedUntil: user.lockedUntil,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    createdAtTh: formatBuddhistDateTime(user.createdAt),
    updatedAtTh: formatBuddhistDateTime(user.updatedAt),
  };
}

function toAdminRoleRecord(role: RoleRow, userCount: number): AdminRoleRecord {
  return {
    code: role.code,
    name: role.name,
    description: role.description,
    isSystem: role.isSystem,
    permissions: parsePermissionsJson(role.permissionsJson),
    userCount,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
    createdAtTh: formatBuddhistDateTime(role.createdAt),
    updatedAtTh: formatBuddhistDateTime(role.updatedAt),
  };
}

function assertUsersManagePermission(actor: AuthUser): void {
  if (!actor || !actor.isActive || !hasPermission(actor, 'users:manage')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์จัดการผู้ใช้งาน');
  }
}

function assertRbacManagePermission(actor: AuthUser): void {
  if (!actor || !actor.isActive || !hasPermission(actor, 'rbac:manage')) {
    throw new WorkflowError(403, 'คุณไม่มีสิทธิ์จัดการบทบาทและสิทธิ์การใช้งาน (RBAC)');
  }
}

/**
 * Lists all users joined with live `roles` metadata (never exposing `passwordHash`).
 */
export async function listUsersAdmin(
  filters: ListUsersFilters = {},
  dataDir?: string
): Promise<PublicUserRecord[]> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const rows = await db
    .select({ user: users, role: roles })
    .from(users)
    .innerJoin(roles, eq(users.role, roles.code))
    .orderBy(asc(users.username));

  const search = filters.q?.trim().toLowerCase() ?? '';
  const roleFilter = filters.role?.trim() ?? '';

  return rows
    .filter(({ user, role }) => {
      if (roleFilter && user.role !== roleFilter) {
        return false;
      }
      if (typeof filters.isActive === 'boolean' && user.isActive !== filters.isActive) {
        return false;
      }
      if (search) {
        const haystack = [
          user.username,
          user.fullName,
          user.email ?? '',
          user.department ?? '',
          user.role,
          role.name,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) {
          return false;
        }
      }
      return true;
    })
    .map(({ user, role }) => toPublicUserRecord(user, role));
}

/**
 * Creates a new user account bound to any live `roles.code` (system or custom) with scrypt password hashing.
 */
export async function createUserAdmin(
  input: unknown,
  actor: AuthUser,
  opts?: AdminOperationOptions
): Promise<PublicUserRecord> {
  assertUsersManagePermission(actor);

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new WorkflowError(400, 'รูปแบบข้อมูลคำขอไม่ถูกต้อง');
  }

  const parsed = userCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new WorkflowError(400, formatZodErrorThai(parsed.error));
  }

  const data = parsed.data;
  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();
  const newId = randomUUID();

  try {
    return await db.transaction(async (tx) => {
      const [roleRow] = await tx
        .select()
        .from(roles)
        .where(eq(roles.code, data.role))
        .limit(1);

      if (!roleRow) {
        throw new WorkflowError(400, 'ไม่พบบทบาทผู้ใช้งาน (Role) ที่ระบุในระบบ');
      }

      const [dupUsername] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, data.username))
        .limit(1);

      if (dupUsername) {
        throw new WorkflowError(409, 'ชื่อผู้ใช้งานนี้มีอยู่ในระบบแล้ว');
      }

      if (data.email) {
        const [dupEmail] = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, data.email))
          .limit(1);
        if (dupEmail) {
          throw new WorkflowError(409, 'อีเมลนี้ถูกใช้งานโดยบัญชีอื่นแล้ว');
        }
      }

      const insertValues: typeof users.$inferInsert = {
        id: newId,
        username: data.username,
        fullName: data.fullName,
        email: data.email,
        department: data.department,
        role: roleRow.code,
        canDownload: data.canDownload,
        isActive: data.isActive,
        mustChangePassword: true,
        passwordHash: hashPassword(data.password),
        failedLoginAttempts: 0,
        lockedUntil: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await tx.insert(users).values(insertValues);

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'USER_CREATED',
        entityType: 'USER',
        entityId: newId,
        summary: `สร้างบัญชีผู้ใช้งานใหม่: ${data.username} (${data.fullName}) บทบาท ${roleRow.code}`,
        metadata: {
          username: data.username,
          fullName: data.fullName,
          role: roleRow.code,
          canDownload: data.canDownload,
          isActive: data.isActive,
        },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });

      const [created] = await tx.select().from(users).where(eq(users.id, newId)).limit(1);
      return toPublicUserRecord(created!, roleRow);
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    const constraint = classifySqliteConstraint(err);
    if (constraint.kind === 'unique') {
      if (constraint.message.includes('email')) {
        throw new WorkflowError(409, 'อีเมลนี้ถูกใช้งานโดยบัญชีอื่นแล้ว');
      }
      throw new WorkflowError(409, 'ชื่อผู้ใช้งานนี้มีอยู่ในระบบแล้ว');
    }
    throw err;
  }
}

/**
 * Updates a user's profile, role, `canDownload`, `isActive`, or resets password (forcing `mustChangePassword = true` and revoking sessions).
 */
export async function updateUserAdmin(
  userId: string,
  patchInput: unknown,
  actor: AuthUser,
  opts?: AdminOperationOptions
): Promise<PublicUserRecord> {
  assertUsersManagePermission(actor);

  const normalizedId = userId?.trim();
  if (!normalizedId) {
    throw new WorkflowError(400, 'ไม่พบรหัสผู้ใช้งานที่ระบุ');
  }

  if (typeof patchInput !== 'object' || patchInput === null || Array.isArray(patchInput)) {
    throw new WorkflowError(400, 'รูปแบบข้อมูลคำขอไม่ถูกต้อง');
  }

  const raw = { ...(patchInput as Record<string, unknown>) };
  if (raw.password === undefined && raw.resetPassword !== undefined) {
    raw.password = raw.resetPassword;
  }

  const parsed = userUpdateSchema.safeParse(raw);
  if (!parsed.success) {
    throw new WorkflowError(400, formatZodErrorThai(parsed.error));
  }

  const data = parsed.data;
  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  try {
    return await db.transaction(async (tx) => {
      const existingRows = await tx
        .select({ user: users, role: roles })
        .from(users)
        .innerJoin(roles, eq(users.role, roles.code))
        .where(eq(users.id, normalizedId))
        .limit(1);

      if (existingRows.length === 0) {
        throw new WorkflowError(404, 'ไม่พบข้อมูลผู้ใช้งานที่ระบุ');
      }

      const existing = existingRows[0]!.user;
      let targetRoleRow = existingRows[0]!.role;

      if (existing.id === actor.id && data.isActive === false) {
        throw new WorkflowError(400, 'ไม่สามารถระงับการใช้งานบัญชีของตนเองได้');
      }

      const nextRoleCode = data.role ?? existing.role;
      const nextIsActive = data.isActive ?? existing.isActive;

      if (
        existing.role === 'ADMIN' &&
        existing.isActive &&
        (nextRoleCode !== 'ADMIN' || nextIsActive === false)
      ) {
        const [otherAdmins] = await tx
          .select({ cnt: sql<number>`COUNT(*)` })
          .from(users)
          .where(
            and(
              eq(users.role, 'ADMIN'),
              eq(users.isActive, true),
              ne(users.id, existing.id)
            )
          );

        if (Number(otherAdmins?.cnt ?? 0) === 0) {
          throw new WorkflowError(
            400,
            'ไม่สามารถลดสิทธิ์หรือระงับบัญชีผู้ดูแลระบบ (ADMIN) คนสุดท้ายได้'
          );
        }
      }

      if (data.role !== undefined && data.role !== existing.role) {
        const [foundRole] = await tx
          .select()
          .from(roles)
          .where(eq(roles.code, data.role))
          .limit(1);

        if (!foundRole) {
          throw new WorkflowError(400, 'ไม่พบบทบาทผู้ใช้งาน (Role) ที่ระบุในระบบ');
        }
        targetRoleRow = foundRole;
      }

      if (data.email !== undefined && data.email !== null && data.email !== existing.email) {
        const [dupEmail] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.email, data.email), ne(users.id, existing.id)))
          .limit(1);
        if (dupEmail) {
          throw new WorkflowError(409, 'อีเมลนี้ถูกใช้งานโดยบัญชีอื่นแล้ว');
        }
      }

      const updateValues: Partial<typeof users.$inferInsert> = {
        updatedAt: nowIso,
      };
      if (data.fullName !== undefined) updateValues.fullName = data.fullName;
      if (data.email !== undefined) updateValues.email = data.email;
      if (data.department !== undefined) updateValues.department = data.department;
      if (data.role !== undefined) updateValues.role = targetRoleRow.code;
      if (data.canDownload !== undefined) updateValues.canDownload = data.canDownload;
      if (data.isActive !== undefined) updateValues.isActive = data.isActive;

      let shouldRevokeSessions = data.isActive === false;

      if (data.password !== undefined) {
        updateValues.passwordHash = hashPassword(data.password);
        updateValues.mustChangePassword = true;
        updateValues.failedLoginAttempts = 0;
        updateValues.lockedUntil = null;
        shouldRevokeSessions = true;
      } else if (data.mustChangePassword !== undefined) {
        updateValues.mustChangePassword = data.mustChangePassword;
      }

      if (data.unlock === true) {
        updateValues.failedLoginAttempts = 0;
        updateValues.lockedUntil = null;
      }

      await tx.update(users).set(updateValues).where(eq(users.id, existing.id));

      if (shouldRevokeSessions) {
        await tx.delete(sessions).where(eq(sessions.userId, existing.id));
      }

      const [updated] = await tx
        .select()
        .from(users)
        .where(eq(users.id, existing.id))
        .limit(1);

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'USER_UPDATED',
        entityType: 'USER',
        entityId: existing.id,
        summary: `แก้ไขข้อมูลผู้ใช้งาน: ${existing.username}${data.password !== undefined ? ' (รีเซ็ตรหัสผ่าน)' : ''}`,
        metadata: {
          username: existing.username,
          previousRole: existing.role,
          newRole: updated!.role,
          previousCanDownload: existing.canDownload,
          newCanDownload: updated!.canDownload,
          previousIsActive: existing.isActive,
          newIsActive: updated!.isActive,
          passwordReset: data.password !== undefined,
          sessionsRevoked: shouldRevokeSessions,
        },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });

      return toPublicUserRecord(updated!, targetRoleRow);
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    const constraint = classifySqliteConstraint(err);
    if (constraint.kind === 'unique') {
      throw new WorkflowError(409, 'อีเมลนี้ถูกใช้งานโดยบัญชีอื่นแล้ว');
    }
    throw err;
  }
}

/**
 * Deletes an unused user account after guarding self-deletion, last active `ADMIN`, and historical document references.
 */
export async function deleteUserAdmin(
  userId: string,
  actor: AuthUser,
  opts?: AdminOperationOptions
): Promise<{ id: string; username: string }> {
  assertUsersManagePermission(actor);

  const normalizedId = userId?.trim();
  if (!normalizedId) {
    throw new WorkflowError(400, 'ไม่พบรหัสผู้ใช้งานที่ระบุ');
  }

  if (normalizedId === actor.id) {
    throw new WorkflowError(400, 'ไม่สามารถลบบัญชีผู้ใช้งานของตนเองได้');
  }

  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(users)
        .where(eq(users.id, normalizedId))
        .limit(1);

      if (!existing) {
        throw new WorkflowError(404, 'ไม่พบข้อมูลผู้ใช้งานที่ระบุ');
      }

      if (existing.role === 'ADMIN' && existing.isActive) {
        const [otherAdmins] = await tx
          .select({ cnt: sql<number>`COUNT(*)` })
          .from(users)
          .where(
            and(
              eq(users.role, 'ADMIN'),
              eq(users.isActive, true),
              ne(users.id, existing.id)
            )
          );

        if (Number(otherAdmins?.cnt ?? 0) === 0) {
          throw new WorkflowError(
            400,
            'ไม่สามารถลบบัญชีผู้ดูแลระบบ (ADMIN) คนสุดท้ายได้'
          );
        }
      }

      await tx.delete(sessions).where(eq(sessions.userId, existing.id));
      await tx.delete(users).where(eq(users.id, existing.id));

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'USER_DELETED',
        entityType: 'USER',
        entityId: existing.id,
        summary: `ลบบัญชีผู้ใช้งาน: ${existing.username} (${existing.fullName})`,
        metadata: {
          username: existing.username,
          fullName: existing.fullName,
          role: existing.role,
        },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });

      return { id: existing.id, username: existing.username };
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    const constraint = classifySqliteConstraint(err);
    if (constraint.kind === 'foreign_key') {
      throw new WorkflowError(
        409,
        'ไม่สามารถลบบัญชีผู้ใช้ที่มีประวัติการดำเนินงานในระบบได้ กรุณาระงับการใช้งานบัญชีแทน'
      );
    }
    throw err;
  }
}

/**
 * Lists all system and custom RBAC roles along with assigned user counts and the 22-permission catalog.
 */
export async function listRolesAdmin(dataDir?: string): Promise<{
  roles: AdminRoleRecord[];
  permissionCatalog: readonly PermissionCatalogItem[];
}> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);

  const [roleRows, countRows] = await Promise.all([
    db.select().from(roles).orderBy(asc(roles.isSystem), asc(roles.code)),
    db
      .select({
        role: users.role,
        cnt: sql<number>`COUNT(*)`,
      })
      .from(users)
      .groupBy(users.role),
  ]);

  const countByCode = new Map<string, number>();
  for (const row of countRows) {
    countByCode.set(row.role, Number(row.cnt ?? 0));
  }

  return {
    roles: roleRows.map((r) => toAdminRoleRecord(r, countByCode.get(r.code) ?? 0)),
    permissionCatalog: PERMISSION_CATALOG,
  };
}

/**
 * Creates a custom RBAC role (`isSystem = false`) and records `RBAC_ROLE_CREATED`.
 */
export async function createRoleAdmin(
  input: unknown,
  actor: AuthUser,
  opts?: AdminOperationOptions
): Promise<AdminRoleRecord> {
  assertRbacManagePermission(actor);

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new WorkflowError(400, 'รูปแบบข้อมูลคำขอไม่ถูกต้อง');
  }

  const parsed = roleCreateSchema.safeParse(input);
  if (!parsed.success) {
    throw new WorkflowError(400, formatZodErrorThai(parsed.error));
  }

  const data = parsed.data;
  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ code: roles.code })
        .from(roles)
        .where(eq(roles.code, data.code))
        .limit(1);

      if (existing) {
        throw new WorkflowError(409, 'รหัสบทบาท (Role) นี้มีอยู่ในระบบแล้ว');
      }

      await tx.insert(roles).values({
        code: data.code,
        name: data.name,
        description: data.description,
        isSystem: false,
        permissionsJson: JSON.stringify(data.permissions),
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'RBAC_ROLE_CREATED',
        entityType: 'ROLE',
        entityId: data.code,
        summary: `สร้างบทบาทใหม่: ${data.code} (${data.name})`,
        metadata: {
          code: data.code,
          name: data.name,
          permissions: data.permissions,
        },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });

      const [created] = await tx
        .select()
        .from(roles)
        .where(eq(roles.code, data.code))
        .limit(1);

      return toAdminRoleRecord(created!, 0);
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    if (classifySqliteConstraint(err).kind === 'unique') {
      throw new WorkflowError(409, 'รหัสบทบาท (Role) นี้มีอยู่ในระบบแล้ว');
    }
    throw err;
  }
}

/**
 * Updates an RBAC role's metadata or permission matrix while protecting `ADMIN` against losing `rbac:manage` or `users:manage`.
 */
export async function updateRoleAdmin(
  code: string,
  patchInput: unknown,
  actor: AuthUser,
  opts?: AdminOperationOptions
): Promise<AdminRoleRecord> {
  assertRbacManagePermission(actor);

  const roleCode = code?.trim();
  if (!roleCode) {
    throw new WorkflowError(400, 'ไม่พบรหัสบทบาท (Role) ที่ระบุ');
  }

  if (typeof patchInput !== 'object' || patchInput === null || Array.isArray(patchInput)) {
    throw new WorkflowError(400, 'รูปแบบข้อมูลคำขอไม่ถูกต้อง');
  }

  const parsed = roleUpdateSchema.safeParse(patchInput);
  if (!parsed.success) {
    throw new WorkflowError(400, formatZodErrorThai(parsed.error));
  }

  const data = parsed.data;
  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(roles)
      .where(eq(roles.code, roleCode))
      .limit(1);

    if (!existing) {
      throw new WorkflowError(404, 'ไม่พบบทบาทผู้ใช้งาน (Role) ที่ระบุ');
    }

    if (existing.code === 'ADMIN' && data.permissions !== undefined) {
      if (
        !data.permissions.includes('rbac:manage') ||
        !data.permissions.includes('users:manage')
      ) {
        throw new WorkflowError(
          400,
          'ไม่สามารถถอดสิทธิ์การจัดการบทบาท (rbac:manage) หรือการจัดการผู้ใช้ (users:manage) ออกจากบทบาท ADMIN ได้'
        );
      }
    }

    const updateValues: Partial<typeof roles.$inferInsert> = {
      updatedAt: nowIso,
    };
    if (data.name !== undefined) updateValues.name = data.name;
    if (data.description !== undefined) updateValues.description = data.description;
    if (data.permissions !== undefined) {
      updateValues.permissionsJson = JSON.stringify(data.permissions);
    }

    await tx.update(roles).set(updateValues).where(eq(roles.code, existing.code));

    const [updated] = await tx
      .select()
      .from(roles)
      .where(eq(roles.code, existing.code))
      .limit(1);

    const [countRow] = await tx
      .select({ cnt: sql<number>`COUNT(*)` })
      .from(users)
      .where(eq(users.role, existing.code));

    await writeAuditLogWithDb(tx, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'RBAC_ROLE_UPDATED',
      entityType: 'ROLE',
      entityId: existing.code,
      summary: `แก้ไขสิทธิ์หรือข้อมูลบทบาท: ${existing.code} (${updated!.name})`,
      metadata: {
        code: existing.code,
        previousPermissions: parsePermissionsJson(existing.permissionsJson),
        newPermissions: parsePermissionsJson(updated!.permissionsJson),
      },
      ipAddress: opts?.ipAddress ?? null,
      createdAt: nowIso,
    });

    return toAdminRoleRecord(updated!, Number(countRow?.cnt ?? 0));
  });
}

/**
 * Deletes a custom RBAC role (`400` for system roles, `409` if still assigned to users) and logs `RBAC_ROLE_DELETED`.
 */
export async function deleteRoleAdmin(
  code: string,
  actor: AuthUser,
  opts?: AdminOperationOptions
): Promise<{ code: string }> {
  assertRbacManagePermission(actor);

  const roleCode = code?.trim();
  if (!roleCode) {
    throw new WorkflowError(400, 'ไม่พบรหัสบทบาท (Role) ที่ระบุ');
  }

  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(roles)
        .where(eq(roles.code, roleCode))
        .limit(1);

      if (!existing) {
        throw new WorkflowError(404, 'ไม่พบบทบาทผู้ใช้งาน (Role) ที่ระบุ');
      }

      if (existing.isSystem) {
        throw new WorkflowError(400, 'ไม่สามารถลบบทบาทมาตรฐานของระบบได้');
      }

      const [assigned] = await tx
        .select({ cnt: sql<number>`COUNT(*)` })
        .from(users)
        .where(eq(users.role, existing.code));

      const assignedCount = Number(assigned?.cnt ?? 0);
      if (assignedCount > 0) {
        throw new WorkflowError(
          409,
          `ไม่สามารถลบบทบาท ${existing.name} ได้ เนื่องจากยังมีผู้ใช้งานถือบทบาทนี้อยู่ (${assignedCount} บัญชี)`
        );
      }

      await tx.delete(roles).where(eq(roles.code, existing.code));

      await writeAuditLogWithDb(tx, {
        actorId: actor.id,
        actorName: actor.fullName,
        actorRole: actor.role,
        action: 'RBAC_ROLE_DELETED',
        entityType: 'ROLE',
        entityId: existing.code,
        summary: `ลบบทบาทผู้ใช้งาน: ${existing.code} (${existing.name})`,
        metadata: {
          code: existing.code,
          name: existing.name,
        },
        ipAddress: opts?.ipAddress ?? null,
        createdAt: nowIso,
      });

      return { code: existing.code };
    });
  } catch (err) {
    if (err instanceof WorkflowError) {
      throw err;
    }
    if (classifySqliteConstraint(err).kind === 'foreign_key') {
      throw new WorkflowError(
        409,
        'ไม่สามารถลบบทบาทได้ เนื่องจากยังมีผู้ใช้งานถือบทบาทนี้อยู่'
      );
    }
    throw err;
  }
}

/**
 * Restores a built-in system role's permissions to `DEFAULT_ROLE_PERMISSIONS[code]` and logs `RBAC_ROLE_RESET`.
 */
export async function resetRoleAdmin(
  code: string,
  actor: AuthUser,
  opts?: AdminOperationOptions
): Promise<AdminRoleRecord> {
  assertRbacManagePermission(actor);

  const roleCode = code?.trim();
  if (!roleCode) {
    throw new WorkflowError(400, 'ไม่พบรหัสบทบาท (Role) ที่ระบุ');
  }

  await ensureDatabaseReady(opts?.dataDir);
  const db = getDb(opts?.dataDir);
  const nowIso = new Date().toISOString();

  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(roles)
      .where(eq(roles.code, roleCode))
      .limit(1);

    if (!existing) {
      throw new WorkflowError(404, 'ไม่พบบทบาทผู้ใช้งาน (Role) ที่ระบุ');
    }

    if (!existing.isSystem || !(existing.code in DEFAULT_ROLE_PERMISSIONS)) {
      throw new WorkflowError(
        400,
        'สามารถรีเซ็ตสิทธิ์เริ่มต้นได้เฉพาะบทบาทมาตรฐานของระบบเท่านั้น'
      );
    }

    const defaultPermissions = DEFAULT_ROLE_PERMISSIONS[existing.code as UserRole];

    await tx
      .update(roles)
      .set({
        permissionsJson: JSON.stringify(defaultPermissions),
        updatedAt: nowIso,
      })
      .where(eq(roles.code, existing.code));

    const [updated] = await tx
      .select()
      .from(roles)
      .where(eq(roles.code, existing.code))
      .limit(1);

    const [countRow] = await tx
      .select({ cnt: sql<number>`COUNT(*)` })
      .from(users)
      .where(eq(users.role, existing.code));

    await writeAuditLogWithDb(tx, {
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action: 'RBAC_ROLE_RESET',
      entityType: 'ROLE',
      entityId: existing.code,
      summary: `รีเซ็ตสิทธิ์บทบาทมาตรฐานกลับเป็นค่าเริ่มต้น: ${existing.code}`,
      metadata: {
        code: existing.code,
        permissions: defaultPermissions,
      },
      ipAddress: opts?.ipAddress ?? null,
      createdAt: nowIso,
    });

    return toAdminRoleRecord(updated!, Number(countRow?.cnt ?? 0));
  });
}
