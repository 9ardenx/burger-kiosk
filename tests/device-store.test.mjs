import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const m=await import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../docs/assets/device-store.js',import.meta.url))).toString('base64'));
const memory=()=>{const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};};
test('device binding persists only public store metadata and survives a new read',()=>{
 const s=memory(),value=m.writeDeviceStore({id:2,name:'B매장',password:'not-stored',token:'not-stored',email:'not-stored'},s);
 assert.deepEqual(m.readDeviceStore(s),value);assert.deepEqual(Object.keys(value).sort(),['linkedAt','storeId','storeName','version']);
 m.removeDeviceStore(s);assert.equal(m.readDeviceStore(s),null);
});
test('unconfigured root requires setup; explicit public links stay temporary; linked store wins',()=>{
 assert.equal(m.customerStore(null,'https://example.test/'),null);
 for(const id of ['0','-1','invalid','01','1000000000'])assert.equal(m.customerStore(null,'https://example.test/?store='+id),null);
 assert.equal(m.customerStore(null,'https://example.test/?store=2'),2);
 assert.equal(m.customerStore({storeId:1},'https://example.test/?store=2'),1);
});
test('corrupt and future-version bindings never fall back to a default store',()=>{
 const s=memory();for(const v of ['bad','null',JSON.stringify({version:2,storeId:1}),JSON.stringify({version:1,storeId:-1,storeName:'X',linkedAt:1})]){s.setItem(m.DEVICE_STORE_KEY,v);assert.equal(m.readDeviceStore(s),null);}
 assert.equal(m.readDeviceStore({getItem(){throw Error('blocked');}}),null);
 assert.throws(()=>m.writeDeviceStore({id:1,name:'A'},{setItem(){throw Error('quota');}}),/저장할 수 없습니다/);
 assert.throws(()=>m.writeDeviceStore({id:1,name:'A'},{setItem(){},getItem(){return null;}}),/저장할 수 없습니다/);
});
test('setup offers owners and headquarters only, never legacy or staff accounts',()=>{
 const stores=[{id:1,role:'OWNER'},{id:2,role:'STAFF'}];assert.deepEqual(m.setupStores({platform_role:'USER',stores}).map(s=>s.id),[1]);
 assert.equal(m.setupStores({platform_role:'HQ',stores}).length,0);assert.deepEqual(m.setupStores({platform_role:'HQ',stores:[{id:1,role:'HQ',membership_role:'OWNER'},{id:2,role:'HQ'}]}).map(s=>s.id),[1]);assert.equal(m.setupStores({legacy:true,stores}).length,0);
});
test('device roles persist their store, strip credentials and select the correct entry',()=>{
 const s=memory();for(const role of ['kiosk','admin','display']){
  const v=m.writeDeviceRole({id:2,name:'B매장',email:'not-stored',password:'not-stored'},role,'a'.repeat(64),s);
  assert.deepEqual(m.readDeviceStore(s),v);assert.equal(m.deviceRole(v),role);assert.equal(JSON.stringify(v).includes('not-stored'),false);
  assert.equal('displayToken' in v,role==='display');assert.match(m.deviceEntry(v),role==='admin'?/admin.html\?store=2/:role==='display'?/display.html\?store=2/:/^\.\/\?v=/);
  assert.equal(m.customerStore(v,'https://example.test/?store=1'),role==='kiosk'?2:null);
 }
 const legacy=m.writeDeviceStore({id:1,name:'기존 매장'},s);assert.equal(m.deviceRole(legacy),'kiosk');assert.equal(m.customerStore(legacy,'https://example.test/?store=2'),1);
 assert.match(m.deviceEntry(null),/setup.html/);
 assert.throws(()=>m.writeDeviceRole({id:1,name:'A'},'display','invalid',s));assert.throws(()=>m.writeDeviceRole({id:1,name:'A'},'admin','',{setItem(){throw Error('quota');}}));
 for(const role of ['unknown',null]){s.setItem(m.DEVICE_STORE_KEY,JSON.stringify({version:2,role,storeId:1,storeName:'A',linkedAt:1}));assert.equal(m.readDeviceStore(s),null);}
});
