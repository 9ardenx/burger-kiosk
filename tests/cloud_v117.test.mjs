import test from 'node:test';
import assert from 'node:assert/strict';
import {tenantFixture} from './tenant-fixture.mjs';
import {tossFixture} from './toss-fixture.mjs';
import {approvalSnapshot} from '../cloud/receipts.mjs';
const cancel=(f,o,body={},store=1,actor=f.a)=>f.callTenant(actor,store,'/api/admin/orders/'+o.id+'/cancel',{expected:'PAID',reason:'격리 테스트 취소',restock:true,...body});
const checkRefund=(f,o)=>f.callTenant(f.a,1,'/api/admin/orders/'+o.id+'/refund-check',{});
const approved=async(t,stock=true)=>{const f=await tenantFixture(t),pg=tossFixture(f);if(stock)f.sqlite.exec('INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,10)');const o=await pg.start();const r=await pg.resolve(o);assert.equal(r.data.number,1);return {f,pg,o:r.data};};
const qty=f=>f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity;
const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10),period='?from='+today+'&to='+today;

test('T17-01 approval snapshot masks a full card number and never invents tax',()=>{
 const a=approvalSnapshot({totalAmount:5500,method:'카드',card:{number:'1234567812345678',approveNo:'000001'},suppliedAmount:5000,vat:500,taxFreeAmount:0});
 assert.equal(a.card_number,'**** **** **** 5678');assert.equal(a.vat,500);assert.ok(!JSON.stringify(a).includes('12345678'));
 assert.equal(approvalSnapshot({totalAmount:5500,suppliedAmount:5000,vat:600,taxFreeAmount:0}).vat,null);
});
test('T17-02 receipt link requires paid order ownership; token and store are both checked',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f),o=await pg.start();
 assert.equal((await f.callTenant(null,1,'/api/orders/'+o.id+'/receipt-link',{})).status,404);
 await pg.resolve(o);
 assert.equal((await f.callTenant(null,1,'/api/orders/'+o.id+'/receipt-link',{},'other-customer-000000')).status,404);
 const link=await f.callTenant(null,1,'/api/orders/'+o.id+'/receipt-link',{});assert.equal(link.status,200);assert.match(link.data.token,/^[a-f0-9]{64}$/);
 const url='/api/receipts/'+o.id;
 assert.equal((await f.callTenant(null,1,url,{token:'a'.repeat(64)})).status,404);
 assert.equal((await f.callTenant(null,2,url,{token:link.data.token})).status,404);
 const view=await f.callTenant(null,1,url,{token:link.data.token},'a-new-browser-session-001');assert.equal(view.status,200);assert.equal(view.data.total,5500);
 assert.ok(!JSON.stringify(view.data).includes('test-payment-'));assert.ok(!JSON.stringify(view.data).includes('access_token'));
 assert.equal((await f.callTenant(f.b,1,'/api/admin/orders/'+o.id+'/receipt-link',{})).status,403);
 assert.equal((await f.callTenant(f.hq,1,'/api/admin/orders/'+o.id+'/receipt-link',{})).data.token,link.data.token);
});
test('T17-03 receipt retains order-time business and menu snapshots after edits; legacy is labeled',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f);f.sqlite.exec("UPDATE store SET business_name='주문 당시 상호',business_number='1234567890' WHERE id=1");
 const o=await pg.start();await pg.resolve(o);
 f.sqlite.exec("UPDATE menu SET name='나중 메뉴',base_price=9999 WHERE id=1; UPDATE store SET business_name='나중 상호' WHERE id=1");
 const link=(await f.callTenant(null,1,'/api/orders/'+o.id+'/receipt-link',{})).data;
 let r=(await f.callTenant(null,1,'/api/receipts/'+o.id,link)).data;
 assert.equal(r.store.business_name,'주문 당시 상호');assert.equal(r.items[0].name,'클래식버거');assert.equal(r.items[0].price,5500);assert.equal(r.historical,0);
 f.sqlite.prepare('DELETE FROM order_receipt WHERE order_id=?').run(o.id);
 const old=(await f.callTenant(null,1,'/api/orders/'+o.id+'/receipt-link',{})).data;
 r=(await f.callTenant(null,1,'/api/receipts/'+o.id,old)).data;assert.equal(r.historical,1);assert.equal(r.store.business_name,'나중 상호');assert.equal(r.approval,null);
});
test('T17-04 full refund updates order, both sales reports and actual stock once',async t=>{
 const {f,pg,o}=await approved(t);assert.equal(qty(f),9);
 const r=await cancel(f,o);assert.equal(r.status,200);assert.equal(r.data.order.status,'CANCELLED');assert.equal(r.data.order.refund.status,'CONFIRMED');assert.equal(qty(f),10);
 await cancel(f,o);assert.equal(qty(f),10);assert.equal(pg.calls.filter(c=>c.route.endsWith('/cancel')).length,1);
 assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM inventory_movement WHERE kind='RETURN'").get().n,1);
 assert.equal(f.sqlite.prepare('SELECT status FROM payment WHERE id=?').get(o.payment.id).status,'SUCCESS');
 const local=(await f.callTenant(f.a,1,'/api/admin/sales'+period)).data,hq=(await f.callTenant(f.hq,1,'/api/account/sales'+period)).data;
 assert.equal(local.summary.net,0);assert.equal(hq.summary.net,0);assert.equal(hq.summary.approved,5500);assert.equal(hq.summary.cancelled,5500);
 const link=(await f.callTenant(null,1,'/api/orders/'+o.id+'/receipt-link',{})).data;
 assert.ok((await f.callTenant(null,1,'/api/receipts/'+o.id,link)).data.cancelled_at);
});
test('T17-05 prepared/completed refund may retain consumed stock',async t=>{
 const {f,o}=await approved(t);
 for(const expected of ['PAID','PREPARING','READY'])assert.equal((await f.callTenant(f.a,1,'/api/admin/orders/'+o.id,{expected})).status,200);
 const r=await cancel(f,o,{expected:'COMPLETED',restock:false});assert.equal(r.data.order.status,'CANCELLED');assert.equal(qty(f),9);
});
test('T17-06 pending refund blocks kitchen, keeps revenue/stock and safely reconciles',async t=>{
 const {f,pg,o}=await approved(t);pg.setHook(()=>{throw new Error('offline');});
 const r=await cancel(f,o);assert.equal(r.data.order.status,'PAID');assert.equal(r.data.order.refund.status,'PENDING');assert.equal(qty(f),9);
 assert.equal((await f.callTenant(f.a,1,'/api/admin/orders/'+o.id,{expected:'PAID'})).status,409);
 assert.equal((await f.callTenant(f.a,1,'/api/admin/sales'+period)).data.summary.net,5500);
 assert.equal((await cancel(f,o,{restock:false})).status,409);
 pg.setHook(null);assert.equal((await checkRefund(f,o)).data.order.status,'CANCELLED');assert.equal(qty(f),10);
});
test('T17-07 provider canceled but response lost; lookup reconciles without duplicate cancellation',async t=>{
 const {f,pg,o}=await approved(t);
 pg.setHook(route=>{if(route.endsWith('/cancel')){const value=pg.records.get(route.slice(0,-7));value.status='CANCELED';value.balanceAmount=0;throw new Error('lost response');}});
 assert.equal((await cancel(f,o)).data.order.status,'CANCELLED');assert.equal(qty(f),10);
 await cancel(f,o);assert.equal(pg.calls.filter(c=>c.route.endsWith('/cancel')).length,1);
});
test('T17-08 duplicate concurrent requests share one provider cancellation',async t=>{
 const {f,pg,o}=await approved(t);await Promise.all([cancel(f,o),cancel(f,o)]);
 assert.equal(qty(f),10);assert.equal(pg.calls.filter(c=>c.route.endsWith('/cancel')).length,1);
 assert.ok(pg.calls.find(c=>c.route.endsWith('/cancel')).idempotency.startsWith('refund-'));
});
test('T17-09 definitive refusal preserves paid order and permits retry',async t=>{
 const {f,pg,o}=await approved(t);pg.setHook(route=>route.endsWith('/cancel')?Response.json({code:'FORBIDDEN_REQUEST'},{status:403}):null);
 const r=await cancel(f,o);assert.equal(r.data.order.refund.status,'FAILED');assert.equal(r.data.order.status,'PAID');assert.equal(qty(f),9);
 pg.setHook(null);assert.equal((await cancel(f,o)).data.order.status,'CANCELLED');
});
test('T17-10 mismatched and partial provider records never become full refund',async t=>{
 const {f,pg,o}=await approved(t),value=pg.records.get(pg.callback(o).paymentKey);
 value.orderId='other-order';assert.equal((await cancel(f,o)).data.order.refund.status,'PENDING');assert.equal(qty(f),9);
 value.orderId=o.payment.id;value.status='PARTIAL_CANCELED';value.balanceAmount=2500;
 assert.equal((await checkRefund(f,o)).data.order.status,'PAID');assert.equal(qty(f),9);assert.equal(pg.calls.filter(c=>c.route.endsWith('/cancel')).length,0);
});
test('T17-11 DB failure after provider refund rolls back stock and retries from provider result',async t=>{
 const {f,pg,o}=await approved(t),batch=f.env.DB.batch;let fail=true;
 f.env.DB.batch=async commands=>{if(fail&&commands.some(c=>c.sql.includes("SET status='CONFIRMED'"))){fail=false;throw new Error('isolated transaction outage');}return batch(commands);};
 const r=await cancel(f,o);assert.equal(r.data.order.status,'PAID');assert.equal(r.data.order.refund.status,'PENDING');assert.equal(qty(f),9);
 assert.equal((await checkRefund(f,o)).data.order.status,'CANCELLED');assert.equal(qty(f),10);assert.equal(pg.calls.filter(c=>c.route.endsWith('/cancel')).length,1);
});
test('T17-12 other store, staff, stale state and invalid input cannot refund',async t=>{
 const {f,pg,o}=await approved(t);
 assert.equal((await cancel(f,o,{},1,f.b)).status,403);
 assert.equal((await cancel(f,o,{},2,f.b)).status,404);
 assert.equal((await cancel(f,o,{},2,f.staff)).status,403);
 assert.equal((await cancel(f,o,{reason:''})).status,400);
 await f.callTenant(f.a,1,'/api/admin/orders/'+o.id,{expected:'PAID'});
 assert.equal((await cancel(f,o)).status,409);assert.equal(pg.calls.filter(c=>c.route.endsWith('/cancel')).length,0);
});
test('T17-13 approved provider fields survive cancellation changing provider tax values',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f),o=await pg.start(),c=pg.callback(o);
 const value={...c,totalAmount:o.total,balanceAmount:o.total,status:'DONE',currency:'KRW',approvedAt:'2026-11-30T00:00:00+09:00',method:'카드',card:{number:'1234567812345678',approveNo:'777001'},suppliedAmount:5000,vat:500,taxFreeAmount:0};pg.records.set(c.paymentKey,value);await pg.resolve(o);
 const link=(await f.callTenant(null,1,'/api/orders/'+o.id+'/receipt-link',{})).data;
 const before=(await f.callTenant(null,1,'/api/receipts/'+o.id,link)).data;assert.equal(before.approval.vat,500);assert.equal(before.approval.approval_number,'777001');
 value.suppliedAmount=0;value.vat=0;await cancel(f,o);
 const after=(await f.callTenant(null,1,'/api/receipts/'+o.id,link)).data;assert.deepEqual(after.approval,before.approval);
 assert.ok(!f.sqlite.prepare('SELECT payment_snapshot FROM order_receipt WHERE order_id=?').get(o.id).payment_snapshot.includes('12345678'));
});
test('T17-14 failure inside final DB batch rolls back cancel and inventory together',async t=>{
 const {f,o}=await approved(t);f.sqlite.exec("CREATE TRIGGER test_refund_outage BEFORE UPDATE OF status ON payment_refund WHEN NEW.status='CONFIRMED' BEGIN SELECT RAISE(ABORT,'TEST_OUTAGE'); END");
 assert.equal((await cancel(f,o)).data.order.status,'PAID');assert.equal(qty(f),9);assert.equal(f.sqlite.prepare("SELECT count(*) n FROM inventory_movement WHERE kind='RETURN'").get().n,0);
 f.sqlite.exec('DROP TRIGGER test_refund_outage');assert.equal((await checkRefund(f,o)).data.order.status,'CANCELLED');assert.equal(qty(f),10);
});
