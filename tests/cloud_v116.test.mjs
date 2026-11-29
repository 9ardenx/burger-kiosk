import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {tenantFixture} from './tenant-fixture.mjs';
import {workspaceRoute} from '../docs/assets/workspace.js';
import {portalStores,setupStores} from '../docs/assets/device-store.js';
import {invitationLink} from '../docs/assets/invitation-link.js';
const ok=r=>{assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
const invite=(f,email='invite@example.test',role='OWNER')=>f.callTenant(f.b,2,'/api/admin/accounts/invite',{email,role});
const accept=(f,token,id)=>f.callTenant(token,1,'/api/account/accept-invitation',{id});
const profile={address:'경기도 용인시 처인구 모현읍 외대로 81',address_detail:'1층',locality:'모현읍',revision:0,business_name:'검증용 매장',business_number:'123-45-67890',business_owner:'임시 점주',business_phone:'031-123-4567'};
test('v1.16 invitation sends Firebase email link without exposing recipient or tokens in public context',async t=>{
 const f=await tenantFixture(t),sent=[];f.env.INVITATION_FETCH=async(url,r)=>{sent.push({url,body:JSON.parse(r.body)});return Response.json({email:'invite@example.test'});};
 const d=ok(await invite(f));assert.equal(d.mail.status,'SENT');assert.equal(sent.length,1);assert.equal(sent[0].body.requestType,'EMAIL_SIGNIN');assert.equal(sent[0].body.canHandleCodeInApp,true);
 const url=new URL(sent[0].body.continueUrl);assert.equal(url.origin,'https://9ardenx.github.io');assert.equal(url.pathname,'/burger-kiosk/join.html');assert.equal(url.searchParams.get('invite'),d.invitation_id);assert.equal(url.searchParams.has('email'),false);
 const preview=ok(await f.call('/api/invitations/'+d.invitation_id));assert.equal(preview.store.id,2);assert.equal(JSON.stringify(preview).includes('invite@example.test'),false);
 const pending=ok(await f.callTenant(f.b,2,'/api/admin/accounts')).invitations[0];assert.equal(pending.mail_status,'SENT');assert.ok(pending.mail_sent_at);
});
test('v1.16 verified invitee explicitly accepts only that store, completes setup once, and cannot read other business data',async t=>{
 const f=await tenantFixture(t),token=f.identity('invited','invite@example.test'),d=ok(await invite(f));
 assert.equal((await f.callTenant(token,2,'/api/account')).status,403);
 ok(await accept(f,token,d.invitation_id));let account=ok(await f.callTenant(token,2,'/api/account'));assert.deepEqual(account.stores.map(s=>s.id),[2]);assert.equal(account.stores[0].setup_required,1);
 assert.equal(workspaceRoute(account,{tab:'orders',storeId:2,freshLogin:true}).tab,'storeinfo');assert.equal(setupStores(account).length,0);
 const before=JSON.stringify(f.sqlite.prepare('SELECT * FROM menu ORDER BY id').all());
 assert.equal((await f.callTenant(token,2,'/api/admin/store-profile',{...profile,business_number:''})).status,400);assert.equal((await f.callTenant(token,1,'/api/admin/store-profile')).status,403);
 const saved=ok(await f.callTenant(token,2,'/api/admin/store-profile',profile)).store;assert.equal(saved.business_number,'1234567890');assert.equal(saved.business_phone,'0311234567');
 account=ok(await f.callTenant(token,2,'/api/account'));assert.equal(account.stores[0].setup_required,0);assert.equal(setupStores(account).length,1);
 ok(await accept(f,token,d.invitation_id));assert.equal(ok(await f.callTenant(token,2,'/api/account')).stores[0].setup_required,0);
 assert.equal(f.sqlite.prepare("SELECT count(*) n FROM account_audit WHERE action='INVITE_ACCEPT'").get().n,1);assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM menu ORDER BY id').all()),before);
});
test('v1.16 expired, revoked, unverified, wrong-email, disabled-account and staff escalations are refused',async t=>{
 const f=await tenantFixture(t),d=ok(await invite(f)),good=f.identity('new','invite@example.test');
 assert.equal((await accept(f,f.identity('wrong','wrong@example.test'),d.invitation_id)).status,403);
 assert.equal((await accept(f,f.identity('unverified','invite@example.test',{}, {emailVerified:false}),d.invitation_id)).status,403);
 assert.equal((await f.callTenant(f.staff,2,'/api/admin/accounts/resend',{id:d.invitation_id})).status,403);
 assert.equal((await f.callTenant(f.a,1,'/api/admin/accounts/resend',{id:d.invitation_id})).status,404);
 f.sqlite.exec("INSERT INTO staff_account(uid,email,enabled) VALUES('new','invite@example.test',0)");assert.equal((await accept(f,good,d.invitation_id)).status,403);
 f.sqlite.exec("UPDATE staff_account SET enabled=1 WHERE uid='new'");
 ok(await f.callTenant(f.b,2,'/api/admin/accounts/revoke',{id:d.invitation_id}));assert.equal((await accept(f,good,d.invitation_id)).status,410);
 const e=ok(await invite(f,'expired@example.test'));f.sqlite.prepare('UPDATE store_invitation SET expires=0 WHERE id=?').run(e.invitation_id);assert.equal((await accept(f,f.identity('expired','expired@example.test'),e.invitation_id)).status,410);
 assert.equal(f.sqlite.prepare("SELECT count(*) n FROM store_member WHERE uid IN ('new','wrong','unverified','expired')").get().n,0);
});
test('v1.16 mail quota/network failures retain retryable invitations and do not claim mail delivery',async t=>{
 const f=await tenantFixture(t);f.env.INVITATION_FETCH=async()=>Response.json({error:{message:'QUOTA_EXCEEDED'}},{status:400});
 const d=ok(await invite(f));assert.equal(d.mail.status,'FAILED');assert.match(d.mail.message,/5통/);assert.equal((await f.callTenant(f.b,2,'/api/admin/accounts/resend',{id:d.invitation_id})).status,429);
 f.sqlite.prepare('UPDATE store_invitation SET mail_attempted_at=0 WHERE id=?').run(d.invitation_id);
 let sends=0;f.env.INVITATION_FETCH=async()=>{sends++;return Response.json({});};
 const responses=await Promise.all([f.callTenant(f.b,2,'/api/admin/accounts/resend',{id:d.invitation_id}),f.callTenant(f.b,2,'/api/admin/accounts/resend',{id:d.invitation_id})]);assert.deepEqual(responses.map(x=>x.status).sort(),[200,429]);assert.equal(sends,1);
 f.env.INVITATION_FETCH=async()=>{throw Error('transport failure');};assert.equal(ok(await invite(f,'network@example.test')).mail.status,'FAILED');
});
test('v1.16 franchise retry sends one invitation and preserves copied menus, existing photos and orders',async t=>{
 const f=await tenantFixture(t);let sends=0;f.env.INVITATION_FETCH=async()=>{sends++;return Response.json({});};
 const before=JSON.stringify(f.sqlite.prepare('SELECT * FROM menu WHERE store_id=1 ORDER BY id').all()),body={key:randomUUID(),owner_email:'branch@example.test',source_store_id:1,address_pending:true};
 const results=await Promise.all([f.callTenant(f.hq,1,'/api/account/stores',body),f.callTenant(f.hq,1,'/api/account/stores',body)]);assert.equal(ok(results[0]).store.id,ok(results[1]).store.id);assert.equal(sends,1);
 assert.equal(f.sqlite.prepare("SELECT count(*) n FROM store_invitation WHERE email='branch@example.test'").get().n,1);assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM menu WHERE store_id=1 ORDER BY id').all()),before);
});
test('v1.16 stale business form does not clear onboarding; existing owners can keep their profile and credentials',async t=>{
 const f=await tenantFixture(t),d=ok(await invite(f)),token=f.identity('new','invite@example.test');ok(await accept(f,token,d.invitation_id));
 ok(await f.callTenant(f.b,2,'/api/admin/store-profile',{address:profile.address,revision:0}));
 assert.equal((await f.callTenant(token,2,'/api/admin/store-profile',profile)).status,409);assert.equal(ok(await f.callTenant(token,2,'/api/account')).stores[0].setup_required,1);
 assert.equal(ok(await f.callTenant(f.b,2,'/api/account')).stores[0].setup_required,0);ok(await f.callTenant(token,2,'/api/admin/store-profile',{...profile,revision:1}));
 assert.equal(ok(await f.callTenant(f.b,2,'/api/account')).stores[0].role,'OWNER');
});
test('v1.16 legacy invitations still work; revoked membership cannot be revived by replaying an accepted invitation',async t=>{
 const f=await tenantFixture(t),old=randomUUID(),token=f.identity('old','old@example.test');f.sqlite.prepare("INSERT INTO store_invitation(id,store_id,email,role,created_by,expires) VALUES(?,2,'old@example.test','OWNER','owner-b',?)").run(old,Date.now()+60000);
 assert.equal(ok(await f.callTenant(token,2,'/api/account')).stores[0].setup_required,0);
 f.sqlite.exec("UPDATE store_member SET enabled=0 WHERE uid='old'");assert.equal((await accept(f,token,old)).status,403);
});
test('v1.16 portal lists own branches; headquarters lists direct stores only; link parsing never trusts email or redirect destination',()=>{
 const hq={platform_role:'HQ',stores:[{id:1,role:'HQ',membership_role:'OWNER'},{id:2,role:'HQ'}]};assert.deepEqual(portalStores(hq).map(s=>s.id),[1]);assert.deepEqual(setupStores(hq).map(s=>s.id),[1]);
 const owner={platform_role:'USER',stores:[{id:2,role:'OWNER',setup_required:1}]};assert.deepEqual(portalStores(owner).map(s=>s.id),[2]);assert.deepEqual(setupStores(owner),[]);
 const id=randomUUID(),url='https://site.test/join.html?invite='+id+'&mode=signIn&oobCode=sample&email=ignored';assert.deepEqual(invitationLink(url),{id,code:'sample'});
 assert.deepEqual(invitationLink('https://site.test/join.html?mode=signIn&oobCode=sample&continueUrl='+encodeURIComponent('https://site.test/join.html?invite='+id)),{id,code:'sample'});
 assert.equal(invitationLink('https://site.test/join.html?invite=not-valid').id,null);
});
