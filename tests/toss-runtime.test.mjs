import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../sites/kiosk-api/package.json',import.meta.url));
const {Miniflare,createFetchMock}=require('miniflare'),{build}=require('esbuild');

test('v1.16 real workerd sends encrypted push requests without following redirects',async()=>{
 const {pushFixture}=await import('./push-fixture.mjs'),env={},fixture=pushFixture({env}),device=fixture.device();delete env.PUSH_FETCH;
 const bundled=await build({stdin:{contents:"import {sendPush} from './cloud/notifications.mjs';export default {async fetch(request,env){const r=await sendPush(env,env.device,{event_id:1,store_id:1});return Response.json({status:r.status});}};",resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'browser',target:'es2022'});
 const mock=createFetchMock();mock.disableNetConnect();const u=new URL(device.endpoint),pool=mock.get(u.origin);
 pool.intercept({path:u.pathname,method:'POST'}).reply(201,'');pool.intercept({path:u.pathname,method:'POST'}).reply(307,'');
 const worker=new Miniflare({modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-05-15',fetchMock:mock,bindings:{...env,device:{endpoint:device.endpoint,...device.keys}}});
 try{assert.equal((await (await worker.dispatchFetch('http://localhost')).json()).status,201);assert.equal((await (await worker.dispatchFetch('http://localhost')).json()).status,307);mock.assertNoPendingInterceptors();}finally{await worker.dispose();}
});
test('v1.16 real workerd accepts Toss requests and refuses credential-bearing redirects',async()=>{
 const bundled=await build({stdin:{contents:"import {requestToss} from './cloud/toss-payments.mjs';export default {async fetch(request,env){const action=new URL(request.url).pathname.slice(1);return Response.json(await requestToss(env,action,action==='confirm'?{paymentKey:'isolated',orderId:'isolated',amount:5000}:undefined));}};",resolveDir:process.cwd()},bundle:true,write:false,format:'esm',platform:'browser',target:'es2022'});
 const mock=createFetchMock();mock.disableNetConnect();const pool=mock.get('https://api.tosspayments.com');
 pool.intercept({path:'/v1/payments/lookup',method:'GET'}).reply(200,JSON.stringify({status:'IN_PROGRESS'}));
 pool.intercept({path:'/v1/payments/confirm',method:'POST'}).reply(200,JSON.stringify({status:'DONE'}));
 pool.intercept({path:'/v1/payments/redirect',method:'GET'}).reply(307,'');
 const worker=new Miniflare({modules:true,script:bundled.outputFiles[0].text,compatibilityDate:'2026-05-15',fetchMock:mock,bindings:{TOSS_CLIENT_KEY:'test_ck_isolated_runtime_12345',TOSS_SECRET_KEY:'test_sk_isolated_runtime_12345'}});
 try{
  assert.equal((await (await worker.dispatchFetch('http://localhost/lookup')).json()).body.status,'IN_PROGRESS');
  assert.equal((await (await worker.dispatchFetch('http://localhost/confirm')).json()).body.status,'DONE');
  const redirect=await (await worker.dispatchFetch('http://localhost/redirect')).json();assert.equal(redirect.status,307);assert.equal(redirect.body.code,'UNEXPECTED_REDIRECT');mock.assertNoPendingInterceptors();
 }finally{await worker.dispose();}
});
