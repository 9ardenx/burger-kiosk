import {api,beginLogout} from './backend.js?v=20261201-v1181-r2';
import {configureAccountAuth,signInInvitation,signInEmail,registerEmail,rememberAccount,accountToken,setInitialPassword,sendPasswordReset} from './account-client.js?v=20261201-v1181-r2';
import {invitationLink} from './invitation-link.js?v=20261201-v1181-r2';
import {app,escapeText as esc,notice} from './common.js?v=20261201-v1181-r2';
const context=invitationLink(location.href),pendingKey='burger-kiosk.invitation.pending.v116';
let invite=null,busy=false,mode=context.code?'link':'login',passwordPending=false;
// The one-time code stays in memory, not browser history or storage.
const clean=new URL('join.html',location.href);clean.searchParams.set('v','20261201-v1181-r2');if(context.id)clean.searchParams.set('invite',context.id);history.replaceState(null,'',clean);
const saved=()=>{try{return JSON.parse(sessionStorage.getItem(pendingKey));}catch{return null;}};
function render(){
 if(!invite){app.innerHTML='<section class="panel"><h1>초대메일에서 가입을 시작해 주세요</h1><p>본사 또는 점주가 보낸 메일의 링크를 누르면 이메일 인증과 계정 가입을 진행할 수 있습니다.</p><p>메일이 없다면 받은편지함과 스팸함을 확인하고, 초대한 관리자에게 재발송을 요청해 주세요.</p><a class="primary" href="./admin.html?v=20261201-v1181-r2">기존 계정 로그인</a></section>';return;}
 const label=invite.role==='OWNER'?'점주':'직원',heading=passwordPending?'로그인 비밀번호 설정':mode==='reset'?'비밀번호 찾기':mode==='signup'?'계정 가입':mode==='link'?'초대받은 이메일 확인':'초대받은 계정으로 로그인';
 app.innerHTML=`<section class="panel"><p class="steps-note">${label} 초대 · 이메일 확인 · ${invite.role==='OWNER'?'매장 설정':'주문 관리'}</p><h1>${heading}</h1><div class="invite-store"><span>초대한 매장</span><strong>${esc(invite.store.name)}</strong><span>${label} 권한</span></div>
 <p>${passwordPending?'이메일 인증이 완료되었습니다. 다음부터 사용할 비밀번호를 정해 주세요.':mode==='link'?'초대메일을 받은 이메일 주소를 직접 입력해 주세요. 메일 링크로 이메일 인증과 가입을 함께 진행합니다.':mode==='reset'?'가입한 이메일로 비밀번호 재설정 링크를 요청합니다.':'초대받은 이메일로 로그인하면 해당 매장에 연결됩니다.'}</p>
 <form id="join-form">${passwordPending?'':'<label>초대받은 이메일<input type="email" name="email" required maxlength="254" autocomplete="username"></label>'}
 ${passwordPending||['login','signup'].includes(mode)?`<label>${passwordPending?'새 ':''}비밀번호<input type="password" name="password" required ${passwordPending||mode==='signup'?'minlength="6" autocomplete="new-password"':'autocomplete="current-password"'}></label>`:''}
 ${passwordPending?'<label>비밀번호 확인<input type="password" name="confirm" minlength="6" autocomplete="new-password" required></label>':''}
 <button class="primary wide">${passwordPending?'비밀번호 저장하고 매장 설정':mode==='link'?'이메일 확인하고 계속':mode==='reset'?'재설정 메일 보내기':mode==='signup'?'가입하고 인증메일 받기':'로그인하고 초대 수락'}</button></form>
 <div class="account-links">${passwordPending?'':`<button class="text-btn" data-mode="${mode==='reset'?'login':'reset'}">${mode==='reset'?'로그인으로':'비밀번호를 잊으셨나요?'}</button>${mode==='link'?'<button class="text-btn" data-mode="login">기존 비밀번호로 로그인</button>':''}${invite.flow==='legacy'&&mode==='login'?'<button class="text-btn" data-mode="signup">이전 초대로 새 계정 가입</button>':''}`}</div>
 <p class="muted">${invite.role==='OWNER'?'가입 후 매장·사업자 정보를 설정합니다. 고객용 키오스크 연결은 별도로 선택할 수 있습니다.':'직원은 연결된 매장의 주문 관리 기능을 이용합니다.'}</p></section>`;
 app.inert=busy;
}
async function finish(){
 const result=await api('/api/account/accept-invitation',{id:context.id});sessionStorage.removeItem(pendingKey);
 const url=new URL('admin.html',location.href);url.searchParams.set('store',result.store.id);url.searchParams.set('workspace','store');url.searchParams.set('v','20261201-v1181-r2');url.hash=result.role==='OWNER'?'storeinfo':'orders';location.replace(url.href);
}
async function run(task){if(busy)return;busy=true;app.inert=true;notice();try{await task();}catch(error){notice(error.message);}finally{busy=false;app.inert=false;}}
document.addEventListener('submit',event=>{if(event.target.id!=='join-form')return;event.preventDefault();const form=event.target,data=new FormData(form);void run(async()=>{
 if(passwordPending){if(data.get('password')!==data.get('confirm'))throw new Error('비밀번호 확인이 일치하지 않습니다.');await setInitialPassword(data.get('password'));form.reset();await finish();return;}
 if(mode==='reset'){await sendPasswordReset(data.get('email'));notice('가입된 이메일이면 재설정 안내가 발송됩니다. 받은편지함·스팸함을 확인해 주세요.');return;}
 if(mode==='signup'){await registerEmail(data.get('email'),data.get('password'));form.reset();mode='login';render();notice('인증메일의 링크를 확인한 뒤 이 화면에서 로그인해 주세요.');return;}
 beginLogout();const user=mode==='link'?await signInInvitation(data.get('email'),context.code):await signInEmail(data.get('email'),data.get('password'));rememberAccount(user);
 if(mode==='link'&&user.isNewUser){passwordPending=true;sessionStorage.setItem(pendingKey,JSON.stringify({id:context.id,needsPassword:true}));render();return;}
 await finish();
});});
document.addEventListener('click',event=>{const button=event.target.closest('[data-mode]');if(button&&!busy){mode=button.dataset.mode;notice();render();}});
void run(async()=>{
 configureAccountAuth(await api('/api/auth/config'));
 if(!context.id){render();return;}
 try{invite=await api('/api/invitations/'+context.id);}catch(error){render();throw error;}
 if(saved()?.id===context.id&&saved()?.needsPassword&&await accountToken())passwordPending=true;
 render();
});
