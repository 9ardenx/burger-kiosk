import test from 'node:test';
import assert from 'node:assert/strict';
import {tenantFixture} from './tenant-fixture.mjs';
import {tossFixture} from './toss-fixture.mjs';

const age=(f,o,seconds)=>f.sqlite.prepare("UPDATE payment SET created_at=datetime('now',?) WHERE id=?").run('-'+seconds+' seconds',o.payment.id);
test('owner refresh automatically retires expired unstarted attempts only in own store',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f),a=await pg.start(),b=await pg.start(2);age(f,a,601);age(f,b,601);
 const r=await f.callTenant(f.a,1,'/api/admin/pending-payments');assert.equal(r.status,200);assert.deepEqual(r.data.orders,[]);
 assert.equal(f.sqlite.prepare('SELECT status FROM payment WHERE id=?').get(a.payment.id).status,'FAILED');
 assert.equal(f.sqlite.prepare('SELECT status FROM payment WHERE id=?').get(b.payment.id).status,'PENDING');
 assert.equal(pg.calls.length,0);
 const order=await f.callTenant(null,1,'/api/orders/'+a.id);assert.equal(order.data.payment.expired,1);
});
test('10 minutes: late callback cannot start approval; rows remain available for audit',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f),o=await pg.start();age(f,o,600);
 const r=await pg.resolve(o);assert.equal(r.status,200);assert.equal(r.data.payment.status,'FAILED');assert.equal(r.data.number,null);
 assert.equal(pg.calls.filter(c=>c.route==='confirm').length,0);
 assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM orders WHERE id=?').get(o.id).n,1);
});
test('before 10 minutes approval works; already approved orders survive expiry',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f),o=await pg.start();age(f,o,598);
 let r=await pg.resolve(o);assert.equal(r.data.payment.status,'SUCCESS');const number=r.data.number;
 age(f,o,700);r=await pg.resolve(o,{cancel:true});assert.equal(r.data.number,number);assert.equal(r.data.payment.status,'SUCCESS');
 assert.equal(pg.calls.filter(c=>c.route==='confirm').length,1);
});
test('unknown approval is retained, scoped to owner, then reconciled without a new charge',async t=>{
 const f=await tenantFixture(t),pg=tossFixture(f),o=await pg.start();
 f.sqlite.prepare("UPDATE toss_checkout SET payment_key=?,confirm_started=1 WHERE payment_id=?").run(pg.callback(o).paymentKey,o.payment.id);age(f,o,601);
 pg.setHook(()=>{throw Error('isolated outage');});
 let r=await pg.resolve(o,{});assert.equal(r.data.payment.status,'PENDING');assert.equal(r.data.number,null);
 let list=await f.callTenant(f.a,1,'/api/admin/pending-payments');assert.equal(list.status,200);assert.equal(list.data.orders[0].id,o.id);assert.ok(!JSON.stringify(list.data).includes(pg.callback(o).paymentKey));
 assert.equal((await f.callTenant(f.b,1,'/api/admin/pending-payments')).status,403);
 assert.equal((await f.callTenant(f.staff,2,'/api/admin/pending-payments')).status,403);
 assert.equal((await f.callTenant(f.b,2,'/api/admin/pending-payments/'+o.payment.id,{})).status,404);
 pg.setHook(null);pg.records.set(pg.callback(o).paymentKey,{...pg.callback(o),totalAmount:o.total,balanceAmount:o.total,currency:'KRW',status:'DONE'});
 r=await f.callTenant(f.a,1,'/api/admin/pending-payments/'+o.payment.id,{});assert.equal(r.status,200);assert.equal(r.data.order.payment.status,'FAILED');
 assert.equal(pg.calls.filter(c=>c.route==='confirm').length,0);assert.equal(pg.calls.filter(c=>c.route.endsWith('/cancel')).length,1);
 list=await f.callTenant(f.a,1,'/api/admin/pending-payments');assert.deepEqual(list.data.orders,[]);
});
