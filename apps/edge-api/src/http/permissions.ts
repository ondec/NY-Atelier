import type { MiddlewareHandler } from 'hono';
import { permissionsFor, type Permission } from '../../../../packages/shared/permissions';
import type { AppEnv, Principal } from '../env';
import { tokenCan } from './auth';
import { ApiError } from './errors';

export function allows(principal: Principal | undefined, permission: Permission): boolean {
  return principal?.kind === 'staff' && principal.active && tokenCan(principal, 'staff') && permissionsFor(principal.role).includes(permission);
}
export function requirePermission(permission: Permission): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!allows(c.get('principal'), permission)) throw new ApiError(403, 'This action is unauthorized.');
    await next();
  };
}
