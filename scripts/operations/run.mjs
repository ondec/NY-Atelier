#!/usr/bin/env node
// Local operator entrypoint only. No remote flag, deployment, public route, secret argument or live WordPress fetch.
import {createRequire} from 'node:module';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {readBounded,writePrivate} from './private-io.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url)),edge=join(root,'apps/edge-api');
const commands=['staff:bootstrap-preview','staff:invite','staff:restore-preview-customers','customers:generate-test','catalogue:import-wordpress','catalogue:export-wordpress-transfer'];
const help=`NY Atelier local-only operations\nRun: node scripts/operations/run.mjs <command> [arguments]\n${commands.join('\n')}\n\nFiles: staff:invite <email> <role> --setup-file <new private path> [--name <name>] [--portal <origin>]\nPreview password: --password-file <private input>, or NY_PREVIEW_STAFF_PASSWORD for bootstrap only.\nRestore: staff:restore-preview-customers <private snapshot.json> (explicit preview mode required).\nTest customers: customers:generate-test [count] [--remove].\nImport: catalogue:import-wordpress <products.csv> <published-snapshot.json> [--apply --revision <number>] [--report <new private path>].\nExport: catalogue:export-wordpress-transfer <new private path>.\n\nUses only apps/edge-api/.wrangler/state/v3 D1/R2. Apply local migrations first.\nNo remote or deploy mode. Live data movement remains M13.\n`;
async function main(){
 const {values,positionals}=parseArgs({allowPositionals:true,options:{help:{type:'boolean'},apply:{type:'boolean'},remove:{type:'boolean'},revision:{type:'string'},report:{type:'string'},name:{type:'string'},portal:{type:'string'},'setup-file':{type:'string'},'password-file':{type:'string'}}});if(values.help){process.stdout.write(help);return;}
 const [command,...args]=positionals;if(!commands.includes(command))throw new Error('Unsupported operation.');
 const require=createRequire(join(edge,'package.json')),{build}=require('esbuild'),{Miniflare,Log,LogLevel}=require('miniflare'),ts=require('typescript');
 const parsed=ts.parseConfigFileTextToJson('wrangler.jsonc',await readBounded(join(edge,'wrangler.jsonc'),1000000));if(parsed.error)throw new Error('Invalid local configuration.');const cfg=parsed.config,db=cfg.d1_databases.find(d=>d.binding==='DB'),media=cfg.r2_buckets.find(b=>b.binding==='MEDIA');if(cfg.vars.APP_ENV!=='local'||!db||!media)throw new Error('Local bindings required.');
 const state=join(edge,'.wrangler/state/v3');await mkdir(join(edge,'.wrangler'),{recursive:true});const temp=await mkdtemp(join(edge,'.wrangler/operations-'));let runtime,service;
 try{
  const bundle=join(temp,'services.mjs');await build({absWorkingDir:edge,entryPoints:['src/modules/operations/service.ts'],outfile:bundle,bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'silent'});service=await import(pathToFileURL(bundle).href);
  runtime=new Miniflare({modules:true,script:'export default {fetch(){return new Response(null,{status:404})}}',compatibilityDate:cfg.compatibility_date,log:new Log(LogLevel.NONE),d1Databases:{DB:db.database_id},d1Persist:join(state,'d1'),r2Buckets:{MEDIA:media.bucket_name},r2Persist:join(state,'r2')});
  const env={DB:await runtime.getD1Database('DB'),MEDIA:await runtime.getR2Bucket('MEDIA'),APP_ENV:'local',NY_HOSTED_PREVIEW:process.env.NY_HOSTED_PREVIEW,NY_STAFF_PORTAL_URL:process.env.NY_STAFF_PORTAL_URL};
  const secret=values['password-file']?(await readBounded(values['password-file'],1000000)).trim():undefined;
  if(command==='staff:bootstrap-preview')await service.bootstrapPreview(env,{owner:process.env.NY_PREVIEW_OWNER_EMAIL,manager:process.env.NY_PREVIEW_MANAGER_EMAIL,receptionist:process.env.NY_PREVIEW_RECEPTIONIST_EMAIL},secret??process.env.NY_PREVIEW_STAFF_PASSWORD??null);
  else if(command==='staff:invite'){
   if(!args[0]||!args[1])throw new Error('Missing staff arguments.');const input={email:args[0],role:args[1],name:values.name,portal:values.portal,password:secret};
   if(secret!==undefined)await service.inviteStaff(env,input);else{if(!values['setup-file'])throw new Error('A new private setup file is required.');await writePrivate(values['setup-file'],async()=>{const result=await service.inviteStaff(env,input);return result.setupUrl+'\n';});}
  }else if(command==='staff:restore-preview-customers'){if(!args[0])throw new Error('Snapshot required.');await service.restorePreviewCustomers(env,JSON.parse(await readBounded(args[0],1000000)));}
  else if(command==='customers:generate-test')await service.generateTestCustomers(env,args[0]===undefined?10000:Number(args[0]),values.remove??false);
  else if(command==='catalogue:import-wordpress'){
   if(!args[0]||!args[1])throw new Error('CSV and snapshot required.');const rows=service.readCsv(await readBounded(args[0],20*1024*1024)),snapshot=JSON.parse(await readBounded(args[1],10*1024*1024));const run=()=>service.importWordPress(env,rows,snapshot,{apply:values.apply??false,revision:values.revision===undefined?undefined:Number(values.revision)});
   if(values.report)await writePrivate(values.report,async()=>JSON.stringify(await run(),null,2)+'\n');else await run();
  }else if(command==='catalogue:export-wordpress-transfer'){
   if(!args[0])throw new Error('New private output required.');await writePrivate(args[0],async()=>{const data=await service.loadLocalCatalogue(env);return JSON.stringify(service.exportTransfer(data.catalogue),null,2)+'\n';});
  }
  process.stdout.write('Local operation completed. Existing output files were not overwritten.\n');
 }catch(error){if(service&&error instanceof service.OperationError)process.stderr.write(error.message+'\n');else process.stderr.write('Local operation failed. Check inputs, preview settings and local migrations; no private values were logged.\n');process.exitCode=1;}
 finally{if(runtime)await runtime.dispose().catch(()=>{});await rm(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{process.stderr.write('Choose a supported local operation (--help). No private values were logged.\n');process.exitCode=1;});
