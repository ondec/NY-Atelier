import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { customer, drain, emailOn, graphBody, insert, queued } from '../orders/helpers';
import { prepare, sell } from '../studio/helpers';
import { api, config, json, staffToken } from './helpers';
import { cedis } from '../../src/mail/receipt';

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-19T14:30:00Z')); });
afterEach(() => vi.useRealTimers());

type Env = ReturnType<typeof config>;
async function order(email: string | null = 'ama@example.com', category = 'Custom') {
  const id = await insert('orders', { customer_id: await customer({ name: 'Ama Mensah', email }), reference: 'CUS-' + Math.floor(Math.random() * 1e6), category, status: 'Received' });
  return (await env.DB.prepare('SELECT reference FROM orders WHERE id=?').bind(id).first<{ reference: string }>())!.reference;
}
const pay = (c: Env, token: string, ref: string, extra: Record<string, unknown> = {}) => api('/demo/staff/orders/' + ref + '/payments', {
  config: c, token, json: { request_id: crypto.randomUUID(), amount_minor: 150000, occurred_on: '2026-11-18', method: 'mobile-money', reference: 'MM-4471', payment_status: 'Deposit paid', ...extra },
});
const receipts = (c: Env) => queued(c).filter(job => job.type === 'order.payment-receipt' || job.type === 'sale.receipt');

describe('Payment receipts', () => {
  it('formats cedi amounts', () => {
    expect(cedis(150000)).toBe('GH₵1,500.00');
    expect(cedis(1999)).toBe('GH₵19.99');
    expect(cedis(123456789)).toBe('GH₵1,234,567.89');
  });

  it('emails the customer a receipt for each order payment, with the running total', async () => {
    const c = emailOn({ NY_FRONT_DESK_EMAIL: 'desk@example.com' }), desk = await staffToken(c, 'receptionist'), ref = await order();
    expect((await pay(c, desk.token, ref)).status).toBe(201);
    expect((await pay(c, desk.token, ref, { amount_minor: 50000, payment_status: 'Paid', reference: null, method: 'cash' })).status).toBe(201);
    const jobs = receipts(c);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({ type: 'order.payment-receipt', id: expect.stringMatching(/^payment-receipt-/) });
    const { calls } = await drain(c, jobs);
    const mails = calls.filter(call => String(call[0]).includes('sendMail')).map(graphBody);
    expect(mails).toHaveLength(2);
    expect(mails[0]).toContain('To: ama@example.com');
    expect(mails[0]).toContain('Reply-To: desk@example.com');
    expect(mails[0]).toContain('Thank you, Ama.');
    expect(mails[0]).toContain('GH₵1,500.00');
    expect(mails[0]).toContain('MM-4471');
    expect(mails[0]).toContain('Mobile money');
    expect(mails[1]).toContain('Paid on this order so far: GH₵2,000.00');
    expect(mails[1]).toContain('Payment status: Paid');
  });

  it('sends nothing for a payment voided before the email goes out, or a customer without an email', async () => {
    const c = emailOn(), owner = await staffToken(c), ref = await order();
    const saved = await json<{ id: string; version: number }>(await pay(c, owner.token, ref));
    await api('/demo/staff/finances/entries/' + saved.id.replace('entry-', '') + '/void', { config: c, token: owner.token, json: { version: saved.version, reason: 'Wrong order' } });
    const noEmail = await order(null);
    expect((await pay(c, owner.token, noEmail)).status).toBe(201);
    const { calls } = await drain(c, receipts(c));
    expect(calls.filter(call => String(call[0]).includes('sendMail'))).toHaveLength(0);
  });

  it('queues nothing while order emails are switched off, and money out never sends a receipt', async () => {
    const off = config(), owner = await staffToken(off), ref = await order();
    expect((await pay(off, owner.token, ref)).status).toBe(201);
    expect(receipts(off)).toHaveLength(0);
    const on = emailOn(), s = await staffToken(on);
    expect((await api('/demo/staff/finances/entries', { config: on, token: s.token, json: { request_id: crypto.randomUUID(), direction: 'out', category: 'rent', description: 'Shop rent', amount_minor: 950000, occurred_on: '2026-11-03', method: 'bank-transfer' } })).status).toBe(201);
    expect(receipts(on)).toHaveLength(0);
  });

  it('emails a till receipt listing what was bought', async () => {
    const till = await prepare();
    await env.DB.prepare('UPDATE customers SET email=? WHERE id=?').bind('kofi@example.com', till.sale.customer_id).run();
    const c = emailOn(), sold = await sell({ ...till, c });
    expect(sold.status).toBe(201);
    const jobs = receipts(c);
    expect(jobs).toEqual([expect.objectContaining({ type: 'sale.receipt', id: 'sale-receipt-' + till.sale.request_id })]);
    const { calls } = await drain(c, jobs);
    const mail = graphBody(calls.find(call => String(call[0]).includes('sendMail'))!);
    expect(mail).toContain('To: kofi@example.com');
    expect(mail).toContain('GH₵19.99');
    expect(mail).toContain('Size M');
    expect(mail).toContain('Change: GH₵0.01');
  });
});
