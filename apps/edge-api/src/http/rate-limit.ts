import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv, Env } from '../env';
import { sha256 } from './auth';
import { ApiError } from './errors';
import { isoUtc, parseUtcTimestamp } from '../db/dates';
import { isClientIP } from '../../../../packages/shared/api-client';

type Counter = { hits: number; expires_at: string };
export type LimitResult = { success: boolean; remaining: number; retryAfter: number };
export type LimitOptions = { exact: boolean; key?: string };

/** Atomic, global D1 counters. Windows start at the first hit, as in Laravel. */
export class ExactLimiter {
  constructor(private db: D1Database, private now: () => number = Date.now) {}
  private async read(key: string): Promise<Counter | null> {
    return this.db.prepare('SELECT hits,expires_at FROM rate_limit_counters WHERE key=?').bind(await sha256(key)).first<Counter>();
  }
  async consume(key: string, max: number, perSeconds: number): Promise<LimitResult> {
    assertLimit(max, perSeconds);
    const now = this.now(); const nowText = isoUtc(now);
    const expires = isoUtc(now + perSeconds*1000);
    // One conditional write decides admission; no read-then-write race, transaction or row lock.
    const row = await this.db.prepare(`INSERT INTO rate_limit_counters (key,hits,expires_at) VALUES (?,1,?)
      ON CONFLICT(key) DO UPDATE SET
      hits=CASE WHEN expires_at<=? THEN 1 ELSE hits+1 END,
      expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END
      WHERE expires_at<=? OR hits<? RETURNING hits,expires_at`)
      .bind(await sha256(key), expires, nowText, nowText, nowText, max).first<Counter>();
    if (row) return { success: true, remaining: Math.max(0,max-row.hits), retryAfter: Math.max(0,Math.ceil((parseUtcTimestamp(row.expires_at)-now)/1000)) };
    // A concurrent clear/expiry may change this read; denial remains safe and retry is bounded.
    return { success: false, remaining: 0, retryAfter: Math.max(1,await this.availableIn(key)) };
  }
  async hit(key: string, perSeconds: number): Promise<number> {
    assertLimit(1,perSeconds);
    const now=isoUtc(this.now());
    const row=await this.db.prepare(`INSERT INTO rate_limit_counters (key,hits,expires_at) VALUES (?,1,?)
      ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN expires_at<=? THEN 1 ELSE hits+1 END,
      expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END RETURNING hits`)
      .bind(await sha256(key),isoUtc(this.now()+perSeconds*1000),now,now).first<{ hits: number }>();
    if (!row) throw new Error('Counter write failed');
    return row.hits;
  }
  async tooManyAttempts(key: string, max: number): Promise<boolean> {
    const row=await this.read(key); return Boolean(row && parseUtcTimestamp(row.expires_at)>this.now() && row.hits>=max);
  }
  async availableIn(key: string): Promise<number> {
    const row=await this.read(key); return row ? Math.max(0,Math.ceil((parseUtcTimestamp(row.expires_at)-this.now())/1000)) : 0;
  }
  async clear(key: string): Promise<void> {
    await this.db.prepare('DELETE FROM rate_limit_counters WHERE key=?').bind(await sha256(key)).run();
  }
}
function assertLimit(max: number, perSeconds: number): void {
  if (!Number.isSafeInteger(max) || max<1 || !Number.isSafeInteger(perSeconds) || perSeconds<1) throw new Error('Invalid rate limit');
}
/** IPv4 as is; IPv6 as its /64 (one home or server line), so rotating addresses inside one block shares one allowance. */
export function rateIdentity(ip: string): string {
  if (!ip.includes(':')) return ip;
  const host = new URL(`http://[${ip}]/`).hostname.slice(1, -1).toLowerCase();
  const [head, tail = ''] = host.split('::');
  const left = head ? head.split(':') : [], right = host.includes('::') && tail ? tail.split(':') : [];
  const groups = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  // IPv4-mapped (::ffff:a.b.c.d) is one IPv4 visitor, not a share of the mapped block.
  if (groups.slice(0, 5).every(g => g === '0') && groups[5] === 'ffff') {
    const [hi, lo] = [parseInt(groups[6], 16), parseInt(groups[7], 16)];
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  }
  return groups.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(':') + '::/64';
}
export function routeKey(c: Context<AppEnv>, name: string): string {
  const principal=c.get('principal');
  // CF-Connecting-IP is set by Cloudflare, including for public mobile clients. Never trust XFF.
  const ip = c.req.header('CF-Connecting-IP') ?? null;
  const local = c.env.APP_ENV === 'local' || c.env.APP_ENV === 'test';
  if (!principal && !isClientIP(ip) && !local) throw new ApiError(503, 'Client identity unavailable.');
  // Staff and customer ids come from different tables and can be equal, so customers get their own bucket.
  const identity=principal ? `${principal.kind==='customer' ? 'customer' : 'user'}:${principal.id}` : `ip:${isClientIP(ip) ? rateIdentity(ip) : 'local'}`;
  // Name is the stable Laravel route URI, not a path containing a customer's ID/reference.
  return `${identity}|${['GET','HEAD'].includes(c.req.method) ? 'GET,HEAD' : c.req.method} ${name}`;
}
function binding(env: Env, max: number, perSeconds: number): RateLimit {
  if (perSeconds!==60 || ![5,10,20,30,60].includes(max)) throw new Error('No binding configured for this rate limit');
  return env[`RATE_LIMIT_${max}` as 'RATE_LIMIT_5'];
}
export async function limit(c: Context<AppEnv>, name: string, max: number, perSeconds: number, options: LimitOptions): Promise<void> {
  assertLimit(max,perSeconds);
  const key=options.key ?? routeKey(c,name);
  const result: LimitResult=options.exact
    ? await new ExactLimiter(c.env.DB).consume(key,max,perSeconds)
    : { ...await binding(c.env,max,perSeconds).limit({ key: await sha256(key) }), remaining: 0, retryAfter: perSeconds };
  if (!result.success) throw new ApiError(429,'Too Many Attempts.',{
    'Retry-After':String(result.retryAfter),'X-RateLimit-Limit':String(max),'X-RateLimit-Remaining':'0',
    'X-RateLimit-Reset':String(Math.floor(Date.now()/1000)+result.retryAfter),
  });
  c.header('X-RateLimit-Limit',String(max));
  if (options.exact) c.header('X-RateLimit-Remaining',String(result.remaining));
}
export function throttle(name: string, max: number, perSeconds=60, options: LimitOptions={ exact: false }): MiddlewareHandler<AppEnv> {
  return async (c,next) => { await limit(c,name,max,perSeconds,options); await next(); };
}
