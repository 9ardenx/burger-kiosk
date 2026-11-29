import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {tenantFixture} from './tenant-fixture.mjs';
import {tossFixture} from './toss-fixture.mjs';
const token=()=>randomBytes(32).toString('hex');
const pair=(f,t,owner=f.a,store=1)=>f.callTenant(owner,store,'/api/admin/display-devices',{token:t});
const read=(f,t,store=1)=>f.callTenant('',store,'/api/display/orders',{token:t});
const next=(f,o,expected,owner=f.a,store=1)=>f.callTenant(owner,store,'/api/admin/orders/'+o.id,{expected});
test('display pairing requires the completed store owner, stores a hash, and cannot grant administration',async t=>{
 const f=await tenantFixture(t),a=token();assert.equal((await pair(f,a)).status,200);assert.equal((await pair(f,a)).status,200);
 const row=f.sqlite.prepare('SELECT * FROM display_device').get();assert.equal(row.token_hash,createHash('sha256').update(a).digest('hex'));assert.equal(JSON.stringify(row).includes(a),false);
 for(const [owner,store] of [[f.a,2],[f.staff,2],[f.hq,2],[f.getBearer(),1]])assert.equal((await pair(f,token(),owner,store)).status,403);
 assert.equal((await pair(f,a,f.b,2)).status,409);assert.equal((await read(f,a,2)).status,403);
 assert.equal((await f.callTenant(a,1,'/api/admin/orders')).status,401);
 f.sqlite.exec("UPDATE store_member SET setup_required=1 WHERE uid='owner-a'");assert.equal((await pair(f,token())).status,403);assert.equal((await read(f,a)).status,403);
});
test('two stores may both have 001 while paid, preparing, ready and completed stay separate',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f),a=token(),b=token();await pair(f,a);await pair(f,b,f.b,2);
 const oa=await pg.start(),ob=await pg.start(2);assert.deepEqual((await read(f,a)).data.preparing,[]);
 await pg.resolve(oa);await pg.resolve(ob,pg.callback(ob),2);
 let v=(await read(f,a)).data;assert.deepEqual(Object.keys(v).sort(),['preparing','ready','server_time','store']);assert.deepEqual(Object.keys(v.store).sort(),['id','name']);assert.deepEqual(v.preparing,[1]);assert.deepEqual(v.ready,[]);
 assert.equal((await next(f,oa,'PAID')).status,200);assert.deepEqual((await read(f,a)).data.preparing,[1]);assert.equal((await next(f,oa,'PREPARING')).status,200);
 v=(await read(f,a)).data;assert.deepEqual(v.ready,[1]);assert.deepEqual(v.preparing,[]);assert.deepEqual((await read(f,b,2)).data.preparing,[1]);assert.deepEqual((await read(f,b,2)).data.ready,[]);
 assert.equal((await next(f,oa,'READY')).status,200);assert.deepEqual((await read(f,a)).data.ready,[]);
 for(const bad of ['',token(),'../','x'.repeat(64)])assert.equal((await read(f,bad)).status,403);
});
test('revoked devices and disabled owner, membership or store can no longer see numbers',async t=>{
 const f=await tenantFixture(t),a=token();await pair(f,a);assert.equal((await read(f,a)).status,200);
 for(const table of ['staff_account','store_member','store']){
  const where=table==='store'?'id=1':"uid='owner-a'";
  f.sqlite.exec(`UPDATE ${table} SET enabled=0 WHERE ${where}`);assert.ok([403,404].includes((await read(f,a)).status));f.sqlite.exec(`UPDATE ${table} SET enabled=1 WHERE ${where}`);assert.equal((await read(f,a)).status,200);
 }
 assert.equal((await f.callTenant(f.a,1,'/api/admin/display-devices/revoke',{token:a})).status,200);assert.equal((await read(f,a)).status,403);assert.equal((await pair(f,a)).status,409);
});
test('pending Toss cancellation is hidden and successful cancellation never reappears',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f),a=token();await pair(f,a);const o=await pg.start();await pg.resolve(o);assert.deepEqual((await read(f,a)).data.preparing,[1]);
 pg.setHook(()=>{throw Error('isolated network interruption');});
 const r=await f.callTenant(f.a,1,'/api/admin/orders/'+o.id+'/cancel',{expected:'PAID',reason:'전광판 격리 검사',restock:true});assert.equal(r.status,200,JSON.stringify(r.data));assert.deepEqual((await read(f,a)).data.preparing,[]);
 pg.setHook(null);const retry=await f.callTenant(f.a,1,'/api/admin/orders/'+o.id+'/refund-check',{});assert.equal(retry.status,200,JSON.stringify(retry.data));assert.deepEqual((await read(f,a)).data.preparing,[]);
});
