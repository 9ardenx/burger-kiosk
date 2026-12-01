import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setup} from './cloud-fixture.mjs';
const body=(quantity,items)=>({key:randomUUID(),items:items??[{menu_id:1,quantity,options:[],expected_unit:5500}]});
test('T181-01 each line accepts 999, total cart can exceed 999',async t=>{
 const f=await setup(t);
 const r=await f.call('/api/orders',body(999,[{menu_id:1,quantity:999,options:[],expected_unit:5500},{menu_id:2,quantity:999,options:[],expected_unit:6000}]));
 assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.total,999*11500);
 assert.equal((await f.pay(r.data.id)).data.number,1);
});
test('T181-02 reject 1000, zero, negative, fraction and string quantities',async t=>{
 const f=await setup(t);
 for(const quantity of [1000,0,-1,1.5,'999']){
  const r=await f.call('/api/orders',body(quantity));assert.equal(r.status,400);assert.match(r.data.error,/점주에게 문의/);
 }
 assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM orders').get().n,0);
});
test('T181-03 stock still limits approval and 999 approval restocks once on cancel',async t=>{
 const f=await setup(t);f.sqlite.exec('INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,998)');
 const rejected=await f.call('/api/orders',body(999));
 assert.equal(rejected.status,409);
 f.sqlite.exec('UPDATE inventory SET quantity=999 WHERE menu_id=1');
 const o=await f.call('/api/orders',body(999));assert.equal(o.status,200);
 assert.equal((await f.pay(o.data.id)).data.number,1);
 assert.equal(f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity,0);
 const cancel=()=>f.call('/api/admin/orders/'+o.data.id+'/cancel',{expected:'PAID',reason:'격리 수량 검사',restock:true});
 assert.equal((await cancel()).status,200);await cancel();
 assert.equal(f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity,999);
});
test('T181-04 retired NFC endpoints and stale clients cannot create payment',async t=>{
 const f=await setup(t);assert.equal((await f.call('/api/menu')).data.nfc,undefined);
 for(const path of ['/api/nfc/poll','/api/nfc/tag'])assert.equal((await f.call(path,{})).status,410);
 const o=await f.create(),r=await f.call('/api/orders/'+o.id+'/attempts',{method:'nfc_test',key:randomUUID(),terminal_id:'old'});
 assert.equal(r.status,410);assert.equal(r.data.code,'NFC_RETIRED');
 assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM payment').get().n,0);
});
