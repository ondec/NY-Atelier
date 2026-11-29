import type { StaffRole } from '../../../packages/shared/permissions';

export type Principal = {
  id: number;
  kind: 'staff' | 'customer';
  tokenId: number;
  abilities: string[];
  role: StaffRole | null;
  active: boolean;
};

export type AppointmentNotification = { type: 'appointment.email'; id: string; consultationId: string; version: number; kind: 'confirmed' | 'options' };
export type NotifyMessage = { type: string; id: string } | AppointmentNotification;
export interface Env {
  NOTIFY_DEAD_LETTER_QUEUE: string;
  NOTIFICATION_ALERT_EMAIL?: string;
  APP_KEY?: string;
  NY_STAFF_PORTAL_URL?: string;
  NY_CUSTOMER_WEBSITE_URL?: string;
  MICROSOFT_GRAPH_TENANT_ID?: string;
  MICROSOFT_GRAPH_CLIENT_ID?: string;
  MICROSOFT_GRAPH_CLIENT_SECRET?: string;
  MICROSOFT_GRAPH_SENDER?: string;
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
