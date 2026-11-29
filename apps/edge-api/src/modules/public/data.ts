export type JsonRecord = Record<string, unknown>;
export function isRecord(value: unknown): value is JsonRecord { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function record(value: unknown): JsonRecord { return isRecord(value) ? value : {}; }
export function list(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
export function parseRecord(value: string | null): JsonRecord { return record(value === null ? {} : JSON.parse(value)); }
export function phpTruthy(value: unknown): boolean { return value !== null && value !== undefined && value !== false && value !== '' && value !== '0' && value !== 0 && (!Array.isArray(value) || value.length > 0); }
export function groupKey(productId: string, colour: string, fabric: string): string {
  return JSON.stringify([productId, colour.toLowerCase(), fabric.toLowerCase()]).replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
}
export type ProductRow = { id: string; name: string; price_minor: number; offer_price_minor: number | null; payload: string };
export type VariantRow = { product_id: string; colour: string; fabric: string; size: string; quantity: number; stock_verified: number; visual: string };
export type CatalogueSource = { revision: number; metadata: JsonRecord; products: ProductRow[]; variants: VariantRow[]; collections: JsonRecord[] };
export type AppointmentRow = {
  id: string; method: string; purpose: string; preferredDate: string; preferredTime: string; status: string;
  confirmedDate: string | null; confirmedTime: string | null; options: string | null; version: number;
  contact_name: string | null; contact_email: string | null; customer_id: number | null;
};
