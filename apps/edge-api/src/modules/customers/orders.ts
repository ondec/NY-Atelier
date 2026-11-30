import type { Env } from '../../env';
import { loadOrders } from '../orders/service';
import { serialize } from '../orders/workflow';

/** GET /api/customer/orders: the signed-in customer's latest 50 orders, as the customer app shows them. */
export async function orders(env: Env, id: number) {
  const loaded = await loadOrders(env, 'SELECT id FROM orders WHERE customer_id=? ORDER BY completed_at IS NOT NULL, created_at DESC, id DESC LIMIT 50', [id],
    'o.completed_at IS NOT NULL, o.created_at DESC, o.id DESC', false);
  return { orders: loaded.map(order => serialize(env, order, false)) };
}
