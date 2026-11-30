import bcrypt from 'bcryptjs';
import type { Env } from '../../env';
import { ApiError } from '../../http/errors';

export function equal(left:string,right:string){if(left.length!==right.length)return false;let diff=0;for(let i=0;i<left.length;i++)diff|=left.charCodeAt(i)^right.charCodeAt(i);return diff===0;}
export const bytes=(value:string)=>new TextEncoder().encode(value);
export function base64url(value:Uint8Array){return btoa(Array.from(value,b=>String.fromCharCode(b)).join('')).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');}
export function unbase64(value:string){return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
export function randomHex(size=32){return Array.from(crypto.getRandomValues(new Uint8Array(size)),b=>b.toString(16).padStart(2,'0')).join('');}
export function randomCode(){let value:number;do{value=crypto.getRandomValues(new Uint32Array(1))[0];}while(value>=4294000000);return String(value%1000000).padStart(6,'0');}
export async function passwordHash(env:Env,password:string){return (await bcrypt.hash(password,env.APP_ENV==='test'?4:12)).replace(/^\$2[ab]\$/,'$2y$');}
export function needsRehash(env:Env,hash:string){return !hash.startsWith(env.APP_ENV==='test'?'$2y$04$':'$2y$12$');}
// A real-cost hash of a random secret, so unknown accounts cost the same bcrypt check as real ones.
const dummies=new Map<number,Promise<string>>();
export function dummyHash(env:Env){const cost=env.APP_ENV==='test'?4:12;let value=dummies.get(cost);if(!value){value=passwordHash(env,randomHex());dummies.set(cost,value);}return value;}
// Every password check goes through this one object, so tests can count bcrypt work.
export const bcryptChecks={compare:(password:string,hash:string)=>bcrypt.compare(password,hash)};
export async function passwordMatches(password:string,hash:string){try{return await bcryptChecks.compare(password,hash);}catch{return false;}}
export function signingKey(env:Env){if(!env.APP_KEY)throw new ApiError(503,'Service Unavailable');return env.APP_KEY;}
export async function hmac(env:Env,value:string,key=signingKey(env)){
 const material=await crypto.subtle.importKey('raw',bytes(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',material,bytes(value))),b=>b.toString(16).padStart(2,'0')).join('');
}
async function deliveryKey(env:Env){const key=await crypto.subtle.digest('SHA-256',bytes('ny-customer-delivery|'+signingKey(env)));return crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt']);}
export type DeliverySecrets={code:string;token:string|null};
export async function sealDelivery(env:Env,id:string,value:DeliverySecrets){const iv=crypto.getRandomValues(new Uint8Array(12));const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes(id)},await deliveryKey(env),bytes(JSON.stringify(value)));return base64url(iv)+'.'+base64url(new Uint8Array(encrypted));}
export async function openDelivery(env:Env,id:string,value:string):Promise<DeliverySecrets>{const [iv,cipher]=value.split('.');const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unbase64(iv),additionalData:bytes(id)},await deliveryKey(env),unbase64(cipher));return JSON.parse(new TextDecoder().decode(plain)) as DeliverySecrets;}
