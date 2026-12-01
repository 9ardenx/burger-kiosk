import {api,app,escapeText,money,itemsHtml,notice} from './common.js?v=20261201-v1181-r2';
import {getStoreId} from './backend.js?v=20261201-v1181-r2';
import {clearCustomerSession,installIdleReturn} from './customer-session.js?v=20261201-v1181-r2';
const params=new URL(location.href).searchParams,id=params.get('order'),token=location.hash.slice(1);
const back=new URL(params.get('from')==='admin'?'admin.html':'index.html',location.href);back.searchParams.set('store',String(getStoreId()));back.searchParams.set('v','20261201-v1181-r2');
if(params.get('from')==='admin'){back.searchParams.set('workspace','store');back.hash='orders';}
document.querySelector('#back').href=back.href;
const customer=params.get('from')!=='admin';
document.querySelector('#receipt-return').href=back.href;
document.querySelector('#receipt-return').textContent=customer?'처음으로':'주문 현황으로';
if(customer){
 clearCustomerSession(getStoreId());
 installIdleReturn(()=>location.replace(back.href));
}
const date=v=>{if(!v)return '정보 없음';const d=new Date(v.includes('T')?v:v.replace(' ','T')+'Z');return Number.isNaN(d.getTime())?'정보 없음':d.toLocaleString('ko-KR',{timeZone:'Asia/Seoul',hour12:false});};
const field=(label,value)=>`<dt>${escapeText(label)}</dt><dd>${escapeText(value??'정보 없음')}</dd>`;
async function load(){
 notice();app.setAttribute('aria-busy','true');
 try{
  if(!/^[a-f0-9]{32}$/.test(id??'')||!/^[a-f0-9]{64}$/.test(token))throw new Error('보관한 결제 내역서 전체 링크로 접속해 주세요.');
  const r=await api('/api/receipts/'+id,{token}),s=r.store,a=r.approval??{},cancelled=!!r.cancelled_at;
  document.title=String(r.number).padStart(3,'0')+'번 테스트 결제 내역서';
  app.innerHTML=`<article class="statement"><h1>테스트 결제 내역서</h1><p class="info-note">${r.mode==='toss_test'?'토스 테스트 결제':r.mode==='nfc_test'?'NFC 모의결제':'모의 결제'} · 실제 출금 없음<br>실제 카드 매출전표·현금영수증이 아닙니다.</p>
   ${cancelled?'<p class="void">전액 취소 완료</p>':r.refund_status==='PENDING'?'<p class="info-note">취소 결과 확인 중 · 취소 확정 전입니다.</p>':'<p>결제 승인 · 주문 접수 완료</p>'}
   <h2>${escapeText(s.name)} · ${String(r.number).padStart(3,'0')}번</h2><dl>${field('이용 방식',r.dining_type==='TAKEOUT'?'포장':r.dining_type==='DINE_IN'?'매장':'이전 주문 · 선택 기록 없음')}${field(a.approved_at?'결제 승인 일시':'결제 요청 일시',date(a.approved_at??r.paid_at))}${cancelled?field('취소 일시',date(r.cancelled_at)):''}</dl>
   <h2>주문 내역</h2>${itemsHtml(r.items)}<div class="total"><span>최초 결제 금액</span><strong>${money(r.total)}</strong></div>
   ${cancelled?`<dl>${field('취소 금액',money(r.total))}${field('취소 후 결제 금액',money(0))}</dl>`:''}
   <h2>결제 정보</h2><dl>${field('결제 수단',a.method)}${field('카드 번호',a.card_number)}${field(r.mode==='nfc_test'?'모의 승인 식별번호':'승인번호',a.approval_number)}${field('결제 식별번호',r.id)}${field('공급가액',a.supplied_amount==null?null:money(a.supplied_amount))}${field('부가세',a.vat==null?null:money(a.vat))}${field('면세 금액',a.tax_free_amount==null?null:money(a.tax_free_amount))}</dl>
   <h2>매장·사업자 정보</h2><dl>${field('상호',s.business_name)}${field('대표자',s.business_owner)}${field('사업자등록번호',s.business_number?.replace(/^(\d{3})(\d{2})(\d{5})$/,'$1-$2-$3'))}${field('연락처',s.business_phone)}${field('주소',[s.address,s.address_detail].filter(Boolean).join(' ')||null)}</dl>
   <footer>${r.historical?'이전 주문은 거래 당시 사업자 정보가 없어, 내역서 최초 조회 시점의 매장 정보를 표시합니다.':'메뉴·가격과 매장 정보는 주문 생성 당시 기록입니다.'}<br>${r.mode==='nfc_test'?'모의 승인 식별번호는 자체 시연용 번호입니다. 실제 카드 승인번호와 세금 정보는 제공하지 않습니다.':'승인번호·세금 등 제공되지 않은 정보는 임의로 생성하지 않습니다.'} 일시는 한국 시간 기준입니다.</footer></article>
   <div class="statement-actions"><button class="primary" data-print>인쇄 / PDF 저장</button><button class="secondary" data-copy>내역서 링크 복사</button><button class="secondary" data-refresh>상태 새로고침</button></div>
   <p class="statement-help">나중에 다시 보려면 이 페이지를 북마크하거나 링크를 보관해 주세요. 링크를 아는 사람은 내역서를 볼 수 있으므로 본인만 보관해 주세요.</p>`;
 }catch(e){app.innerHTML='<p class="error-note">'+escapeText(e.message)+'</p><button class="secondary" data-refresh>다시 확인</button>';}
 finally{app.removeAttribute('aria-busy');}
}
app.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-print'))window.print();if(b.hasAttribute('data-refresh'))await load();if(b.hasAttribute('data-copy')){try{await navigator.clipboard.writeText(location.href);notice('내역서 링크를 복사했습니다. 본인만 보관해 주세요.');}catch{notice('주소창의 전체 주소를 복사하거나 북마크해 주세요.');}}});
load();
