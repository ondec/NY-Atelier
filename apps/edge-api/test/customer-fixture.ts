import { execFileSync } from 'node:child_process';
import { virtualAuthenticator } from './customers/virtual-authenticator';
import { base64url,bytes,passwordHash,randomHex } from '../src/modules/customers/crypto';
import type { Env } from '../src/env';

// Imported only by opt-in interoperability configurations. Never logs generated secrets.
export async function customerInteropFixture(){
  const device=await virtualAuthenticator(),password=randomHex(),hash=await passwordHash({APP_ENV:'test'} as Env,password);
  const handle=base64url(bytes(randomHex())),challenge=base64url(crypto.getRandomValues(new Uint8Array(32)));
  const record={publicKeyCredentialId:device.id,type:'public-key',transports:['internal'],attestationType:'none',trustPath:[],aaguid:'00000000-0000-0000-0000-000000000000',credentialPublicKey:device.publicKey,userHandle:handle,counter:0,backupEligible:false,backupStatus:false,uvInitialized:true};
  const appKey='base64:'+btoa(randomHex()),challengeId=crypto.randomUUID(),code=String(crypto.getRandomValues(new Uint32Array(1))[0]%1000000).padStart(6,'0'),linkToken=randomHex();
  let bridge;
  try{bridge=JSON.parse(execFileSync('php',['../../scripts/contract-recorder/customer-fixture.php'],{input:JSON.stringify({credential:record,password,hash,appKey,challengeId,code,linkToken}),env:{...process.env,APP_ENV:'testing',APP_DEBUG:'false',DB_CONNECTION:'sqlite',DB_DATABASE:':memory:',DB_URL:''},stdio:['pipe','pipe','ignore']}).toString());}catch{throw new Error('Customer interoperability fixture generation failed.');}
  return {...bridge,appKey,challengeId,code,linkToken,password,workerHash:hash,assertion:await device.assertion(challenge,handle),challenge,ceremonyId:crypto.randomUUID()};
}
