// Installed launch uses the manifest's fullscreen/standalone display mode.
// In a browser tab, fullscreen requires a customer gesture. Never block ordering.
export function customerFullscreen(){
  if(document.fullscreenElement||document.webkitFullscreenElement||matchMedia('(display-mode: fullscreen)').matches||matchMedia('(display-mode: standalone)').matches||navigator.standalone)return;
  const el=document.documentElement,enter=el.requestFullscreen??el.webkitRequestFullscreen;
  try{const result=enter?.call(el);result?.catch(()=>{});}catch{}
}
let prompt;
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();prompt=event;
  const button=document.querySelector('[data-install-kiosk]');if(button)button.hidden=false;
});
document.addEventListener('click',async event=>{
  if(!event.target.closest('[data-install-kiosk]')||!prompt)return;
  const current=prompt;prompt=null;
  await current.prompt();await current.userChoice;
  const button=document.querySelector('[data-install-kiosk]');if(button)button.hidden=true;
});
