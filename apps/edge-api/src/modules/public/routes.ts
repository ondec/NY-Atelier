import type { Hono,MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { ApiError } from '../../http/errors';
import { normalizeInput,validate,validateData } from '../../http/validate';
import { throttleRoute } from '../../http/route-limits';
import { bookingSchema,replySchema,UUID_PATTERN } from './validation';
import { answerAppointment,appointmentWithToken,catalogueSource,sizeChartSource,storeBooking } from './service';
import { serializeAppointment,serializeCatalogue,serializeSizeCharts } from './serialize';
import { record } from './data';
import { publicUrl } from '../../http/public-url';

const uuid:MiddlewareHandler<AppEnv>=async(c,next)=>{if(c.req.param('id')?.length!==36 || !new RegExp(`^${UUID_PATTERN}$`).test(c.req.param('id')??''))return c.notFound();await next();};
export function registerPublicRoutes(app:Hono<AppEnv>) {
  app.get('/api/shop/catalogue',throttleRoute('GET /api/shop/catalogue'),async c=>{
    const source=await catalogueSource(c.env.DB);
    if(!source)return c.json({revision:0,currency:'GHS',products:[],collections:[],promotions:[]});
    c.header('Cache-Control','no-cache');return c.json(await serializeCatalogue(source,publicUrl(c.env,'NY_STAFF_PORTAL_URL')));
  });
  app.get('/api/size-charts',async c=>{
    const source=await sizeChartSource(c.env.DB);c.header('Cache-Control','no-store');return c.json(serializeSizeCharts(source.payload,source.collections));
  });
  app.post('/api/consultations',throttleRoute('POST /api/consultations'),async c=>{
    const data=await validate(c,bookingSchema),status=await storeBooking(c.env,data);
    return c.json({id:data.id,status:'received'},status);
  });
  for(const action of ['view','reply'] as const) app.post(`/api/consultations/:id/${action}`,uuid,throttleRoute(`POST /api/consultations/{id}/${action}`),async c=>{
    let body:unknown;try {body=await c.req.json();}catch {body={};}
    const input=record(normalizeInput({...c.req.query(),...record(body)}));
    const row=await appointmentWithToken(c.env,c.req.param('id')!,input.token);
    if(action==='view')return c.json(serializeAppointment(row));
    const updated=await answerAppointment(c.env,row,validateData(replySchema,input));return c.json(serializeAppointment(updated));
  });
  const unsupported=(methods:string[]):MiddlewareHandler<AppEnv>=>(c)=>{
    const path=new URL(c.req.url).pathname.replace(/^\/+|\/+$/g,'')||'/';
    throw new ApiError(405,`The ${c.req.method} method is not supported for route ${path}. Supported methods: ${methods.join(', ')}.`,{Allow:methods.join(', ')});
  };
  app.all('/api/shop/catalogue',unsupported(['GET','HEAD']));
  app.all('/api/size-charts',unsupported(['GET','HEAD']));
  app.all('/api/consultations',unsupported(['POST']));
  app.all('/api/consultations/:id/view',uuid,unsupported(['POST']));
  app.all('/api/consultations/:id/reply',uuid,unsupported(['POST']));
}
