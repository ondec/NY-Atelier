import { env } from 'cloudflare:test';
import type { StaffRole } from '../../../packages/shared/permissions';
import { sha256 } from '../src/http/auth';

type TestIdentity = { id: number; tokenId: number; headers: { Authorization: string } };
async function issueToken(id: number, kind: 'User' | 'Customer', abilities: string[]): Promise<TestIdentity> {
  const secret = crypto.randomUUID() + crypto.randomUUID();
  const result=await env.DB.prepare('INSERT INTO personal_access_tokens (tokenable_type,tokenable_id,name,token,abilities,created_at) VALUES (?,?,?,?,?,?)')
    .bind(`App\\Models\\${kind}`,id,'test',await sha256(secret),JSON.stringify(abilities),new Date().toISOString()).run();
  return { id,tokenId:result.meta.last_row_id,headers:{ Authorization:`Bearer ${result.meta.last_row_id}|${secret}` } };
}
export async function signInStaff(role: StaffRole = 'owner'): Promise<TestIdentity> {
  const result=await env.DB.prepare('INSERT INTO users (name,email,password,staff_role,staff_active) VALUES (?,?,?,?,1)')
    .bind('Test staff',`${crypto.randomUUID()}@example.test`,'unused',role).run();
  return issueToken(result.meta.last_row_id,'User',['staff']);
}
export async function signInCustomer(): Promise<TestIdentity> {
  const result=await env.DB.prepare('INSERT INTO customers (name,email) VALUES (?,?)').bind('Test customer',`${crypto.randomUUID()}@example.test`).run();
  return issueToken(result.meta.last_row_id,'Customer',['customer']);
}
