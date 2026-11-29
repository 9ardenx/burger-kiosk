import {api,beginLogout} from './backend.js?v=20261130-v117-r2';
import {configureAccountAuth,signInEmail,sendPasswordReset,rememberAccount} from './account-client.js?v=20261130-v117-r2';
import {logoutNotifications} from './notifications.js?v=20261130-v117-r2';
import {readDeviceStore,writeDeviceStore,removeDeviceStore,setupStores,portalStores} from './device-store.js?v=20261130-v117-r2';
import {app,escapeText as esc,notice} from './common.js?v=20261130-v117-r2';
let connected=readDeviceStore(),identity=null,session=null,busy=false,ready=false,reset=false,selection=null;
const previousToken=beginLogout();
function render(){
 const stores=portalStores(identity),selected=stores.find(s=>s.id===selection),canKiosk=setupStores(identity).some(s=>s.id===selection);
 const intro='<p class="steps-note">점주 로그인 · 내 매장 시작</p><h1>매장 시작</h1>';
 if(!identity)app.innerHTML=`<section class="panel">${intro}<p>로그인한 계정에 연결된 매장의 관리자 화면 또는 고객용 키오스크를 선택합니다.</p><h2>${reset?'비밀번호 찾기':'점주 계정으로 로그인'}</h2><form id="setup-login"><label>이메일<input type="email" name="email" required maxlength="254" autocomplete="username"></label>${reset?'':'<label>비밀번호<input type="password" name="password" required autocomplete="current-password"></label>'}<button class="primary wide" ${ready?'':'disabled'}>${reset?'재설정 메일 보내기':'로그인하고 내 매장 열기'}</button></form><div class="account-links"><button class="text-btn" data-reset-mode>${reset?'로그인으로 돌아가기':'비밀번호를 잊으셨나요?'}</button><a class="text-btn" href="./join.html?v=20261130-v117-r2">초대메일로 가입 안내</a></div>${connected?'<p><a class="text-btn" href="./?v=20261130-v117-r2">연결된 고객 화면으로 돌아가기</a></p>':''}</section>`;
 else app.innerHTML=`<section class="panel">${intro}<p class="account-email">${esc(identity.email)}</p>${stores.length?`<form id="setup-connect">${stores.length===1?`<span class="setup-role">${identity.platform_role==='HQ'?'내 직영점':'내 매장'}</span><strong class="selected-store">${esc(selected.name)}</strong><input type="hidden" name="store" value="${selected.id}">`:`<label>${identity.platform_role==='HQ'?'운영 권한이 있는 직영점':'연결된 내 매장'}<select name="store" id="setup-store">${stores.map(s=>`<option value="${s.id}" ${s.id===selection?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`}
 ${selected.setup_required?'<p class="info-note">먼저 매장·사업자 설정을 완료해 주세요. 그다음 고객용 키오스크를 연결할 수 있습니다.</p>':'<p>관리자 화면은 현재 로그인으로 들어갑니다. 키오스크를 선택하면 이 기기에 매장을 저장하고 관리자 로그인을 해제합니다.</p>'}
 <div class="store-choice"><button type="button" class="secondary" data-open-manager>${selected.setup_required?'매장·사업자 설정':'이 매장 관리자'}</button><button class="primary" ${canKiosk?'':'disabled'}>이 매장 키오스크</button></div>${selected.role==='STAFF'?'<p class="muted">직원 계정은 주문 관리 화면을 이용할 수 있습니다.</p>':''}</form>`:'<p>연결된 운영 매장이 없습니다. 본사에 점주 등록을 요청해 주세요.</p>'}
 ${identity.platform_role==='HQ'?'<p><button class="text-btn" data-open-hq>본사 관리로 이동</button></p>':''}<button class="text-btn" data-other-account>다른 계정으로 로그인</button>${connected&&setupStores(identity).some(s=>s.id===connected.storeId)?'<p><button class="danger-outline" data-unlink>이 기기 키오스크 연결 해제</button></p>':''}</section>`;
 app.inert=busy;
}
const freshAccount=()=>api('/api/account',undefined,session?.idToken);
function clearCustomerDrafts(){for(const key of Object.keys(sessionStorage))if(key.startsWith('burger-kiosk-session-v1')||key.startsWith('burger-kiosk.cloud.v1.customer'))sessionStorage.removeItem(key);}
async function run(task){if(busy)return;busy=true;app.inert=true;notice();try{await task();}catch(error){if(error.status===401){identity=null;session=null;render();}notice(error.message);}finally{busy=false;app.inert=false;}}
document.addEventListener('submit',event=>{
 const form=event.target;if(!['setup-login','setup-connect'].includes(form.id))return;event.preventDefault();void run(async()=>{
  const data=new FormData(form);
  if(form.id==='setup-login'){
   if(reset){await sendPasswordReset(data.get('email'));notice('가입된 이메일이면 재설정 안내가 발송됩니다. 받은편지함·스팸함을 확인해 주세요.');return;}
   const password=data.get('password');form.elements.password.value='';session=await signInEmail(data.get('email'),password);
   try{identity=await freshAccount();}catch(error){session=null;throw error;}
   const stores=portalStores(identity),requested=Number(new URL(location.href).searchParams.get('store'));selection=stores.find(s=>s.id===requested)?.id??stores[0]?.id??null;render();return;
  }
  const selected=Number(data.get('store'));identity=await freshAccount();
  if(!setupStores(identity).some(s=>s.id===selected)){render();throw new Error('선택한 매장의 점주 권한과 첫 설정 완료 여부를 확인해 주세요.');}
  const catalog=await api('/api/menu',undefined,undefined,selected);
  if(connected&&connected.storeId!==selected&&!confirm('이 기기의 주문 매장을 '+catalog.store.name+'으로 변경할까요? 진행 중인 장바구니는 새 매장으로 옮겨지지 않습니다.'))return;
  writeDeviceStore(catalog.store);await logoutNotifications(previousToken||session.idToken).catch(()=>{});clearCustomerDrafts();session=null;identity=null;beginLogout();location.replace('./?v=20261130-v117-r2');
 });
});
document.addEventListener('change',event=>{if(event.target.id==='setup-store'){selection=Number(event.target.value);render();}});
document.addEventListener('click',event=>{
 const button=event.target.closest('button');if(!button||busy)return;
 if(button.hasAttribute('data-reset-mode')){reset=!reset;notice();render();}
 if(button.hasAttribute('data-other-account')){identity=null;session=null;notice();render();}
 if(button.hasAttribute('data-open-manager')||button.hasAttribute('data-open-hq'))void run(async()=>{
  identity=await freshAccount();const hq=button.hasAttribute('data-open-hq'),store=portalStores(identity).find(s=>s.id===selection);
  if(hq?identity.platform_role!=='HQ':!store)throw new Error('계정의 매장 권한이 변경되었습니다. 다시 로그인해 주세요.');
  rememberAccount(session);const url=new URL('admin.html',location.href);url.searchParams.set('v','20261130-v117-r2');url.searchParams.set('workspace',hq?'hq':'store');if(store)url.searchParams.set('store',store.id);url.hash=hq?'hqhome':store.setup_required?'storeinfo':'orders';session=null;location.replace(url.href);
 });
 if(button.hasAttribute('data-unlink'))void run(async()=>{
  identity=await freshAccount();connected=readDeviceStore();if(connected&&!setupStores(identity).some(s=>s.id===connected.storeId))throw new Error('연결된 매장의 운영 권한이 필요합니다.');
  if(!confirm('이 기기의 키오스크 연결을 해제할까요? 매장의 메뉴·사진·주문은 그대로 유지됩니다.'))return;
  removeDeviceStore();clearCustomerDrafts();connected=null;render();notice('기기 연결을 해제했습니다.');
 });
});
window.addEventListener('pagehide',()=>{session=null;identity=null;});window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
render();void run(async()=>{const config=await api('/api/auth/config');configureAccountAuth(config);if(!config.enabled)throw new Error('점주 이메일 로그인을 사용할 수 없습니다. 본사에 문의해 주세요.');ready=true;render();});
