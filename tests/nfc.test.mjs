import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {nfcFixture} from './nfc-fixture.mjs';
import {pushFixture} from './push-fixture.mjs';
test('NFC approval commits one pickup, inventory movement, notification and distinctly labeled receipt',async t=>{
 const f=await nfcFixture(t);f.sqlite.exec('INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,10)');const o=await f.start();assert.equal(o.number,null);assert.equal(o.payment.mode,'nfc_test');assert.equal((await f.device(1,'poll')).data.job.payment_id,o.payment.id);
 const both=await Promise.all([f.tag(o),f.tag(o)]);for(const r of both){assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.status,'APPROVED');assert.equal(r.data.number,1);}
 assert.equal(f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity,9);assert.equal(f.sqlite.prepare('SELECT count(*) n FROM order_notification').get().n,1);assert.equal(f.sqlite.prepare('SELECT count(*) n FROM inventory_movement').get().n,1);assert.equal(f.pg.calls.length,0);
 const link=await f.callTenant('',1,'/api/orders/'+o.id+'/receipt-link',{}),receipt=await f.callTenant('',1,'/api/receipts/'+o.id,{token:link.data.token});assert.equal(receipt.data.mode,'nfc_test');assert.equal(receipt.data.approval.method,'NFC 모의카드');assert.match(receipt.data.approval.approval_number,/^NFC-TEST-/);assert.equal(receipt.data.approval.card_number,undefined);
 const rows=JSON.stringify(f.sqlite.prepare('SELECT * FROM nfc_card').all());assert.ok(!rows.includes('01020304'));assert.ok(!JSON.stringify(f.sqlite.prepare('SELECT * FROM nfc_terminal').all()).includes(f.tokens.get(1)));
});
test('unknown and declined tags never accept an order; retry and customer cancellation work',async t=>{
 const f=await nfcFixture(t);await f.enroll('09090909','DECLINED');let o=await f.start();assert.equal((await f.tag(o,'FFFFFFFF')).data.status,'DECLINED');assert.equal(f.sqlite.prepare('SELECT number FROM orders WHERE id=?').get(o.id).number,null);
 const retry=await f.callTenant('',1,'/api/orders/'+o.id+'/attempts',{key:randomUUID(),method:'nfc_test',terminal_id:f.terminals.get(1)});o=retry.data;assert.equal((await f.tag(o,'09090909')).data.status,'DECLINED');
 const other=await f.start();await f.callTenant('',1,'/api/payments/'+other.payment.id,{cancel:true});assert.equal((await f.tag(other)).data.status,'DECLINED');assert.equal(f.sqlite.prepare('SELECT count(*) n FROM order_notification').get().n,0);
});
test('terminal and account permissions cannot cross stores or authorize administration',async t=>{
 const f=await nfcFixture(t);await f.connect(2);await f.enroll('01020304','APPROVED',2);const a=await f.start(),b=await f.start(2);
 assert.equal((await f.device(2,'tag',{uid:'01020304',payment_id:a.payment.id})).status,404);assert.equal((await f.callTenant('',2,'/api/nfc/poll',{token:f.tokens.get(1)})).status,403);
 assert.equal((await f.callTenant(f.staff,2,'/api/admin/nfc')).status,403);assert.equal((await f.callTenant(f.hq,2,'/api/admin/nfc')).status,403);assert.equal((await f.callTenant(f.tokens.get(1),1,'/api/admin/orders')).status,401);
 assert.equal((await f.tag(a)).data.number,1);assert.equal((await f.tag(b,'01020304',2)).data.number,1);assert.equal((await f.tag(a,'09090909')).status,409);
 f.sqlite.exec("UPDATE store_member SET enabled=0 WHERE uid='owner-a'");assert.equal((await f.device(1,'poll')).status,403);
});
test('one terminal serves only one pending order and expiration releases it without approval',async t=>{
 const f=await nfcFixture(t),first=await f.start();const other=await f.callTenant('',1,'/api/orders',{key:randomUUID(),items:[{menu_id:1,quantity:1,options:[],expected_unit:5500}]});const attempt=()=>f.callTenant('',1,'/api/orders/'+other.data.id+'/attempts',{key:randomUUID(),method:'nfc_test',terminal_id:f.terminals.get(1)});
 assert.equal((await attempt()).data.code,'NFC_BUSY');f.sqlite.prepare('UPDATE nfc_checkout SET expires=0 WHERE payment_id=?').run(first.payment.id);await f.device(1,'poll');assert.equal((await f.tag(first)).data.status,'DECLINED');assert.equal((await attempt()).status,200);
});
test('sold out, price change and competing inventory cannot pass final NFC approval',async t=>{
 for(const mutation of ['UPDATE menu SET is_sold_out=1 WHERE id=1','UPDATE menu SET base_price=5600,version=version+1 WHERE id=1','INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,0)']){
  const f=await nfcFixture(t),o=await f.start();f.sqlite.exec(mutation);const r=await f.tag(o);assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.status,'DECLINED');assert.equal(f.sqlite.prepare('SELECT count(*) n FROM order_notification').get().n,0);assert.equal(f.sqlite.prepare('SELECT status FROM payment WHERE id=?').get(o.payment.id).status,'FAILED');
 }
});
test('disabling settings, revoking terminal or offline device prevents approval',async t=>{
 for(const action of ['settings','revoke']){const f=await nfcFixture(t),o=await f.start();await f.admin(1,{action,enabled:false,id:f.terminals.get(1)});const r=await f.tag(o);assert.ok(r.status===403||r.data.status==='DECLINED');assert.equal(f.sqlite.prepare('SELECT number FROM orders WHERE id=?').get(o.id).number,null);}
 const f=await nfcFixture(t);f.sqlite.exec('UPDATE nfc_terminal SET last_seen=0');const r=await f.callTenant('',1,'/api/menu');assert.equal(r.data.nfc.terminals[0].online,false);
});
test('NFC administrative cancellation restores stock and excludes sales, preserving approval history',async t=>{
 const f=await nfcFixture(t);f.sqlite.exec('INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,10)');const o=await f.start();await f.tag(o);
 const cancel=()=>f.callTenant(f.a,1,'/api/admin/orders/'+o.id+'/cancel',{expected:'PAID',reason:'격리 NFC 검증',restock:true});assert.equal((await cancel()).status,200);assert.equal((await cancel()).status,200);assert.equal(f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity,10);assert.equal(f.sqlite.prepare('SELECT status FROM payment WHERE id=?').get(o.payment.id).status,'SUCCESS');assert.equal((await f.tag(o)).data.status,'CANCELLED');assert.equal(f.pg.calls.length,0);
});
test('customer cannot approve by passing a UID or a success flag',async t=>{
 const f=await nfcFixture(t),o=await f.start();const r=await f.callTenant('',1,'/api/payments/'+o.payment.id,{uid:'01020304',status:'SUCCESS',demo_result:'success'});assert.equal(r.data.payment.status,'PENDING');assert.equal((await f.callTenant('',1,'/api/nfc/tag',{uid:'01020304',payment_id:o.payment.id})).status,403);
 assert.equal((await f.device(1,'tag',{uid:'01020304',enroll:true})).status,409);
});

