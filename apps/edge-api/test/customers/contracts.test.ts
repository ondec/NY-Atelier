import { describe,expect,it } from 'vitest';
import shapes from '../fixtures/customer-contract-shapes.json';
import { scrub } from '../public/helpers';
import { config,password,request,start } from './helpers';
async function recorded(response:Response,route:string,method='POST'){
 const candidates=shapes.filter(s=>s.route==='/api'+route&&s.method===method&&s.status===response.status);
 expect(candidates.length).toBeGreaterThan(0);expect(candidates.map(c=>c.body)).toContainEqual(scrub(await response.clone().json()));
}
describe('Customer Laravel response contracts',()=>{
 it('matches recorded sign-in, profile and passkey option shapes',async()=>{
  const c=config(),p=password(),s=await start(c,'ama@example.test');await recorded(Response.json(s.challenge,{status:201}),'/customer/auth/start');
  const verified=await request('/customer/auth/verify',{challengeId:s.challenge.challengeId,code:s.code},{config:c});await recorded(verified,'/customer/auth/verify');const session=await verified.json() as {token:string};
  await recorded(await request('/customer/auth/me',undefined,{config:c,token:session.token}),'/customer/auth/me','GET');
  await recorded(await request('/customer/auth/passkey/login/options',{}, {config:c}),'/customer/auth/passkey/login/options');
  await recorded(await request('/customer/auth/passkeys/options',{}, {config:c,token:session.token}),'/customer/auth/passkeys/options');
  expect((await request('/customer/auth/password',{password:p},{config:c,token:session.token,method:'PUT'})).status).toBe(200);
  await recorded(await request('/customer/auth/login',{email:'ama@example.test',password:p},{config:c}),'/customer/auth/login');
 });
});
