import { z } from 'zod';
import { isClientIP } from '../../../../../packages/shared/api-client';

export const UUID_PATTERN='[\\da-fA-F]{8}-[\\da-fA-F]{4}-[\\da-fA-F]{4}-[\\da-fA-F]{4}-[\\da-fA-F]{12}';
const label=(field:string)=>field.replace(/([A-Z])/g,' $1').toLowerCase();
const missing=(value:unknown)=>value===undefined || value===null || value==='' || (Array.isArray(value)&&value.length===0) || (value!==null && typeof value==='object' && Object.keys(value).length===0);
function issue(ctx:z.RefinementCtx,message:string) {ctx.addIssue({code:'custom',message});}
export function email(value:string):boolean {
  if(/[\r\n]/.test(value))return false;
  // Match the installed Egulias RFCValidation, including its obsolete comment syntax.
  // Domain whitespace is invalid; a domain comment must precede a remaining dot.
  let clean='',depth=0,quoted=false,inDomain=false,localComment=false;
  for(let i=0;i<value.length;i++) {
    const char=value[i];
    if(char==='\\' && i+1<value.length){if(!depth)clean+=char+value[i+1];i++;continue;}
    if(!depth && char==='"'){quoted=!quoted;clean+=char;continue;}
    if(!quoted && char==='('){depth++;if(!inDomain)localComment=true;continue;}
    if(!quoted && char===')'){
      if(depth===0)return false;depth--;
      if(depth===0 && inDomain && !value.slice(i+1).includes('.'))return false;
      continue;
    }
    if(!depth && !quoted && char==='@')inDomain=true;
    if(!depth && !quoted && /\s/.test(char)){
      if(inDomain)return false;
      if(localComment)continue;
    }
    if(!depth)clean+=char;
  }
  if(depth||quoted)return false;
  const at=clean.lastIndexOf('@');if(at<1)return false;
  const local=clean.slice(0,at),domain=clean.slice(at+1);
  const atom=String.raw`(?:[\p{L}\p{N}\p{M}!#$%&'*+/=?^_\x60{|}~-]|\\[^\r\n])+`;
  const quotedString=String.raw`"(?:[^"\\\r\n]|\\[^\r\n])*"`;
  const unit=`(?:${atom}|${quotedString})`;
  if(!new RegExp(`^\\s*${unit}\\s*(?:\\.\\s*${unit}\\s*)*$`,'u').test(local))return false;
  if(domain.startsWith('[')&&domain.endsWith(']'))return isClientIP(domain.slice(1,-1).replace(/^IPv6:/i,''));
  return domain.length>0 && new TextEncoder().encode(domain).length<=253 && domain.split('.').every(part=>{
    if(!/^[\p{L}\p{N}\p{M}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?$/u.test(part))return false;
    if(/^[\x00-\x7f]+$/.test(part))return part.length<=63;
    // PHP checks non-ASCII labels after IDNA conversion; URL uses the same ASCII form.
    try {return new URL('https://'+part).hostname.length<=63;}catch{return false;}
  });
}
export function field(name:string, rules:{max?:number;oneOf?:string[];uuid?:boolean;email?:boolean;format?:'Y-m-d'|'H:i';string?:boolean}) {
  return z.unknown().superRefine((value,ctx)=>{
    const title=label(name);if(missing(value)){issue(ctx,`The ${title} field is required.`);return;}
    if(rules.string && typeof value!=='string')issue(ctx,`The ${title} field must be a string.`);
    if(rules.uuid && (typeof value!=='string'||value.length!==36||!new RegExp(`^${UUID_PATTERN}$`).test(value)))issue(ctx,`The ${title} field must be a valid UUID.`);
    if(rules.email && (typeof value!=='string'||!email(value)))issue(ctx,`The ${title} field must be a valid email address.`);
    if(rules.oneOf && (typeof value!=='string'||!rules.oneOf.includes(value)))issue(ctx,`The selected ${title} is invalid.`);
    if(rules.format) {
      const valid=typeof value==='string' && (rules.format==='H:i'?/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value):/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value+'T00:00:00Z')) && new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value);
      if(!valid)issue(ctx,`The ${title} field must match the format ${rules.format}.`);
    }
    if(rules.max!==undefined && typeof value==='string' && Array.from(value).length>rules.max)issue(ctx,`The ${title} field must not be greater than ${rules.max} characters.`);
    if(rules.max!==undefined && value!==null && typeof value==='object' && Object.keys(value).length>rules.max)issue(ctx,rules.string?`The ${title} field must not be greater than ${rules.max} characters.`:`The ${title} field must not have more than ${rules.max} items.`);
  }).transform(value=>String(value));
}
export const bookingSchema=z.object({
  id:field('id',{uuid:true}),name:field('name',{string:true,max:160}),email:field('email',{email:true,max:255}),phone:field('phone',{string:true,max:40}),
  method:field('method',{oneOf:['in-person','virtual']}),purpose:field('purpose',{string:true,max:150}),preferredDate:field('preferredDate',{format:'Y-m-d'}),preferredTime:field('preferredTime',{format:'H:i'}),
  notes:z.unknown().superRefine((value,ctx)=>{
    if(value==null)return;if(typeof value!=='string')issue(ctx,'The notes field must be a string.');
    if(typeof value==='string'&&Array.from(value).length>1000)issue(ctx,'The notes field must not be greater than 1000 characters.');
    if(typeof value==='object' && Object.keys(value).length>1000)issue(ctx,'The notes field must not be greater than 1000 characters.');
  }).transform(value=>value==null?null:String(value)).default(null),
});
function integer(value:unknown):boolean {return value===true || (typeof value==='number' && Number.isInteger(value)) || (typeof value==='string' && /^[+-]?(?:0|[1-9]\d*)$/.test(value));}
function size(value:unknown):number {
  if(value!==null && typeof value==='object')return Object.keys(value).length;
  if(typeof value==='number')return value;
  if(typeof value==='string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value))return Number(value);
  return Array.from(value==null || value===false?'':value===true?'1':String(value)).length;
}
export const replySchema=z.object({action:z.unknown().optional(),version:z.unknown().optional(),option:z.unknown().optional()}).superRefine((data,ctx)=>{
  const add=(path:string,message:string)=>ctx.addIssue({code:'custom',path:[path],message});
  if(missing(data.action))add('action','The action field is required.');else if(typeof data.action!=='string'||!['accept','decline'].includes(data.action))add('action','The selected action is invalid.');
  const bounds=(name:string,value:unknown,min:number,max?:number)=>{
    if(!integer(value))add(name,`The ${name} field must be an integer.`);
    if(size(value)<min)add(name,`The ${name} field must be at least ${min}.`);
    if(max!==undefined && size(value)>max)add(name,`The ${name} field must not be greater than ${max}.`);
  };
  if(missing(data.version))add('version','The version field is required.');else bounds('version',data.version,1);
  if(data.action==='accept' && missing(data.option)){add('option','The option field is required when action is accept.');return;}
  if(data.option!==undefined)bounds('option',data.option,0,2);
}).transform(data=>({action:data.action as 'accept'|'decline',version:Number(data.version),option:data.option===undefined?undefined:Number(data.option)}));
