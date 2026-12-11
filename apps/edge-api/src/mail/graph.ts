import type { Env } from '../env';
import { sha256 } from '../http/auth';
const tokens=new Map<string,{value:string;expires:number}>();
import type { MailMessage } from './types';
export class MailDeliveryError extends Error {
  constructor(public retryAfterSeconds=60){super('Mail delivery could not be completed.');}
}
function base64(value:string):string {return btoa(Array.from(new TextEncoder().encode(value),b=>String.fromCharCode(b)).join(''));}
function wrapped(value:string):string {return base64(value).match(/.{1,76}/g)?.join('\r\n')??'';}
export async function sendGraphMail(env:Env,mail:MailMessage):Promise<void> {
  const tenant=env.MICROSOFT_GRAPH_TENANT_ID,client=env.MICROSOFT_GRAPH_CLIENT_ID,secret=env.MICROSOFT_GRAPH_CLIENT_SECRET,sender=env.MICROSOFT_GRAPH_SENDER;
  if(!tenant||!client||!secret||!sender)throw new MailDeliveryError();
  if(/[\r\n]/.test(mail.to+sender+(mail.replyTo??'')) || !mail.to.includes('@') || !sender.includes('@'))throw new MailDeliveryError();
  const cacheKey=await sha256(tenant+'|'+client+'|'+secret);
  let token=tokens.get(cacheKey)?.expires && tokens.get(cacheKey)!.expires>Date.now()?tokens.get(cacheKey)!.value:null;
  if(!token) {
    const authorization=await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`,{method:'POST',body:new URLSearchParams({grant_type:'client_credentials',client_id:client,client_secret:secret,scope:'https://graph.microsoft.com/.default'}),signal:AbortSignal.timeout(15_000)});
    if(!authorization.ok)throw new MailDeliveryError(retryAfter(authorization));
    const body:unknown=await authorization.json();const value=body && typeof body==='object' && 'access_token' in body?body.access_token:null;
    if(typeof value!=='string'||value==='')throw new MailDeliveryError();
    token=value;
    const seconds=body && typeof body==='object' && 'expires_in' in body?Number(body.expires_in):3600;
    const lifetime=Number.isFinite(seconds)?Math.max(0,Math.min(3000,seconds-30)):3000;
    if(tokens.size>=32)tokens.delete(tokens.keys().next().value!);
    tokens.set(cacheKey,{value,expires:Date.now()+lifetime*1000});
  }
  const boundary='ny-'+crypto.randomUUID();
  const mime=[`From: ${sender}`,`To: ${mail.to}`,...(mail.replyTo&&mail.replyTo.includes('@')?[`Reply-To: ${mail.replyTo}`]:[]),`Subject: =?UTF-8?B?${base64(mail.subject)}?=`,'MIME-Version: 1.0',`Content-Type: multipart/alternative; boundary="${boundary}"`,'',
    `--${boundary}`,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',wrapped(mail.text),
    `--${boundary}`,'Content-Type: text/html; charset=UTF-8','Content-Transfer-Encoding: base64','',wrapped(mail.html),`--${boundary}--`,''].join('\r\n');
  const result=await fetch('https://graph.microsoft.com/v1.0/users/'+encodeURIComponent(sender)+'/sendMail',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'text/plain'},body:base64(mime),signal:AbortSignal.timeout(15_000)});
  if(result.status===401)tokens.delete(cacheKey);
  if(!result.ok)throw new MailDeliveryError(retryAfter(result));
}
function retryAfter(response:Response):number {const value=Number(response.headers.get('Retry-After'));return Number.isFinite(value)&&value>0?Math.min(Math.ceil(value),43_200):60;}
