import type { Hono,MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { allows } from '../../http/permissions';
import { laravelInput } from '../../http/laravel-input';
import { throttleRoute } from '../../http/route-limits';
import { noStore,unauthorized,viewer } from '../orders/routes';
import { UUID_PATTERN } from '../public/validation';
import * as consultations from './service';
const validId:MiddlewareHandler<AppEnv>=async(c,next)=>{if(!new RegExp('^'+UUID_PATTERN+'$').test(c.req.param('id')??''))return c.notFound();await next();};
const permission:MiddlewareHandler<AppEnv>=async(c,next)=>{if(!allows(c.get('principal'),'consultations'))throw unauthorized();await next();};
// The demo list is also usable anonymously while explicitly enabled. Invalid
// optional credentials cannot turn an enabled demo read into a protected read.
const optionalAuth:MiddlewareHandler<AppEnv>=async(c,next)=>{if(c.req.header('Authorization'))try{await requireAuth()(c,async()=>{});}catch(e){if(!(e instanceof ApiError&&e.status===401))throw e;}await next();};
export function registerConsultationRoutes(app:Hono<AppEnv>){
 app.get('/api/demo/consultations',noStore,optionalAuth,async c=>c.json(await consultations.index(c.env,allows(c.get('principal'),'consultations')?await viewer(c):undefined)));
 app.post('/api/demo/consultations',noStore,throttleRoute('POST /api/demo/consultations'),async c=>{const result=await consultations.create(c.env,await laravelInput(c));return c.json(result.body,result.status);});
 app.patch('/api/demo/consultations/:id/staff',validId,noStore,requireAuth(),throttleRoute('PATCH /api/demo/consultations/{id}/staff'),permission,async c=>c.json(await consultations.staffUpdate(c.env,await viewer(c),c.req.param('id'),await laravelInput(c))));
 app.patch('/api/demo/consultations/:id/customer',validId,noStore,throttleRoute('PATCH /api/demo/consultations/{id}/customer'),async c=>c.json(await consultations.customerReply(c.env,c.req.param('id'),await laravelInput(c))));
 app.get('/api/demo/staff/consultations',noStore,requireAuth(),permission,async c=>c.json(await consultations.index(c.env,await viewer(c))));
 for(const [path,methods] of [['/api/demo/consultations',['GET','HEAD','POST']],['/api/demo/consultations/:id/staff',['PATCH']],['/api/demo/consultations/:id/customer',['PATCH']],['/api/demo/staff/consultations',['GET','HEAD']]] as [string,string[]][]){const guard:MiddlewareHandler<AppEnv>=async(c,next)=>{if(path.includes(':id'))return validId(c,next);await next();};app.all(path,guard,c=>{throw new ApiError(405,`The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g,'')}. Supported methods: ${methods.join(', ')}.`,{Allow:methods.join(', ')});});}
}
