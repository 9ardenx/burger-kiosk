import {check} from './problems.mjs';
import {storeId} from './store-context.mjs';
import {receiptInsert} from './receipts.mjs';
const sql=(db,q,...a)=>db.prepare(q).bind(...a);
const hash=async v=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)))].map(b=>b.toString(16).padStart(2,'0')).join('');
const name=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=40;
const ownerExists=`EXISTS(SELECT 1 FROM staff_account a JOIN store_member m ON m.uid=a.uid WHERE a.uid=t.owner_uid AND a.enabled=1 AND m.store_id=t.store_id AND m.enabled=1 AND m.role='OWNER' AND m.setup_required=0)`;
async function owner(db,actor){check(!actor.legacy&&await sql(db,"SELECT 1 FROM store_member WHERE store_id=? AND uid=? AND enabled=1 AND role='OWNER' AND setup_required=0",storeId(db),actor.uid).first(),'첫 설정을 마친 해당 매장 점주만 NFC 단말기를 관리할 수 있습니다.',403,'ROLE_FORBIDDEN');}
async function authenticate(db,body){
 check(typeof body.token==='string'&&/^[a-f0-9]{64}$/.test(body.token),'NFC 단말기 연결을 확인해 주세요.',403,'NFC_UNLINKED');
 const t=await sql(db,`SELECT t.* FROM nfc_terminal t WHERE t.token_hash=? AND t.store_id=? AND t.revoked=0 AND ${ownerExists}`,await hash(body.token),storeId(db)).first();check(t,'NFC 단말기 권한이 해제되었습니다.',403,'NFC_UNLINKED');return t;
}
async function expire(db){
 await db.batch([
  sql(db,`UPDATE payment SET status='FAILED' WHERE status='PENDING' AND mode='nfc_test' AND id IN(
   SELECT c.payment_id FROM nfc_checkout c JOIN nfc_terminal t ON t.id=c.terminal_id WHERE t.store_id=? AND c.phase='WAITING'
   AND(c.expires<=? OR t.revoked=1 OR NOT ${ownerExists} OR NOT EXISTS(SELECT 1 FROM nfc_settings WHERE store_id=t.store_id AND enabled=1)))`,storeId(db),Date.now()),
  sql(db,`UPDATE nfc_checkout SET phase='EXPIRED',notice='결제 시간이 지났거나 단말기 사용이 중지되었습니다. 다시 결제해 주세요.' WHERE phase='WAITING' AND payment_id IN(SELECT p.id FROM payment p JOIN orders o ON o.id=p.order_id WHERE o.store_id=? AND p.status='FAILED')`,storeId(db))
 ]);
}
export async function nfcPublic(db){
 const setting=await sql(db,'SELECT enabled FROM nfc_settings WHERE store_id=?',storeId(db)).first();if(!setting?.enabled)return {enabled:false,terminals:[]};
 const {results}=await sql(db,`SELECT t.id,t.name,t.last_seen FROM nfc_terminal t WHERE t.store_id=? AND t.revoked=0 AND ${ownerExists} ORDER BY t.rowid`,storeId(db)).all();
 return {enabled:true,terminals:results.map(({last_seen,...t})=>({...t,online:last_seen>Date.now()-15000}))};
}
export async function nfcAdmin(db,actor,body){
 await owner(db,actor);
 if(body){
  if(body.action==='settings'){check(typeof body.enabled==='boolean','사용 여부를 선택해 주세요.');await sql(db,'INSERT INTO nfc_settings(store_id,enabled) VALUES(?,?) ON CONFLICT(store_id) DO UPDATE SET enabled=excluded.enabled',storeId(db),Number(body.enabled)).run();}
  else if(body.action==='create'){
   check(name(body.name)&&typeof body.token==='string'&&/^[a-f0-9]{64}$/.test(body.token),'단말기 이름과 연결 정보를 확인해 주세요.');
   const digest=await hash(body.token),existing=await sql(db,'SELECT id,store_id,owner_uid,revoked FROM nfc_terminal WHERE token_hash=?',digest).first();
   if(existing){check(existing.store_id===storeId(db)&&existing.owner_uid===actor.uid&&!existing.revoked,'이미 사용한 단말기 연결 정보입니다.',409);return {id:existing.id};}
   const id=crypto.randomUUID();await sql(db,'INSERT INTO nfc_terminal(id,store_id,owner_uid,name,token_hash) VALUES(?,?,?,?,?)',id,storeId(db),actor.uid,body.name.trim(),digest).run();return {id};
  }else if(body.action==='enroll'||body.action==='revoke'){
   const t=await sql(db,'SELECT id FROM nfc_terminal WHERE id=? AND store_id=? AND revoked=0',body.id,storeId(db)).first();check(t,'연결된 단말기를 찾을 수 없습니다.',404);
   if(body.action==='revoke')await sql(db,'UPDATE nfc_terminal SET revoked=1,enroll_until=0 WHERE id=?',t.id).run();
   else {check(name(body.label)&&['APPROVED','DECLINED'].includes(body.outcome),'테스트 카드 이름과 승인 결과를 선택해 주세요.');
    check(!await sql(db,"SELECT 1 FROM nfc_checkout WHERE terminal_id=? AND phase='WAITING' AND expires>?",t.id,Date.now()).first(),'결제 대기가 끝난 뒤 카드를 등록해 주세요.',409);
    await sql(db,'UPDATE nfc_terminal SET enroll_until=?,enroll_label=?,enroll_outcome=? WHERE id=?',Date.now()+120000,body.label.trim(),body.outcome,t.id).run();}
  }else if(body.action==='card'){
   check(typeof body.enabled==='boolean','카드 사용 여부를 확인해 주세요.');await sql(db,'UPDATE nfc_card SET enabled=? WHERE id=? AND store_id=?',Number(body.enabled),body.id,storeId(db)).run();
  }else check(false,'지원하지 않는 NFC 설정입니다.');
 }
 await expire(db);const publicState=await nfcPublic(db);
 const terminals=(await sql(db,'SELECT id,name,revoked,last_seen,enroll_until,enroll_label FROM nfc_terminal WHERE store_id=? ORDER BY rowid DESC',storeId(db)).all()).results;
 const cards=(await sql(db,'SELECT id,label,outcome,enabled FROM nfc_card WHERE store_id=? ORDER BY rowid DESC',storeId(db)).all()).results;
 return {enabled:publicState.enabled,terminals,cards};
}
async function terminalJob(db,t){return sql(db,`SELECT c.payment_id,p.amount,c.expires FROM nfc_checkout c JOIN payment p ON p.id=c.payment_id WHERE c.terminal_id=? AND c.phase='WAITING' AND p.status='PENDING' ORDER BY p.rowid LIMIT 1`,t.id).first();}
export async function pollNfc(db,body){
 const t=await authenticate(db,body);await expire(db);await sql(db,'UPDATE nfc_terminal SET last_seen=? WHERE id=?',Date.now(),t.id).run();
 return {terminal:{id:t.id,name:t.name},enrollment:t.enroll_until>Date.now()?{label:t.enroll_label,outcome:t.enroll_outcome,expires:t.enroll_until}:null,job:await terminalJob(db,t),server_time:Date.now()};
}
export async function beginNfc(db,customer,id,ticket,terminalId){
 await expire(db);const o=await sql(db,'SELECT * FROM orders WHERE id=? AND customer=? AND store_id=?',id,customer,storeId(db)).first();check(o,'주문을 찾을 수 없습니다.',404);
 if(o.status!=='PENDING_PAYMENT'||o.cancelled_at)return;
 if(await sql(db,'SELECT 1 FROM payment WHERE id=?',ticket).first())return;
 const t=await sql(db,`SELECT t.id FROM nfc_terminal t WHERE t.id=? AND t.store_id=? AND t.revoked=0 AND t.last_seen>? AND t.enroll_until<? AND ${ownerExists} AND EXISTS(SELECT 1 FROM nfc_settings WHERE store_id=t.store_id AND enabled=1)`,terminalId,storeId(db),Date.now()-15000,Date.now()).first();
 check(t,'NFC 단말기를 연결하고 카드 등록을 마친 뒤 다시 시도해 주세요.',409,'NFC_OFFLINE');
 check(!await terminalJob(db,t),'이 단말기에서 다른 주문이 결제 중입니다. 잠시 후 다시 시도해 주세요.',409,'NFC_BUSY');
 try{await db.batch([
  sql(db,`INSERT INTO payment(id,order_id,amount,status,mode) SELECT ?,id,total,'PENDING','nfc_test' FROM orders WHERE id=? AND status='PENDING_PAYMENT' AND cancelled_at IS NULL`,ticket,id),
  sql(db,"INSERT INTO nfc_checkout(payment_id,terminal_id,expires) SELECT id,?,? FROM payment WHERE id=? AND mode='nfc_test'",t.id,Date.now()+90000,ticket)
 ]);}catch(e){if(/UNIQUE/.test(String(e.message)+' '+String(e.cause?.message)))check(false,'결제 요청이 이미 진행 중입니다. 결과를 확인하거나 잠시 후 다시 시도해 주세요.',409,'NFC_BUSY');throw e;}
}
export async function resolveNfc(db,customer,id,body){
 const p=await sql(db,`SELECT p.order_id FROM payment p JOIN orders o ON o.id=p.order_id WHERE p.id=? AND p.mode='nfc_test' AND o.customer=? AND o.store_id=?`,id,customer,storeId(db)).first();if(!p)return null;
 await expire(db);if(body.cancel===true)await db.batch([
  sql(db,"UPDATE payment SET status='FAILED' WHERE id=? AND status='PENDING'",id),
  sql(db,"UPDATE nfc_checkout SET phase='CANCELLED',notice='NFC 모의결제를 중단했습니다.' WHERE payment_id=? AND phase='WAITING' AND EXISTS(SELECT 1 FROM payment WHERE id=? AND status='FAILED')",id,id)
 ]);return p.order_id;
}
async function decline(db,id,message){await db.batch([
 sql(db,"UPDATE payment SET status='FAILED' WHERE id=? AND status='PENDING'",id),
 sql(db,"UPDATE nfc_checkout SET phase='DECLINED',notice=? WHERE payment_id=? AND phase='WAITING' AND EXISTS(SELECT 1 FROM payment WHERE id=? AND status='FAILED')",message,id,id)
]);}
export async function tagNfc(db,body){
 const t=await authenticate(db,body);await expire(db);
 check(typeof body.uid==='string'&&/^(?:[a-fA-F0-9]{8}|[a-fA-F0-9]{14}|[a-fA-F0-9]{20})$/.test(body.uid),'시연용 NFC 카드 식별정보를 확인해 주세요.');
 const uidHash=await hash(storeId(db)+':'+body.uid.toLowerCase());
 if(body.enroll===true){
  check(t.enroll_until>Date.now(),'관리자에서 테스트 카드 등록을 먼저 눌러 주세요.',409);
  const result=await db.batch([
   sql(db,`INSERT INTO nfc_card(id,store_id,uid_hash,label,outcome) SELECT ?,?,?,enroll_label,enroll_outcome FROM nfc_terminal WHERE id=? AND enroll_until>? ON CONFLICT(store_id,uid_hash) DO UPDATE SET label=excluded.label,outcome=excluded.outcome,enabled=1`,crypto.randomUUID(),storeId(db),uidHash,t.id,Date.now()),
   sql(db,'UPDATE nfc_terminal SET enroll_until=0 WHERE id=?',t.id)
  ]);check(result[0].meta.changes,'카드 등록 시간이 지났습니다.',409);return {status:'ENROLLED',message:'테스트 카드 등록 완료'};
 }
 check(typeof body.payment_id==='string'&&/^[a-f0-9]{32}$/.test(body.payment_id),'결제 요청을 확인해 주세요.');
 const id=body.payment_id,p=await sql(db,`SELECT p.*,c.phase,c.uid_hash,c.approval_id,o.number,o.cancelled_at FROM nfc_checkout c JOIN payment p ON p.id=c.payment_id JOIN orders o ON o.id=p.order_id WHERE c.payment_id=? AND c.terminal_id=? AND o.store_id=?`,id,t.id,storeId(db)).first();check(p,'이 단말기의 결제 요청이 아닙니다.',404);
 if(p.status==='SUCCESS'){check(p.uid_hash===uidHash,'이미 처리한 결제입니다.',409);return {status:p.cancelled_at?'CANCELLED':'APPROVED',approval_id:p.approval_id,number:p.number,test:true};}
 if(p.status!=='PENDING'||p.phase!=='WAITING')return {status:'DECLINED',message:'결제 요청이 종료되었습니다.',test:true};
 const card=await sql(db,'SELECT outcome FROM nfc_card WHERE store_id=? AND uid_hash=? AND enabled=1',storeId(db),uidHash).first();
 if(!card||card.outcome!=='APPROVED'){await decline(db,id,!card?'등록되지 않았거나 중지된 테스트 카드입니다.':'승인 거절용 테스트 카드입니다.');return {status:'DECLINED',message:'NFC 테스트 승인 거절',test:true};}
 const approval='NFC-TEST-'+id,approvedAt=new Date().toISOString();
 try{await db.batch([
  sql(db,`UPDATE payment SET status='SUCCESS' WHERE id=? AND status='PENDING' AND EXISTS(SELECT 1 FROM nfc_checkout c JOIN nfc_terminal t ON t.id=c.terminal_id JOIN nfc_settings s ON s.store_id=t.store_id WHERE c.payment_id=? AND c.phase='WAITING' AND c.expires>? AND t.revoked=0 AND s.enabled=1 AND ${ownerExists} AND EXISTS(SELECT 1 FROM nfc_card WHERE store_id=t.store_id AND uid_hash=? AND enabled=1 AND outcome='APPROVED'))`,id,id,Date.now(),uidHash),
  sql(db,`UPDATE orders SET status='PAID',number=(SELECT coalesce(max(number),0)+1 FROM orders WHERE store_id=?) WHERE id=? AND status='PENDING_PAYMENT' AND cancelled_at IS NULL AND EXISTS(SELECT 1 FROM payment WHERE id=? AND status='SUCCESS')`,storeId(db),p.order_id,id),
  sql(db,"UPDATE nfc_checkout SET phase='APPROVED',uid_hash=?,approval_id=? WHERE payment_id=? AND phase='WAITING' AND EXISTS(SELECT 1 FROM payment WHERE id=? AND status='SUCCESS')",uidHash,approval,id,id),
  receiptInsert(db,p.order_id,true),
  sql(db,`UPDATE order_receipt SET payment_snapshot=coalesce(payment_snapshot,?) WHERE order_id=? AND EXISTS(SELECT 1 FROM payment WHERE id=? AND status='SUCCESS')`,JSON.stringify({approved_at:approvedAt,method:'NFC 모의카드',approval_number:approval}),p.order_id,id)
 ]);}catch(e){if(/NFC_SALE_CHANGED|STOCK_UNAVAILABLE|PROMOTION_CHANGED/.test(String(e.message)+' '+String(e.cause?.message))){await decline(db,id,'가격·품절·재고가 변경되어 승인하지 않았습니다. 장바구니를 다시 확인해 주세요.');return {status:'DECLINED',message:'판매 상태 변경으로 테스트 승인 거절',test:true};}throw e;}
 const done=await sql(db,'SELECT p.status,o.number,c.approval_id,c.uid_hash FROM payment p JOIN orders o ON o.id=p.order_id JOIN nfc_checkout c ON c.payment_id=p.id WHERE p.id=?',id).first();
 check(done.status==='SUCCESS'&&done.number!==null&&done.uid_hash===uidHash,'승인이 완료되지 않았습니다. 결제 결과를 다시 확인해 주세요.',409);return {status:'APPROVED',approval_id:done.approval_id,number:done.number,test:true};
}
