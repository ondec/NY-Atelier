import { env } from 'cloudflare:test';
import { afterEach,describe,expect,it,vi } from 'vitest';
import type { Env } from '../../src/env';
import { breachLookup,LEAKED_PASSWORD,passwordLeaked } from '../../src/modules/customers/crypto';
import { base32,totp } from '../../src/modules/staff/two-factor';
import { account,config,credentials,invite,member,owner,password,request,setupToken,token } from './helpers';
afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});

const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function fromBase32(value:string){let bits=0,acc=0;const out:number[]=[];for(const ch of value){acc=(acc<<5)|B32.indexOf(ch);bits+=5;if(bits>=8){out.push((acc>>>(bits-8))&255);bits-=8;acc&=(1<<bits)-1;}}return new Uint8Array(out);}
const step=(offset=0)=>Math.floor(Date.now()/30000)+offset;
const sessions=async(id:number)=>(await env.DB.prepare('SELECT COUNT(*) n FROM personal_access_tokens WHERE tokenable_id=?').bind(id).first<{n:number}>())!.n;

async function enrol(c:Env,user:{id:number;secret:string}){
 const bearer=await token(user.id);
 const setup=await request('/staff/auth/two-factor/setup',{password:user.secret},{config:c,token:bearer});expect(setup.status).toBe(200);
 const {secret,uri}=await setup.json() as {secret:string;uri:string};const key=fromBase32(secret);
 const confirmed=await request('/staff/auth/two-factor/confirm',{code:await totp(key,step())},{config:c,token:bearer});expect(confirmed.status).toBe(200);
 const {recoveryCodes}=await confirmed.json() as {recoveryCodes:string[]};return {bearer,key,uri,recoveryCodes};
}
async function challenge(c:Env,user:{email:string;secret:string}){
 const r=await request('/staff/auth/login',{email:user.email,password:user.secret},{config:c});expect(r.status).toBe(200);
 const body=await r.json() as {twoFactor:boolean;challenge:string;token?:string};expect(body.twoFactor).toBe(true);expect(body.token).toBeUndefined();return body.challenge;
}

