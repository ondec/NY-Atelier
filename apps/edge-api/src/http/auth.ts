import type { MiddlewareHandler } from 'hono';
import type { AppEnv, Principal } from '../env';
import type { StaffRole } from '../../../../packages/shared/permissions';
import { ApiError } from './errors';

export async function sha256(value: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), b => b.toString(16).padStart(2, '0')).join('');
}
function equalHash(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let i=0;i<left.length;i++) mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return mismatch === 0;
}
export function tokenCan(principal: Principal, ability: string): boolean {
  return principal.abilities.includes('*') || principal.abilities.includes(ability);
}

type TokenRow = { id: number; tokenable_type: string; tokenable_id: number; token: string; abilities: string | null; expires_at: string | null };
export function requireAuth(ability?: 'staff' | 'customer'): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const bearer = c.req.header('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!bearer) throw new ApiError(401, 'Unauthenticated.');
    const pipe = bearer.indexOf('|');
    let row: TokenRow | null;
    if (pipe >= 0) {
      const id = bearer.slice(0, pipe); const secret = bearer.slice(pipe+1);
      if (!/^\d+$/.test(id) || !secret) throw new ApiError(401, 'Unauthenticated.');
      row = await c.env.DB.prepare('SELECT * FROM personal_access_tokens WHERE id = ?').bind(id).first<TokenRow>();
      if (row && !equalHash(row.token, await sha256(secret))) row = null;
    } else {
      // Sanctum also accepts legacy tokens without the ID prefix.
      row = await c.env.DB.prepare('SELECT * FROM personal_access_tokens WHERE token = ?').bind(await sha256(bearer)).first<TokenRow>();
    }
    if (!row || (row.expires_at !== null && (!Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) < Date.now()))) {
      throw new ApiError(401, 'Unauthenticated.');
    }
    const kind = row.tokenable_type === 'App\\Models\\User' ? 'staff' : row.tokenable_type === 'App\\Models\\Customer' ? 'customer' : null;
    if (!kind) throw new ApiError(401, 'Unauthenticated.');
    const owner = kind === 'staff'
      ? await c.env.DB.prepare('SELECT id, staff_role, staff_active FROM users WHERE id=?').bind(row.tokenable_id).first<{ id: number; staff_role: StaffRole | null; staff_active: number }>()
      : await c.env.DB.prepare('SELECT id FROM customers WHERE id=?').bind(row.tokenable_id).first<{ id: number }>();
    if (!owner) throw new ApiError(401, 'Unauthenticated.');
    const parsed: unknown = row.abilities === null ? [] : JSON.parse(row.abilities);
    const abilities = Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
    const principal: Principal = {
      id: owner.id, kind, tokenId: row.id, abilities,
      role: 'staff_role' in owner ? owner.staff_role : null,
      active: 'staff_active' in owner ? Boolean(owner.staff_active) : true,
    };
    c.set('principal', principal);
    await c.env.DB.prepare('UPDATE personal_access_tokens SET last_used_at=? WHERE id=?').bind(new Date().toISOString(), row.id).run();
    if (ability && (principal.kind !== ability || !tokenCan(principal, ability))) throw new ApiError(403, 'This action is unauthorized.');
    await next();
  };
}
