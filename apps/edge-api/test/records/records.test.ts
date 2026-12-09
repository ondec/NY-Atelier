import { env } from 'cloudflare:test';
import { beforeEach,describe,expect,it } from 'vitest';
import { call,config,customer,file,fitting,JPEG,mp4,PNG,staffToken,upload } from './helpers';

type Show={customer:{email:string|null};measurements:{id:number;garment_type:string|null;unit:string;recorded_unit:string;values:unknown;additional_measurements:{label:string;value:number}[];pieces:{title:string;values:unknown}[];attachments:{id:string;name:string;mime_type:string;size:number}[]}[];orders:{measurement_id:number|null}[]};
async function objects(){const listed=await env.MEDIA.list({prefix:'fittings/'});return listed.objects.map(o=>o.key);}
beforeEach(async()=>{const keys=await objects();if(keys.length)await env.MEDIA.delete(keys);});
async function signIn(role='owner'){const c=config(),s=await staffToken(c,role);return {c,token:s.token};}
const json=async<T=Record<string,unknown>>(r:Response)=>await r.json() as T;

describe('Customer records (Laravel DemoCustomersTest)',()=>{
 it('orders fittings by date, retries by request ID, and shows linked orders',async()=>{
  const {c,token}=await signIn();
  const created=await call('',{config:c,token,json:{name:'Test fitting client',email:' FITTING@example.test '}});expect(created.status).toBe(201);
  const id=(await json<{id:number}>(created)).id;
  const old=(await json<{id:number}>(await call(`/${id}/measurements`,{config:c,token,json:fitting({measured_on:'2026-01-05',values:{waist:82,height:172}})}))).id;
  const latestInput=fitting({measured_on:'2026-02-07',values:{waist:85.5}});
  const latest=await call(`/${id}/measurements`,{config:c,token,json:latestInput});expect(latest.status).toBe(201);const latestId=(await json<{id:number}>(latest)).id;
  const retry=await call(`/${id}/measurements`,{config:c,token,json:latestInput});expect(retry.status).toBe(201);expect(await retry.json()).toEqual({id:latestId});
  await env.DB.prepare('INSERT INTO orders (customer_id,reference,category,status,measurement_id) VALUES (?,?,?,?,?)').bind(id,'CUS-1','Custom','Order created',old).run();
  const show=await json<Show>(await call(`/${id}`,{config:c,token}));
  expect(show.customer.email).toBe('fitting@example.test');expect(show.measurements.map(m=>m.id)).toEqual([latestId,old]);
  expect(show.measurements[1].values).toEqual({waist:82,height:172});expect(show.orders).toEqual([{reference:'CUS-1',category:'Custom',status:'Order created',measurement_id:old}]);
 });
 it('keeps the garment style on retry and rejects unknown garment types',async()=>{
  const {c,token}=await signIn(),{id}=await customer();
  const list=await json<{templates:{agbada:{groups:{fields:string[]}[]};'shirt-short':{groups:{fields:string[]}[]}}}>(await call('',{config:c,token}));
  expect(list.templates.agbada.groups[0].fields[1]).toBe('agbada_span');expect(list.templates['shirt-short'].groups[1].fields[0]).toBe('short_sleeve');
  const payload=fitting({measured_on:'2026-01-02',garment_type:'agbada',values:{agbada_length:140,agbada_span:180,rise:72.5}});
  const first=await json<{id:number}>(await call(`/${id}/measurements`,{config:c,token,json:payload}));
  expect(await json(await call(`/${id}/measurements`,{config:c,token,json:{...payload,garment_type:'suit'}}))).toEqual(first);
  const show=await json<Show>(await call(`/${id}`,{config:c,token}));expect(show.measurements[0].garment_type).toBe('agbada');expect(show.measurements[0].values).toEqual({agbada_length:140,agbada_span:180,rise:72.5});
  expect((await call(`/${id}/measurements`,{config:c,token,json:{...payload,request_id:crypto.randomUUID(),garment_type:'unsupported'}})).status).toBe(422);
 });
 it('requires a contact method and reserves the demo customer name',async()=>{
  const {c,token}=await signIn();
  expect((await call('',{config:c,token,json:{name:'Walk-in'}})).status).toBe(422);
  expect(await json(await call('',{config:c,token,json:{name:'Ama Mensah (demo)',email:'invalid-claim@example.test'}}))).toEqual({message:'The demo customer name is reserved.',errors:{name:['The demo customer name is reserved.']}});
  // The demo record itself may keep its name.
  const demo=await customer({name:'Ama Mensah (demo)'});expect((await call(`/${demo.id}`,{config:c,token,method:'PATCH',json:{name:'Ama Mensah (demo)',email:'demo@example.test'}})).status).toBe(200);
 });
});

