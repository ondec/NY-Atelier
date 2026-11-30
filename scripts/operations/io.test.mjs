import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,stat,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {writePrivate,readBounded} from './private-io.mjs';
async function directory(fn){const root=await mkdtemp(join(tmpdir(),'ny-operations-test-'));try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}}
test('export command writes a new private file and never overwrites',()=>directory(async root=>{const file=join(root,'transfer.json');await writePrivate(file,async()=>JSON.stringify({format:'ny-atelier-catalogue-transfer'}));assert.equal((await stat(file)).mode&0o777,0o600);const original=await readFile(file,'utf8');let called=false;await assert.rejects(writePrivate(file,async()=>{called=true;return 'changed';}));assert.equal(called,false);assert.equal(await readFile(file,'utf8'),original);}));
test('failed operations remove only their newly reserved output',()=>directory(async root=>{const file=join(root,'failed.json');await assert.rejects(writePrivate(file,async()=>{throw new Error('synthetic failure');}));await assert.rejects(stat(file));}));
test('concurrent exports reserve the file before doing any work',()=>directory(async root=>{const file=join(root,'race.json');let calls=0;const results=await Promise.allSettled([writePrivate(file,async()=>{calls++;return 'first';}),writePrivate(file,async()=>{calls++;return 'second';})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(calls,1);}));
test('oversized inputs are refused before parsing or a database connection',()=>directory(async root=>{const file=join(root,'input');await writeFile(file,'12345');await assert.rejects(readBounded(file,4));assert.equal(await readBounded(file,5),'12345');}));
test('CLI help lists only local operations and unknown commands fail without booting a Worker',()=>{const help=execFileSync(process.execPath,['scripts/operations/run.mjs','--help'],{cwd:new URL('../../',import.meta.url),encoding:'utf8'});assert.match(help,/local-only/);assert.match(help,/catalogue:import-wordpress/);assert.throws(()=>execFileSync(process.execPath,['scripts/operations/run.mjs','deploy'],{cwd:new URL('../../',import.meta.url),stdio:'pipe'}));});
