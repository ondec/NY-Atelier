import { z } from 'zod';
import { field } from '../public/validation';
const label=(name:string)=>name.replace(/([A-Z])/g,' $1').toLowerCase();
const missing=(v:unknown)=>v==null||v===''||(typeof v==='object'&&Object.keys(v).length===0);
const length=(v:unknown)=>v&&typeof v==='object'?Object.keys(v).length:Array.from(v===false?'':String(v)).length;
export const optionalString=(name:string,max:number)=>z.unknown().optional().superRefine((v,ctx)=>{if(v==null)return;const title=label(name);if(typeof v!=='string')ctx.addIssue({code:'custom',message:`The ${title} field must be a string.`});if((typeof v==='string'||typeof v==='object')&&length(v)>max)ctx.addIssue({code:'custom',message:`The ${title} field must not be greater than ${max} characters.`});}).transform(v=>v==null?null:String(v));
function strong(required:boolean){return z.unknown().optional().superRefine((v,ctx)=>{
 const add=(message:string)=>ctx.addIssue({code:'custom',message});
 if(required&&missing(v)){add('The password field is required.');return;}if(v==null)return;
 if(typeof v!=='string')add('The password field must be a string.');
 if((typeof v==='string'||typeof v==='object')&&length(v)>128)add('The password field must not be greater than 128 characters.');
 if(length(v)<8)add('The password field must be at least 8 characters.');
 if(typeof v==='string'){if(!/\p{L}/u.test(v))add('The password field must contain at least one letter.');if(!/\p{N}/u.test(v))add('The password field must contain at least one number.');}
 }).transform(v=>v==null?null:String(v));}
export const startSchema=z.object({channel:field('channel',{oneOf:['email','phone']}),destination:field('destination',{string:true,max:254}),password:strong(false)});
export const loginSchema=z.object({email:field('email',{string:true,max:254}),password:field('password',{string:true,max:128})});
export const passwordSchema=z.object({currentPassword:optionalString('currentPassword',128),password:strong(true)});
export const nameSchema=z.object({name:field('name',{string:true,max:150}).superRefine((v,ctx)=>{if(Array.from(v).length<2)ctx.addIssue({code:'custom',message:'The name field must be at least 2 characters.'});})});
export const verifySchema=z.object({challengeId:field('challengeId',{uuid:true}),code:z.unknown().optional(),token:z.unknown().optional(),name:z.unknown().optional(),passwordBinding:z.unknown().optional()}).superRefine((data,ctx)=>{
 for(const [key,other,pattern] of [['code','token',/^\d{6}$/],['token','code',/^[a-f0-9]{64}$/]] as const){const value=data[key],add=(message:string)=>ctx.addIssue({code:'custom',path:[key],message});if(missing(value)&&missing(data[other])){add(`The ${key} field is required when ${other} is not present.`);continue;}if(value==null)continue;if(typeof value!=='string')add(`The ${key} field must be a string.`);if((typeof value!=='string'&&typeof value!=='number')||!pattern.test(String(value)))add(`The ${key} field format is invalid.`);}
 const name=optionalString('name',150).safeParse(data.name);if(!name.success)for(const issue of name.error.issues)ctx.addIssue({code:'custom',path:['name',...issue.path],message:issue.message});
}).transform(data=>({challengeId:data.challengeId,code:data.code==null?null:String(data.code),token:data.token==null?null:String(data.token),name:data.name==null?null:String(data.name),passwordBinding:typeof data.passwordBinding==='string'&&/^[a-f0-9]{64}$/.test(data.passwordBinding)?data.passwordBinding:null}));
export const ceremonySchema=z.object({ceremonyId:field('ceremonyId',{uuid:true}),credential:z.unknown().optional().superRefine((v,ctx)=>{
 const add=(key:string,message:string)=>ctx.addIssue({code:'custom',path:key?[key]:[],message});
 if(missing(v))add('','The credential field is required.');else if(typeof v!=='object')add('','The credential field must be an array.');
 const c=v&&typeof v==='object'?v as Record<string,unknown>:{};
 for(const key of ['id','rawId','type']){const title=label('credential.'+key);if(missing(c[key]))add(key,`The ${title} field is required.`);else if(typeof c[key]!=='string')add(key,`The ${title} field must be a string.`);}
 if(!missing(c.type)&&c.type!=='public-key')add('type','The selected credential.type is invalid.');
 if(missing(c.response))add('response','The credential.response field is required.');else if(typeof c.response!=='object')add('response','The credential.response field must be an array.');
}).transform(v=>v as Record<string,unknown>),name:optionalString('name',80)});
