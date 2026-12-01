export const IDLE_MS=60000;
export const cartSessionKey=id=>'burger-kiosk-session-v1'+(String(id)==='1'?'':'.'+id);
export function clearCustomerSession(id,storage=sessionStorage){
  storage.removeItem(cartSessionKey(id));
  storage.removeItem('burger-kiosk.cloud.v1.customer'+(String(id)==='1'?'':'.'+id));
}
// Payment approval and an open print dialog have their own completion flow.
export function installIdleReturn(onIdle,{protected:protectedState=()=>false}={}){
  let last=Date.now(),running=false,printing=false;
  const touch=()=>{last=Date.now();};
  const check=async()=>{
    if(running||printing||Date.now()-last<IDLE_MS||protectedState())return;
    running=true;
    try{await onIdle();}finally{last=Date.now();running=false;}
  };
  for(const type of ['pointerdown','pointermove','keydown','input','scroll','touchstart'])document.addEventListener(type,touch,{passive:true,capture:true});
  document.addEventListener('visibilitychange',check);
  window.addEventListener('pageshow',check);
  window.addEventListener('beforeprint',()=>{printing=true;});
  window.addEventListener('afterprint',()=>{printing=false;touch();});
  setInterval(check,1000);
  return {touch,check};
}
