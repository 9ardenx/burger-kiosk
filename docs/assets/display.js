import {api,beginLogout} from './backend.js?v=20261201-v1181-r2';
import {readDeviceStore,deviceRole,deviceEntry,DEVICE_STORE_KEY} from './device-store.js?v=20261201-v1181-r2';
const binding=readDeviceStore(),board=document.querySelector('.display-board'),message=document.querySelector('#display-message'),status=document.querySelector('#display-status');
let snapshot=null,lastSuccess=0,pending=false,stopped=false,timer,page=0,announced=new Map();
const current=()=>JSON.stringify(readDeviceStore())===JSON.stringify(binding);
const time=v=>new Date(v).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour12:false});
function fail(messageText){snapshot=null;board.hidden=true;message.hidden=false;message.textContent=messageText;}
function changed(){if(current())return;stopped=true;clearTimeout(timer);fail('기기 설정이 변경되었습니다.');location.replace(deviceEntry(readDeviceStore()));}
function render(){
 if(!snapshot)return;board.hidden=false;message.hidden=true;
 for(const name of ['preparing','ready']){
  const items=snapshot[name],pages=Math.max(1,Math.ceil(items.length/12)),index=page%pages;
  const html=items.slice(index*12,index*12+12).map(n=>`<div class="pickup-number${name==='ready'&&(announced.get(n)??0)>Date.now()?' new-ready':''}" data-number="${n}">${String(n).padStart(3,'0')}</div>`).join('')||`<p class="display-empty">${name==='ready'?'준비가 끝나면<br>이곳에 번호가 표시됩니다.':'접수된 주문이 없습니다.'}</p>`;
  const host=document.querySelector('#'+name+'-numbers');if(host.innerHTML!==html)host.innerHTML=html;
  document.querySelector('#'+name+'-page').textContent=pages>1?(index+1)+' / '+pages:'';
 }
}
async function refresh(){
 if(stopped||pending||document.hidden)return;pending=true;clearTimeout(timer);
 try{
  const value=await api('/api/display/orders',{token:binding.displayToken},undefined,binding.storeId,{signal:AbortSignal.timeout(8000)});
  if(!current()){changed();return;}
  if(value.store.id!==binding.storeId||!['preparing','ready'].every(k=>Array.isArray(value[k])&&value[k].every(n=>Number.isSafeInteger(n)&&n>0)))throw new Error('주문 현황을 확인할 수 없습니다.');
  const before=new Set(snapshot?.ready??[]);if(snapshot)for(const n of value.ready)if(!before.has(n))announced.set(n,Date.now()+2500);
  for(const [n,expires]of announced)if(expires<Date.now())announced.delete(n);
  snapshot=value;lastSuccess=Date.now();document.querySelector('#display-store').textContent=value.store.name;document.title=value.store.name+' · 주문 전광판';
  document.body.classList.remove('display-offline');status.dataset.offline='false';status.textContent='마지막 확인 '+time(lastSuccess);render();
 }catch(e){
  if(!current()){changed();return;}
  status.dataset.offline='true';status.textContent=lastSuccess?'연결 확인 중 · 마지막 확인 '+time(lastSuccess):'매장 서버 연결 확인 중';document.body.classList.add('display-offline');
  if(e.status===403||e.status===404){stopped=true;fail('전광판 연결 또는 매장 권한이 변경되었습니다. 기기 설정에서 점주가 다시 연결해 주세요.');}
  else if(!lastSuccess)fail('매장 서버에 연결하지 못했습니다. 연결되면 자동으로 다시 표시합니다.');
 }finally{pending=false;if(!stopped)timer=setTimeout(refresh,3000);}
}
if(deviceRole(binding)!=='display'){board.hidden=true;message.textContent='점주가 매장과 전광판 용도를 먼저 설정해 주세요.';const a=document.createElement('a');a.href='./setup.html?v=20261201-v1181-r2';a.textContent=' 기기 설정으로 이동';message.append(a);}
else{
 beginLogout();const url=new URL(location.href);url.searchParams.set('store',String(binding.storeId));url.hash='';history.replaceState(null,'',url);
 document.querySelector('#display-store').textContent=binding.storeName;void refresh();
 setInterval(()=>{if(!current()){changed();return;}if(stopped)return;if(lastSuccess&&Date.now()-lastSuccess>30000){board.hidden=true;message.hidden=false;message.textContent='연결이 끊겨 주문번호 표시를 잠시 중단했습니다. 연결되면 자동으로 다시 표시합니다.';}},1000);
 setInterval(()=>{if(!board.hidden){page++;render();}},8000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});window.addEventListener('online',()=>void refresh());
}
function clock(){document.querySelector('#display-clock').textContent=time(Date.now());}clock();setInterval(clock,1000);
document.querySelector('#fullscreen').addEventListener('click',async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{status.textContent='이 브라우저에서는 전체 화면을 사용할 수 없습니다.';}});
document.addEventListener('fullscreenchange',()=>{document.querySelector('#fullscreen').textContent=document.fullscreenElement?'전체 화면 닫기':'전체 화면';});
window.addEventListener('storage',e=>{if(e.key===DEVICE_STORE_KEY||e.key===null)changed();});window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
