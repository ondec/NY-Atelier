import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { Env } from '../../src/env';
import { api, config, customer, drain, emailOn, events, graphBody, items, json, order, orderRow, queued, staffToken, workflow } from './helpers';

type Body = { order: { workflow: Record<string, unknown> & { steps: { key: string }[] }; status: string; timeline: Record<string, unknown>[] } & Record<string, unknown>; notification: Record<string, unknown> | null };
const body = (response: Response) => json<Body>(response);
async function setup(fields: Record<string, unknown> = {}, c: Env = config()) {
  const created = await order(fields), owner = await staffToken(c, 'owner');
  return { ...created, c, token: owner.token, flow: workflow(c, owner.token) };
}
const keys = async (c: Env, bearer: string) => (await body(await api('/demo/staff/orders/NY-TEST-1', { config: c, token: bearer }))).order.workflow.steps.map(s => s.key);
const advanced = async (response: Response, stage: string) => { expect(response.status).toBe(200); expect((await body(response)).order.workflow.current).toBe(stage); };

describe('DemoOrderWorkflowTest', () => {
  it('collection requires handover confirmation before completion and packing readies Ready-to-Wear', async () => {
    const { id, c, flow } = await setup();
    await advanced(await flow.advance('packaged'), 'packaged');
    expect((await items(id)).filter(item => item.completed_at === null)).toHaveLength(0);
    await advanced(await flow.advance('ready_collection'), 'ready_collection');
    expect((await orderRow())!.completed_at).toBeNull();
    const missingNote = await flow.advance('collected');
    expect(missingNote.status).toBe(422);
    expect(Object.keys((await json<{ errors: object }>(missingNote)).errors)).toEqual(['note']);
    await advanced(await flow.advance('collected', { note: 'Collected by the customer at the front desk.' }), 'collected');
    expect((await orderRow())!.completed_at).not.toBeNull();
    const demo = await json<{ orders: Record<string, unknown>[] }>(await api('/demo/orders', { config: c }));
    expect(demo.orders[0]).toMatchObject({ status: 'Collected', is_complete: true });
    expect((await flow.advance('packaged')).status).toBe(422);
  });

  it('delivery goes out with an address and refuses in-transit cancellation', async () => {
    const { id, c, token, flow } = await setup({ fulfilment_method: 'Delivery' });
    await flow.ready();
    await advanced(await flow.advance('packaged'), 'packaged');
    expect(await keys(c, token)).toEqual(['received', 'packaged', 'out_for_delivery', 'delivered']);
    const noAddress = await flow.advance('out_for_delivery');
    expect(noAddress.status).toBe(422);
    expect(Object.keys((await json<{ errors: object }>(noAddress)).errors)).toEqual(['handover_instructions']);
    expect((await flow.send({ action: 'handover', fulfilment_method: 'Delivery', tracking_reference: 'TRACK-100', handover_instructions: 'Sample address; call on arrival.' })).status).toBe(200);
    await advanced(await flow.advance('out_for_delivery'), 'out_for_delivery');
    const cleared = await flow.send({ action: 'handover', fulfilment_method: 'Delivery' });
    expect(cleared.status).toBe(422);
    expect(Object.keys((await json<{ errors: object }>(cleared)).errors)).toEqual(['handover_instructions']);
    expect((await flow.send({ action: 'cancel', note: 'No longer needed' })).status).toBe(422);
    expect((await flow.send({ action: 'handover', fulfilment_method: 'Collection', note: 'Change method' })).status).toBe(422);
    await advanced(await flow.advance('delivered', { note: 'Received by the customer.' }), 'delivered');
    expect(await orderRow()).toMatchObject({ status: 'Delivered', fulfilment_status: 'Delivered', tracking_reference: 'TRACK-100' });
    expect((await items(id))[0].status).toBe('Delivered');
  });

  it('bespoke front-desk steps move on their own and production steps wait for production', async () => {
    const { id, c, token, flow } = await setup({ category: 'Custom' });
    const wrong = await flow.advance('in_production');
    expect(wrong.status).toBe(422);
    expect(Object.keys((await json<{ errors: object }>(wrong)).errors)).toEqual(['stage']);
    const shown = (await body(await api('/demo/staff/orders/NY-TEST-1', { config: c, token }))).order.workflow;
    expect(shown).toMatchObject({ can_advance: false, advance_blocked: 'This step moves on its own when the customer’s fitting is linked to the order.' });
    expect((await flow.advance('measurements')).status).toBe(403);
    expect(await keys(c, token)).toEqual(['received', 'measurements', 'design', 'in_production', 'production_done', 'packaged', 'ready_collection', 'collected']);

    await env.DB.prepare("UPDATE orders SET workflow_stage='in_production', status='In production', sent_to_production_at=? WHERE id=?").bind(new Date().toISOString(), id).run();
    // The customer sees In production and Production done as one step.
    const seen = (await json<{ orders: { workflow: { current: string; steps: { key: string }[] } }[] }>(await api('/demo/orders', { config: c }))).orders[0].workflow;
    expect(seen.steps.map(s => s.key)).toEqual(['received', 'measurements', 'design', 'production', 'packaged', 'ready_collection', 'collected']);
    expect(seen.current).toBe('production');

    await advanced(await flow.advance('production_done'), 'production_done');
    const unready = await flow.advance('packaged');
    expect(unready.status).toBe(422);
    expect(Object.keys((await json<{ errors: object }>(unready)).errors)).toEqual(['stage']);
    await flow.ready();
    await advanced(await flow.advance('packaged'), 'packaged');
    await advanced(await flow.advance('ready_collection'), 'ready_collection');
  });

  it('alterations are assessed on send, then go straight into production', async () => {
    const { id, c, token, flow } = await setup({ category: 'Alterations', fulfilment_method: null });
    expect((await flow.advance('assessment')).status).toBe(403);
    expect(await keys(c, token)).toEqual(['received', 'assessment', 'in_production', 'production_done', 'packaged']);
    await env.DB.prepare("UPDATE orders SET workflow_stage='in_production', status='In production', sent_to_production_at=? WHERE id=?").bind(new Date().toISOString(), id).run();
    await flow.ready();
    await advanced(await flow.advance('production_done'), 'production_done');
    await advanced(await flow.advance('packaged'), 'packaged');
    expect((await flow.advance('out_for_delivery')).status).toBe(422);
    expect((await flow.send({ action: 'handover', fulfilment_method: 'Collection' })).status).toBe(200);
    await advanced(await flow.advance('ready_collection'), 'ready_collection');
    expect(JSON.stringify(await json(await api('/demo/staff/orders', { config: c, token })))).not.toContain('"cutting"');
  });

  it('retries are idempotent, but stale updates and reused identifiers are refused', async () => {
    const { id, c, token, flow } = await setup();
    await flow.ready();
    const payload = await flow.payload({ action: 'advance', stage: 'packaged' });
    const url = '/demo/staff/orders/NY-TEST-1/workflow';
    const first = await api(url, { config: c, token, method: 'PATCH', json: payload });
    const again = await api(url, { config: c, token, method: 'PATCH', json: payload });
    expect([first.status, again.status]).toEqual([200, 200]);
    expect(await events()).toHaveLength(3);
    expect((await api(url, { config: c, token, method: 'PATCH', json: { ...payload, note: 'Different request' } })).status).toBe(409);
    const stale = await api(url, { config: c, token, method: 'PATCH', json: { ...payload, request_id: crypto.randomUUID(), stage: 'ready_collection' } });
    expect(stale.status).toBe(409);
    expect((await json<{ message: string }>(stale)).message).toBe('This order has changed. Refresh it before updating.');
    expect(await orderRow()).toMatchObject({ id, workflow_version: 3, workflow_stage: 'packaged' });
  });

  it('garment readiness is scoped to the order and cannot change after packaging', async () => {
    const { c, token, flow } = await setup();
    const other = await order({ reference: 'NY-OTHER' }, await customer());
    const item = (await items(other.id))[0];
    const foreign = await flow.send({ action: 'item_ready', item_id: item.id });
    expect(foreign.status).toBe(404);
    expect((await json<{ message: string }>(foreign)).message).toBe('No query results for model [App\\Models\\OrderItem].');
    await flow.ready();
    await advanced(await flow.advance('packaged'), 'packaged');
    const mine = (await items((await orderRow())!.id as number))[0];
    expect((await flow.send({ action: 'item_ready', item_id: mine.id, ready: false, note: 'Check again' })).status).toBe(422);
    void c; void token;
  });

  it('customer updates prefer email over SMS, queue once and are not resent on retry', async () => {
    const c = emailOn({ ORDER_UPDATE_SMS_ENDPOINT: 'https://sms.example.test/send', ORDER_UPDATE_SMS_TOKEN: 'sms-test-token' });
    const { customerId, flow } = await setup({}, c);
    await env.DB.prepare('UPDATE customers SET email=?, phone=? WHERE id=?').bind('sample@example.test', '+233200000001', customerId).run();
    await flow.ready();
    await advanced(await flow.advance('packaged'), 'packaged');
    await advanced(await flow.advance('ready_collection', { notify: true, note: 'Please collect after 3 pm.' }), 'ready_collection');
    const retry = await body(await flow.send({ action: 'notify' }));
    expect(retry.notification).toMatchObject({ channel: 'email', status: 'submitted' });
    const jobs = queued(c).filter(job => job.type === 'order.update');
    expect(jobs).toHaveLength(1);
    const { messages, calls } = await drain(c, jobs);
    expect(messages[0].ack).toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(String(calls[0][0])).toContain('graph.microsoft.com');
    const mail = graphBody(calls[0]);
    expect(mail).toContain('To: sample@example.test');
    expect(mail).toContain('Ready for collection');
    expect(mail).toContain('3 pm');
    // A redelivered queue message does not send the update twice.
    expect((await drain(c, jobs)).calls).toHaveLength(0);
    const demo = await json<{ orders: { workflow: { can_manage: boolean }; timeline: Record<string, unknown>[] }[] }>(await api('/demo/orders', { config: c }));
    expect(demo.orders[0].workflow.can_manage).toBe(false);
    const event = demo.orders[0].timeline.find(e => e.title === 'Ready for collection')!;
    expect(event.notified_at).not.toBeNull();
    expect(event).not.toHaveProperty('notification');
  });

  it('SMS is used only without an email, and a gateway failure retries without losing the app update', async () => {
    const c = config({ ORDER_UPDATE_SMS_ENDPOINT: 'https://sms.example.test/send', ORDER_UPDATE_SMS_TOKEN: 'sms-test-token' });
    const { id, customerId, flow } = await setup({}, c);
    await env.DB.prepare('UPDATE customers SET phone=? WHERE id=?').bind('+233200000001', customerId).run();
    const sent = await body(await flow.send({ action: 'notify' }));
    expect(sent.notification).toMatchObject({ channel: 'sms', status: 'submitted' });
    const jobs = queued(c);
    const failed = await drain(c, jobs, () => new Response(null, { status: 503 }));
    expect(failed.messages[0].retry).toHaveBeenCalled();
    expect(failed.calls[0][0]).toBe('https://sms.example.test/send');
    const request = failed.calls[0][1] as RequestInit;
    expect(new Headers(request.headers).get('Idempotency-Key')).toMatch(/^order-event-\d+$/);
    expect(new Headers(request.headers).get('Authorization')).toBe('Bearer sms-test-token');
    expect(JSON.parse(String(request.body))).toMatchObject({ to: '+233200000001', message: expect.stringMatching(/^NY Atelier · NY-TEST-1 · Order received/) });
    // The dead-letter queue gives up: staff see the update failed, and it was still recorded in the app.
    const dead = await drain(c, jobs, () => new Response(null, { status: 503 }), c.NOTIFY_DEAD_LETTER_QUEUE);
    expect(dead.messages[0].ack.mock.calls.length + dead.messages[0].retry.mock.calls.length).toBe(1);
    const notice = (await events(id)).find(e => e.action_type === 'notify')!;
    expect(notice).toMatchObject({ external_status: 'failed', notified_at: expect.any(String) });
    // Asking again re-sends the same update; it succeeds this time.
    const again = await body(await flow.send({ action: 'notify' }));
    expect(again.notification).toMatchObject({ status: 'submitted' });
    expect((await drain(c, [queued(c).at(-1)!], () => Response.json({ accepted: true }))).messages[0].ack).toHaveBeenCalled();
    expect(await events(id)).toHaveLength(2);
  });

  it('a queue refusal is reported as failed, without switching to SMS', async () => {
    const c = emailOn({ ORDER_UPDATE_SMS_ENDPOINT: 'https://sms.example.test/send', ORDER_UPDATE_SMS_TOKEN: 'sms-test-token' });
    (c.NOTIFY.send as unknown as { mockRejectedValue: (e: Error) => void }).mockRejectedValue(new Error('Queue unavailable'));
    const { id, customerId, flow } = await setup({}, c);
    await env.DB.prepare('UPDATE customers SET email=?, phone=? WHERE id=?').bind('sample@example.test', '+233200000001', customerId).run();
    const sent = await body(await flow.send({ action: 'notify' }));
    expect(sent.notification).toMatchObject({ channel: 'email', status: 'failed' });
    expect((await events(id)).find(e => e.action_type === 'notify')).toMatchObject({ external_status: 'failed' });
  });

  it('unconfigured channels and missing contacts are not reported as sent', async () => {
    const { customerId, c, flow } = await setup();
    expect((await body(await flow.send({ action: 'notify' }))).notification).toMatchObject({ status: 'no_contact' });
    await env.DB.prepare('UPDATE customers SET email=? WHERE id=?').bind('sample@example.test', customerId).run();
    expect((await body(await flow.send({ action: 'notify' }))).notification).toMatchObject({ status: 'not_connected' });
    expect(queued(c)).toHaveLength(0);
  });

  it('an old stage notification is not resent after the order has moved on', async () => {
    const c = config();
    const { customerId, token, flow } = await setup({}, c);
    const payload = await flow.payload({ action: 'notify' });
    const url = '/demo/staff/orders/NY-TEST-1/workflow';
    expect((await body(await api(url, { config: c, token, method: 'PATCH', json: payload }))).notification).toMatchObject({ status: 'no_contact' });
    // Ready for collection is a main stage, so it sends a newer customer update.
    await flow.ready();
    await flow.advance('packaged');
    await flow.advance('ready_collection');
    await env.DB.prepare('UPDATE customers SET email=? WHERE id=?').bind('sample@example.test', customerId).run();
    const later = { ...c, ORDER_UPDATE_EMAIL_ENABLED: 'true', MAIL_MAILER: 'microsoft-graph' } as Env;
    expect((await body(await api(url, { config: later, token, method: 'PATCH', json: payload }))).notification).toMatchObject({ status: 'superseded' });
    expect(queued(later).filter(job => job.type === 'order.update')).toHaveLength(0);
  });

  it('private notes are not shown or notified to the customer', async () => {
    const { c, token, flow } = await setup();
    const sent = await body(await flow.send({ action: 'note', note: 'Internal workshop note', client_visible: false, notify: true }));
    expect(sent.notification).toBeNull();
    expect(JSON.stringify(await json(await api('/demo/orders', { config: c })))).not.toContain('Internal workshop note');
    expect(JSON.stringify(await json(await api('/demo/staff/orders', { config: c, token })))).toContain('"explanation":"Internal workshop note"');
  });

  it('cancellation requires a reason, and staff writes do not need demo mode', async () => {
    const { token, flow } = await setup();
    const missing = await flow.send({ action: 'cancel' });
    expect(missing.status).toBe(422);
    expect(Object.keys((await json<{ errors: object }>(missing)).errors)).toEqual(['note']);
    expect((await body(await flow.send({ action: 'cancel', note: 'Customer requested cancellation' }))).order.status).toBe('Cancelled');
    const off = config({ NY_DEMO_API_ENABLED: 'false' });
    expect((await workflow(off, token).send({ action: 'note', note: 'Still allowed for staff' })).status).toBe(200);
    expect((await api('/demo/orders', { config: off })).status).toBe(404);
  });

  it('order details load the latest record and refuse unknown references', async () => {
    const { c, token, flow } = await setup();
    await flow.ready();
    await flow.advance('packaged');
    expect((await body(await api('/demo/staff/orders/NY-TEST-1', { config: c, token }))).order.workflow.current).toBe('packaged');
    const missing = await api('/demo/staff/orders/UNKNOWN', { config: c, token });
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ message: 'No query results for model [App\\Models\\Order].' });
  });

  it('legacy history is not fabricated', async () => {
    const { c, token } = await setup({ category: 'Custom', workflow_stage: null, status: 'Your outfit is being made' });
    const state = (await body(await api('/demo/staff/orders/NY-TEST-1', { config: c, token }))).order.workflow;
    expect(state).toMatchObject({ legacy: true, current: 'in_production' });
    expect((state.steps as unknown as { key: string; recorded_at: string | null }[]).find(s => s.key === 'in_production')!.recorded_at).toBeNull();
  });
});
