import { env } from 'cloudflare:test';
import type { Env } from '../../src/env';
import app from '../../src/index';
import { account,config,token } from '../staff/helpers';

export { config };
// Route limits key on the staff user's ID; random IDs keep tests from sharing a minute's allowance.
const freshId=()=>100000+Math.floor(Math.random()*1e9);
export async function staffToken(c:Env,role:string|null='records',active=true,abilities=['staff']){const u=await account(c,role,active,{id:freshId()});return {...u,token:await token(u.id,abilities)};}
export async function customer(fields:Record<string,unknown>={}){
 const values={name:'Customer '+crypto.randomUUID().slice(0,8),email:crypto.randomUUID()+'@example.test',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),...fields};
 const row=await env.DB.prepare(`INSERT INTO customers (${Object.keys(values).join(',')}) VALUES (${Object.keys(values).map(()=>'?').join(',')}) RETURNING id,name,email,phone,account_reference`).bind(...Object.values(values)).first<{id:number;name:string;email:string|null;phone:string|null;account_reference:string|null}>();return row!;
}
type Options={config?:Env;token?:string;method?:string;headers?:Record<string,string>};
export async function call(path:string,options:Options&{json?:unknown;form?:FormData|URLSearchParams;query?:Record<string,string>}={}){
 const url='/api/demo/staff/customers'+path+(options.query?'?'+new URLSearchParams(options.query):'');
 const headers:Record<string,string>={Accept:'application/json',...(options.token?{Authorization:'Bearer '+options.token}:{}),...options.headers};
 let body:BodyInit|undefined;
 if(options.json!==undefined){headers['Content-Type']='application/json';body=JSON.stringify(options.json);}else if(options.form)body=options.form;
 return app.request(url,{method:options.method??(body===undefined?'GET':'POST'),headers,body},options.config??config());
}
/** Tiny real files: the API checks each file's bytes, not its name or browser type. */
export const JPEG=new Uint8Array([0xff,0xd8,0xff,0xe0,0,0x10,0x4a,0x46,0x49,0x46,0,1,1,0,0,1,0,1,0,0,0xff,0xd9]);
export const PNG=new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0x0d,0x49,0x48,0x44,0x52]);
export function mp4(size=5120){const bytes=new Uint8Array(size);bytes.set([0,0,0,0x18,0x66,0x74,0x79,0x70,0x69,0x73,0x6f,0x6d]);for(let i=12;i<size;i++)bytes[i]=i%251;return bytes;}
export const file=(bytes:Uint8Array,name:string,type='application/octet-stream')=>new File([bytes],name,{type});
export const fitting=(changes:Record<string,unknown>={})=>({request_id:crypto.randomUUID(),measured_on:'2026-01-01',values:{chest:40},...changes});
export function upload(payload:Record<string,unknown>,files:File[]){const form=new FormData();form.append('payload',JSON.stringify(payload));for(const f of files)form.append('attachments[]',f);return form;}
