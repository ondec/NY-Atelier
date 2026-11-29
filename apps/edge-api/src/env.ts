import type { StaffRole } from '../../../packages/shared/permissions';

export type Principal = {
  id: number;
  kind: 'staff' | 'customer';
  tokenId: number;
  abilities: string[];
  role: StaffRole | null;
  active: boolean;
};

export type NotifyMessage = { type: string; id: string };
export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  NOTIFY: Queue<NotifyMessage>;
  STOCK_LEDGER: DurableObjectNamespace;
  RATE_LIMIT_5: RateLimit;
  RATE_LIMIT_10: RateLimit;
  RATE_LIMIT_20: RateLimit;
  RATE_LIMIT_30: RateLimit;
  RATE_LIMIT_60: RateLimit;
  APP_ENV: 'local' | 'test' | 'staging' | 'production';
}
export type AppEnv = { Bindings: Env; Variables: { principal: Principal } };
