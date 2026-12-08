import { canAssign,homeHref,permissionsFor,ROLE_LABELS,type StaffRole } from '../../../../../packages/shared/permissions';
import { parseUtcTimestamp } from '../../db/dates';
import type { Env } from '../../env';
export type StaffUser={id:number;name:string;email:string;password:string;staff_role:StaffRole|null;staff_active:number;staff_deactivated_at:string|null;email_verified_at:string|null;staff_location:string|null;staff_auth_version:number};
export const knownRole=(role:string|null):role is StaffRole=>role!==null&&Object.hasOwn(ROLE_LABELS,role);
export const profile=(u:StaffUser)=>({id:u.id,name:u.name,email:u.email,role:u.staff_role,permissions:permissionsFor(u.staff_role),location:u.staff_location,officeHref:homeHref(u.staff_role)});
export const apiDate=(value:string)=>new Date(parseUtcTimestamp(value)).toISOString().replace(/\.\d{3}Z$/,'+00:00');
type Member={id:number;name:string;job_title:string;salary_eligible:number;user_id:number|null;email:string|null;staff_role:StaffRole|null;staff_location:string|null;staff_active:number|null;staff_deactivated_at:string|null;expires_at:string|null;two_step_at:string|null};
export async function members(env:Env,actor:StaffUser){
 const rows=await env.DB.prepare(`SELECT m.*,u.email,u.staff_role,u.staff_location,u.staff_active,u.staff_deactivated_at,t.expires_at,f.confirmed_at AS two_step_at FROM staff_members m LEFT JOIN users u ON u.id=m.user_id LEFT JOIN staff_activation_tokens t ON t.user_id=u.id LEFT JOIN staff_two_factor f ON f.user_id=u.id ORDER BY m.sort_order,m.id`).all<Member>();
 return rows.results.map(m=>{const account=m.user_id!==null,isSelf=m.user_id===actor.id;return {id:m.id,name:m.name,job_title:m.job_title,salary_eligible:Boolean(m.salary_eligible),has_account:account,user_id:m.user_id,email:m.email,role:m.staff_role,role_label:knownRole(m.staff_role)?ROLE_LABELS[m.staff_role]:null,location:m.staff_location,status:!account?'none':m.staff_deactivated_at?'deactivated':m.staff_active?'active':m.expires_at&&parseUtcTimestamp(m.expires_at)>Date.now()?'invited':'expired',invitation_expires_at:m.expires_at&&!m.staff_active?apiDate(m.expires_at):null,is_self:isSelf,two_step:m.two_step_at!=null,manageable:account&&!isSelf&&canAssign(actor.staff_role,m.staff_role),can_reinvite:account&&!m.staff_active&&m.staff_deactivated_at===null&&canAssign(actor.staff_role,m.staff_role)};});
}