test('NFC sends encrypted push only to the paid store, once despite repeated taps',async t=>{
 const f=await nfcFixture(t),push=pushFixture(f);await push.register(f.a,1);await push.register(f.b,2);const o=await f.start();await f.tag(o);await f.tag(o);
 assert.equal(push.sent.length,1);assert.equal(push.sent[0].message.store_id,1);assert.equal(push.sent[0].message.number,1);
});

test('failed atomic approval leaves no number, stock movement or notification; same tag can retry',async t=>{
 const f=await nfcFixture(t),o=await f.start();f.sqlite.exec("CREATE TRIGGER qa_nfc_failure BEFORE UPDATE ON orders WHEN NEW.status='PAID' BEGIN SELECT RAISE(ABORT,'QA_INJECTED_FAILURE'); END;");
 assert.equal((await f.tag(o)).status,503);assert.equal(f.sqlite.prepare('SELECT status FROM payment WHERE id=?').get(o.payment.id).status,'PENDING');assert.equal(f.sqlite.prepare('SELECT count(*) n FROM order_notification').get().n,0);
 f.sqlite.exec('DROP TRIGGER qa_nfc_failure');assert.equal((await f.tag(o)).data.status,'APPROVED');assert.equal(f.sqlite.prepare('SELECT number FROM orders WHERE id=?').get(o.id).number,1);
});

