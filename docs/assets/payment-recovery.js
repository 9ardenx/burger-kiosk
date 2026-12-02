import {api} from './backend.js?v=20261202-v1182';
export const WAIT_MS=600000;
export const RECOVERY_KEY='burger-kiosk.payment-recovery.v1182';
export const customerSessionKey=id=>'burger-kiosk.cloud.v1.customer'+(String(id)==='1'?'':'.'+id);
export const pendingState=s=>!!s&&(s.page==='pending'||!!s.callback);
export function paymentDeadline(record,now=Date.now()){
 const p=record?.payment;
 if(Number.isFinite(p?.expires)&&Number.isFinite(p?.server_time))return now+Math.max(0,p.expires-p.server_time);
 const created=Date.parse((record?.created_at??'').replace(' ','T')+'Z');
 return Number.isFinite(created)?created+WAIT_MS:now+WAIT_MS;
}
export function recoveryItems(storage=localStorage){try{const v=JSON.parse(storage.getItem(RECOVERY_KEY));return Array.isArray(v)?v:[];}catch{return [];}}
export function archivePayment(store,state,storage=localStorage,sessions=sessionStorage){
 if(!state.paymentId||!state.orderId)return;
 const items=recoveryItems(storage),customer=sessions.getItem(customerSessionKey(store));
 if(!customer)throw Error('결제 확인 정보를 보관하지 못했습니다. 점주에게 문의해 주세요.');
 const entry={store:Number(store),orderId:state.orderId,paymentId:state.paymentId,callback:state.callback,customer};
 storage.setItem(RECOVERY_KEY,JSON.stringify([...items.filter(x=>x.paymentId!==entry.paymentId||x.store!==entry.store),entry]));
}
let draining=false;
export async function drainPaymentRecovery(store){
 if(draining)return;draining=true;
 try{for(const item of recoveryItems().filter(x=>x.store===Number(store)).slice(0,5)){
  try{
   const record=await api('/api/payments/'+item.paymentId,{...item.callback?.data,cancel:true},undefined,item.store,{customerToken:item.customer,signal:AbortSignal.timeout(12000)});
   if(record.payment?.status!=='PENDING')localStorage.setItem(RECOVERY_KEY,JSON.stringify(recoveryItems().filter(x=>x.store!==item.store||x.paymentId!==item.paymentId)));
  }catch{/* Preserve the outbox. The owner can also reconcile through the server. */}
 }}finally{draining=false;}
}
