import { env } from 'cloudflare:test';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { bcryptChecks } from '../../src/modules/customers/crypto';
import { account,config,credentials,password,request } from './helpers';

// Count real bcrypt checks without changing their result.
const checks={count:0};
beforeEach(()=>{checks.count=0;const compare=bcryptChecks.compare;vi.spyOn(bcryptChecks,'compare').mockImplementation(async(value,hash)=>{checks.count++;return compare(value,hash);});});
afterEach(()=>vi.restoreAllMocks());

const ip=(n:number)=>`198.51.100.${n}`;
const login=(email:string,secret:string,c:ReturnType<typeof config>,n=1)=>request('/staff/auth/login',{email,password:secret},{config:c,ip:ip(n)});

describe('Staff login protections beyond Laravel',()=>{
 it('unknown, inactive and invited accounts each cost exactly one bcrypt check, like a real account',async()=>{
  const c=config(),real=await account(c),inactive=await account(c,'records',false),invited=await account(c,'records',false,{password:'!'});
  for(const email of [real.email,'nobody-'+crypto.randomUUID()+'@example.test',inactive.email,invited.email]){
   checks.count=0;const r=await login(email,password(),c,Math.floor(Math.random()*200)+1);
   expect(r.status).toBe(401);expect(await r.json()).toEqual({message:'The email or password is incorrect, or staff access is unavailable.'});expect(checks.count).toBe(1);
  }
 });
 it('ten attempts spread across different networks lock that email for everyone, before bcrypt',async()=>{
  const c=config(),u=await account(c);
  for(let i=0;i<10;i++)expect((await login(u.email,password(),c,i+1)).status).toBe(401);
  checks.count=0;const blocked=await login(u.email,u.secret,c,99);
  expect(blocked.status).toBe(429);expect(await blocked.json()).toEqual({message:'Too many sign-in attempts. Please try again in a minute.'});
  expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(800);expect(checks.count).toBe(0);
  // Other staff are not affected.
  const other=await account(c);expect((await login(other.email,other.secret,c,99)).status).toBe(200);
 });
 it('unknown emails are counted and answered the same way, so the lock reveals nothing',async()=>{
  const c=config(),email='nobody-'+crypto.randomUUID()+'@example.test';
  for(let i=0;i<10;i++)expect((await login(email,password(),c,i+1)).status).toBe(401);
  expect((await login(email,password(),c,50)).status).toBe(429);
 });
 it('email case and spacing do not give extra attempts',async()=>{
  const c=config(),u=await account(c);
  for(let i=0;i<10;i++)expect((await login(i%2?u.email.toUpperCase():' '+u.email+' ',password(),c,i+1)).status).toBe(401);
  expect((await login(u.email,u.secret,c,60)).status).toBe(429);
 });
 it('a successful sign-in clears the per-email count',async()=>{
  const c=config(),u=await account(c);
  for(let i=0;i<9;i++)expect((await login(u.email,password(),c,i+1)).status).toBe(401);
  expect((await login(u.email,u.secret,c,70)).status).toBe(200);
  for(let i=0;i<9;i++)expect((await login(u.email,password(),c,i+101)).status).toBe(401);
  expect((await login(u.email,u.secret,c,71)).status).toBe(200);
 });
 it('a completed password reset lifts the lock',async()=>{
  const c=config(),u=await account(c);
  for(let i=0;i<10;i++)await login(u.email,password(),c,i+1);
  expect((await login(u.email,u.secret,c,80)).status).toBe(429);
  const secret=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))),b=>b.toString(16).padStart(2,'0')).join('');
  await env.DB.prepare('INSERT INTO staff_password_resets (user_id,hash,created_at,expires_at) VALUES (?,?,?,?)').bind(u.id,hash,new Date().toISOString(),new Date(Date.now()+3600000).toISOString()).run();
  const fresh=password();
  expect((await request('/staff/auth/reset-password',{email:u.email,token:secret,...credentials(fresh)},{config:c})).status).toBe(200);
  expect((await login(u.email,fresh,c,81)).status).toBe(200);
 });
 it("Laravel's 5 per minute per email and network limit still applies first",async()=>{
  const c=config(),u=await account(c);
  for(let i=0;i<5;i++)expect((await login(u.email,password(),c,9)).status).toBe(401);
  const blocked=await login(u.email,u.secret,c,9);expect(blocked.status).toBe(429);expect(blocked.headers.get('Retry-After')).toBeNull();
  expect((await login(u.email,u.secret,c,10)).status).toBe(200);
 });
});