test('two terminals competing for last stock cannot both approve',async t=>{
 const f=await nfcFixture(t);f.sqlite.exec('INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,1)');const firstToken=f.tokens.get(1),first=await f.start();await f.connect();const second=await f.start();
 const results=await Promise.all([f.callTenant('',1,'/api/nfc/tag',{token:firstToken,uid:'01020304',payment_id:first.payment.id}),f.tag(second)]);
 assert.deepEqual(results.map(r=>r.data.status).sort(),['APPROVED','DECLINED']);assert.equal(f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity,0);assert.equal(f.sqlite.prepare('SELECT count(*) n FROM order_notification').get().n,1);
});

test('card disabled immediately before commit cannot approve; cancellation race never duplicates',async t=>{
 const f=await nfcFixture(t),o=await f.start(),batch=f.env.DB.batch.bind(f.env.DB);let intercepted=false;
 f.env.DB.batch=async commands=>{if(commands[0]?.sql.includes("UPDATE payment SET status='SUCCESS'")){intercepted=true;f.sqlite.exec('UPDATE nfc_card SET enabled=0');}return batch(commands);};
 assert.equal((await f.tag(o)).status,409);assert.ok(intercepted);assert.equal(f.sqlite.prepare('SELECT number FROM orders WHERE id=?').get(o.id).number,null);
 f.env.DB.batch=batch;f.sqlite.exec('UPDATE nfc_card SET enabled=1');await Promise.all([f.tag(o),f.callTenant('',1,'/api/payments/'+o.payment.id,{cancel:true})]);
 const row=f.sqlite.prepare('SELECT p.status,o.number FROM payment p JOIN orders o ON p.order_id=o.id WHERE p.id=?').get(o.payment.id);assert.ok(row.status==='SUCCESS'?row.number===1:row.number===null);assert.ok(f.sqlite.prepare('SELECT count(*) n FROM order_notification').get().n<=1);
});

test('NFC revenue and cancellation reconcile in both store and headquarters reports',async t=>{
 const f=await nfcFixture(t),o=await f.start();await f.tag(o);const day=new Date(Date.now()+9*3600000).toISOString().slice(0,10),range='?from='+day+'&to='+day;
 const head=await f.callTenant(f.hq,1,'/api/account/sales'+range),store=await f.callTenant(f.a,1,'/api/admin/sales'+range);assert.equal(head.data.summary.net,5500);assert.equal(store.data.summary.net,5500);
 await f.callTenant(f.a,1,'/api/admin/orders/'+o.id+'/cancel',{expected:'PAID',reason:'격리 집계 검사',restock:false});const cancelled=await f.callTenant(f.hq,1,'/api/account/sales'+range);assert.equal(cancelled.data.summary.net,0);assert.equal(cancelled.data.summary.cancelled,5500);
});

test('an earlier failed Toss attempt must not block cancellation of a later NFC approval',async t=>{
 const f=await nfcFixture(t),o=await f.pg.start();await f.callTenant('',1,'/api/payments/'+o.payment.id,{cancel:true});
 const next=await f.callTenant('',1,'/api/orders/'+o.id+'/attempts',{key:randomUUID(),method:'nfc_test',terminal_id:f.terminals.get(1)});assert.equal(next.status,200);assert.equal((await f.tag(next.data)).data.status,'APPROVED');
 assert.equal((await f.callTenant(f.a,1,'/api/admin/orders/'+o.id+'/cancel',{expected:'PAID',reason:'격리 결제수단 변경',restock:false})).status,200);
});
