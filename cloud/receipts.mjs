import {check} from './problems.mjs';
import {storeId} from './store-context.mjs';
const sql=(db,q,...args)=>db.prepare(q).bind(...args);
export function receiptInsert(db,id,historical=false){
 const token=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','');
 return sql(db,`INSERT OR IGNORE INTO order_receipt(order_id,access_token,store_snapshot,historical)
 SELECT o.id,?,json_object('id',s.id,'name',s.name,'address',s.address,'address_detail',s.address_detail,
 'business_name',s.business_name,'business_number',s.business_number,'business_owner',s.business_owner,'business_phone',s.business_phone),?
 FROM orders o JOIN store s ON s.id=o.store_id WHERE o.id=? AND o.store_id=?`,token,Number(historical),id,storeId(db));
}
// Only explicitly allowed fields are retained. A provider's unexpected full PAN is never stored.
export function approvalSnapshot(record){
 const text=(value,max=100)=>typeof value==='string'?value.slice(0,max):null;
 const n=value=>Number.isSafeInteger(value)&&value>=0?value:null;
 const digits=String(record.card?.number??'').replace(/\D/g,'');
 const tax=[record.suppliedAmount,record.vat,record.taxFreeAmount];
 const taxOK=tax.every(v=>n(v)!==null)&&tax.reduce((a,b)=>a+b,0)===record.totalAmount;
 return {approved_at:text(record.approvedAt),method:text(record.method),approval_number:text(record.card?.approveNo),
 card_number:digits.length>=4?'**** **** **** '+digits.slice(-4):null,
 installment_months:n(record.card?.installmentPlanMonths),
 supplied_amount:taxOK?record.suppliedAmount:null,vat:taxOK?record.vat:null,tax_free_amount:taxOK?record.taxFreeAmount:null};
}
export function saveApproval(db,orderId,record){return sql(db,'UPDATE order_receipt SET payment_snapshot=coalesce(payment_snapshot,?) WHERE order_id=?',JSON.stringify(approvalSnapshot(record)),orderId);}
export async function receiptLink(db,id,customer){
 const order=await sql(db,`SELECT id FROM orders WHERE id=? AND store_id=? AND number IS NOT NULL ${customer?'AND customer=?':''}`,id,storeId(db),...(customer?[customer]:[])).first();
 check(order,'결제가 완료된 주문을 찾을 수 없습니다.',404);
 // Older orders have no historical business snapshot. Label the fallback honestly.
 await receiptInsert(db,id,true).run();
 const row=await sql(db,'SELECT access_token FROM order_receipt WHERE order_id=?',id).first();
 return {order_id:id,store_id:storeId(db),token:row.access_token};
}
export async function readReceipt(db,id,body){
 check(typeof body.token==='string'&&/^[a-f0-9]{64}$/.test(body.token),'내역서 링크를 확인해 주세요.',404);
 const row=await sql(db,`SELECT r.store_snapshot,r.payment_snapshot,r.historical,o.id,o.number,o.total,o.created_at,o.dining_type,o.cancelled_at,
 p.mode,p.created_at AS paid_at,r2.status AS refund_status
 FROM order_receipt r JOIN orders o ON o.id=r.order_id JOIN payment p ON p.order_id=o.id AND p.status='SUCCESS'
 LEFT JOIN payment_refund r2 ON r2.payment_id=p.id
 WHERE o.id=? AND o.store_id=? AND r.access_token=? AND o.number IS NOT NULL`,id,storeId(db),body.token).first();
 check(row,'내역서를 찾을 수 없습니다. 보관한 전체 링크를 확인해 주세요.',404);
 const lines=(await sql(db,`SELECT i.name,i.quantity,i.price,i.choice_snapshot,i.promotion,
 (SELECT json_group_array(json_object('name',x.name,'option_price',x.option_price)) FROM order_item_option x WHERE x.item_id=i.id) AS extras
 FROM order_item i WHERE i.order_id=? ORDER BY i.rowid`,id).all()).results;
 const {store_snapshot,payment_snapshot,...order}=row;
 return {...order,store:JSON.parse(store_snapshot),approval:payment_snapshot?JSON.parse(payment_snapshot):null,
 items:lines.map(({choice_snapshot,extras,promotion,...line})=>({...line,promotion:promotion?JSON.parse(promotion):null,options:[...JSON.parse(choice_snapshot),...JSON.parse(extras)]}))};
}
