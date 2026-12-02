import {api} from './backend.js?v=20261202-v1182';
import {clearCustomerSession} from './customer-session.js?v=20261202-v1182';
export async function openReceipt(id,admin=false){
 const r=await api((admin?'/api/admin/orders/':'/api/orders/')+id+'/receipt-link',{});
 const url=new URL('receipt.html',location.href);url.searchParams.set('v','20261202-v1182');url.searchParams.set('store',String(r.store_id));url.searchParams.set('order',r.order_id);
 if(admin)url.searchParams.set('from','admin');
 else clearCustomerSession(r.store_id);
 url.hash=r.token;location.assign(url.href);
}
