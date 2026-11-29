import {check} from './problems.mjs';
import {storeId} from './store-context.mjs';
import {requestToss} from './toss-payments.mjs';
const sql=(db,q,...args)=>db.prepare(q).bind(...args);
const matches=(v,p)=>v&&v.paymentKey===p.payment_key&&v.orderId===p.id&&v.totalAmount===p.amount&&v.currency==='KRW';
async function note(db,p,owner,message,status='PENDING'){
 await sql(db,'UPDATE payment_refund SET last_error=?,status=? WHERE payment_id=? AND lease_owner=?',message,status,p.id,owner).run();
}
async function finish(db,p,owner){
 await db.batch([
  sql(db,`UPDATE orders SET cancelled_at=CURRENT_TIMESTAMP,cancelled_by='admin',
   cancel_reason=(SELECT reason FROM payment_refund WHERE payment_id=?),restock_on_cancel=(SELECT restock FROM payment_refund WHERE payment_id=?)
   WHERE id=? AND store_id=? AND cancelled_at IS NULL AND EXISTS(SELECT 1 FROM payment_refund WHERE payment_id=? AND status='PENDING' AND lease_owner=?)`,p.id,p.id,p.order_id,storeId(db),p.id,owner),
  sql(db,`UPDATE payment_refund SET status='CONFIRMED',confirmed_at=CURRENT_TIMESTAMP,last_error='' WHERE payment_id=? AND lease_owner=?
   AND EXISTS(SELECT 1 FROM orders WHERE id=? AND cancelled_at IS NOT NULL AND cancelled_by='admin')`,p.id,owner,p.order_id)
 ]);
}
export async function refundToss(db,env,actor,id,body,recheck=false){
 const p=await sql(db,`SELECT p.*,t.payment_key,o.status AS order_status,o.cancelled_at FROM payment p
 JOIN orders o ON o.id=p.order_id JOIN toss_checkout t ON t.payment_id=p.id
 WHERE o.id=? AND o.store_id=? AND p.status='SUCCESS' AND p.mode='toss_test'`,id,storeId(db)).first();
 if(!p){check(!recheck,'토스 테스트 결제 취소 요청을 찾을 수 없습니다.',404);return false;}
 if(p.cancelled_at)return true;
 let r=await sql(db,'SELECT * FROM payment_refund WHERE payment_id=?',p.id).first();
 if(recheck)check(r&&r.status==='PENDING','확인 중인 취소 요청이 없습니다.',409);
 else {
  check(typeof body.reason==='string'&&body.reason.trim().length>=1&&body.reason.trim().length<=200,'취소 사유를 1~200자로 입력해 주세요.');
  check(typeof body.restock==='boolean','재고 복원 여부를 선택해 주세요.');
  check(['PAID','PREPARING','READY','COMPLETED'].includes(body.expected),'취소할 주문 상태를 확인해 주세요.',409);
  if(r?.status==='PENDING')check(r.reason===body.reason.trim()&&r.restock===Number(body.restock),'처리 중인 취소 요청의 결과를 먼저 확인해 주세요.',409,'REFUND_IN_PROGRESS');
  else {
   await sql(db,`INSERT INTO payment_refund(payment_id,request_key,reason,restock,requested_by,expected_status,amount)
    SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM orders WHERE id=? AND store_id=? AND status=? AND cancelled_at IS NULL)
    ON CONFLICT(payment_id) DO UPDATE SET status='PENDING',request_key=excluded.request_key,reason=excluded.reason,restock=excluded.restock,
    requested_by=excluded.requested_by,expected_status=excluded.expected_status,requested_at=CURRENT_TIMESTAMP,last_error='',lease_owner=NULL,lease_until=0
    WHERE payment_refund.status='FAILED'`,p.id,crypto.randomUUID(),body.reason.trim(),Number(body.restock),actor.uid??'legacy-admin',body.expected,p.amount,id,storeId(db),body.expected).run();
   r=await sql(db,'SELECT * FROM payment_refund WHERE payment_id=?',p.id).first();
   check(r?.status==='PENDING','주문 상태가 변경되었습니다. 최신 상태를 확인해 주세요.',409,'ORDER_CHANGED');
   check(r.reason===body.reason.trim()&&r.restock===Number(body.restock),'다른 취소 요청이 진행 중입니다.',409,'REFUND_IN_PROGRESS');
  }
 }
 const owner=crypto.randomUUID(),now=Date.now();
 const lock=await sql(db,"UPDATE payment_refund SET lease_owner=?,lease_until=? WHERE payment_id=? AND status='PENDING' AND lease_until<?",owner,now+60000,p.id,now).run();
 if(!lock.meta.changes)return true;
 try{
  let lookup=await requestToss(env,encodeURIComponent(p.payment_key)),v=lookup.body;
  if(lookup.status!==200||!matches(v,p)){await note(db,p,owner,'취소 결과를 확인하지 못했습니다. 취소 결과 다시 확인을 눌러 주세요.');return true;}
  if(v.status==='CANCELED'&&v.balanceAmount===0){await finish(db,p,owner);return true;}
  if(v.status!=='DONE'||v.balanceAmount!==p.amount){await note(db,p,owner,'일부 취소 또는 다른 결제 상태입니다. 토스 결제내역을 확인해 주세요.');return true;}
  const response=await requestToss(env,encodeURIComponent(p.payment_key)+'/cancel',{cancelReason:r.reason},'refund-'+r.request_key);
  v=response.body;
  if(response.status!==200||!matches(v,p)||v.status!=='CANCELED'||v.balanceAmount!==0){lookup=await requestToss(env,encodeURIComponent(p.payment_key));v=lookup.status===200?lookup.body:null;}
  if(matches(v,p)&&v.status==='CANCELED'&&v.balanceAmount===0)await finish(db,p,owner);
  else if(response.status>=400&&response.status<500&&![408,409,429].includes(response.status)&&matches(v,p)&&v.status==='DONE'&&v.balanceAmount===p.amount)
   await note(db,p,owner,'토스에서 취소 요청을 거절했습니다. 결제는 유지됩니다. 토스 결제내역을 확인한 뒤 다시 요청해 주세요.','FAILED');
  else await note(db,p,owner,'취소 결과 확인 중입니다. 추가 결제 없이 취소 결과 다시 확인을 눌러 주세요.');
 }catch{
  await note(db,p,owner,'취소 결과와 주문 반영 여부를 다시 확인해야 합니다. 취소 결과 다시 확인을 눌러 주세요.');
 }finally{await sql(db,'UPDATE payment_refund SET lease_owner=NULL,lease_until=0 WHERE payment_id=? AND lease_owner=?',p.id,owner).run();}
 return true;
}