describe('Directory and search (Laravel CustomerSearchTest)',()=>{
 it('returns one page in name order with the total',async()=>{
  const names=Array.from({length:120},(_,i)=>'Name '+String((i*37)%120).padStart(3,'0'));
  await env.DB.batch(names.map(n=>env.DB.prepare('INSERT INTO customers (name,email) VALUES (?,?)').bind(n,crypto.randomUUID()+'@example.test')));
  const {c,token}=await signIn('receptionist');
  const first=await json<{customers:{id:number;name:string}[];total:number;page:number;per_page:number;has_more:boolean;fields:Record<string,string>}>(await call('',{config:c,token}));
  expect(first.customers).toHaveLength(50);expect([first.total,first.page,first.per_page,first.has_more]).toEqual([120,1,50,true]);expect(first.fields.chest).toBe('Chest / bust');
  expect(first.customers.map(x=>x.name)).toEqual([...first.customers.map(x=>x.name)].sort());
  const third=await json<{customers:unknown[];has_more:boolean}>(await call('',{config:c,token,query:{page:'3'}}));expect(third.customers).toHaveLength(20);expect(third.has_more).toBe(false);
  const ninth=await json<{customers:unknown[];total:number}>(await call('',{config:c,token,query:{page:'9'}}));expect(ninth.customers).toHaveLength(0);expect(ninth.total).toBe(120);
  const seen=new Set<number>();for(const page of ['1','2','3'])for(const x of (await json<{customers:{id:number}[]}>(await call('',{config:c,token,query:{page}}))).customers)seen.add(x.id);
  expect(seen.size).toBe(120);
  const small=await json<{customers:unknown[];per_page:number}>(await call('',{config:c,token,query:{per_page:'7',page:'2'}}));expect(small.customers).toHaveLength(7);expect(small.per_page).toBe(7);
 });
 it('matches every word across name, email, phone and account ID',async()=>{
  const ama=await customer({name:'Ama Owusu Mensah',email:'ama@example.test',phone:'+233 24 123 4567',phone_e164:'+233241234567',account_reference:'NY-0042'});
  await customer({name:'Ama Boateng',email:'boateng@example.test',phone:'+233 20 555 0000',phone_e164:'+233205550000'});
  await customer({name:'Kofi Mensah',email:'KOFI@Example.test',phone:null});
  const {c,token}=await signIn('records');
  const ids=async(q:string)=>(await json<{customers:{id:number}[]}>(await call('',{config:c,token,query:{q}}))).customers.map(x=>x.id);
  expect(await ids('ama mensah')).toEqual([ama.id]);expect(await ids('024 123')).toEqual([ama.id]);expect(await ids('+233 24 123 4567')).toEqual([ama.id]);
  expect(await ids('020 123')).toEqual([]);expect(await ids('ama 0')).toHaveLength(2);expect(await ids('ny-0042')).toEqual([ama.id]);
  expect(await ids('MENSAH')).toHaveLength(2);expect(await ids('kofi@example')).toHaveLength(1);expect(await ids('100%')).toEqual([]);expect(await ids('a_a')).toEqual([]);
  expect((await json<{total:number}>(await call('',{config:c,token,query:{q:'ama'}}))).total).toBe(2);
 });
 it('flags a phone number already on file unless staff save anyway',async()=>{
  const ama=await customer({name:'Ama Mensah',email:null,phone:'+233 24 123 4567',phone_e164:'+233241234567'});
  const {c,token}=await signIn('records');
  const conflict=await call('',{config:c,token,json:{name:'Ama M.',phone:'024 123 4567'}});expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({message:'Ama Mensah already has this phone number. Open their record, or save anyway if this is a different person.',duplicate:{id:ama.id,name:'Ama Mensah',phone:'+233 24 123 4567',email:null},field:'phone',can_save_anyway:true});
  const junior=await call('',{config:c,token,json:{name:'Ama Junior',phone:'024 123 4567',allow_duplicate:true}});expect(junior.status).toBe(201);
  const saved=await env.DB.prepare('SELECT phone,phone_e164 FROM customers WHERE id=?').bind((await json<{id:number}>(junior)).id).first();expect(saved).toEqual({phone:'024 123 4567',phone_e164:'+233241234567'});
  expect((await call(`/${ama.id}`,{config:c,token,method:'PATCH',json:{name:'Ama Owusu Mensah',phone:'+233 24 123 4567'}})).status).toBe(200);
  expect((await call('',{config:c,token,json:{name:'Kofi',phone:'020 000 1111'}})).status).toBe(201);
 });
 it('always points a repeated email to the existing customer',async()=>{
  const kofi=await customer({name:'Kofi Boateng',email:'kofi@example.test'});
  const {c,token}=await signIn('records');
  for(const allow of [false,true]){const r=await call('',{config:c,token,json:{name:'K. Boateng',email:' KOFI@Example.test ',allow_duplicate:allow}});expect(r.status).toBe(409);expect(await r.json()).toMatchObject({field:'email',can_save_anyway:false,duplicate:{id:kofi.id}});}
  const other=await customer({name:'Efua',email:null,phone:'020 111 2222',phone_e164:'+233201112222'});
  expect((await call(`/${other.id}`,{config:c,token,method:'PATCH',json:{name:'Efua',email:'kofi@example.test',phone:'020 111 2222'}})).status).toBe(409);
  expect(await call(`/${kofi.id}`,{config:c,token,method:'PATCH',json:{name:'Kofi B.',email:'kofi@example.test'}}).then(r=>r.json())).toEqual({id:kofi.id});
  expect((await env.DB.prepare('SELECT COUNT(*) n FROM customers').first())?.n).toBe(2);
 });
 it('edits only the fields sent and checks account IDs are unique',async()=>{
  const row=await customer({name:'Abena',email:'abena@example.test',phone:'020 222 3333',phone_e164:'+233202223333',account_reference:'NY-1'});
  const {c,token}=await signIn('records');
  expect((await call(`/${row.id}`,{config:c,token,method:'PATCH',json:{name:'Abena K.'}})).status).toBe(422); // Laravel still needs an email or phone in every save.
  expect((await call(`/${row.id}`,{config:c,token,method:'PATCH',json:{name:'Abena K.',phone:'020 222 3333'}})).status).toBe(200);
  expect(await env.DB.prepare('SELECT name,email,phone,phone_e164,account_reference FROM customers WHERE id=?').bind(row.id).first()).toEqual({name:'Abena K.',email:'abena@example.test',phone:'020 222 3333',phone_e164:'+233202223333',account_reference:'NY-1'});
  await customer({name:'Other',email:'other@example.test',account_reference:'NY-2'});
  const clash=await call(`/${row.id}`,{config:c,token,method:'PATCH',json:{name:'Abena',phone:'020 222 3333',account_reference:'NY-2'}});expect(clash.status).toBe(422);
  expect(await clash.json()).toEqual({message:'The account reference has already been taken.',errors:{account_reference:['The account reference has already been taken.']}});
 });
});

