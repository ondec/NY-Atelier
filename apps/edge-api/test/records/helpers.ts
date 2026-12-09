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
const base64=(value:string)=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
// Complete 1×1 images: photos must now be structurally whole, with nothing appended.
export const JPEG=base64('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQABAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A7iiiiv8AQA+XP//Z');
export const PNG=base64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==');
export function mp4(size=5120){const bytes=new Uint8Array(size);bytes.set([0,0,0,0x18,0x66,0x74,0x79,0x70,0x69,0x73,0x6f,0x6d]);for(let i=12;i<size;i++)bytes[i]=i%251;return bytes;}
export const file=(bytes:Uint8Array,name:string,type='application/octet-stream')=>new File([bytes],name,{type});
export const fitting=(changes:Record<string,unknown>={})=>({request_id:crypto.randomUUID(),measured_on:'2026-01-01',values:{chest:40},...changes});
export function upload(payload:Record<string,unknown>,files:File[]){const form=new FormData();form.append('payload',JSON.stringify(payload));for(const f of files)form.append('attachments[]',f);return form;}
