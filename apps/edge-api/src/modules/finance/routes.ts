import type { Context,Hono,MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { allows } from '../../http/permissions';
import { laravelInput } from '../../http/laravel-input';
import { throttleRoute } from '../../http/route-limits';
import { noStore,unauthorized,viewer } from '../orders/routes';
import { UUID_PATTERN } from '../public/validation';
import { report } from './service';
import * as salaries from './salaries';
import * as ledger from './ledger';
import { staff } from '../staff/service';
const uuid:MiddlewareHandler<AppEnv>=async(c,next)=>{if(!new RegExp('^'+UUID_PATTERN+'$').test(c.req.param('id')??''))return c.notFound();await next();};
const gate:MiddlewareHandler<AppEnv>=async(c,next)=>{const p=c.get('principal');if(!allows(p,'finances')||(!allows(p,'office')&&!allows(p,'studio')))throw unauthorized();await viewer(c);await next();};
export function registerFinanceRoutes(app:Hono<AppEnv>){
 app.get('/api/demo/staff/overview',noStore,requireAuth(),gate,async c=>{const who=await viewer(c);if(who.role!=='owner'&&who.role!=='manager')throw unauthorized();return c.json(await report(c.env,await laravelInput(c),'owner'));});
 app.get('/api/demo/staff/finances/overview',noStore,requireAuth(),gate,async c=>c.json(await report(c.env,await laravelInput(c),'finance')));
 app.get('/api/demo/staff/salaries',noStore,requireAuth(),gate,async c=>c.json(await salaries.index(c.env)));
 app.post('/api/demo/staff/salaries',noStore,requireAuth(),throttleRoute('POST /api/demo/staff/salaries'),gate,async c=>c.json(await salaries.create(c.env,await laravelInput(c)),201));
 app.get('/api/demo/staff/salaries/:id',uuid,noStore,requireAuth(),gate,async c=>c.json(await salaries.detail(c.env,c.req.param('id'))));
 app.patch('/api/demo/staff/salaries/:id',uuid,noStore,requireAuth(),throttleRoute('PATCH /api/demo/staff/salaries/{id}'),gate,async c=>c.json(await salaries.update(c.env,c.req.param('id'),await laravelInput(c))));

 // Finance ledger: owner and manager (finances). Order payments: anyone who takes payments at the desk (sales + orders.read).
 const actor=async(c:Context<AppEnv>)=>{const user=await staff(c.env,c.get('principal'));return {id:Number(user.id),name:String(user.name)};};
 app.get('/api/demo/staff/finances/summary',noStore,requireAuth(),gate,async c=>c.json(await ledger.summary(c.env,await laravelInput(c))));
 app.get('/api/demo/staff/finances/ledger',noStore,requireAuth(),gate,async c=>c.json(await ledger.ledger(c.env,await laravelInput(c))));
 app.get('/api/demo/staff/finances/report',noStore,requireAuth(),gate,async c=>c.json(await ledger.report(c.env,await laravelInput(c))));
 app.post('/api/demo/staff/finances/entries',noStore,requireAuth(),throttleRoute('POST /api/demo/staff/finances/entries'),gate,async c=>c.json(await ledger.createEntry(c.env,await actor(c),await laravelInput(c)),201));
 app.patch('/api/demo/staff/finances/entries/:id',uuid,noStore,requireAuth(),throttleRoute('PATCH /api/demo/staff/finances/entries/{id}'),gate,async c=>c.json(await ledger.updateEntry(c.env,c.req.param('id'),await laravelInput(c))));
 app.post('/api/demo/staff/finances/entries/:id/void',uuid,noStore,requireAuth(),throttleRoute('POST /api/demo/staff/finances/entries/{id}/void'),gate,async c=>c.json(await ledger.voidEntry(c.env,await actor(c),c.req.param('id'),await laravelInput(c))));
 app.get('/api/demo/staff/finances/bills',noStore,requireAuth(),gate,async c=>c.json(await ledger.bills(c.env)));
 app.post('/api/demo/staff/finances/bills',noStore,requireAuth(),throttleRoute('POST /api/demo/staff/finances/bills'),gate,async c=>c.json(await ledger.createBill(c.env,await actor(c),await laravelInput(c)),201));
 app.patch('/api/demo/staff/finances/bills/:id',uuid,noStore,requireAuth(),throttleRoute('PATCH /api/demo/staff/finances/bills/{id}'),gate,async c=>c.json(await ledger.updateBill(c.env,c.req.param('id'),await laravelInput(c))));
 app.post('/api/demo/staff/finances/bills/:id/pay',uuid,noStore,requireAuth(),throttleRoute('POST /api/demo/staff/finances/bills/{id}/pay'),gate,async c=>c.json(await ledger.payBill(c.env,await actor(c),c.req.param('id'),await laravelInput(c)),201));
 const desk:MiddlewareHandler<AppEnv>=async(c,next)=>{const p=c.get('principal');if(!allows(p,'orders.read')||!(allows(p,'sales')||allows(p,'finances')))throw unauthorized();await viewer(c);await next();};
 app.get('/api/demo/staff/orders/:reference/payments',noStore,requireAuth(),desk,async c=>c.json(await ledger.orderPayments(c.env,c.req.param('reference'))));
 app.post('/api/demo/staff/orders/:reference/payments',noStore,requireAuth(),throttleRoute('POST /api/demo/staff/orders/{reference}/payments'),desk,async c=>{const input=await laravelInput(c);return c.json(await ledger.createEntry(c.env,await actor(c),{...input,direction:'in',category:'bespoke',order_reference:c.req.param('reference'),description:input.description??'Payment for '+c.req.param('reference')}),201);});
 for(const [path,methods] of [['/api/demo/staff/overview',['GET','HEAD']],['/api/demo/staff/finances/overview',['GET','HEAD']],['/api/demo/staff/salaries',['GET','HEAD','POST']],['/api/demo/staff/salaries/:id',['GET','HEAD','PATCH']]] as [string,string[]][]){const guard:MiddlewareHandler<AppEnv>=async(c,next)=>{if(path.includes(':id'))return uuid(c,next);await next();};app.all(path,guard,c=>{throw new ApiError(405,`The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g,'')}. Supported methods: ${methods.join(', ')}.`,{Allow:methods.join(', ')});});}
}
