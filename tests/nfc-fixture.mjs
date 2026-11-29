import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {tenantFixture} from './tenant-fixture.mjs';
import {tossFixture} from './toss-fixture.mjs';
export async function nfcFixture(t){
 const f=await tenantFixture(t),pg=tossFixture(f),tokens=new Map(),terminals=new Map();
 const admin=(store,body)=>f.callTenant(store===1?f.a:f.b,store,'/api/admin/nfc',body);
 const device=(store,path,body={})=>f.callTenant('',store,'/api/nfc/'+path,{token:tokens.get(store),...body});
 const connect=async(store=1)=>{const token=randomBytes(32).toString('hex');tokens.set(store,token);const r=await admin(store,{action:'create',name:'임시 NFC '+store,token});assert.equal(r.status,200,JSON.stringify(r.data));terminals.set(store,r.data.id);await admin(store,{action:'settings',enabled:true});await device(store,'poll');return r.data.id;};
 const enroll=async(uid='01020304',outcome='APPROVED',store=1)=>{assert.equal((await admin(store,{action:'enroll',id:terminals.get(store),label:'시연 카드',outcome})).status,200);const r=await device(store,'tag',{uid,enroll:true});assert.equal(r.status,200,JSON.stringify(r.data));return r;};
 const start=async(store=1)=>{const r=await f.callTenant('',store,'/api/orders',{key:randomUUID(),items:[{menu_id:store===1?1:f.bMenu,quantity:1,options:[],expected_unit:store===1?5500:7000}]});assert.equal(r.status,200);const result=await f.callTenant('',store,'/api/orders/'+r.data.id+'/attempts',{key:randomUUID(),method:'nfc_test',terminal_id:terminals.get(store)});assert.equal(result.status,200,JSON.stringify(result.data));return result.data;};
 const tag=(o,uid='01020304',store=1)=>device(store,'tag',{uid,payment_id:o.payment.id});
 await connect();await enroll();return {...f,pg,admin,device,connect,enroll,start,tag,tokens,terminals};
}
