// Loopback only; isolated D1 adapter and deterministic test PG, never a production order.
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
async function main(){
 const out=process.env.KIOSK_QA_OUT??'data/qa/v1.17';let cleanup,base,oldMode=true;const errors=[],legacyFiles=new Map();
 const {tenantFixture}=await import('./tenant-fixture.mjs'),{tossFixture}=await import('./toss-fixture.mjs'),{handleKiosk}=await import('../cloud/api.mjs');
 const f=await tenantFixture({after(fn){cleanup=fn;}}),pg=tossFixture(f);
 f.sqlite.exec("INSERT INTO inventory(menu_id,enabled,quantity) VALUES(1,1,10); UPDATE store SET business_name='테스트 버거',business_number='1234567890',business_owner='테스트 점주',business_phone='0311234567',address='경기도 용인시 처인구 모현읍' WHERE id=1");
 const o=await pg.start(),paid=(await pg.resolve(o)).data,link=(await f.callTenant(null,1,'/api/orders/'+o.id+'/receipt-link',{})).data;
 delete f.env.FIREBASE_WEB_API_KEY;delete f.env.FIREBASE_PROJECT_ID;
 const root=path.resolve('docs'),server=http.createServer(async(req,res)=>{try{
  const u=new URL(req.url,base);if(u.pathname.startsWith('/api/')){const chunks=[];for await(const b of req)chunks.push(b);const r=await handleKiosk(new Request(u,{method:req.method,headers:req.headers,...(req.method==='GET'?{}:{body:Buffer.concat(chunks)})}),f.env);res.writeHead(r.status,Object.fromEntries(r.headers));return res.end(Buffer.from(await r.arrayBuffer()));}
  const file=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1)),full=path.resolve(root,file);if(!full.startsWith(root+path.sep))return res.writeHead(404).end();let content=fs.readFileSync(full);
  if(oldMode){if(!legacyFiles.has(file))legacyFiles.set(file,require('node:child_process').execFileSync('git',['show','26c3e70:docs/'+file],{windowsHide:true}));content=legacyFiles.get(file);}
  if(file.startsWith('assets/'))res.setHeader('Cache-Control','public,max-age=3600');
  if(file==='assets/backend.js')content=content.toString().replace('https://burger-kiosk-9ardenx-api.epicowl12.chatgpt.site',base);
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.svg')?'image/svg+xml':'text/html');res.end(content);
 }catch{res.writeHead(404).end();}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(({token,order})=>{sessionStorage.setItem('burger-kiosk.cloud.v1.staff',token);sessionStorage.setItem('burger-kiosk.cloud.v1.customer','test-shared-customer-0001');sessionStorage.setItem('burger-kiosk-session-v1',JSON.stringify({orderId:order,page:'done',cart:[]}));window.print=()=>{window.printCalled=true;};},{token:f.getBearer(),order:o.id});
  const url=base+'/receipt.html?store=1&order='+o.id+'#'+link.token;
  await page.goto(base+'/?v=20261129-v116&store=1');await page.getByRole('heading',{name:'주문이 접수되었습니다',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'결제 내역서 보기',exact:true}).count(),0);oldMode=false;
  await page.goto(base+'/?store=1');await page.getByRole('button',{name:'결제 내역서 보기',exact:true}).click();await page.getByRole('heading',{name:'테스트 결제 내역서',exact:true}).waitFor();
  assert.equal(await page.getByText('결제 요청 일시',{exact:true}).isVisible(),true);
  assert.ok(await page.getByText('실제 카드 매출전표·현금영수증이 아닙니다.').isVisible());
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:out+'/receipt-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'인쇄 / PDF 저장'}).click();assert.equal(await page.evaluate(()=>window.printCalled),true);
  await page.emulateMedia({media:'print'});assert.equal(await page.locator('.statement-actions').isVisible(),false);await page.pdf({path:out+'/receipt-print.pdf',format:'A4'});await page.screenshot({path:out+'/receipt-print.png',fullPage:true});await page.emulateMedia({media:'screen'});
  const isolated=await browser.newPage();await isolated.goto(url);await isolated.getByRole('heading',{name:'테스트 결제 내역서',exact:true}).waitFor();await isolated.close();
  await page.goto(base+'/admin.html?workspace=store&store=1#orders');await page.locator('[data-cancel-order="'+o.id+'"]').waitFor();
  await page.locator('[data-detail="'+o.id+'"]').click();await page.getByRole('button',{name:'결제 내역서 보기·인쇄'}).click();await page.getByRole('heading',{name:'테스트 결제 내역서',exact:true}).waitFor();
  await page.locator('#back').click();await page.locator('[data-cancel-order="'+o.id+'"]').waitFor();
  pg.setHook(()=>{throw new Error('isolated offline');});
  await page.locator('[data-cancel-order="'+o.id+'"]').click();await page.locator('textarea[name="reason"]').fill('격리 브라우저 검증');await page.getByRole('button',{name:'직권취소 확정'}).click();
  try{await page.getByRole('button',{name:/취소 결과 확인$/}).waitFor({timeout:10000});}catch(e){fs.writeFileSync(out+'/browser-failure.txt',(await page.locator('body').innerText())+'\n'+JSON.stringify(f.sqlite.prepare('SELECT * FROM payment_refund').all()));await page.screenshot({path:out+'/browser-failure.png',fullPage:true});throw e;}assert.equal(await page.getByRole('button',{name:'조리 시작',exact:true}).isDisabled(),true);
  await page.screenshot({path:out+'/refund-pending.png',fullPage:true});pg.setHook(null);
  await page.getByRole('button',{name:/취소 결과 확인$/}).click();await page.getByRole('button',{name:'취소 내역',exact:true}).click();
  await page.locator('[data-detail="'+o.id+'"]').click();await page.getByRole('button',{name:'결제 내역서 보기·인쇄'}).click();await page.getByText('전액 취소 완료',{exact:true}).waitFor();
  assert.equal(f.sqlite.prepare('SELECT quantity FROM inventory WHERE menu_id=1').get().quantity,10);
  await page.screenshot({path:out+'/receipt-cancelled-mobile.png',fullPage:true});await page.setViewportSize({width:1280,height:900});await page.screenshot({path:out+'/receipt-desktop.png',fullPage:true});
  await page.goto(base+'/receipt.html?store=2&order='+o.id+'#'+link.token);await page.getByText('내역서를 찾을 수 없습니다. 보관한 전체 링크를 확인해 주세요.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'인쇄 / PDF 저장'}).count(),0);
  assert.deepEqual(errors,[]);const result={date:new Date().toISOString(),runtime:'Chrome, loopback only',provider:'mock',mobileAndDesktop:true,privateLinkRevisit:true,printAndPDF:true,adminReceipt:true,pendingBlocksKitchen:true,refundRetry:true,cancelledReceipt:true,stockExactlyOnce:true,crossStoreReceiptBlocked:true};fs.writeFileSync(out+'/browser-results.json',JSON.stringify(result,null,2));console.log(result);
 }finally{await browser.close();await new Promise(r=>server.close(r));cleanup();}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
