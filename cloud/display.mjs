import {check} from './problems.mjs';
import {storeId} from './store-context.mjs';
const sql=(db,q,...args)=>db.prepare(q).bind(...args);
async function tokenHash(body){
 check(typeof body.token==='string'&&/^[a-f0-9]{64}$/.test(body.token),'전광판을 다시 연결해 주세요.',403,'DISPLAY_UNLINKED');
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body.token));return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
export async function pairDisplay(db,actor,body,revoke=false){
 check(!actor.legacy,'점주 이메일 계정으로 로그인해 주세요.',403);
 const owner=await sql(db,"SELECT 1 FROM store_member WHERE store_id=? AND uid=? AND enabled=1 AND role='OWNER' AND setup_required=0",storeId(db),actor.uid).first();
 check(owner,'첫 설정을 마친 해당 매장 점주만 전광판을 연결할 수 있습니다.',403,'ROLE_FORBIDDEN');
 const hash=await tokenHash(body);
 if(revoke){await sql(db,'UPDATE display_device SET revoked=1 WHERE token_hash=? AND store_id=?',hash,storeId(db)).run();return {ok:true};}
 await sql(db,'INSERT OR IGNORE INTO display_device(token_hash,store_id,owner_uid) VALUES(?,?,?)',hash,storeId(db),actor.uid).run();
 const d=await sql(db,'SELECT store_id,owner_uid,revoked FROM display_device WHERE token_hash=?',hash).first();
 check(d.store_id===storeId(db)&&d.owner_uid===actor.uid&&!d.revoked,'다른 기기 연결 정보입니다. 다시 설정해 주세요.',409,'DISPLAY_UNLINKED');return {ok:true};
}
export async function displayOrders(db,body){
 const hash=await tokenHash(body);
 const d=await sql(db,`SELECT s.id,s.name FROM display_device d JOIN store s ON s.id=d.store_id
 JOIN staff_account a ON a.uid=d.owner_uid AND a.enabled=1
 JOIN store_member m ON m.uid=d.owner_uid AND m.store_id=d.store_id AND m.enabled=1 AND m.role='OWNER' AND m.setup_required=0
 WHERE d.token_hash=? AND d.store_id=? AND d.revoked=0 AND s.enabled=1`,hash,storeId(db)).first();
 check(d,'전광판 연결 또는 매장 권한이 해제되었습니다. 점주가 다시 설정해 주세요.',403,'DISPLAY_UNLINKED');
 const {results}=await sql(db,`SELECT o.number,o.status FROM orders o WHERE o.store_id=? AND o.number IS NOT NULL AND o.cancelled_at IS NULL
 AND o.status IN ('PAID','PREPARING','READY')
 AND NOT EXISTS(SELECT 1 FROM payment_refund r JOIN payment p ON p.id=r.payment_id WHERE p.order_id=o.id AND r.status='PENDING')
 ORDER BY o.number`,storeId(db)).all();
 // Only pickup numbers leave this read-only endpoint; no order IDs, items, payments or customer data.
 return {store:d,preparing:results.filter(r=>r.status!=='READY').map(r=>r.number),ready:results.filter(r=>r.status==='READY').map(r=>r.number),server_time:Date.now()};
}
