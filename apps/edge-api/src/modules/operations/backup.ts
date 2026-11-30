import type { Env } from '../../env';
import { isoUtc } from '../../db/dates';
import { envFlag } from '../../http/laravel-input';
import { sha256 } from '../../http/auth';
import { claim,finish,OperationError } from './common';
const PREFIX='backups/d1/';
export async function pruneBackups(env:Env){let cursor:string|undefined;const cutoff=isoUtc(Date.now()-90*86400000).slice(0,10);do{const page=await env.MEDIA.list({prefix:PREFIX,cursor,limit:1000}),expired=page.objects.map(o=>o.key).filter(k=>/^backups\/d1\/\d{4}-\d{2}-\d{2}\.sql\.gz$/.test(k)&&k.slice(PREFIX.length,PREFIX.length+10)<cutoff);if(expired.length)await env.MEDIA.delete(expired);cursor=page.truncated?page.cursor:undefined;}while(cursor);await env.DB.prepare("DELETE FROM operation_runs WHERE key LIKE 'backup:%' AND state='complete' AND completed_at<?").bind(isoUtc(Date.now()-90*86400000)).run();}
async function gzipToR2(env:Env,key:string,body:ReadableStream<Uint8Array>,deadline:number){
 const upload=await env.MEDIA.createMultipartUpload(key,{httpMetadata:{contentType:'application/sql',contentEncoding:'gzip'}}),reader=body.pipeThrough(new CompressionStream('gzip')).getReader(),parts:R2UploadedPart[]=[];
 // R2 requires equal-sized multipart parts except the last. Stream boundaries are arbitrary.
 const partSize=5*1024*1024;let buffer=new Uint8Array(partSize),used=0;
 const flush=async()=>{if(Date.now()>deadline||parts.length>=10000)throw new OperationError('D1 backup failed.',503);parts.push(await upload.uploadPart(parts.length+1,buffer.subarray(0,used)));buffer=new Uint8Array(partSize);used=0;};
 try{while(true){if(Date.now()>deadline)throw new OperationError('D1 backup failed.',503);const {done,value}=await reader.read();if(done)break;for(let offset=0;offset<value.length;){const take=Math.min(partSize-used,value.length-offset);buffer.set(value.subarray(offset,offset+take),used);used+=take;offset+=take;if(used===partSize)await flush();}}if(used)await flush();await upload.complete(parts);}catch(e){await reader.cancel().catch(()=>{});await upload.abort().catch(()=>{});throw e;}
}
/** Official D1 export API, not a paged SQL read that could mix different database states. */
export async function backupD1(env:Env,options:{pause?:()=>Promise<void>}={}):Promise<{status:string;key?:string}>{
 if(!envFlag(env.D1_BACKUPS_ENABLED))return {status:'disabled'};
 const date=isoUtc().slice(0,10),run='backup:'+date,key=PREFIX+date+'.sql.gz',nonce=await claim(env,run);if(!nonce){const state=await env.DB.prepare('SELECT state FROM operation_runs WHERE key=?').bind(run).first<{state:string}>();if(state?.state==='complete'&&await env.MEDIA.head(key)){await pruneBackups(env);return {status:'complete',key};}return {status:'busy'};}
 try{
  const account=env.D1_BACKUP_ACCOUNT_ID,database=env.D1_BACKUP_DATABASE_ID,token=env.D1_BACKUP_API_TOKEN;if(!account||!/^[a-f0-9]{32}$/i.test(account)||!database||!/^[a-f0-9-]{36}$/i.test(database)||!token)throw new OperationError('D1 backup configuration is incomplete.',503);
  if(!await env.MEDIA.head(key)){
   const deadline=Date.now()+10*60000,url=`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/export`;let bookmark:string|undefined,signed:string|undefined;
   for(let i=0;i<180&&Date.now()<deadline;i++){
    const response=await fetch(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({output_format:'polling',...(bookmark?{current_bookmark:bookmark}:{}),dump_options:{compatibility:'d1'}}),signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw new OperationError('D1 backup failed.',503);const data=await response.json() as {success?:boolean;result?:{status?:string;at_bookmark?:string;result?:{signed_url?:string}}};if(data.success!==true||!data.result||data.result.status==='error')throw new OperationError('D1 backup failed.',503);
    if(data.result.status==='complete'){signed=data.result.result?.signed_url;break;}bookmark=data.result.at_bookmark;if(!bookmark)throw new OperationError('D1 backup failed.',503);await(options.pause?.()??new Promise(resolve=>setTimeout(resolve,1000)));
   }
   if(!signed)throw new OperationError('D1 backup failed.',503);let download:URL;try{download=new URL(signed);}catch{throw new OperationError('D1 backup failed.',503);}if(download.protocol!=='https:'||!download.hostname.endsWith('.cloudflarestorage.com')||download.username||download.password||download.hash)throw new OperationError('D1 backup failed.',503);
   const response=await fetch(download.href,{redirect:'error',signal:AbortSignal.timeout(30000)});if(!response.ok||!response.body)throw new OperationError('D1 backup failed.',503);await gzipToR2(env,key,response.body,deadline);
  }
  await finish(env,run,nonce);await pruneBackups(env);return {status:'complete',key};
 }catch{await finish(env,run,nonce,false);await env.DB.prepare("INSERT INTO notification_failures (id,failed_at,job_type,reference_id) SELECT ?,?,'operations.backup',? WHERE EXISTS (SELECT 1 FROM operation_runs WHERE key=? AND nonce=? AND state='failed') ON CONFLICT(id) DO NOTHING").bind(await sha256(run),isoUtc(),date,run,nonce).run();throw new OperationError('D1 backup failed.',503);}
}
