// Payment receipts for customers: one for each payment recorded on a Custom or Alterations order, and one for each
// Ready-to-Wear till sale. They are queued after the payment is saved and sent from the queue, like order updates;
// a receipt that can't be queued or sent never undoes the payment.
import type { Env, PaymentReceiptNotification, SaleReceiptNotification } from '../env';
import { envFlag } from '../http/laravel-input';
import { delivers } from '../modules/staff/service';
import { isNoticeRecipient } from './address';
import { block, brand, layout } from './layout';
import type { MailMessage } from './types';

const METHODS: Record<string, string> = { cash: 'Cash', 'mobile-money': 'Mobile money', card: 'Card', 'bank-transfer': 'Bank transfer' };
const method = (value: string | null) => (value ? METHODS[value] ?? value.replace(/-/g, ' ') : 'Not recorded');
/** GH₵1,250.00 */
export function cedis(minor: number): string {
  const [whole, cents] = (Math.abs(minor) / 100).toFixed(2).split('.');
  return (minor < 0 ? '-' : '') + 'GH₵' + whole!.replace(/\B(?=(\d{3})+$)/g, ',') + '.' + cents;
}
/** 10 December 2026 */
function day(value: string): string {
  const date = new Date(value.length === 10 ? value + 'T12:00:00Z' : value);
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Accra' });
}
const firstName = (name: string | null) => (name ?? '').trim().split(/\s+/)[0] || null;

/** Receipts go out only when order emails are switched on and a mailer delivers. */
export function receiptsReady(env: Env): boolean {
  try { return envFlag(env.ORDER_UPDATE_EMAIL_ENABLED) && delivers(env); } catch { return false; }
}
/** Queues a receipt. Never throws: the payment is already saved. */
export async function queueReceipt(env: Env, job: PaymentReceiptNotification | SaleReceiptNotification): Promise<void> {
  if (!receiptsReady(env)) return;
  try { await env.NOTIFY.send(job); } catch { console.error('A payment receipt could not be queued.'); }
}

function compose(to: string, subject: string, heading: string, intro: string, details: [string, string][], items: { rows: [string, string][]; total: string } | null, closing: string, env: Env): MailMessage {
  const text = ['Payment received', heading, intro, details.map(([k, v]) => `${k}: ${v}`).join('\n'),
    items ? 'What you bought\n' + items.rows.map(([k, v]) => `${k} · ${v}`).join('\n') + '\nTotal · ' + items.total : null, closing, 'With care, NY Atelier'].filter(Boolean).join('\n\n');
  const html = layout(brand(env), block.kicker('Payment received') + block.title(heading) + block.text(intro) + block.details(details)
    + (items ? block.heading('What you bought') + block.items(items.rows, ['Total', items.total]) : '') + block.note(closing) + block.signature());
  const desk = env.NY_FRONT_DESK_EMAIL && isNoticeRecipient(env.NY_FRONT_DESK_EMAIL) ? env.NY_FRONT_DESK_EMAIL : null;
  return { to, subject, text, html, replyTo: desk };
}

/** A payment recorded on a Custom or Alterations order. Nothing is sent once the payment is voided. */
export async function paymentReceiptMail(env: Env, job: PaymentReceiptNotification): Promise<MailMessage | null> {
  const row = await env.DB.prepare(`SELECT e.amount_minor,e.occurred_on,e.method,e.reference,e.voided_at,e.direction,e.order_id,o.reference AS order_reference,
      o.category,o.payment_status,c.name,c.email FROM finance_entries e JOIN orders o ON o.id=e.order_id JOIN customers c ON c.id=o.customer_id WHERE e.id=?`)
    .bind(job.entryId).first<{ amount_minor: number; occurred_on: string; method: string | null; reference: string | null; voided_at: string | null; direction: string;
      order_id: number; order_reference: string; category: string; payment_status: string | null; name: string | null; email: string | null }>();
  if (!row || row.voided_at || row.direction !== 'in' || !row.email || !isNoticeRecipient(row.email)) return null;
  const paid = await env.DB.prepare("SELECT COALESCE(SUM(amount_minor),0) AS total FROM finance_entries WHERE order_id=? AND direction='in' AND voided_at IS NULL")
    .bind(row.order_id).first<{ total: number }>();
  const details: [string, string][] = [
    ['Order', `${row.order_reference} · ${row.category}`], ['Amount paid', cedis(row.amount_minor)], ['Paid on', day(row.occurred_on)], ['Paid by', method(row.method)],
    ...(row.reference ? [['Transaction number', row.reference] as [string, string]] : []),
    ['Paid on this order so far', cedis(Number(paid?.total ?? row.amount_minor))],
    ...(row.payment_status ? [['Payment status', row.payment_status] as [string, string]] : []),
  ];
  const name = firstName(row.name);
  return compose(row.email, `NY Atelier · Payment received for ${row.order_reference}`, name ? `Thank you, ${name}.` : 'Thank you.',
    `We have received your payment of ${cedis(row.amount_minor)} for order ${row.order_reference}. Keep this email as your receipt.`,
    details, null, 'Questions about this payment? Reply to this email or speak to us at the studio.', env);
}

type SaleLine = { name?: string; colour?: string | null; size?: string | number | null; quantity?: number; total_minor?: number };
type SaleReceipt = { reference?: string; lines?: SaleLine[]; total_minor?: number; payment_method?: string; payment_reference?: string | null; tendered_minor?: number; change_minor?: number; paid_at?: string };
/** A Ready-to-Wear till sale. */
export async function saleReceiptMail(env: Env, job: SaleReceiptNotification): Promise<MailMessage | null> {
  const row = await env.DB.prepare('SELECT s.receipt,c.name,c.email FROM studio_sales s JOIN orders o ON o.id=s.order_id JOIN customers c ON c.id=o.customer_id WHERE s.id=?')
    .bind(job.saleId).first<{ receipt: string; name: string | null; email: string | null }>();
  if (!row || !row.email || !isNoticeRecipient(row.email)) return null;
  const sale = JSON.parse(row.receipt) as SaleReceipt, total = Number(sale.total_minor ?? 0), reference = String(sale.reference ?? '');
  const items: [string, string][] = (sale.lines ?? []).map(line => [
    [line.name, line.colour, line.size ? 'Size ' + String(line.size) : null, (line.quantity ?? 1) > 1 ? 'Qty ' + String(line.quantity) : null].filter(Boolean).join(' · '),
    cedis(Number(line.total_minor ?? 0)),
  ]);
  const details: [string, string][] = [
    ['Receipt', reference], ['Total paid', cedis(total)], ...(sale.paid_at ? [['Paid on', day(sale.paid_at)] as [string, string]] : []),
    ['Paid by', method(sale.payment_method ?? null)],
    ...(sale.payment_reference ? [['Transaction number', sale.payment_reference] as [string, string]] : []),
    ...(sale.payment_method === 'cash' && Number(sale.change_minor ?? 0) > 0 ? [['Cash given', cedis(Number(sale.tendered_minor))], ['Change', cedis(Number(sale.change_minor))]] as [string, string][] : []),
  ];
  const name = firstName(row.name);
  return compose(row.email, `NY Atelier · Your receipt ${reference}`, name ? `Thank you, ${name}.` : 'Thank you.',
    `Thank you for shopping Ready-to-Wear with us. Here is your receipt for ${cedis(total)}.`,
    details, items.length ? { rows: items, total: cedis(total) } : null, 'Keep this email as your receipt. Questions? Reply to this email or speak to us at the studio.', env);
}