describe('Fittings (Laravel FittingDetailsTest)',()=>{
 const input=(changes:Record<string,unknown>={})=>fitting({garment_type:'kaftan',unit:'in',...changes});
 async function setup(){const {c,token}=await signIn('receptionist');const id=(await json<{id:number}>(await call('',{config:c,token,json:{name:'Fitting test client',phone:'+233 200 123 456'}}))).id;return {c,token,id};}
 it('saves inch readings and custom labels in centimetres without converting weight',async()=>{
  const {c,token,id}=await setup();
  const old=(await json<{id:number}>(await call(`/${id}/measurements`,{config:c,token,json:input({unit:'cm',values:{chest:96}})}))).id;
  expect((await call(`/${id}/measurements`,{config:c,token,json:input({values:{chest:40,weight:75},additional_measurements:[{label:' Label length ',value:1.25,group:'Kaftan top'}]})})).status).toBe(201);
  const show=await json<Show>(await call(`/${id}`,{config:c,token}));
  expect(show.measurements[0]).toMatchObject({unit:'cm',recorded_unit:'in',values:{chest:101.6,weight:75},additional_measurements:[{label:'Label length',value:3.175,group:'Kaftan top'}]});
  expect(show.measurements[1]).toMatchObject({id:old,values:{chest:96}});
 });
 it('allows custom-only fittings and keeps empty readings as lists',async()=>{
  const {c,token,id}=await setup();
  expect((await call(`/${id}/measurements`,{config:c,token,json:input({values:{},additional_measurements:[{label:'Label length',value:2}]})})).status).toBe(201);
  const show=await json<Show>(await call(`/${id}`,{config:c,token}));expect(show.measurements[0].values).toEqual([]);expect(show.measurements[0].additional_measurements[0].value).toBe(5.08);
  expect(await env.DB.prepare('SELECT "values" v,pieces p FROM customer_measurements').first()).toEqual({v:'[]',p:'[]'});
  expect((await call(`/${id}/measurements`,{config:c,token,json:input({values:{}})})).status).toBe(422);
 });
 it('keeps added pieces with their own readings, once each',async()=>{
  const {c,token,id}=await setup();
  expect((await call(`/${id}/measurements`,{config:c,token,json:input({garment_type:'suit',values:{neck:15,chest:40},
   pieces:[{key:'shirt-long',title:null,values:{neck:15.5,sleeve:25}},{key:'custom',title:' Bow tie ',values:[]}],
   additional_measurements:[{label:'Neck',value:16,group:'Bow tie'},{label:'Collar point',value:3,group:'Shirt'}]})})).status).toBe(201);
  const show=await json<Show&{pieces?:unknown}>(await call(`/${id}`,{config:c,token}));
  expect(show.measurements[0].values).toMatchObject({neck:38.1});expect(show.measurements[0].pieces).toEqual([{key:'shirt-long',title:'Shirt',values:{neck:39.37,sleeve:63.5}},{key:'custom',title:'Bow tie',values:[]}]);
  expect(show.pieces).toBeUndefined();
  expect(await env.DB.prepare('SELECT COUNT(*) n FROM customer_measurements').first()).toEqual({n:1});
 });
 it('rejects invalid readings without saving a fitting',async()=>{
  const {c,token,id}=await setup();
  for(const changes of [{unit:'feet'},{values:{chest:-5}},{values:{unexpected_field:10}},{additional_measurements:[{label:'   ',value:5}]}])expect((await call(`/${id}/measurements`,{config:c,token,json:input(changes)})).status).toBe(422);
  expect(await env.DB.prepare('SELECT COUNT(*) n FROM customer_measurements').first()).toEqual({n:0});
 });
});

