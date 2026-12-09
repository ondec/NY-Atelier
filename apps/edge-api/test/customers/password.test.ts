import { env } from 'cloudflare:test';
import { describe,expect,it } from 'vitest';
import { account,config,password,request,seedCustomer,start,token } from './helpers';
import { passwordHash } from '../../src/modules/customers/crypto';
describe('CustomerPasswordTest',()=>{
 it('the password is saved only after the email is confirmed',async()=>{const c=config(),p=password();await start(c,'ama@example.test',{password:p});expect((await request('/customer/auth/login',{email:'ama@example.test',password:p},{config:c})).status).toBe(422);const s=await account(c,p);expect(s.customer.hasPassword).toBe(true);expect((await request('/customer/auth/login',{email:' AMA@example.test ',password:p},{config:c})).status).toBe(200);});
 it('wrong password and unknown email get the same answer and are limited',async()=>{const c=config();await account(c,password());const wrong=await (await request('/customer/auth/login',{email:'ama@example.test',password:password()},{config:c})).json();expect(await (await request('/customer/auth/login',{email:'unknown@example.test',password:password()},{config:c})).json()).toEqual(wrong);for(let i=0;i<7;i++)await request('/customer/auth/login',{email:'ama@example.test',password:password()},{config:c});expect(await (await request('/customer/auth/login',{email:'ama@example.test',password:password()},{config:c})).json()).toMatchObject({errors:{password:['Too many attempts. Wait a few minutes, or sign in with an email code.']}});});
 it('weak passwords and phone passwords are refused',async()=>{const c=config();for(const p of ['short','onlyletters'])expect((await request('/customer/auth/start',{channel:'email',destination:'ama@example.test',password:p},{config:c})).status).toBe(422);expect((await request('/customer/auth/start',{channel:'phone',destination:'0241234567',password:password()},{config:c})).status).toBe(422);});
 it('resetting through the email replaces the password and signs out other devices',async()=>{const c=config(),first=await account(c,password()),next=password();await account(c,next);expect((await request('/customer/auth/me',undefined,{config:c,token:first.token})).status).toBe(401);expect((await request('/customer/auth/login',{email:'ama@example.test',password:next},{config:c})).status).toBe(200);expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM customer_auth_events WHERE type='password_changed'").first())!.n).toBe(1);});
 it('signed in customers add and change a password',async()=>{const c=config(),row=await seedCustomer({email_verified_at:new Date().toISOString()}),a=await token(Number(row.id)),b=await token(Number(row.id)),p=password(),next=password();expect((await request('/customer/auth/password',{password:p},{config:c,token:a,method:'PUT'})).status).toBe(200);expect((await request('/customer/auth/password',{password:next},{config:c,token:a,method:'PUT'})).status).toBe(422);expect((await request('/customer/auth/password',{currentPassword:p,password:next},{config:c,token:a,method:'PUT'})).status).toBe(200);expect((await request('/customer/auth/me',undefined,{config:c,token:a})).status).toBe(200);expect((await request('/customer/auth/me',undefined,{config:c,token:b})).status).toBe(401);});
 it('the password never appears in responses',async()=>{const c=config(),p=password(),s=await account(c,p);expect(s.customer).not.toHaveProperty('password');expect(JSON.stringify(s)).not.toContain(p);});
 it('uses Laravel-compatible bcrypt and upgrades only an incorrect cost',async()=>{const c=config(),p=password(),hash=await passwordHash(c,p);expect(hash.startsWith('$2y$04$')).toBe(true);const row=await seedCustomer({email:'legacy@example.test',password:hash});expect((await request('/customer/auth/login',{email:'legacy@example.test',password:p},{config:c})).status).toBe(200);expect((await env.DB.prepare('SELECT password FROM customers WHERE id=?').bind(row.id).first())!.password).toBe(hash);});
 it('a stranger cannot plant a password through the owner\'s emailed link',async()=>{
  const c=config(),own=password(),planted=password();const victim=await account(c,own);
  const s=await start(c,'ama@example.test',{password:planted});expect(s.challenge.passwordBinding).toMatch(/^[a-f0-9]{64}$/);
  // The owner follows the link from their inbox; their client never saw the stranger's binding.
  const verified=await request('/customer/auth/verify',{challengeId:s.challenge.challengeId,token:s.token},{config:c});expect(verified.status).toBe(200);
  expect((await request('/customer/auth/login',{email:'ama@example.test',password:planted},{config:c})).status).toBe(422);
  expect((await request('/customer/auth/login',{email:'ama@example.test',password:own},{config:c})).status).toBe(200);
  expect((await request('/customer/auth/me',undefined,{config:c,token:victim.token})).status).toBe(200);
 });
 it('a planted password is not set on a new account either, and a wrong binding is ignored',async()=>{
  const c=config(),planted=password(),s=await start(c,'new@example.test',{password:planted});
  const verified=await request('/customer/auth/verify',{challengeId:s.challenge.challengeId,code:s.code,passwordBinding:'0'.repeat(64)},{config:c});expect(verified.status).toBe(200);
  expect(((await verified.json()) as {customer:{hasPassword:boolean}}).customer.hasPassword).toBe(false);
  expect((await request('/customer/auth/login',{email:'new@example.test',password:planted},{config:c})).status).toBe(422);
 });
 it('no binding is issued without a password',async()=>{const s=await start(config());expect(s.challenge).not.toHaveProperty('passwordBinding');});
});
