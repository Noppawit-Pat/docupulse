import { randomUUID } from 'node:crypto';
import { ensureDatabaseReady, getDb } from '@/db';
import { roles, users } from '@/db/schema';
import { hashPassword } from '@/lib/crypto';
import { DEFAULT_ROLE_PERMISSIONS, USER_ROLES, type UserRole } from '@/lib/domain';

interface SystemRoleMetadata {
  name: string;
  description: string;
}

const SYSTEM_ROLE_METADATA: Record<UserRole, SystemRoleMetadata> = {
  ADMIN: {
    name: 'ผู้ดูแลระบบ (Admin)',
    description: 'จัดการเอกสารทั้งหมด ผู้ใช้งาน บทบาทสิทธิ์ และการตั้งค่าระบบ',
  },
  APPROVER: {
    name: 'ผู้อนุมัติเอกสาร (Approver)',
    description: 'อนุมัติเอกสาร ยืนยันคงใช้เอกสาร และดูรายงานและประวัติตรวจสอบ',
  },
  EDITOR_REVIEWER: {
    name: 'ผู้จัดทำและทบทวน (Editor / Reviewer)',
    description: 'สร้าง แก้ไข ทบทวน ส่งอนุมัติ ประกาศใช้ และจัดการสำเนาควบคุม',
  },
  VIEWER: {
    name: 'ผู้ใช้งานทั่วไป (Viewer)',
    description: 'ดูเอกสารสถานะใช้งาน (ACTIVE) และส่งออกทะเบียนเอกสารหลัก',
  },
};

interface InitialUserSeedSpec {
  role: UserRole;
  canDownload: boolean;
  envPrefix: string;
  fallbackEnvPrefix?: string;
  defaults: {
    username: string;
    password: string;
    fullName: string;
    email: string;
  };
}

const INITIAL_USER_SPECS: readonly InitialUserSeedSpec[] = [
  {
    role: 'ADMIN',
    canDownload: true,
    envPrefix: 'INITIAL_ADMIN',
    defaults: {
      username: 'admin',
      password: 'ChangeMe123!',
      fullName: 'System Administrator',
      email: 'admin@docupulse.local',
    },
  },
  {
    role: 'APPROVER',
    canDownload: true,
    envPrefix: 'INITIAL_APPROVER',
    defaults: {
      username: 'approver',
      password: 'ChangeMe123!',
      fullName: 'Quality Approver',
      email: 'approver@docupulse.local',
    },
  },
  {
    role: 'EDITOR_REVIEWER',
    canDownload: true,
    envPrefix: 'INITIAL_EDITOR_REVIEWER',
    fallbackEnvPrefix: 'INITIAL_EDITOR',
    defaults: {
      username: 'editor',
      password: 'ChangeMe123!',
      fullName: 'Document Editor',
      email: 'editor@docupulse.local',
    },
  },
  {
    role: 'VIEWER',
    canDownload: false,
    envPrefix: 'INITIAL_VIEWER',
    defaults: {
      username: 'viewer',
      password: 'ChangeMe123!',
      fullName: 'Laboratory Viewer',
      email: 'viewer@docupulse.local',
    },
  },
];

function readSeedEnv(spec: InitialUserSeedSpec, suffix: 'USERNAME' | 'PASSWORD' | 'FULL_NAME' | 'EMAIL', fallback: string): string {
  const primary = process.env[`${spec.envPrefix}_${suffix}`]?.trim();
  if (primary) {
    return primary;
  }
  if (spec.fallbackEnvPrefix) {
    const secondary = process.env[`${spec.fallbackEnvPrefix}_${suffix}`]?.trim();
    if (secondary) {
      return secondary;
    }
  }
  return fallback;
}

/**
 * Idempotently seeds the 4 built-in system roles first, then seeds the 4 initial accounts
 * (all with `mustChangePassword = true`) when the `users` table is empty.
 */
export async function seedInitialUsersIfEmpty(dataDir?: string): Promise<void> {
  await ensureDatabaseReady(dataDir);
  const db = getDb(dataDir);
  const now = new Date().toISOString();

  await db.transaction(async (tx) => {
    const roleRows = USER_ROLES.map((code) => ({
      code,
      name: SYSTEM_ROLE_METADATA[code].name,
      description: SYSTEM_ROLE_METADATA[code].description,
      isSystem: true,
      permissionsJson: JSON.stringify(DEFAULT_ROLE_PERMISSIONS[code]),
      createdAt: now,
      updatedAt: now,
    }));

    await tx
      .insert(roles)
      .values(roleRows)
      .onConflictDoNothing({ target: roles.code });

    const existingUsers = await tx.select({ id: users.id }).from(users).limit(1);
    if (existingUsers.length > 0) {
      return;
    }

    const userRows = INITIAL_USER_SPECS.map((spec) => {
      const username = readSeedEnv(spec, 'USERNAME', spec.defaults.username);
      const plainPassword = readSeedEnv(spec, 'PASSWORD', spec.defaults.password);
      const fullName = readSeedEnv(spec, 'FULL_NAME', spec.defaults.fullName);
      const email = readSeedEnv(spec, 'EMAIL', spec.defaults.email);

      return {
        id: randomUUID(),
        username,
        fullName,
        email,
        department: null,
        role: spec.role,
        canDownload: spec.canDownload,
        isActive: true,
        mustChangePassword: true,
        passwordHash: hashPassword(plainPassword),
        failedLoginAttempts: 0,
        lockedUntil: null,
        createdAt: now,
        updatedAt: now,
      };
    });

    await tx
      .insert(users)
      .values(userRows)
      .onConflictDoNothing({ target: users.username });
  });
}
