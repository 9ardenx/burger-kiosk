export const DEVICE_STORE_KEY='burger-kiosk.device-store.v114';
export function validStoreId(value){return /^[1-9]\d{0,8}$/.test(String(value??''));}
export function readDeviceStore(storage){
 let value;try{value=JSON.parse((storage??localStorage).getItem(DEVICE_STORE_KEY));}catch{return null;}
 if(!value||!Number.isInteger(value.storeId)||!validStoreId(value.storeId)||typeof value.storeName!=='string'||!value.storeName.trim()||!Number.isFinite(value.linkedAt))return null;
 const base={version:value.version,storeId:value.storeId,storeName:value.storeName,linkedAt:value.linkedAt};
 if(value.version===1)return base;
 if(value.version!==2||!['kiosk','admin','display'].includes(value.role))return null;
 if(value.role==='display'&&!/^[a-f0-9]{64}$/.test(value.displayToken??''))return null;
 return {...base,role:value.role,...(value.role==='display'?{displayToken:value.displayToken}:{})};
}
export function writeDeviceStore(store,storage){
 if(!validStoreId(store.id)||typeof store.name!=='string'||!store.name.trim())throw new Error('연결할 매장을 다시 선택해 주세요.');
 const binding={version:1,storeId:Number(store.id),storeName:store.name,linkedAt:Date.now()};
 try{storage??=localStorage;storage.setItem(DEVICE_STORE_KEY,JSON.stringify(binding));if(readDeviceStore(storage)?.storeId!==binding.storeId)throw new Error();}
 catch{throw new Error('이 기기에 매장을 저장할 수 없습니다. 브라우저의 사이트 데이터 저장을 허용한 뒤 다시 시도해 주세요.');}
 return binding;
}
export function removeDeviceStore(storage=localStorage){storage.removeItem(DEVICE_STORE_KEY);if(storage.getItem(DEVICE_STORE_KEY)!==null)throw new Error('기기 연결을 해제하지 못했습니다. 다시 시도해 주세요.');}
export function deviceRole(binding){return binding?(binding.role??'kiosk'):null;}
export function deviceEntry(binding){
 const role=deviceRole(binding),version='20261201-v1181-r2';
 if(role==='admin')return './admin.html?store='+binding.storeId+'&workspace=store&v='+version;
 if(role==='display')return './display.html?store='+binding.storeId+'&v='+version;
 return role==='kiosk'?'./?v='+version:'./setup.html?v='+version;
}
export function writeDeviceRole(store,role,displayToken='',storage=localStorage){
 if(!validStoreId(store.id)||typeof store.name!=='string'||!store.name.trim()||!['kiosk','admin','display'].includes(role)||role==='display'&&!/^[a-f0-9]{64}$/.test(displayToken))throw new Error('매장과 기기 용도를 다시 선택해 주세요.');
 const binding={version:2,storeId:Number(store.id),storeName:store.name,linkedAt:Date.now(),role,...(role==='display'?{displayToken}:{})};
 try{storage.setItem(DEVICE_STORE_KEY,JSON.stringify(binding));const saved=readDeviceStore(storage);if(!saved||Object.entries(binding).some(([k,v])=>saved[k]!==v))throw new Error();}
 catch{throw new Error('이 브라우저에 기기 설정을 저장할 수 없습니다. 사이트 데이터 저장을 허용해 주세요.');}return binding;
}
export function customerStore(binding,url){if(binding)return deviceRole(binding)==='kiosk'?binding.storeId:null;const id=new URL(url).searchParams.get('store');return validStoreId(id)?Number(id):null;}
export function portalStores(account){return account?.legacy?[]:(account?.stores??[]).filter(s=>account.platform_role==='HQ'?s.membership_role==='OWNER':['OWNER','STAFF'].includes(s.role));}
export function setupStores(account){return portalStores(account).filter(s=>(s.role==='OWNER'||s.membership_role==='OWNER')&&!s.setup_required);}