describe('Fitting photos and videos (Laravel FittingDetailsTest and FittingStorageTest)',()=>{
 async function setup(){const {c,token}=await signIn('records');const row=await customer({phone:'+233 200 123 456'});return {c,token,id:row.id};}
 it('stores uploads privately, once, and streams them with byte ranges',async()=>{
  const {c,token,id}=await setup(),payload=fitting({unit:'in'});
  const send=()=>call(`/${id}/measurements`,{config:c,token,form:upload(payload,[file(PNG,'inspiration.png','image/png'),file(mp4(),'folder/reference.mp4','video/mp4')])});
  const first=await send();expect(first.status).toBe(201);const mid=(await json<{id:number}>(first)).id;
  const again=await send();expect(again.status).toBe(201);expect(await again.json()).toEqual({id:mid});
  const show=await json<Show>(await call(`/${id}`,{config:c,token}));expect(show.measurements).toHaveLength(1);
  const media=show.measurements[0].attachments;expect(media).toHaveLength(2);expect(media[0]).not.toHaveProperty('path');
  expect(media.map(m=>[m.name,m.mime_type,m.size]).sort()).toEqual([['inspiration.png','image/png',PNG.length],['reference.mp4','video/mp4',5120]]);
  expect(await objects()).toHaveLength(2);
  for(const row of (await env.DB.prepare('SELECT path FROM fitting_attachments').all<{path:string}>()).results){expect(row.path).toMatch(new RegExp(`^${id}/${payload.request_id}/[0-9a-f-]{36}\\.(png|mp4)$`));expect(await env.MEDIA.head('fittings/'+row.path)).not.toBeNull();}
  const video=media.find(m=>m.mime_type==='video/mp4')!,url=`/${id}/measurements/${mid}/attachments/${video.id}`;
  const whole=await call(url,{config:c,token});expect(whole.status).toBe(200);
  expect(Object.fromEntries(['content-type','x-content-type-options','cache-control','content-disposition','accept-ranges','content-length'].map(h=>[h,whole.headers.get(h)]))).toEqual({'content-type':'video/mp4','x-content-type-options':'nosniff','cache-control':'no-store, private','content-disposition':'inline','accept-ranges':'bytes','content-length':'5120'});
  expect(new Uint8Array(await whole.arrayBuffer())).toEqual(mp4());
  const part=await call(url,{config:c,token,headers:{Range:'bytes=0-9'}});expect(part.status).toBe(206);expect(part.headers.get('Content-Range')).toBe('bytes 0-9/5120');expect(new Uint8Array(await part.arrayBuffer())).toEqual(mp4().slice(0,10));
  const tail=await call(url,{config:c,token,headers:{Range:'bytes=-4'}});expect(tail.status).toBe(206);expect(tail.headers.get('Content-Range')).toBe('bytes 5116-5119/5120');
  const beyond=await call(url,{config:c,token,headers:{Range:'bytes=6000-'}});expect(beyond.status).toBe(416);expect(beyond.headers.get('Content-Range')).toBe('bytes */5120');
  const other=await customer();expect((await call(`/${other.id}/measurements/${mid}/attachments/${video.id}`,{config:c,token})).status).toBe(404);
  expect((await call(`/${id}/measurements/${mid}/attachments/${crypto.randomUUID()}`,{config:c,token})).status).toBe(404);
 });
 it('answers 404 when the stored file is missing',async()=>{
  const {c,token,id}=await setup(),mid=(await json<{id:number}>(await call(`/${id}/measurements`,{config:c,token,form:upload(fitting(),[file(JPEG,'a.jpg')])}))).id;
  const row=await env.DB.prepare('SELECT id,path FROM fitting_attachments').first<{id:string;path:string}>();await env.MEDIA.delete('fittings/'+row!.path);
  const r=await call(`/${id}/measurements/${mid}/attachments/${row!.id}`,{config:c,token});expect(r.status).toBe(404);expect(await r.json()).toEqual({message:''});
 });
 it('reads the file bytes: disguised, oversized and unknown files leave nothing behind',async()=>{
  const {c,token,id}=await setup();
  for(const bad of [file(new TextEncoder().encode('<script>bad</script>'),'fake.png','image/png'),file(mp4(20481*1024),'large.mp4','video/mp4'),file(new Uint8Array(5120),'zeros.mp4','video/mp4')]){
   const r=await call(`/${id}/measurements`,{config:c,token,form:upload(fitting(),[bad])});expect(r.status).toBe(422);expect(Object.keys((await json<{errors:object}>(r)).errors)).toEqual(['attachments.0']);
  }
  // A real photo with a page hidden after it passes the type check but not the whole-file check.
  const hidden=await call(`/${id}/measurements`,{config:c,token,form:upload(fitting(),[file(PNG,'ok.png','image/png'),file(Uint8Array.from([...JPEG,...new TextEncoder().encode('<script>bad</script>')]),'look.jpg','image/jpeg')])});
  expect(hidden.status).toBe(422);expect((await json<{errors:object}>(hidden)).errors).toEqual({attachments:['This photo looks damaged or has extra data attached. Save it again as a JPG and try again.']});
  expect(await env.DB.prepare('SELECT (SELECT COUNT(*) FROM customer_measurements)+(SELECT COUNT(*) FROM fitting_attachments) n').first()).toEqual({n:0});expect(await objects()).toEqual([]);
 });
 it('keeps uploads under 60 MB in total',async()=>{
  const {c,token,id}=await setup(),big=()=>file(mp4(15*1024*1024),'part.mp4');
  const r=await call(`/${id}/measurements`,{config:c,token,form:upload(fitting(),[big(),big(),big(),big(),big()])});expect(r.status).toBe(422);
  expect(await r.json()).toEqual({message:'Keep the photos and videos under 60 MB in total.',errors:{attachments:['Keep the photos and videos under 60 MB in total.']}});expect(await objects()).toEqual([]);
 });
 it("cannot reuse another customer's request ID to change or add files",async()=>{
  const {c,token,id}=await setup(),payload=fitting();
  expect((await call(`/${id}/measurements`,{config:c,token,json:payload})).status).toBe(201);
  const other=await customer(),r=await call(`/${other.id}/measurements`,{config:c,token,form:upload(payload,[file(PNG,'reference.png')])});
  expect(r.status).toBe(409);expect(await r.json()).toEqual({message:'This fitting request is already associated with another customer.'});
  expect(await env.DB.prepare('SELECT COUNT(*) n FROM customer_measurements').first()).toEqual({n:1});expect(await objects()).toEqual([]);
 });
 it('two simultaneous saves of one fitting keep one record and only the winning files',async()=>{
  const {c,token,id}=await setup(),payload=fitting();
  const results=await Promise.all([0,1,2].map(()=>call(`/${id}/measurements`,{config:c,token,form:upload(payload,[file(JPEG,'a.jpg'),file(PNG,'b.png')])})));
  expect(results.map(r=>r.status)).toEqual([201,201,201]);expect(new Set(await Promise.all(results.map(r=>r.json().then(b=>(b as {id:number}).id)))).size).toBe(1);
  const paths=(await env.DB.prepare('SELECT path FROM fitting_attachments').all<{path:string}>()).results.map(r=>'fittings/'+r.path).sort();
  expect(paths).toHaveLength(2);expect((await objects()).sort()).toEqual(paths);
 });
 it('uploaded attachments without files and bad payloads are rejected like Laravel',async()=>{
  const {c,token,id}=await setup(),form=new FormData();form.append('payload',JSON.stringify(fitting()));form.append('attachments','plain text');
  const r=await call(`/${id}/measurements`,{config:c,token,form});expect(r.status).toBe(422);expect((await json<{errors:object}>(r)).errors).toEqual({attachments:['The attachments field must be an array.','The attachments field must be a list.','The attachments field must not have more than 6 items.']});
  const deep=new FormData();deep.append('payload','['.repeat(40)+']'.repeat(40));
  expect(await json(await call(`/${id}/measurements`,{config:c,token,form:deep}))).toEqual({message:'The fitting details could not be read.',errors:{payload:['The fitting details could not be read.']}});
 });
});

