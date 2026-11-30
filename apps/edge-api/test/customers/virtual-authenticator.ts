import { isoCBOR } from '@simplewebauthn/server/helpers';
import { base64url,bytes,unbase64 } from '../../src/modules/customers/crypto';
const join=(...parts:Uint8Array[])=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let i=0;for(const part of parts){out.set(part,i);i+=part.length;}return out;};
function der(raw:Uint8Array){const integer=(part:Uint8Array)=>{let n=part;while(n[0]===0&&n.length>1)n=n.slice(1);if(n[0]&128)n=join(new Uint8Array([0]),n);return join(new Uint8Array([2,n.length]),n);};const inner=join(integer(raw.slice(0,32)),integer(raw.slice(32)));return join(new Uint8Array([0x30,inner.length]),inner);}
export async function virtualAuthenticator(){
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']) as CryptoKeyPair;const jwk=await crypto.subtle.exportKey('jwk',pair.publicKey) as JsonWebKey;
 const id=crypto.getRandomValues(new Uint8Array(32));const publicKey=isoCBOR.encode(new Map<number,number|Uint8Array<ArrayBuffer>>([[1,2],[3,-7],[-1,1],[-2,unbase64(jwk.x!)],[-3,unbase64(jwk.y!)]]));
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes('thenyatelier.com')));
 const counter=(n:number)=>{const out=new Uint8Array(4);new DataView(out.buffer).setUint32(0,n);return out;};
 async function assertion(challenge:string,userHandle:string,count=1,origin='https://thenyatelier.com',flags=5){
  const client=bytes(JSON.stringify({type:'webauthn.get',challenge,origin,crossOrigin:false}));const auth=join(hash,new Uint8Array([flags]),counter(count));
  const raw=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,join(auth,new Uint8Array(await crypto.subtle.digest('SHA-256',client))));
  return {id:base64url(id),rawId:base64url(id),type:'public-key',clientExtensionResults:{},response:{clientDataJSON:base64url(client),authenticatorData:base64url(auth),signature:base64url(der(new Uint8Array(raw))),userHandle}};
 }
 function registration(challenge:string){const client=bytes(JSON.stringify({type:'webauthn.create',challenge,origin:'https://thenyatelier.com',crossOrigin:false}));const auth=join(hash,new Uint8Array([0x45]),counter(0),new Uint8Array(16),new Uint8Array([0,id.length]),id,publicKey);return {id:base64url(id),rawId:base64url(id),type:'public-key',clientExtensionResults:{},response:{clientDataJSON:base64url(client),attestationObject:base64url(isoCBOR.encode(new Map<string|number,Parameters<typeof isoCBOR.encode>[0]>([['fmt','none'],['authData',auth],['attStmt',new Map()]]))),transports:['internal']}};}
 return {id:base64url(id),publicKey:base64url(publicKey),registration,assertion};
}