describe('staff two-step sign-in',()=>{
 it('generates RFC 6238 codes and base32 keys',async()=>{
  const key=new TextEncoder().encode('12345678901234567890');
  expect(await totp(key,1)).toBe('287082');expect(await totp(key,37037036)).toBe('081804');expect(await totp(key,41152263)).toBe('005924');
  expect(base32(new TextEncoder().encode('foobar'))).toBe('MZXW6YTBOI');expect(fromBase32(base32(key))).toEqual(key);
 });

 it('sets up with the password and a code, then asks for a code after the password',async()=>{
  const c=config(),user=await account(c,'manager'),bearer=await token(user.id),other=await token(user.id);
  expect((await request('/staff/auth/two-factor/setup',{password:password()},{config:c,token:bearer})).status).toBe(422);
  const setup=await request('/staff/auth/two-factor/setup',{password:user.secret},{config:c,token:bearer});const {secret,uri}=await setup.json() as {secret:string;uri:string};
  expect(uri).toMatch(new RegExp('^otpauth://totp/NY%20Atelier%3A.+\\?secret='+secret+'&issuer=NY%20Atelier&algorithm=SHA1&digits=6&period=30$'));
  const stored=await env.DB.prepare('SELECT secret FROM staff_two_factor WHERE user_id=?').bind(user.id).first<{secret:string}>();expect(stored!.secret).not.toContain(secret);
  expect((await request('/staff/auth/two-factor/confirm',{code:'000000'},{config:c,token:bearer})).status).toBe(422);
  const key=fromBase32(secret),confirmed=await request('/staff/auth/two-factor/confirm',{code:await totp(key,step())},{config:c,token:bearer});expect(confirmed.status).toBe(200);
  const {recoveryCodes}=await confirmed.json() as {recoveryCodes:string[]};expect(recoveryCodes).toHaveLength(10);expect(new Set(recoveryCodes).size).toBe(10);for(const code of recoveryCodes)expect(code).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/);
  const hashes=await env.DB.prepare('SELECT hash FROM staff_recovery_codes WHERE user_id=?').bind(user.id).all<{hash:string}>();expect(hashes.results).toHaveLength(10);for(const {hash} of hashes.results)expect(recoveryCodes.map(code=>code.replace('-',''))).not.toContain(hash);
  // Turning it on signs other devices out; this one stays.
  expect((await request('/staff/auth/me',undefined,{config:c,token:other})).status).toBe(401);expect((await request('/staff/auth/me',undefined,{config:c,token:bearer})).status).toBe(200);
  expect(await (await request('/staff/auth/two-factor',undefined,{config:c,token:bearer})).json()).toEqual({enabled:true,recoveryCodesLeft:10});
  expect((await request('/staff/auth/two-factor/setup',{password:user.secret},{config:c,token:bearer})).status).toBe(409);

  const before=await sessions(user.id),pending=await challenge(c,user);expect(await sessions(user.id)).toBe(before);
  // The code used to confirm cannot be replayed; a wrong code is refused.
  expect((await request('/staff/auth/two-factor/verify',{challenge:pending,code:await totp(key,step())},{config:c})).status).toBe(422);
  expect((await request('/staff/auth/two-factor/verify',{challenge:pending,code:'123456'},{config:c})).status).toBe(422);
  vi.useFakeTimers({toFake:['Date'],now:Date.now()+30000});
  const signedIn=await request('/staff/auth/two-factor/verify',{challenge:pending,code:await totp(key,step())},{config:c});expect(signedIn.status).toBe(200);
  const body=await signedIn.json() as {token:string;expiresIn:number;staff:{id:number}};expect(body.expiresIn).toBe(28800);expect(body.staff.id).toBe(user.id);
  expect((await request('/staff/auth/me',undefined,{config:c,token:body.token})).status).toBe(200);
  // A challenge is single use.
  expect((await request('/staff/auth/two-factor/verify',{challenge:pending,code:recoveryCodes[0]},{config:c})).status).toBe(422);
 });

 it('accepts each recovery code once',async()=>{
  const c=config(),user=await account(c,'operations'),{recoveryCodes}=await enrol(c,user);
  const first=await request('/staff/auth/two-factor/verify',{challenge:await challenge(c,user),code:recoveryCodes[3].toUpperCase().replace('-',' ')},{config:c});expect(first.status).toBe(200);
  expect((await request('/staff/auth/two-factor/verify',{challenge:await challenge(c,user),code:recoveryCodes[3]},{config:c})).status).toBe(422);
  const {token:bearer}=await first.json() as {token:string};expect(await (await request('/staff/auth/two-factor',undefined,{config:c,token:bearer})).json()).toEqual({enabled:true,recoveryCodesLeft:9});
 });

 it('limits each challenge to five tries, five minutes and the current account state',async()=>{
  const c=config(),user=await account(c,'manager'),{recoveryCodes}=await enrol(c,user);
  const pending=await challenge(c,user);for(let i=0;i<5;i++)expect((await request('/staff/auth/two-factor/verify',{challenge:pending,code:'000000'},{config:c})).status).toBe(422);
  const spent=await request('/staff/auth/two-factor/verify',{challenge:pending,code:recoveryCodes[0]},{config:c});expect(spent.status).toBe(422);expect((await spent.json() as {message:string}).message).toContain('expired');
  const old=await challenge(c,user);vi.useFakeTimers({toFake:['Date'],now:Date.now()+301000});
  expect((await request('/staff/auth/two-factor/verify',{challenge:old,code:recoveryCodes[0]},{config:c})).status).toBe(422);vi.useRealTimers();
  const changed=await challenge(c,user);await env.DB.prepare('UPDATE users SET staff_auth_version=staff_auth_version+1 WHERE id=?').bind(user.id).run();
  expect((await request('/staff/auth/two-factor/verify',{challenge:changed,code:recoveryCodes[0]},{config:c})).status).toBe(422);
  expect((await request('/staff/auth/two-factor/verify',{challenge:password(),code:recoveryCodes[0]},{config:c})).status).toBe(422);
  // None of the refused attempts used up the recovery code.
  expect((await env.DB.prepare('SELECT COUNT(*) n FROM staff_recovery_codes WHERE user_id=? AND used_at IS NULL').bind(user.id).first<{n:number}>())!.n).toBe(10);
 });

 it('turns off only with the password and a code',async()=>{
  const c=config(),user=await account(c,'manager'),{bearer,recoveryCodes}=await enrol(c,user);
  expect((await request('/staff/auth/two-factor/disable',{password:password(),code:recoveryCodes[0]},{config:c,token:bearer})).status).toBe(422);
  expect((await request('/staff/auth/two-factor/disable',{password:user.secret,code:'000000'},{config:c,token:bearer})).status).toBe(422);
  const off=await request('/staff/auth/two-factor/disable',{password:user.secret,code:recoveryCodes[1]},{config:c,token:bearer});expect(off.status).toBe(200);expect(await off.json()).toEqual({enabled:false,recoveryCodesLeft:0});
  expect((await env.DB.prepare('SELECT COUNT(*) n FROM staff_recovery_codes WHERE user_id=?').bind(user.id).first<{n:number}>())!.n).toBe(0);
  const plain=await request('/staff/auth/login',{email:user.email,password:user.secret},{config:c});expect((await plain.json() as {token:string}).token).toMatch(/^\d+\|/);
 });

 it('lets a manager reset a team member who lost their phone, but not an owner',async()=>{
  const c=config(),boss=await owner(c),person=await member(c,'receptionist'),{bearer}=await enrol(c,person);
  const list=await (await request('/demo/staff/team',undefined,{config:c,token:boss.token})).json() as {members:{id:number;two_step:boolean}[]};expect(list.members.find(m=>m.id===person.memberId)!.two_step).toBe(true);
  const reset=await request(`/demo/staff/team/${person.memberId}/two-factor/reset`,{},{config:c,token:boss.token});expect(reset.status).toBe(200);
  expect((await reset.json() as {member:{two_step:boolean}}).member.two_step).toBe(false);
  expect((await request('/staff/auth/me',undefined,{config:c,token:bearer})).status).toBe(401);
  expect((await request(`/demo/staff/team/${person.memberId}/two-factor/reset`,{},{config:c,token:boss.token})).status).toBe(409);
  const signIn=await request('/staff/auth/login',{email:person.email,password:person.secret},{config:c});expect((await signIn.json() as {token?:string}).token).toBeDefined();
  const receptionist=await token(person.id);const ownerMember=await env.DB.prepare('INSERT INTO staff_members (user_id,name,job_title,salary_eligible,sort_order) VALUES (?,?,?,0,1) RETURNING id').bind(boss.id,boss.name,'owner').first<{id:number}>();
  expect((await request(`/demo/staff/team/${ownerMember!.id}/two-factor/reset`,{},{config:c,token:receptionist})).status).toBe(403);
 });
});