describe('Access, routing and limits',()=>{
 it('requires a staff session with customer access',async()=>{
  const c=config(),{id}=await customer();
  for(const path of ['',`/${id}`,`/1/measurements/1/attachments/${crypto.randomUUID()}`]){const r=await call(path,{config:c});expect(r.status).toBe(401);expect(await r.json()).toEqual({message:'Unauthenticated.'});}
  const courier=await staffToken(c,'courier'),inactive=await staffToken(c,'records',false),noAbility=await staffToken(c,'records',true,['customer']);
  for(const s of [courier,inactive,noAbility]){const r=await call(`/${id}`,{config:c,token:s.token});expect(r.status).toBe(403);expect(await r.json()).toEqual({message:'This action is unauthorized.'});}
  // Model binding runs before the gate, as in Laravel.
  const missing=await call('/999',{config:c,token:courier.token});expect(missing.status).toBe(404);expect(await missing.json()).toEqual({message:'No query results for model [App\\Models\\Customer] 999'});
 });
 it('answers unknown routes and methods like Laravel',async()=>{
  const {c,token}=await signIn();
  const word=await call('/abc',{config:c,token});expect(word.status).toBe(404);expect(await word.json()).toEqual({message:'The route api/demo/staff/customers/abc could not be found.'});
  expect((await call('/1/measurements/1/attachments/not-a-uuid',{config:c,token})).status).toBe(404);
  const del=await call('',{config:c,token,method:'DELETE'});expect(del.status).toBe(405);expect(del.headers.get('Allow')).toBe('GET, HEAD, POST');
  expect(await del.json()).toEqual({message:'The DELETE method is not supported for route api/demo/staff/customers. Supported methods: GET, HEAD, POST.'});
  expect((await call('/1',{config:c,token,method:'PUT'})).headers.get('Allow')).toBe('GET, HEAD, PATCH');
  expect((await call('/1/measurements',{config:c,token})).headers.get('Allow')).toBe('POST');
 });
 it('limits saves to 30 a minute per staff member',async()=>{
  const {c,token}=await signIn();
  for(let i=0;i<30;i++)expect((await call('',{config:c,token,json:{name:'Walk-in'}})).status).toBe(422);
  const blocked=await call('',{config:c,token,json:{name:'Walk-in'}});expect(blocked.status).toBe(429);expect(await blocked.json()).toEqual({message:'Too Many Attempts.'});
  expect((await call('',{config:c,token})).status).toBe(200);
 });
 it('staff cannot move a signed-in customer\'s sign-in email, but can edit everything else',async()=>{
  const {c,token}=await signIn('records');
  const verified=await customer({email_verified_at:new Date().toISOString()});
  const withToken=await customer();await env.DB.prepare("INSERT INTO personal_access_tokens (tokenable_type,tokenable_id,name,token,abilities) VALUES ('App\\Models\\Customer',?,'t',?,'[\"customer\"]')").bind(withToken.id,crypto.randomUUID()).run();
  for(const [row,phone] of [[verified,'0241234561'],[withToken,'0241234562']] as const){
   const moved=await call(`/${row.id}`,{config:c,token,method:'PATCH',json:{name:row.name,email:'insider@example.test'}});
   expect(moved.status).toBe(422);expect(await json(moved)).toMatchObject({errors:{email:['This customer signs in with this email address, so only they can change it.']}});
   expect((await env.DB.prepare('SELECT email FROM customers WHERE id=?').bind(row.id).first())!.email).toBe(row.email);
   expect((await call(`/${row.id}`,{config:c,token,method:'PATCH',json:{name:'Renamed',email:row.email,phone}})).status).toBe(200);
  }
  const studioOnly=await customer();
  expect((await call(`/${studioOnly.id}`,{config:c,token,method:'PATCH',json:{name:studioOnly.name,email:'fixed@example.test'}})).status).toBe(200);
 });
});
