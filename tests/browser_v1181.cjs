// Temporary in-memory stores and fake PG only. Never creates a live order.
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
async function main(){
 const out='data/qa/v1.18.1';fs.mkdirSync(out,{recursive:true});let cleanup,base,oldMode=false;const errors=[],legacy=new Map(),checks=[];
 const {tenantFixture}=await import('./tenant-fixture.mjs'),{tossFixture}=await import('./toss-fixture.mjs'),{handleKiosk}=await import('../cloud/api.mjs');
 const f=await tenantFixture({after(fn){cleanup=fn;}}),pg=tossFixture(f),root=path.resolve('docs');
 const server=http.createServer(async(req,res)=>{try{
  const u=new URL(req.url,base);if(u.pathname.startsWith('/api/')){const chunks=[];for await(const b of req)chunks.push(b);const r=await handleKiosk(new Request(u,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body:Buffer.concat(chunks)})}),f.env);res.writeHead(r.status,Object.fromEntries(r.headers));return res.end(Buffer.from(await r.arrayBuffer()));}
  const file=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1)),full=path.resolve(root,file);if(!full.startsWith(root+path.sep))return res.writeHead(404).end();let content=fs.readFileSync(full);
  if(oldMode){if(!legacy.has(file))legacy.set(file,require('node:child_process').execFileSync('git',['show','d66a601:docs/'+file],{windowsHide:true}));content=legacy.get(file);}
  if(file.startsWith('assets/'))res.setHeader('Cache-Control','public,max-age=3600');
  if(file==='assets/backend.js')content=content.toString().replace('https://burger-kiosk-9ardenx-api.epicowl12.chatgpt.site',base);
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'text/html');res.end(content);
 }catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const context=await browser.newContext({viewport:{width:1280,height:900}}),p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(10000);p.on('dialog',d=>d.accept());
 const welcome=()=>p.locator('[data-dining]').first().waitFor();
 const add=async()=>{await p.locator('[data-dining]').first().click();await p.locator('[data-action=choose]').first().click();await p.locator('#option-form [type=submit]').click();await p.locator('[data-quantity]').waitFor();};
 const idle=async(ms)=>{await p.evaluate(ms=>{window.qaNow=(window.qaNow??0)+ms;window.qaDate??=Date.now;Date.now=()=>window.qaDate()+window.qaNow;},ms);await p.waitForTimeout(1200);};
 try{
  await p.goto(base+'/?store=1');await welcome();await p.evaluate(()=>localStorage.setItem('burger-kiosk.device-store.v114',JSON.stringify({version:1,storeId:1,storeName:'임시 A매장',linkedAt:1})));
  oldMode=true;await p.goto(base+'/?store=1&v=20261130-v119');await welcome();oldMode=false;await p.goto(base+'/?store=1&v=20261201-v1181');await welcome();assert.equal(await p.locator('[data-fullscreen]').count(),0);const manifest=await (await fetch(base+'/kiosk.webmanifest')).json();assert.equal(manifest.display,'fullscreen');assert.equal(manifest.id,'./kiosk');checks.push('v1.19 cached browser upgrades');
  await add();await p.waitForFunction(()=>!!document.fullscreenElement);await p.evaluate(()=>document.exitFullscreen());checks.push('customer dining tap fullscreen without separate button');await p.locator('[data-quantity]').fill('999');await p.locator('[data-quantity]').press('Tab');await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('burger-kiosk-session-v1')).cart[0].quantity===999);assert.ok(await p.locator('[data-action=plus]').isDisabled());
  await p.locator('[data-quantity]').fill('1000');await p.locator('[data-quantity]').press('Tab');await p.waitForFunction(()=>document.querySelector('[data-quantity]').value==='999');assert.match(await p.locator('#notice').innerText(),/점주에게 문의/);checks.push('999 input and 1000 rejection');
  await p.setViewportSize({width:390,height:844});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:out+'/cart-999-mobile.png',fullPage:true});checks.push('mobile quantity layout');
  await idle(45000);assert.equal(await p.locator('[data-quantity]').count(),1);await p.locator('[data-quantity]').click();await idle(45000);assert.equal(await p.locator('[data-quantity]').count(),1);await idle(16000);await welcome();assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('burger-kiosk-session-v1')).cart.length),0);assert.ok(await p.evaluate(()=>localStorage.getItem('burger-kiosk.device-store.v114')));checks.push('60 second idle resets customer only; interaction extends timer');
  await add();await p.locator('[data-action=review]').click();assert.equal(await p.locator('#payment-method').count(),0);
  await p.evaluate(()=>{window.TossPayments=Object.assign(()=>({payment:()=>({requestPayment:async()=>{}})}),{ANONYMOUS:'test'});});
  await p.locator('[data-action=pay]').click();await p.getByRole('heading',{name:'결제 결과 확인',exact:true}).waitFor();await idle(61000);assert.equal(await p.getByRole('heading',{name:'결제 결과 확인',exact:true}).count(),1);checks.push('pending Toss approval survives inactivity');
  const state=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('burger-kiosk-session-v1')));
  const approved=await p.evaluate(async s=>{const r=await fetch('/api/payments/'+s.paymentId,{method:'POST',headers:{'Content-Type':'application/json','X-Kiosk-Store':'1','X-Kiosk-Session':sessionStorage.getItem('burger-kiosk.cloud.v1.customer')},body:JSON.stringify({paymentKey:'qa-'+s.paymentId,orderId:s.paymentId,amount:5500})});return r.json();},state);assert.equal(approved.number,1);
  await p.reload();await p.getByRole('heading',{name:'주문이 접수되었습니다',exact:true}).waitFor();await p.locator('[data-action=receipt]').click();await p.locator('.statement').waitFor();const receiptUrl=p.url();assert.equal(await p.evaluate(()=>sessionStorage.getItem('burger-kiosk-session-v1')),null);
  await p.goBack();await welcome();checks.push('receipt browser Back returns to welcome');
  await p.goto(receiptUrl);await p.locator('.statement').waitFor();await p.locator('#receipt-return').click();await welcome();checks.push('receipt first-screen button');
  await p.goto(receiptUrl);await p.locator('.statement').waitFor();await p.evaluate(()=>window.dispatchEvent(new Event('beforeprint')));await idle(61000);assert.equal(new URL(p.url()).pathname,'/receipt.html');await p.evaluate(()=>window.dispatchEvent(new Event('afterprint')));await idle(61000);await welcome();checks.push('receipt idle return and print exception');
  await p.goto(receiptUrl);await p.locator('.statement').waitFor();await p.emulateMedia({media:'print'});assert.equal(await p.locator('#receipt-return').isVisible(),false);await p.emulateMedia({media:'screen'});await p.screenshot({path:out+'/receipt-return-mobile.png',fullPage:true});checks.push('return button omitted from printed statement');
  await p.goto(receiptUrl.replace('receipt.html?','receipt.html?from=admin&'));await p.locator('.statement').waitFor();await idle(61000);assert.equal(new URL(p.url()).pathname,'/receipt.html');checks.push('administrator statement is not reset');
  await p.goto(base+'/?store=1');await welcome();await p.evaluate(()=>{document.documentElement.requestFullscreen=undefined;document.documentElement.webkitRequestFullscreen=undefined;});await p.locator('[data-dining]').first().click();await p.locator('[data-action=choose]').first().waitFor();checks.push('unsupported fullscreen still permits ordering');
  assert.deepEqual(errors,[]);fs.writeFileSync(out+'/browser-results.json',JSON.stringify({date:new Date().toISOString(),checks,errors},null,2));console.log(JSON.stringify({checks,errors}));
 }catch(e){await p.screenshot({path:out+'/browser-failure.png',fullPage:true});fs.writeFileSync(out+'/browser-failure.txt',await p.locator('body').innerText());throw e;}
 finally{await browser.close();await new Promise(r=>server.close(r));cleanup?.();}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
