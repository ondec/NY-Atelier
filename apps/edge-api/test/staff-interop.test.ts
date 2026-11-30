import { env } from 'cloudflare:test';
import { expect,it } from 'vitest';
import { password } from './staff/helpers';
import { request } from './staff/helpers';
it('staff login accepts a real Laravel bcrypt hash and issues a Sanctum staff session',async()=>{
 const f=env.LARAVEL_CUSTOMER_FIXTURE,email=crypto.randomUUID()+'@example.test';
 await env.DB.prepare("INSERT INTO users (name,email,password,staff_role,staff_active) VALUES (?,?,?,'records',1)").bind('Interop staff',email,f.nativeHash).run();
 const response=await request('/staff/auth/login',{email,password:f.password},{config:env});expect(response.status).toBe(200);const body=await response.json() as {token:string;staff:{role:string}};expect(body.staff.role).toBe('records');expect((await request('/staff/auth/me',undefined,{config:env,token:body.token})).status).toBe(200);expect((await request('/staff/auth/login',{email,password:password()},{config:env})).status).toBe(401);
});
