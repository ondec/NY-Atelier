import type { Env } from '../env';
import { ApiError } from './errors';

export function publicUrl(env: Env, setting: 'NY_STAFF_PORTAL_URL' | 'NY_CUSTOMER_WEBSITE_URL'): string {
  const configured=env[setting];
  if(env.APP_ENV==='local' || env.APP_ENV==='test'){
    return (configured || (setting==='NY_STAFF_PORTAL_URL'?'http://127.0.0.1:3000':'http://localhost:5173')).replace(/\/+$/,'');
  }
  return requirePublicHttpsUrl(configured);
}

export function requirePublicHttpsUrl(configured:string|undefined):string {
  const unavailable=()=>new ApiError(503,'Service Unavailable');
  if(!configured)throw unavailable();
  let url:URL;try{url=new URL(configured);}catch{throw unavailable();}
  const host=url.hostname.toLowerCase().replace(/\.$/,'');
  if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash || host==='localhost' || host.endsWith('.localhost') || host==='[::1]' || host==='[::]' || host.startsWith('[::ffff:') || /^127\./.test(host) || host==='0.0.0.0')throw unavailable();
  return url.href.replace(/\/+$/,'');
}
