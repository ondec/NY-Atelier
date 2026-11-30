import type { Hono,MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth,tokenCan } from '../../http/auth';
import { ApiError } from '../../http/errors';
import { validate } from '../../http/validate';
import { throttleRoute } from '../../http/route-limits';
import { bookingSchema,replySchema,UUID_PATTERN } from '../public/validation';
import { ceremonySchema,loginSchema,nameSchema,passwordSchema,startSchema,verifySchema } from './validation';
import * as auth from './service';
import * as passkeys from './passkeys';
import { book,mine,reply } from './consultations';
import { orders } from './orders';
const signedIn:MiddlewareHandler<AppEnv>=async(c,next)=>{const p=c.get('principal');if(p.kind!=='customer'||!tokenCan(p,'customer'))throw new ApiError(401,'Please sign in again.');await next();};
const uuid:MiddlewareHandler<AppEnv>=async(c,next)=>{const id=c.req.param('id')??'';if(id.length!==36||!new RegExp(`^${UUID_PATTERN}$`).test(id))return c.notFound();await next();};
const number:MiddlewareHandler<AppEnv>=async(c,next)=>{if(!/^\d+$/.test(c.req.param('id')??''))return c.notFound();await next();};
const ip=(c:Parameters<MiddlewareHandler<AppEnv>>[0])=>c.req.header('CF-Connecting-IP')??null;
const escape=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function linkPage(url:string|null){return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Sign in · NY Atelier</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f3ec;color:#123c45;font:16px/1.55 system-ui}main{max-width:420px;padding:36px 28px;text-align:center;background:#fff;border-radius:24px}a{display:block;background:#123c45;color:#fff;padding:16px;border-radius:999px}small{display:block;margin-top:20px}</style></head><body><main><div aria-hidden="true">NY</div><p>SIGN IN</p>${url?`<h1>Opening the NY Atelier app…</h1><p>Open this link on the phone that has the NY Atelier app.</p><a href="${escape(url)}">OPEN THE APP</a><small>If the app does not open, enter the 6-digit code from the email in the app instead.</small><script>window.location.replace(${JSON.stringify(url).replace(/</g,'\\u003c')});</script>`:'<h1>This link is not complete.</h1><p>Open the latest sign-in email and tap the button again, or enter the 6-digit code in the app.</p>'}</main></body></html>`;}
export function registerCustomerRoutes(app:Hono<AppEnv>){
 app.post('/api/customer/auth/start',throttleRoute('POST /api/customer/auth/start'),async c=>{const d=await validate(c,startSchema);return c.json(await auth.start(c.env,d.channel,d.destination,ip(c),d.password),201);});
 app.post('/api/customer/auth/login',throttleRoute('POST /api/customer/auth/login'),async c=>{const d=await validate(c,loginSchema);return c.json(await auth.login(c.env,d.email,d.password,ip(c)));});
 app.post('/api/customer/auth/verify',throttleRoute('POST /api/customer/auth/verify'),async c=>c.json(await auth.verify(c.env,await validate(c,verifySchema),ip(c))));
 app.get('/api/customer/auth/link',throttleRoute('GET /api/customer/auth/link'),c=>{
  const challenge=(c.req.query('challenge')??'').trim(),token=(c.req.query('token')??'').trim();const valid=challenge.length===36&&new RegExp(`^${UUID_PATTERN}$`).test(challenge)&&/^[a-f0-9]{64}$/.test(token);
  const base=c.env.CUSTOMER_SIGN_IN_LINK_BASE??'nyatelier://sign-in';if(!/^(nyatelier|exp|https):\/\//.test(base))throw new ApiError(503,'Service Unavailable');
  const url=valid?base+'?'+new URLSearchParams({challenge,token}):null;
  c.header('Cache-Control','no-store, private');c.header('Referrer-Policy','no-referrer');c.header('X-Robots-Tag','noindex');return c.html(linkPage(url),valid?200:404);
 });
 app.post('/api/customer/auth/passkey/login/options',throttleRoute('POST /api/customer/auth/passkey/login/options'),async c=>c.json(await passkeys.loginOptions(c.env)));
 app.post('/api/customer/auth/passkey/login',throttleRoute('POST /api/customer/auth/passkey/login'),async c=>c.json(await passkeys.login(c.env,await validate(c,ceremonySchema),ip(c))));

 app.get('/api/customer/auth/me',requireAuth(),signedIn,async c=>c.json({customer:await auth.profile(c.env,c.get('principal').id)}));
 app.patch('/api/customer/auth/me',requireAuth(),signedIn,throttleRoute('PATCH /api/customer/auth/me'),async c=>{const d=await validate(c,nameSchema),id=c.get('principal').id;await c.env.DB.prepare('UPDATE customers SET name=?,updated_at=? WHERE id=?').bind(d.name.trim(),new Date().toISOString(),id).run();return c.json({customer:await auth.profile(c.env,id)});});
 app.post('/api/customer/auth/logout',requireAuth(),signedIn,async c=>{const p=c.get('principal');await c.env.DB.prepare('DELETE FROM personal_access_tokens WHERE id=?').bind(p.tokenId).run();await auth.record(c.env,p.id,'signed_out',null,[],ip(c));return c.json({signedOut:true});});
 app.put('/api/customer/auth/password',requireAuth(),signedIn,throttleRoute('PUT /api/customer/auth/password'),async c=>{const d=await validate(c,passwordSchema),p=c.get('principal');return c.json(await auth.changePassword(c.env,p.id,p.tokenId,d.currentPassword,d.password!,ip(c)));});

 app.get('/api/customer/auth/passkeys',requireAuth(),signedIn,async c=>c.json(await passkeys.list(c.env,c.get('principal').id)));
 app.post('/api/customer/auth/passkeys/options',requireAuth(),signedIn,throttleRoute('POST /api/customer/auth/passkeys/options'),async c=>c.json(await passkeys.registrationOptions(c.env,c.get('principal').id)));
 app.post('/api/customer/auth/passkeys',requireAuth(),signedIn,throttleRoute('POST /api/customer/auth/passkeys'),async c=>c.json(await passkeys.store(c.env,c.get('principal').id,await validate(c,ceremonySchema),ip(c)),201));
 app.delete('/api/customer/auth/passkeys/:id',number,requireAuth(),signedIn,throttleRoute('DELETE /api/customer/auth/passkeys/{id}'),async c=>{const p=c.get('principal');if(!tokenCan(p,'channel:email')&&!tokenCan(p,'channel:passkey'))throw new ApiError(403,'For your security, sign in with your email or passkey to remove a passkey.');return c.json(await passkeys.destroy(c.env,p.id,Number(c.req.param('id')),ip(c)));});
 app.get('/api/customer/orders',requireAuth(),signedIn,throttleRoute('GET /api/customer/orders'),async c=>c.json(await orders(c.env,c.get('principal').id)));
 const customerBooking=bookingSchema.omit({name:true,email:true,phone:true});

 app.get('/api/customer/consultations',requireAuth(),signedIn,throttleRoute('GET /api/customer/consultations'),async c=>c.json(await mine(c.env,c.get('principal').id)));
 app.post('/api/customer/consultations',requireAuth(),signedIn,throttleRoute('POST /api/customer/consultations'),async c=>{const result=await book(c.env,c.get('principal').id,await validate(c,customerBooking));return c.json(result.body,result.status);});
 app.patch('/api/customer/consultations/:id',uuid,requireAuth(),signedIn,throttleRoute('PATCH /api/customer/consultations/{id}'),async c=>c.json(await reply(c.env,c.get('principal').id,c.req.param('id'),await validate(c,replySchema))));
 const methods:Record<string,string[]>={'/api/customer/auth/start':['POST'],'/api/customer/auth/login':['POST'],'/api/customer/auth/verify':['POST'],'/api/customer/auth/link':['GET','HEAD'],'/api/customer/auth/me':['GET','HEAD','PATCH'],'/api/customer/auth/password':['PUT'],'/api/customer/auth/logout':['POST'],'/api/customer/auth/passkey/login/options':['POST'],'/api/customer/auth/passkey/login':['POST'],'/api/customer/auth/passkeys':['GET','HEAD','POST'],'/api/customer/auth/passkeys/options':['POST'],'/api/customer/orders':['GET','HEAD'],'/api/customer/consultations':['GET','HEAD','POST'],'/api/customer/auth/passkeys/:id':['DELETE'],'/api/customer/consultations/:id':['PATCH']};
 for(const [path,allowed] of Object.entries(methods)){const unsupported:MiddlewareHandler<AppEnv>=c=>{const name=new URL(c.req.url).pathname.replace(/^\/+|\/+$/g,'');throw new ApiError(405,`The ${c.req.method} method is not supported for route ${name}. Supported methods: ${allowed.join(', ')}.`,{Allow:allowed.join(', ')});};if(path.endsWith('/:id'))app.all(path,path.includes('passkeys')?number:uuid,unsupported);else app.all(path,unsupported);}
}
