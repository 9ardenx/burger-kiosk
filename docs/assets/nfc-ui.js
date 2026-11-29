import {api,escapeText as esc,notice} from './common.js?v=20261130-v119';
import {getStoreId} from './backend.js?v=20261130-v119';
let download=null;
export function nfcView(data){return `<div class="heading"><h1>NFC 모의결제</h1><p>시연용 카드를 태그해 테스트 승인합니다. 실제 출금이나 토스 승인은 발생하지 않습니다.</p></div>
 <section class="panel"><h2>고객 결제수단</h2><label class="check-line"><input type="checkbox" data-nfc-enabled ${data.enabled?'checked':''}>이 매장에서 NFC 모의결제 사용</label><p class="muted">단말기와 테스트 카드를 등록한 뒤 켜 주세요. 기존 토스 테스트 결제도 계속 사용할 수 있습니다.</p></section>
 <section class="panel"><h2>단말기 연결</h2><form id="nfc-create"><label>단말기 이름<input name="name" required maxlength="40" placeholder="예: 계산대 NFC 1번"></label><button class="primary">연결 파일 만들기</button></form>
 ${download?'<p><button class="secondary" data-nfc-download>연결 파일 다시 받기</button></p>':''}<p>받은 연결 파일을 라즈베리파이의 실행 프로그램에 지정합니다. 매장번호는 파일에 포함됩니다. 파일에는 단말기 전용 권한이 있으므로 공유 저장소에 올리지 마세요.</p><p><a href="https://github.com/9ardenx/burger-kiosk/blob/main/hardware/nfc/README.md" target="_blank" rel="noopener">장비·설치 안내</a></p></section>
 <section class="panel"><h2>연결된 단말기</h2>${data.terminals.map(t=>`<div class="nfc-device"><strong>${esc(t.name)}</strong><span>${t.revoked?'연결 해제됨':t.last_seen>Date.now()-15000?'연결됨':'오프라인'}</span>${!t.revoked?`<button class="danger-outline" data-nfc-revoke="${t.id}">연결 해제</button>
 ${t.enroll_until>Date.now()?`<p class="info-note">카드 등록 대기: ${esc(t.enroll_label)} · 단말기에 카드를 태그해 주세요. 최대 2분 후 종료됩니다.</p>`:''}
 <form class="nfc-enroll" data-terminal="${t.id}"><label>테스트 카드 이름<input name="label" required maxlength="40" placeholder="승인용 카드"></label><label>태그 결과<select name="outcome"><option value="APPROVED">테스트 승인</option><option value="DECLINED">테스트 거절</option></select></label><button class="secondary">다음 태그를 카드로 등록</button></form>`:''}</div>`).join('')||'<p>등록된 단말기가 없습니다.</p>'}<button class="secondary" data-nfc-refresh>연결·카드 상태 새로고침</button></section>
 <section class="panel"><h2>테스트 카드</h2>${data.cards.map(c=>`<div class="nfc-card"><strong>${esc(c.label)}</strong><span>${c.outcome==='APPROVED'?'승인용':'거절용'} · ${c.enabled?'사용 중':'중지'}</span><button class="secondary" data-nfc-card="${c.id}" data-enabled="${c.enabled?'0':'1'}">${c.enabled?'사용 중지':'다시 사용'}</button></div>`).join('')||'<p>단말기에서 읽은 테스트 카드만 등록됩니다. 실제 카드번호는 저장하지 않습니다.</p>'}</section>`;}
function saveConfig(){if(!download)return;const blob=new Blob([JSON.stringify(download,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='nfc-device.private.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export async function nfcAction(event,refresh){
 const form=event.type==='submit'?event.target:null,b=event.target.closest('button'),toggle=event.target.matches('[data-nfc-enabled]')?event.target:null;
 if(form?.id==='nfc-create'){
  event.preventDefault();const token=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-',''),name=new FormData(form).get('name');const result=await api('/api/admin/nfc',{action:'create',name,token});download={api_origin:'https://burger-kiosk-9ardenx-api.epicowl12.chatgpt.site',store_id:getStoreId(),terminal_id:result.id,token};saveConfig();await refresh();notice('연결 파일을 다운로드했습니다. 라즈베리파이에만 보관해 주세요.');return true;
 }
 if(form?.matches('.nfc-enroll')){event.preventDefault();const d=new FormData(form);await api('/api/admin/nfc',{action:'enroll',id:form.dataset.terminal,label:d.get('label'),outcome:d.get('outcome')});await refresh();return true;}
 if(toggle){await api('/api/admin/nfc',{action:'settings',enabled:toggle.checked});await refresh();return true;}
 if(b?.hasAttribute('data-nfc-download')){saveConfig();return true;}
 if(b?.hasAttribute('data-nfc-refresh')){await refresh();return true;}
 if(b?.hasAttribute('data-nfc-revoke')){if(!confirm('이 단말기의 연결을 해제할까요? 대기 중인 NFC 결제는 중단되며 기존 주문은 보존됩니다.'))return true;await api('/api/admin/nfc',{action:'revoke',id:b.dataset.nfcRevoke});await refresh();return true;}
 if(b?.hasAttribute('data-nfc-card')){await api('/api/admin/nfc',{action:'card',id:b.dataset.nfcCard,enabled:b.dataset.enabled==='1'});await refresh();return true;}return false;
}
export function clearNfcDownload(){download=null;}
