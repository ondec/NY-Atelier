import { env } from 'cloudflare:test';
import { expect,it } from 'vitest';
import { passwordMatches } from '../src/modules/customers/crypto';
import app from '../src/index';
import { isoUtc } from '../src/db/dates';
import { jsonRequest } from './public/helpers';

it('accepts Laravel bcrypt and Laravel accepts the Worker hash format',async()=>{
 const f=env.LARAVEL_CUSTOMER_FIXTURE;
 expect(f.passwordAccepted).toBe(true);
 expect(await passwordMatches(f.password,f.nativeHash)).toBe(true);
 expect(await passwordMatches(f.password,f.workerHash)).toBe(true);
});
it('signs in with a real assertion for a PHP-serialized Laravel CredentialRecord',async()=>{
 const f=env.LARAVEL_CUSTOMER_FIXTURE;
 await env.DB.prepare("INSERT INTO customers (id,name,email) VALUES (99,'Interop Customer','interop@example.test')").run();
 await env.DB.prepare('INSERT INTO passkeys (user_id,name,credential_id,credential) VALUES (?,?,?,?)').bind(99,'Existing Laravel passkey',f.credential.publicKeyCredentialId,JSON.stringify(f.credential)).run();
 await env.DB.prepare('INSERT INTO customer_passkey_ceremonies (id,purpose,options,expires_at) VALUES (?,?,?,?)').bind(f.ceremonyId,'login',JSON.stringify({challenge:f.challenge}),isoUtc(Date.now()+5*60000)).run();
 const response=await app.request('/api/customer/auth/passkey/login',jsonRequest({ceremonyId:f.ceremonyId,credential:f.assertion}),env);
 expect(response.status).toBe(200);
 const stored=await env.DB.prepare('SELECT credential FROM passkeys').first<{credential:string}>();
 expect(JSON.parse(stored!.credential).counter).toBe(1);
});

it.each(['code','token'] as const)('accepts a Laravel-issued %s proof after canonical migration',async method=>{
 const f=env.LARAVEL_CUSTOMER_FIXTURE;
 await env.DB.prepare('INSERT INTO customer_sign_in_challenges (id,channel,destination,code_hash,link_hash,expires_at) VALUES (?,?,?,?,?,?)').bind(f.challengeId,'email','legacy@example.test',f.codeHash,f.linkHash,isoUtc(Date.now()+15*60000)).run();
 const response=await app.request('/api/customer/auth/verify',jsonRequest({challengeId:f.challengeId,[method]:method==='code'?f.code:f.linkToken}),{...env,APP_KEY:f.appKey});
 expect(response.status).toBe(200);
});
