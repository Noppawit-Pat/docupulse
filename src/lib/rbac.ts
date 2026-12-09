import type { AuthUser } from '@/lib/auth';
import { PERMISSION_CODES, type PermissionCode, type WorkflowStatus } from '@/lib/domain';

export interface ActionTarget {
  recordedById?: string;
  status?: WorkflowStatus;
}

const PERMISSION_SET = new Set<string>(PERMISSION_CODES);

function isSelfReviewBlocked(user: AuthUser, target?: ActionTarget): boolean {
  return Boolean(target?.recordedById && target.recordedById === user.id && user.role !== 'ADMIN');
}

/**
 * Checks whether an authenticated active user holds a specific DB-backed RBAC permission.
 */
export function hasPermission(user: AuthUser, perm: PermissionCode): boolean {
  if (!user || !user.isActive || !Array.isArray(user.permissions)) {
    return false;
  }
  return user.permissions.includes(perm);
}

/**
 * Evaluates whether a user may perform a workflow transition or application action,
 * reading live permissions hydrated from `roles` and enforcing the self-review guard.
 */
export function canPerformAction(
  user: AuthUser,
  action: string,
  target?: ActionTarget
): boolean {
  if (!user || !user.isActive) {
    return false;
  }

  const status = target?.status;

  switch (action) {
    case 'SUBMIT_REVIEW':
      return (!status || status === 'DRAFT') && hasPermission(user, 'documents:submit_review');

    case 'REVIEW_PASS':
      if (status && status !== 'PENDING_REVIEW') {
        return false;
      }
      if (isSelfReviewBlocked(user, target)) {
        return false;
      }
      return hasPermission(user, 'documents:review');

    case 'SUBMIT_APPROVE':
      return (!status || status === 'REVIEWED') && hasPermission(user, 'documents:submit_approve');

    case 'APPROVE':
      return (!status || status === 'PENDING_APPROVED') && hasPermission(user, 'documents:approve');

    case 'REJECT':
      if (status === 'PENDING_REVIEW') {
        return !isSelfReviewBlocked(user, target) && hasPermission(user, 'documents:review');
      }
      if (status === 'PENDING_APPROVED') {
        return hasPermission(user, 'documents:approve');
      }
      if (status) {
        return false;
      }
      if (hasPermission(user, 'documents:approve')) {
        return true;
      }
      return !isSelfReviewBlocked(user, target) && hasPermission(user, 'documents:review');

    case 'REOPEN_DRAFT':
      return (!status || status === 'REJECTED') && hasPermission(user, 'documents:edit_draft');

    case 'PUBLISH_ACTIVE':
      return (!status || status === 'APPROVED') && hasPermission(user, 'documents:publish');

    case 'CONFIRM_NO_CHANGE':
      return (!status || status === 'ACTIVE') && hasPermission(user, 'documents:confirm_continue');

    case 'MANUAL_CANCEL':
      return (
        (!status || status === 'ACTIVE' || status === 'APPROVED') &&
        hasPermission(user, 'documents:cancel_manual')
      );

    case 'DESTROY':
      return (!status || status === 'CANCELLED') && hasPermission(user, 'documents:destroy');

    case 'CREATE_DRAFT':
    case 'CREATE':
      return hasPermission(user, 'documents:create');

    case 'EDIT_DRAFT':
      return (!status || status === 'DRAFT') && hasPermission(user, 'documents:edit_draft');

    case 'CREATE_REVISION':
    case 'REVISE':
      return (!status || status === 'ACTIVE') && hasPermission(user, 'documents:revise');

    case 'VIEW_DOCUMENT':
    case 'VIEW':
      if (!status) {
        return (
          hasPermission(user, 'documents:view_active') ||
          hasPermission(user, 'documents:view_non_active')
        );
      }
      return status === 'ACTIVE'
        ? hasPermission(user, 'documents:view_active')
        : hasPermission(user, 'documents:view_non_active');

    case 'DOWNLOAD':
      if (!user.canDownload) {
        return false;
      }
      return canPerformAction(user, 'VIEW_DOCUMENT', target);

    case 'MANAGE_COPIES':
      return hasPermission(user, 'copies:manage');

    case 'VIEW_READS':
      return hasPermission(user, 'reads:view_all');

    case 'EXPORT_MASTER':
      return hasPermission(user, 'reports:export_master');

    case 'EXPORT_ALL_REPORTS':
      return hasPermission(user, 'reports:export_all');

    case 'VIEW_AUDIT':
      return hasPermission(user, 'audit:view');

    case 'MANAGE_USERS':
      return hasPermission(user, 'users:manage');

    case 'MANAGE_RBAC':
      return hasPermission(user, 'rbac:manage');

    case 'MANAGE_SETTINGS':
      return hasPermission(user, 'settings:manage');

    case 'EXPORT_BACKUP':
      return hasPermission(user, 'backup:export');

    default:
      if (PERMISSION_SET.has(action)) {
        return hasPermission(user, action as PermissionCode);
      }
      return false;
  }
}
