import type { Hono,MiddlewareHandler } from 'hono';
import type { AppEnv } from '../../env';
import { requireAuth } from '../../http/auth';
import { requirePermission } from '../../http/permissions';
import { ApiError } from '../../http/errors';
import { throttleRoute } from '../../http/route-limits';
import { validate } from '../../http/validate';
import { activateSchema,forgotSchema,inviteSchema,loginSchema,resetSchema,roleSchema,tokenSchema,twoStepConfirmSchema,twoStepDisableSchema,twoStepSetupSchema,twoStepVerifySchema } from './validation';
import * as twoStep from './two-factor';
import { profile } from './serialize';
import * as staff from './service';
const noStore:MiddlewareHandler<AppEnv>=async(c,next)=>{c.header('Cache-Control','no-store, private');await next();};
const number:MiddlewareHandler<AppEnv>=async(c,next)=>{if(!/^\d+$/.test(c.req.param('member')??''))return c.notFound();await next();};
export function registerStaffRoutes(app:Hono<AppEnv>){
 app.post('/api/staff/auth/login',noStore,throttleRoute('POST /api/staff/auth/login'),async c=>{const d=await validate(c,loginSchema);return c.json(await staff.login(c.env,d.email,d.password,c.req.header('CF-Connecting-IP')??null,c.req.header('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]));});
 app.post('/api/staff/auth/activation',noStore,throttleRoute('POST /api/staff/auth/activation'),async c=>{const d=await validate(c,tokenSchema);return c.json(await staff.preview(c.env,d.token));});
 app.post('/api/staff/auth/activate',noStore,throttleRoute('POST /api/staff/auth/activate'),async c=>{const d=await validate(c,activateSchema);return c.json(await staff.activate(c.env,d.token,d.password));});
 app.post('/api/staff/auth/forgot-password',noStore,throttleRoute('POST /api/staff/auth/forgot-password'),async c=>{const d=await validate(c,forgotSchema);await staff.forgot(c.env,d.email,d.next);return c.json({message:staff.REQUEST_MESSAGE});});
 app.post('/api/staff/auth/reset-password',noStore,throttleRoute('POST /api/staff/auth/reset-password'),async c=>{const d=await validate(c,resetSchema);return c.json(await staff.reset(c.env,d.email,d.token,d.password));});
 app.get('/api/staff/auth/me',noStore,requireAuth(),async c=>c.json({staff:profile(await staff.staff(c.env,c.get('principal')))}));
 // Laravel's logout only requires Sanctum; it revokes exactly the supplied token.
 app.post('/api/staff/auth/logout',noStore,requireAuth(),async c=>{await c.env.DB.prepare('DELETE FROM personal_access_tokens WHERE id=?').bind(c.get('principal').tokenId).run();return c.json({signedOut:true});});
 const bearer=(header?:string)=>header?.match(/^Bearer\s+(.+)$/i)?.[1];
 app.post('/api/staff/auth/two-factor/verify',noStore,throttleRoute('POST /api/staff/auth/two-factor/verify'),async c=>{const d=await validate(c,twoStepVerifySchema);return c.json(await twoStep.complete(c.env,d.challenge,d.code,bearer(c.req.header('Authorization'))));});
 app.get('/api/staff/auth/two-factor',noStore,requireAuth(),async c=>c.json(await twoStep.status(c.env,c.get('principal'))));
 app.post('/api/staff/auth/two-factor/setup',noStore,requireAuth(),throttleRoute('POST /api/staff/auth/two-factor/setup'),async c=>{const d=await validate(c,twoStepSetupSchema);return c.json(await twoStep.begin(c.env,c.get('principal'),d.password));});
 app.post('/api/staff/auth/two-factor/confirm',noStore,requireAuth(),throttleRoute('POST /api/staff/auth/two-factor/confirm'),async c=>{const d=await validate(c,twoStepConfirmSchema);return c.json(await twoStep.confirm(c.env,c.get('principal'),d.code));});
 app.post('/api/staff/auth/two-factor/disable',noStore,requireAuth(),throttleRoute('POST /api/staff/auth/two-factor/disable'),async c=>{const d=await validate(c,twoStepDisableSchema);return c.json(await twoStep.disable(c.env,c.get('principal'),d.password,d.code));});
 const team=[noStore,requireAuth(),requirePermission('team')] as const;
 app.get('/api/demo/staff/team',...team,async c=>c.json(await staff.directory(c.env,c.get('principal'))));
 app.post('/api/demo/staff/team/invitations',...team,throttleRoute('POST /api/demo/staff/team/invitations'),async c=>c.json(await staff.invite(c.env,c.get('principal'),await validate(c,inviteSchema)),201));
 app.post('/api/demo/staff/team/:member/invitation',number,...team,throttleRoute('POST /api/demo/staff/team/{member}/invitation'),async c=>c.json(await staff.resend(c.env,c.get('principal'),Number(c.req.param('member')))));
 app.patch('/api/demo/staff/team/:member/role',number,...team,throttleRoute('PATCH /api/demo/staff/team/{member}/role'),async c=>{const d=await validate(c,roleSchema);return c.json(await staff.change(c.env,c.get('principal'),Number(c.req.param('member')),'role',d.role,d.location));});
 app.post('/api/demo/staff/team/:member/two-factor/reset',number,...team,throttleRoute('POST /api/demo/staff/team/{member}/two-factor/reset'),async c=>c.json(await staff.resetTwoStep(c.env,c.get('principal'),Number(c.req.param('member')))));
 app.post('/api/demo/staff/team/:member/remove',number,...team,throttleRoute('POST /api/demo/staff/team/{member}/remove'),async c=>c.json(await staff.remove(c.env,c.get('principal'),Number(c.req.param('member')))));
 for(const action of ['deactivate','reactivate'] as const)app.post('/api/demo/staff/team/:member/'+action,number,...team,throttleRoute(`POST /api/demo/staff/team/{member}/${action}`),async c=>c.json(await staff.change(c.env,c.get('principal'),Number(c.req.param('member')),action)));
 const methods:Record<string,string[]>={'/api/staff/auth/login':['POST'],'/api/staff/auth/activation':['POST'],'/api/staff/auth/activate':['POST'],'/api/staff/auth/forgot-password':['POST'],'/api/staff/auth/reset-password':['POST'],'/api/staff/auth/me':['GET','HEAD'],'/api/staff/auth/logout':['POST'],'/api/demo/staff/team':['GET','HEAD'],'/api/demo/staff/team/invitations':['POST'],'/api/demo/staff/team/:member/remove':['POST'],'/api/demo/staff/team/:member/invitation':['POST'],'/api/demo/staff/team/:member/role':['PATCH'],'/api/demo/staff/team/:member/deactivate':['POST'],'/api/demo/staff/team/:member/reactivate':['POST'],'/api/staff/auth/two-factor':['GET','HEAD'],'/api/staff/auth/two-factor/verify':['POST'],'/api/staff/auth/two-factor/setup':['POST'],'/api/staff/auth/two-factor/confirm':['POST'],'/api/staff/auth/two-factor/disable':['POST'],'/api/demo/staff/team/:member/two-factor/reset':['POST']};
 for(const [path,allowed] of Object.entries(methods)){const unsupported:MiddlewareHandler<AppEnv>=c=>{throw new ApiError(405,`The ${c.req.method} method is not supported for route ${new URL(c.req.url).pathname.replace(/^\/+|\/+$/g,'')}. Supported methods: ${allowed.join(', ')}.`,{Allow:allowed.join(', ')});};if(path.includes(':member'))app.all(path,number,unsupported);else app.all(path,unsupported);}
}
