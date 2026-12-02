import {pendingState,drainPaymentRecovery} from './payment-recovery.js?v=20261202-v1182';
import {api,beginLogout} from './backend.js?v=20261202-v1182';
import {configureAccountAuth,signInEmail,sendPasswordReset,rememberAccount} from './account-client.js?v=20261202-v1182';
import {logoutNotifications} from './notifications.js?v=20261202-v1182';
import {readDeviceStore,writeDeviceRole,removeDeviceStore,setupStores,portalStores,deviceRole,deviceEntry} from './device-store.js?v=20261202-v1182';
import {app,escapeText as esc,notice} from './common.js?v=20261202-v1182';
let connected=readDeviceStore(),identity=null,session=null,busy=false,ready=false,reset=false,selection=null;
const previousToken=beginLogout(),names={kiosk:'매장 키오스크',admin:'관리자 화면',display:'주문 전광판'};
function render(){
 const stores=portalStores(identity),selected=stores.find(s=>s.id===selection),canPair=setupStores(identity).some(s=>s.id===selection);
 const intro='<p class="steps-note">로그인 · 매장 선택 · 기기 용도 설정</p><h1>내 매장 시작</h1>';
 const current=connected?`<p class="device-summary">현재 이 브라우저: <strong>${esc(connected.storeName)} · ${names[deviceRole(connected)]}</strong></p>`:'';
 if(!identity)app.innerHTML=`<section class="panel">${intro}<p>내 매장의 키오스크·관리자·전광판 중 이 기기에서 사용할 화면을 선택합니다.</p>${current}<h2>${reset?'비밀번호 찾기':'점주 계정으로 로그인'}</h2><form id="setup-login"><label>이메일<input type="email" name="email" required maxlength="254" autocomplete="username"></label>${reset?'':'<label>비밀번호<input type="password" name="password" required autocomplete="current-password"></label>'}<button class="primary wide" ${ready?'':'disabled'}>${reset?'재설정 메일 보내기':'로그인하고 내 매장 열기'}</button></form><div class="account-links"><button class="text-btn" data-reset-mode>${reset?'로그인으로 돌아가기':'비밀번호를 잊으셨나요?'}</button><a class="text-btn" href="./join.html?v=20261202-v1182">초대메일로 가입 안내</a></div>${connected?`<p><a class="text-btn" href="${deviceEntry(connected)}">설정된 화면으로 돌아가기</a></p>`:''}</section>`;
 else app.innerHTML=`<section class="panel">${intro}<p class="account-email">${esc(identity.email)}</p>${current}${stores.length?`<form id="setup-connect">${stores.length===1?`<span class="setup-role">${identity.platform_role==='HQ'?'내 직영점':'내 매장'}</span><strong class="selected-store">${esc(selected.name)}</strong><input type="hidden" name="store" value="${selected.id}">`:`<label>${identity.platform_role==='HQ'?'운영 권한이 있는 직영점':'연결된 내 매장'}<select name="store" id="setup-store">${stores.map(s=>`<option value="${s.id}" ${s.id===selection?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label>`}
 ${selected.setup_required?'<p class="info-note">먼저 매장·사업자 설정을 완료해 주세요.</p>':'<p>매장과 용도를 이 브라우저에 기억합니다. 다음부터 기본 주소를 열면 선택한 화면이 나옵니다.</p>'}
 ${paymentHelp()}<div class="device-choices"><button type="submit" class="primary" ${canPair?'':'disabled'}><strong>이 매장 키오스크</strong><small>고객 메뉴 선택·주문·결제</small></button><button type="button" class="secondary" data-open-manager><strong>${selected.setup_required?'매장·사업자 설정':'이 매장 관리자'}</strong><small>로그인 권한으로 주문·매장 관리</small></button><button type="button" class="secondary" data-open-display ${canPair?'':'disabled'}><strong>이 매장 전광판</strong><small>준비 중·가져가세요 자동 표시</small></button></div>
 ${selected.role==='STAFF'?'<p class="muted">직원 계정은 주문 관리 화면을 이용할 수 있습니다. 키오스크·전광판 연결은 점주가 설정합니다.</p>':''}</form>`:'<p>연결된 운영 매장이 없습니다. 본사에 점주 등록을 요청해 주세요.</p>'}
 <p class="muted">키오스크·전광판은 관리자 로그인을 해제합니다. 관리자 화면은 진입 시 로그인 상태와 권한을 확인합니다. 다른 브라우저를 쓰거나 사이트 데이터를 지우면 다시 설정해야 합니다.</p>
 ${identity.platform_role==='HQ'?'<p><button class="text-btn" data-open-hq>본사 관리로 이동</button></p>':''}<button class="text-btn" data-other-account>다른 계정으로 로그인</button>${connected&&portalStores(identity).some(s=>s.id===connected.storeId)?'<p><button class="danger-outline" data-unlink>이 기기 매장·용도 연결 해제</button></p>':''}</section>`;
 app.inert=busy;
}
const freshAccount=()=>api('/api/account',undefined,session?.idToken);
function clearCustomerDrafts(){
 for(const key of Object.keys(sessionStorage))if(key.startsWith('burger-kiosk-session-v1')){
  let value;try{value=JSON.parse(sessionStorage.getItem(key));}catch{}
  if(pendingState(value))continue;
  sessionStorage.removeItem(key);sessionStorage.removeItem('burger-kiosk.cloud.v1.customer'+key.slice('burger-kiosk-session-v1'.length));
 }
}
function paymentHelp(){
 let value;try{value=JSON.parse(sessionStorage.getItem('burger-kiosk-session-v1'+(selection===1?'':'.'+selection)));}catch{}
 return pendingState(value)?'<p class="info-note">확인할 결제가 있습니다. 결제 대기는 10분 후 종료됩니다. 승인된 주문은 보존됩니다.</p><button type="button" class="secondary" data-resume-payment>이 매장 결제 결과 확인</button>':'';
}
async function revokePrevious(previous){
 if(previous?.displayToken&&setupStores(identity).some(s=>s.id===previous.storeId))await api('/api/admin/display-devices/revoke',{token:previous.displayToken},session.idToken,previous.storeId).catch(()=>{});
}
async function choose(role){
 identity=await freshAccount();const store=portalStores(identity).find(s=>s.id===selection);if(!store)throw new Error('매장 권한이 변경되었습니다. 다시 로그인해 주세요.');
 if(role!=='admin'&&!setupStores(identity).some(s=>s.id===store.id))throw new Error('선택한 매장의 점주 권한과 첫 설정 완료 여부를 확인해 주세요.');
 if(store.setup_required&&role==='admin'){rememberAccount(session);location.replace('./admin.html?v=20261202-v1182&workspace=store&store='+store.id+'#storeinfo');return;}
 const previous=readDeviceStore(),catalog=await api('/api/menu',undefined,undefined,store.id);
 if(previous&&(previous.storeId!==store.id||deviceRole(previous)!==role)&&!confirm('이 브라우저를 '+catalog.store.name+' · '+names[role]+' 용도로 변경할까요? 장바구니는 초기화되며 매장의 메뉴·사진·주문은 보존됩니다.'))return;
 let displayToken='';if(role==='display'){displayToken=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','');await api('/api/admin/display-devices',{token:displayToken},session.idToken,store.id);}
 let binding;try{binding=writeDeviceRole(catalog.store,role,displayToken);}catch(e){if(displayToken)await api('/api/admin/display-devices/revoke',{token:displayToken},session.idToken,store.id).catch(()=>{});throw e;}
 await revokePrevious(previous);clearCustomerDrafts();
 if(role==='admin')rememberAccount(session);
 else {await logoutNotifications(previousToken||session.idToken).catch(()=>{});beginLogout();}
 session=null;identity=null;location.replace(deviceEntry(binding));
}
async function run(task){if(busy)return;busy=true;app.inert=true;notice();try{await task();}catch(error){if(error.status===401){identity=null;session=null;render();}notice(error.message);}finally{busy=false;app.inert=false;}}
document.addEventListener('submit',event=>{
 const form=event.target;if(!['setup-login','setup-connect'].includes(form.id))return;event.preventDefault();void run(async()=>{
  const data=new FormData(form);
  if(form.id==='setup-connect')return choose('kiosk');
  if(reset){await sendPasswordReset(data.get('email'));notice('가입된 이메일이면 재설정 안내가 발송됩니다. 받은편지함·스팸함을 확인해 주세요.');return;}
  const password=data.get('password');form.elements.password.value='';session=await signInEmail(data.get('email'),password);
  try{identity=await freshAccount();}catch(error){session=null;throw error;}
  const stores=portalStores(identity),requested=Number(new URL(location.href).searchParams.get('store'));
  selection=stores.find(s=>s.id===requested)?.id??stores.find(s=>s.id===connected?.storeId)?.id??stores[0]?.id??null;void drainPaymentRecovery(selection);render();
 });
});
document.addEventListener('change',e=>{if(e.target.id==='setup-store'){selection=Number(e.target.value);void drainPaymentRecovery(selection);render();}});
document.addEventListener('click',event=>{
 const b=event.target.closest('button');if(!b||busy)return;
 if(b.hasAttribute('data-reset-mode')){reset=!reset;notice();render();}
 if(b.hasAttribute('data-other-account')){identity=null;session=null;notice();render();}
 if(b.hasAttribute('data-resume-payment'))void run(()=>choose('kiosk'));
 if(b.hasAttribute('data-open-manager'))void run(()=>choose('admin'));
 if(b.hasAttribute('data-open-display'))void run(()=>choose('display'));
 if(b.hasAttribute('data-open-hq'))void run(async()=>{identity=await freshAccount();if(identity.platform_role!=='HQ')throw new Error('본사 권한이 필요합니다.');rememberAccount(session);session=null;location.replace('./admin.html?v=20261202-v1182&workspace=hq#hqhome');});
 if(b.hasAttribute('data-unlink'))void run(async()=>{
  identity=await freshAccount();connected=readDeviceStore();if(connected&&!portalStores(identity).some(s=>s.id===connected.storeId))throw new Error('연결된 매장의 운영 권한이 필요합니다.');
  if(!confirm('이 기기의 매장·용도 연결을 해제할까요? 매장의 메뉴·사진·주문은 그대로 유지됩니다.'))return;
  await revokePrevious(connected);removeDeviceStore();clearCustomerDrafts();connected=null;render();notice('이 브라우저의 기기 연결을 해제했습니다.');
 });
});
window.addEventListener('pagehide',()=>{session=null;identity=null;});window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
render();void run(async()=>{const config=await api('/api/auth/config');configureAccountAuth(config);if(!config.enabled)throw new Error('점주 이메일 로그인을 사용할 수 없습니다. 본사에 문의해 주세요.');ready=true;render();});
