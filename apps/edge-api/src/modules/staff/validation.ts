import { z } from 'zod';
import { INVITABLE_ROLES } from '../../../../../packages/shared/permissions';
import { field } from '../public/validation';
const email=field('email',{email:true,max:255});
const missing=(v:unknown)=>v==null||v===''||(typeof v==='object'&&Object.keys(v).length===0);
const size=(v:unknown)=>v!==null&&typeof v==='object'?Object.keys(v).length:Array.from(v===false?'':v===true?'1':String(v)).length;
const token=z.unknown().optional().superRefine((v,ctx)=>{const add=(message:string)=>ctx.addIssue({code:'custom',message});if(missing(v)){add('The token field is required.');return;}if(typeof v!=='string')add('The token field must be a string.');if((typeof v!=='string'&&typeof v!=='number')||!/^[a-f0-9]{64}$/.test(String(v)))add('The token field format is invalid.');}).transform(String);
const password=field('password',{string:true,max:255});
function confirmed(v:{password?:unknown;password_confirmation?:unknown},ctx:z.RefinementCtx){
 const p=v.password,add=(message:string)=>ctx.addIssue({code:'custom',path:['password'],message});
 if(missing(p)){add('The password field is required.');return;}
 if(JSON.stringify(p)!==JSON.stringify(v.password_confirmation))add('The password field confirmation does not match.');
 if(typeof p!=='string')add('The password field must be a string.');
 if(size(p)>255)add('The password field must not be greater than 255 characters.');
 if(size(p)<12)add('The password field must be at least 12 characters.');
 if(typeof p==='string'){
  if(!/\p{L}/u.test(p))add('The password field must contain at least one letter.');
  if(!/\p{N}/u.test(p))add('The password field must contain at least one number.');
 }
}
export const loginSchema=z.object({email,password});
export const tokenSchema=z.object({token});
const passwordInputs={password:z.unknown().optional(),password_confirmation:z.unknown().optional()};
export const activateSchema=z.object({token,...passwordInputs}).superRefine(confirmed).transform(v=>({...v,password:String(v.password)}));
export const resetSchema=z.object({email,token,...passwordInputs}).superRefine(confirmed).transform(v=>({...v,password:String(v.password)}));
export const forgotSchema=z.object({email,next:z.unknown().optional().superRefine((v,ctx)=>{if(v===undefined)return;if(typeof v!=='string')ctx.addIssue({code:'custom',message:'The next field must be a string.'});if(!['office','studio'].includes(v as string))ctx.addIssue({code:'custom',message:'The selected next is invalid.'});}).transform(v=>v===undefined?'office':String(v))});
const location=z.unknown().optional().superRefine((v,ctx)=>{if(v!=null&&!['atelier','rtw_store'].includes(v as string))ctx.addIssue({code:'custom',message:'The selected location is invalid.'});}).transform(v=>v==null?null:String(v));
const role=field('role',{oneOf:[...INVITABLE_ROLES]});
export const roleSchema=z.object({role,location});
const name=z.unknown().optional().superRefine((v,ctx)=>{const add=(message:string)=>ctx.addIssue({code:'custom',message});if(missing(v)){add('The name field is required.');return;}if(typeof v!=='string')add('The name field must be a string.');if(size(v)<2)add('The name field must be at least 2 characters.');if(size(v)>120)add('The name field must not be greater than 120 characters.');}).transform(String);
export const inviteSchema=z.object({name,email,role,location});
const code=field('code',{string:true,max:32});
export const twoStepVerifySchema=z.object({challenge:field('challenge',{string:true,max:128}),code});
export const twoStepSetupSchema=z.object({password});
export const twoStepConfirmSchema=z.object({code});
export const twoStepDisableSchema=z.object({password,code});
