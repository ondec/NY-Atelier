import { expect,it } from 'vitest';
import shapes from '../fixtures/staff-contract-shapes.json';
import { scrub } from '../public/helpers';
import { config,credentials,invite,owner,password,request,setupToken } from './helpers';
// Deliberate addition after the Laravel recordings: team members carry `two_step` (two-step sign-in on/off).
function withoutTwoStep(body:unknown):unknown{
 const strip=(m:unknown)=>{if(m&&typeof m==='object'){const {two_step:_,...rest}=m as Record<string,unknown>;return rest;}return m;};
 if(!body||typeof body!=='object')return body;const b={...(body as Record<string,unknown>)};
 if('member' in b)b.member=strip(b.member);if(Array.isArray(b.members))b.members=b.members.map(strip);return b;
}
async function recorded(response:Response,route:string,method='POST'){
 const candidates=shapes.filter(s=>s.route==='/api'+route&&s.method===method&&s.status===response.status);
 expect(candidates.length).toBeGreaterThan(0);expect(candidates.map(c=>c.body)).toContainEqual(scrub(withoutTwoStep(await response.clone().json())));
}
it('matches recorded staff login profile invitation activation and team mutation shapes',async()=>{
 const c=config(),o=await owner(c);await recorded(await request('/staff/auth/login',{email:o.email,password:o.secret},{config:c}),'/staff/auth/login');await recorded(await request('/staff/auth/me',undefined,{config:c,token:o.token}),'/staff/auth/me','GET');
 const invited=await invite(c,o.token);await recorded(Response.json(invited.body,{status:201}),'/demo/staff/team/invitations');
 const secret=setupToken(invited.body.setupUrl!);await recorded(await request('/staff/auth/activation',{token:secret},{config:c}),'/staff/auth/activation');
 await recorded(await request('/staff/auth/activate',{token:secret,...credentials(password())},{config:c}),'/staff/auth/activate');
 for(const action of ['deactivate','reactivate'])await recorded(await request('/demo/staff/team/'+invited.body.member.id+'/'+action,{}, {config:c,token:o.token}),'/demo/staff/team/{member}/'+action);
 await recorded(await request('/demo/staff/team/'+invited.body.member.id+'/role',{role:'records'},{config:c,token:o.token,method:'PATCH'}),'/demo/staff/team/{member}/role','PATCH');
 await recorded(await request('/staff/auth/forgot-password',{email:o.email},{config:c}),'/staff/auth/forgot-password');await recorded(await request('/staff/auth/reset-password',{email:o.email,token:secret,...credentials(password())},{config:c}),'/staff/auth/reset-password');
});
