// Temporary stores, fake Firebase transport and loopback HTTP only. No real mail.
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
async function main(){
 const out='data/qa/v1.16',errors=[],mail=[],passwordUpdates=[],accounts=new Map();fs.mkdirSync(out,{recursive:true});let cleanup,base;
 const {tenantFixture}=await import('./tenant-fixture.mjs'),{handleKiosk}=await import('../cloud/api.mjs');const f=await tenantFixture({after(fn){cleanup=fn;}});
 f.env.INVITATION_FETCH=async(url,r)=>{mail.push(JSON.parse(r.body));return Response.json({});};
 const opened=await f.callTenant(f.hq,1,'/api/account/stores',{key:randomUUID(),owner_email:'new@example.test',source_store_id:1,address_pending:true});assert.equal(opened.status,200);const branch=opened.data.store,invite=opened.data.invitation_id;
 const password='123456';accounts.set('a@example.test',{token:f.a,password});accounts.set('b@example.test',{token:f.b,password});accounts.set('head@example.test',{token:f.hq,password});
 const root=path.resolve('docs');const server=http.createServer(async(req,res)=>{try{
  const u=new URL(req.url,base);if(u.pathname.startsWith('/api/')){const chunks=[];for await(const b of req)chunks.push(b);const r=await handleKiosk(new Request(u,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body:Buffer.concat(chunks)})}),f.env);res.writeHead(r.status,Object.fromEntries(r.headers));return res.end(Buffer.from(await r.arrayBuffer()));}
  const file=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1)),full=path.resolve(root,file);if(!full.startsWith(root+path.sep))return res.writeHead(404).end();let content=fs.readFileSync(full);if(file==='assets/backend.js')content=content.toString().replace('https://burger-kiosk-9ardenx-api.epicowl12.chatgpt.site',base);
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.png')?'image/png':file.endsWith('.jpg')?'image/jpeg':'text/html');res.end(content);
 }catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{
  const context=await browser.newContext();await context.route('https://identitytoolkit.googleapis.com/**',async route=>{
   const b=route.request().postDataJSON(),action=new URL(route.request().url()).pathname.split(':')[1];let result,status=200;
   if(action==='signInWithEmailLink'&&b.email==='new@example.test'&&b.oobCode==='test-only'){
    const existing=accounts.get(b.email),token=existing?.token??f.identity('new-owner',b.email);accounts.set(b.email,existing??{token,password:null});result={idToken:token,refreshToken:'isolated',expiresIn:3600,isNewUser:!existing};
   }else if(action==='signInWithPassword'&&accounts.get(b.email)?.password===b.password)result={idToken:accounts.get(b.email).token,refreshToken:'isolated',expiresIn:3600};
   else if(action==='update'){const a=[...accounts.values()].find(a=>a.token===b.idToken);assert.ok(a);assert.ok(b.password.length>=6);a.password=b.password;passwordUpdates.push(true);result={idToken:a.token,refreshToken:'isolated',expiresIn:3600};}
   else if(action==='sendOobCode'){mail.push(b);result={};}
   else{status=400;result={error:{message:'INVALID_LOGIN_CREDENTIALS'}};}
   await route.fulfill({status,contentType:'application/json',body:JSON.stringify(result)});
  });
  const p=await context.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));
  await p.goto(base+'/join.html?invite='+invite+'&mode=signIn&oobCode=test-only');await p.locator('#join-form').waitFor();assert.ok(!p.url().includes('oobCode'));
  for(const width of [320,390,768,1280]){await p.setViewportSize({width,height:1000});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:path.join(out,'join-'+width+'.png'),fullPage:true});}
  await p.locator('[name=email]').fill('new@example.test');await p.locator('#join-form button[type=submit],#join-form button.primary').click();await p.getByRole('heading',{name:'로그인 비밀번호 설정'}).waitFor();
  await p.reload();await p.getByRole('heading',{name:'로그인 비밀번호 설정'}).waitFor();await p.locator('[name=password]').fill(password);await p.locator('[name=confirm]').fill(password);await p.locator('#join-form button.primary').click();
  await p.getByRole('heading',{name:'매장·사업자 첫 설정'}).waitFor();assert.equal(new URL(p.url()).searchParams.get('store'),String(branch.id));assert.equal(await p.evaluate(()=>localStorage.getItem('burger-kiosk.device-store.v114')),null);
  const form=p.locator('#store-profile');await form.locator('[name=address]').fill('경기도 용인시 처인구 모현읍 외대로 81');await form.locator('[name=address_detail]').fill('1층');await form.locator('[name=locality]').fill('모현읍');await form.locator('[name=business_name]').fill('시연용 상호');await form.locator('[name=business_number]').fill('123-45-67890');await form.locator('[name=business_owner]').fill('임시 점주');await form.locator('[name=business_phone]').fill('031-123-4567');
  for(const width of [320,390,768,1280]){await p.setViewportSize({width,height:1000});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:path.join(out,'business-'+width+'.png'),fullPage:true});}
  await form.locator('button.primary').click();await p.getByRole('heading',{name:'주문 현황',exact:true}).waitFor();assert.equal(f.sqlite.prepare('SELECT setup_required FROM store_member WHERE uid=?').get('new-owner').setup_required,0);
  const loginPortal=async(email)=>{await p.goto(base+'/setup.html?store=1');await p.locator('#setup-login [name=email]').fill(email);await p.locator('#setup-login [name=password]').fill(password);await p.locator('#setup-login button').click();await p.locator('[data-open-manager]').waitFor();};
  await loginPortal('new@example.test');assert.equal(await p.locator('#setup-store').count(),0);assert.equal(await p.locator('.selected-store').innerText(),'용인모현점');assert.equal(await p.locator('#setup-connect [name=store]').inputValue(),String(branch.id));
  for(const width of [320,390,768,1280]){await p.setViewportSize({width,height:1000});assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.screenshot({path:path.join(out,'portal-'+width+'.png'),fullPage:true});}
  await p.locator('[data-open-manager]').click();await p.getByRole('heading',{name:'주문 현황',exact:true}).waitFor();assert.equal(new URL(p.url()).searchParams.get('store'),String(branch.id));assert.equal(await p.evaluate(()=>localStorage.getItem('burger-kiosk.device-store.v114')),null);
  await loginPortal('new@example.test');await p.locator('#setup-connect button.primary').click();await p.locator('[data-dining]').first().waitFor();const binding=await p.evaluate(()=>JSON.parse(localStorage.getItem('burger-kiosk.device-store.v114')));assert.equal(binding.storeId,branch.id);assert.equal(await p.evaluate(()=>sessionStorage.getItem('burger-kiosk.account.v18')),null);
  await p.goto(base+'/?store=1');await p.locator('[data-dining]').first().waitFor();assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('burger-kiosk.device-store.v114')).storeId),branch.id);
  await loginPortal('b@example.test');assert.equal(await p.locator('#setup-connect [name=store]').inputValue(),'2');assert.equal(await p.locator('#setup-store').count(),0);
  await loginPortal('head@example.test');assert.equal(await p.locator('#setup-connect [name=store]').inputValue(),'1');assert.equal(await p.locator('#setup-store').count(),0);await p.locator('[data-open-hq]').click();await p.getByRole('heading',{name:'본사 관리',exact:true}).waitFor();
  await p.goto(base+'/admin.html');await p.locator('[data-act=logout]').click();await p.locator('[data-account-mode=reset]').click();await p.locator('#email-reset [name=email]').fill('new@example.test');await p.locator('#email-reset button').click();await p.getByText(/가입된 이메일이면 재설정 안내/).waitFor();assert.equal(mail.at(-1).requestType,'PASSWORD_RESET');assert.ok(mail.at(-1).continueUrl.includes('admin.html'));
  await p.goto(base+'/join.html?invite='+randomUUID());await p.getByRole('heading',{name:'초대메일에서 가입을 시작해 주세요'}).waitFor();await p.getByText(/만료되거나 취소된 초대/).waitFor();
  assert.equal(passwordUpdates.length,1);assert.deepEqual(errors,[]);assert.equal(f.sqlite.prepare('SELECT count(*) n FROM orders').get().n,0);
  const result={date:new Date().toISOString(),firebase:'mock; no real mail',newInvitationSignup:true,reloadDuringPasswordSetup:true,businessOnboarding:true,ownStorePortal:true,hqDirectStoreOnly:true,adminAndKioskSeparate:true,deviceBindingPreserved:true,passwordResetRequest:true,expiredLink:true,widths:[320,390,768,1280],errors};fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
 }catch(e){const p=browser.contexts()[0]?.pages()[0];if(p){await p.screenshot({path:path.join(out,'browser-failure.png'),fullPage:true});console.error(await p.locator('body').innerText());}throw e;}finally{await browser.close();await new Promise(r=>server.close(r));cleanup();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
