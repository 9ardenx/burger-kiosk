// Temporary in-memory stores and fake PG only. Never creates a live order.
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
async function main(){
 const out='data/qa/v1.18.2';fs.mkdirSync(out,{recursive:true});let cleanup,base,oldMode=false;const errors=[],legacy=new Map(),checks=[];
 const {tenantFixture}=await import('./tenant-fixture.mjs'),{tossFixture}=await import('./toss-fixture.mjs'),{handleKiosk}=await import('../cloud/api.mjs');
 const f=await tenantFixture({after(fn){cleanup=fn;}}),pg=tossFixture(f),root=path.resolve('docs');
 const server=http.createServer(async(req,res)=>{try{
  const u=new URL(req.url,base);if(u.pathname.startsWith('/api/')){const chunks=[];for await(const b of req)chunks.push(b);const r=await handleKiosk(new Request(u,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body:Buffer.concat(chunks)})}),f.env);res.writeHead(r.status,Object.fromEntries(r.headers));return res.end(Buffer.from(await r.arrayBuffer()));}
  const file=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1)),full=path.resolve(root,file);if(!full.startsWith(root+path.sep))return res.writeHead(404).end();let content=fs.readFileSync(full);
  if(oldMode){if(!legacy.has(file))legacy.set(file,require('node:child_process').execFileSync('git',['show','60e3978:docs/'+file],{windowsHide:true}));content=legacy.get(file);}
  if(file.startsWith('assets/'))res.setHeader('Cache-Control','public,max-age=3600');
  if(file==='assets/backend.js')content=content.toString().replace('https://burger-kiosk-9ardenx-api.epicowl12.chatgpt.site',base);
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'text/html');res.end(content);
 }catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 const context=await browser.newContext({viewport:{width:1280,height:900}}),p=await context.newPage();p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(10000);p.on('dialog',d=>d.accept());
 await context.route('https://identitytoolkit.googleapis.com/**',async route=>{const b=route.request().postDataJSON();await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({idToken:b.email==='a@example.test'?f.a:f.b,refreshToken:'isolated',expiresIn:3600})});});
 const welcome=()=>p.locator('[data-dining]').first().waitFor();
 const add=async()=>{await p.locator('[data-dining]').first().click();await p.locator('[data-action=choose]').first().click();await p.locator('#option-form [type=submit]').click();await p.locator('[data-quantity]').waitFor();};
 const idle=async(ms)=>{await p.evaluate(ms=>{window.qaNow=(window.qaNow??0)+ms;window.qaDate??=Date.now;Date.now=()=>window.qaDate()+window.qaNow;},ms);await p.waitForTimeout(1200);};

 const login=async()=>{await p.goto(base+'/setup.html?store=1&v=20261202-v1182');await p.locator('#setup-login [name=email]').fill('a@example.test');await p.locator('#setup-login [name=password]').fill('123456');await p.locator('#setup-login button').click();await p.locator('[data-open-manager]').waitFor();};
 const seed=async(o)=>{await p.goto(base+'/?store=1');await p.evaluate(o=>{localStorage.setItem('burger-kiosk.device-store.v114',JSON.stringify({version:1,storeId:1,storeName:'임시 A매장',linkedAt:1}));sessionStorage.setItem('burger-kiosk.cloud.v1.customer','test-shared-customer-0001');sessionStorage.setItem('burger-kiosk-session-v1',JSON.stringify({cart:[],page:'pending',orderId:o.id,paymentId:o.payment.id,diningType:'DINE_IN'}));},o);};
 const aged=o=>f.sqlite.prepare("UPDATE payment SET created_at=datetime('now','-601 seconds') WHERE id=?").run(o.payment.id);
 try{
  const old=await pg.start();await seed(old);oldMode=true;await login();await p.locator('#setup-connect [type=submit]').click();await p.waitForFunction(()=>document.querySelector('#notice').textContent.includes('진행 중인 결제'));await p.screenshot({path:out+'/before-locked.png',fullPage:true});checks.push('reproduced old pending flag blocks kiosk');oldMode=false;
  await login();await p.locator('[data-resume-payment]').click();await p.getByRole('heading',{name:'결제 결과 확인',exact:true}).waitFor();assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('burger-kiosk-session-v1')).paymentId),old.payment.id);checks.push('cached setup upgrades; same kiosk resumes without losing draft');
  await login();await p.locator('[data-open-manager]').click();await p.getByRole('heading',{name:'주문 현황',exact:true}).waitFor();await p.locator('[data-check-payment]').first().waitFor();assert.ok(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('burger-kiosk-session-v1')).paymentId));await p.screenshot({path:out+'/manager-pending.png',fullPage:true});checks.push('pending payment does not block manager; owner has result check');
  await login();await p.locator('[data-open-display]').click();await p.locator('.display-board').waitFor();checks.push('pending payment does not block display');
  await login();await p.locator('[data-resume-payment]').click();await p.getByRole('heading',{name:'결제 결과 확인',exact:true}).waitFor();aged(old);await p.reload();await welcome();assert.equal(f.sqlite.prepare('SELECT status FROM payment WHERE id=?').get(old.payment.id).status,'FAILED');assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('burger-kiosk-session-v1')).orderId),null);checks.push('legacy draft expires from server attempt time; customer welcome unlocked');
  const live=await pg.start();await seed(live);await p.goto(base+'/?store=1&v=20261202-v1182');await p.getByRole('heading',{name:'결제 결과 확인',exact:true}).waitFor();await idle(599000);assert.equal(await p.locator('[data-action=resume]').count(),1);aged(live);await idle(1000);await welcome();checks.push('599 seconds retained, 600 seconds releases without reload');
  await p.evaluate(()=>{Date.now=window.qaDate;window.qaNow=0;});
  const paid=await pg.start();await pg.resolve(paid);aged(paid);await seed(paid);await p.goto(base+'/?store=1');await p.getByRole('heading',{name:'주문이 접수되었습니다',exact:true}).waitFor();checks.push('approved order restored after ten minutes');
  const unknown=await pg.start();f.sqlite.prepare('UPDATE toss_checkout SET payment_key=?,confirm_started=1 WHERE payment_id=?').run(pg.callback(unknown).paymentKey,unknown.payment.id);aged(unknown);pg.setHook(()=>{throw Error('fixture offline');});await seed(unknown);await p.goto(base+'/?store=1');await welcome();assert.equal(f.sqlite.prepare('SELECT status FROM payment WHERE id=?').get(unknown.payment.id).status,'PENDING');assert.ok(await p.evaluate(()=>JSON.parse(localStorage.getItem('burger-kiosk.payment-recovery.v1182')).length));await add();checks.push('unknown PG outcome retained while new customer can add a menu');
  const fresh=await p.evaluate(()=>sessionStorage.getItem('burger-kiosk-session-v1'));await p.goto(base+'/payment-return.html?store=1&attempt='+unknown.payment.id+'&paymentKey='+pg.callback(unknown).paymentKey+'&orderId='+unknown.payment.id+'&amount='+unknown.total);await p.locator('[data-quantity]').waitFor();assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('burger-kiosk-session-v1')).cart.length),JSON.parse(fresh).cart.length);checks.push('late archived callback preserves new cart');
  await p.setViewportSize({width:390,height:844});await login();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:out+'/setup-mobile.png',fullPage:true});checks.push('mobile setup has no horizontal overflow');
  assert.deepEqual(errors,[]);fs.writeFileSync(out+'/browser-results.json',JSON.stringify({date:new Date().toISOString(),checks,errors},null,2));console.log(JSON.stringify({checks,errors}));
 }catch(e){await p.screenshot({path:out+'/browser-failure.png',fullPage:true});fs.writeFileSync(out+'/browser-failure.txt',await p.locator('body').innerText());throw e;}
 finally{await browser.close();await new Promise(r=>server.close(r));cleanup?.();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
