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
export type CustomerCodeNotification = { type: 'customer.sign-in-code'; id: string; challengeId: string };
export type CustomerAlertNotification = { type: 'customer.sign-in-alert'; id: string; eventId: number };
export type StaffNotification = { type: 'staff.invitation' | 'staff.password-reset'; id: string; deliveryId: string };
export type OrderUpdateNotification = { type: 'order.update'; id: string; eventId: number };
export type CourierReadyNotification = { type: 'order.courier-ready'; id: string; eventId: number; userId: number };
/** OrderAlerts' staff emails for the production hand-offs; userId null is the store's front-desk mailbox. */
export type StaffAlertKind = 'sent_to_production' | 'back_to_front_desk' | 'to_package' | 'returned';
export type StaffAlertNotification = { type: 'order.staff-alert'; id: string; kind: StaffAlertKind; eventId: number; userId: number | null };
export type PaymentReceiptNotification = { type: 'order.payment-receipt'; id: string; entryId: string };
export type SaleReceiptNotification = { type: 'sale.receipt'; id: string; saleId: string };
export type NotifyMessage = { type: string; id: string } | PaymentReceiptNotification | SaleReceiptNotification | AppointmentNotification | CustomerCodeNotification | CustomerAlertNotification | StaffNotification | OrderUpdateNotification | CourierReadyNotification | StaffAlertNotification;
export interface Env {
  NOTIFY_DEAD_LETTER_QUEUE: string;
  NOTIFICATION_ALERT_EMAIL?: string;
  APP_KEY?: string;
  NY_HOSTED_PREVIEW?: string;
  D1_BACKUPS_ENABLED?: string;
  D1_BACKUP_ACCOUNT_ID?: string;
  D1_BACKUP_DATABASE_ID?: string;
  D1_BACKUP_API_TOKEN?: string;
  MAIL_MAILER?: string;
  NY_STAFF_INVITATION_HOURS?: string;
  CUSTOMER_SMS_DRIVER?: string;
  CUSTOMER_SIGN_IN_PAGE?: string;
  CUSTOMER_SIGN_IN_LINK_BASE?: string;
  CUSTOMER_PASSKEY_RP_ID?: string;
  CUSTOMER_PASSKEY_ORIGINS?: string;
  PASSKEYS_USER_HANDLE_SECRET?: string;
  NY_ATELIER_FRONT_DESK_EMAIL?: string;
  NY_RTW_FRONT_DESK_EMAIL?: string;
  NY_STAFF_PORTAL_URL?: string;
  NY_OFFICE_ORIGIN?: string;
  NY_FRONT_DESK_EMAIL?: string;
  OSRM_URL?: string;
  NY_DEMO_API_ENABLED?: string;
  ORDER_UPDATE_EMAIL_ENABLED?: string;
  ORDER_UPDATE_SMS_ENDPOINT?: string;
  ORDER_UPDATE_SMS_TOKEN?: string;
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
  /** 'on' runs the leaked-password check inside tests; outside tests it always runs. */
  NY_PASSWORD_BREACH_CHECK?: string;
}
export type AppEnv = { Bindings: Env; Variables: { principal: Principal } };
