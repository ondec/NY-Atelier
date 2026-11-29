import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';

// Binding and SQLite migration only. Stock/sale commands are implemented and tested in M8.
export class StockLedger extends DurableObject<Env> {
  async fetch(_request: Request): Promise<Response> {
    return Response.json({ message: 'Not implemented.' }, { status: 501 });
  }
}
