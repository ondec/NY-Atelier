import type { Hono,MiddlewareHandler } from 'hono';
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
const uuid:MiddlewareHandler<AppEnv>=async(c,next)=>{if(!new RegExp('^'+UUID_PATTERN+'$').test(c.req.param('id')??''))return c.notFound();await next();};
const gate:MiddlewareHandler<AppEnv>=async(c,next)=>{const p=c.get('principal');if(!allows(p,'finances')||(!allows(p,'office')&&!allows(p,'studio')))throw unauthorized();await viewer(c);await next();};
export function registerFinanceRoutes(app:Hono<AppEnv>){
 app.get('/api/demo/staff/overview',noStore,requireAuth(),gate,async c=>{const who=await viewer(c);if(who.role!=='owner'&&who.role!=='manager')throw unauthorized();return c.json(await report(c.env,await laravelInput(c),'owner'));});
 app.get('/api/demo/staff/finances/overview',noStore,requireAuth(),gate,async c=>c.json(await report(c.env,await laravelInput(c),'finance')));
 app.get('/api/demo/staff/salaries',noStore,requireAuth(),gate,async c=>c.json(await salaries.index(c.env)));
 app.post('/api/demo/staff/salaries',noStore,requireAuth(),throttleRoute('POST /api/demo/staff/salaries'),gate,async c=>c.json(await salaries.create(c.env,await laravelInput(c)),201));
 app.get('/api/demo/staff/salaries/:id',uuid,noStore,requireAuth(),gate,async c=>c.json(await salaries.detail(c.env,c.req.param('id'))));
 app.patch('/api/demo/staff/salaries/:id',uuid,noStore,requireAuth(),throttleRoute('PATCH /api/demo/staff/salaries/{id}'),gate,async c=>c.json(await salaries.update(c.env,c.req.param('id'),await laravelInput(c))));
 for(const [path,methods] of [['/api/demo/staff/overview',['GET','HEAD']],['/api/demo/staff/finances/overview',['GET','HEAD']],['/api/demo/staff/salaries',['GET','HEAD','POST']],['/api/demo/staff/salaries/:id',['GET','HEAD','PATCH']]] as [string,string[]][]){const guard:MiddlewareHandler<AppEnv>=async(c,next)=>{if(path.includes(':id'))return uuid(c,next);await next();};app.all(path,guard,c=>{throw new ApiError(405,`The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g,'')}. Supported methods: ${methods.join(', ')}.`,{Allow:methods.join(', ')});});}
}
