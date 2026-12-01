const button=document.querySelector('[data-fullscreen]');
if(button){
  const active=()=>!!(document.fullscreenElement||document.webkitFullscreenElement);
  const paint=()=>{button.textContent=active()?'전체화면 해제':'전체화면';button.setAttribute('aria-pressed',String(active()));};
  button.addEventListener('click',async()=>{
    try{
      if(active())await (document.exitFullscreen?.()??document.webkitExitFullscreen?.());
      else{
        const el=document.documentElement,enter=el.requestFullscreen??el.webkitRequestFullscreen;
        if(!enter)throw Error('unsupported');
        await enter.call(el);
      }
      paint();
    }catch{
      const n=document.querySelector('#notice');
      if(n){n.textContent='이 브라우저에서는 전체화면 전환을 지원하지 않습니다. 기기의 전체화면 설정을 이용해 주세요.';n.hidden=false;}
    }
  });
  document.addEventListener('fullscreenchange',paint);
  document.addEventListener('webkitfullscreenchange',paint);
  paint();
}