describe('leaked-password check',()=>{
 it('sends only the first five characters of the SHA-1 and finds a match',async()=>{
  const c={...config(),NY_PASSWORD_BREACH_CHECK:'on'},secret='correct horse battery staple',urls:string[]=[];
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',new TextEncoder().encode(secret))),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
  vi.spyOn(breachLookup,'fetch').mockImplementation(async(url,init)=>{urls.push(url);expect(new Headers(init.headers).get('Add-Padding')).toBe('true');return new Response('0123456789ABCDEF0123456789ABCDEF012:0\r\n'+digest.slice(5)+':42\r\n');});
  expect(await passwordLeaked(c,secret)).toBe(true);expect(urls).toEqual(['https://api.pwnedpasswords.com/range/'+digest.slice(0,5)]);expect(urls[0]).not.toContain(digest.slice(5));
  vi.spyOn(breachLookup,'fetch').mockResolvedValue(new Response(digest.slice(5)+':0\r\n'));expect(await passwordLeaked(c,secret)).toBe(false);
  vi.spyOn(breachLookup,'fetch').mockRejectedValue(new Error('offline'));expect(await passwordLeaked(c,secret)).toBe(false);
  vi.spyOn(breachLookup,'fetch').mockResolvedValue(new Response('',{status:503}));expect(await passwordLeaked(c,secret)).toBe(false);
 });

 it('refuses a leaked password when a staff member sets up their account',async()=>{
  const c={...config(),NY_PASSWORD_BREACH_CHECK:'on'},boss=await owner(c),{body}=await invite(c,boss.token),leaked=password();
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',new TextEncoder().encode(leaked))),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
  vi.spyOn(breachLookup,'fetch').mockResolvedValue(new Response(digest.slice(5)+':3\r\n'));
  const refused=await request('/staff/auth/activate',{token:setupToken(body.setupUrl!),...credentials(leaked)},{config:c});expect(refused.status).toBe(422);
  expect((await refused.json() as {errors:{password:string[]}}).errors.password).toEqual([LEAKED_PASSWORD]);
  const fine=password();const accepted=await request('/staff/auth/activate',{token:setupToken(body.setupUrl!),...credentials(fine)},{config:c});expect(accepted.status).toBe(200);
 });
});
