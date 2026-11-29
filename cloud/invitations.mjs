import {check} from './problems.mjs';
import {verifyIdentity,bearer} from './accounts.mjs';
import {storeId} from './store-context.mjs';
const stmt=(db,q,...args)=>db.prepare(q).bind(...args);
const validId=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
const joinUrl=id=>'https://9ardenx.github.io/burger-kiosk/join.html?v=20261129-v116&invite='+encodeURIComponent(id);
async function invitation(db,id){
 check(validId(id),'초대메일의 링크를 다시 확인해 주세요.',404,'INVITATION_UNAVAILABLE');
 const row=await stmt(db,`SELECT i.*,s.name AS store_name,s.enabled AS store_enabled FROM store_invitation i JOIN store s ON s.id=i.store_id WHERE i.id=?`,id).first();
 check(row&&row.store_enabled===1&&!row.revoked&&row.expires>Date.now(),'만료되거나 취소된 초대입니다. 본사 또는 점주에게 새 초대를 요청해 주세요.',410,'INVITATION_UNAVAILABLE');
 return row;
}
export async function invitationPreview(db,id){
 const row=await invitation(db,id);
 return {store:{id:row.store_id,name:row.store_name},role:row.role,accepted:!!row.accepted_uid,flow:row.flow,expires:row.expires};
}
const mailProblem=code=>code==='OPERATION_NOT_ALLOWED'?'Firebase에서 이메일 링크 로그인을 사용 설정해 주세요.':
 ['UNAUTHORIZED_DOMAIN','INVALID_CONTINUE_URI','MISSING_CONTINUE_URI'].includes(code)?'Firebase 승인된 도메인에 9ardenx.github.io를 추가해 주세요.':
 ['QUOTA_EXCEEDED','TOO_MANY_ATTEMPTS_TRY_LATER'].includes(code)?'메일 발송 한도에 도달했습니다. Firebase 무료 요금제의 이메일 링크는 하루 5통까지입니다.':
 '초대메일 발송을 확인하지 못했습니다. 잠시 후 재발송해 주세요.';
export async function sendInvitation(db,env,id,{automatic=false}={}){
 const row=await invitation(db,id);check(row.store_id===storeId(db),'이 매장의 초대가 아닙니다.',404);
 check(!row.accepted_uid,'이미 가입을 완료한 초대입니다.',409,'INVITATION_ACCEPTED');
 if(automatic&&row.mail_status!=='NOT_SENT')return {status:row.mail_status,message:row.mail_error||'기존 초대의 발송 상태를 확인해 주세요.'};
 const attempt=crypto.randomUUID(),now=Date.now();
 const lock=await stmt(db,`UPDATE store_invitation SET flow='email_link',mail_status='SENDING',mail_attempt_id=?,mail_attempted_at=?,mail_error=NULL
  WHERE id=? AND accepted_uid IS NULL AND revoked=0 AND expires>? AND (mail_attempted_at IS NULL OR mail_attempted_at<?)`,attempt,now,id,now,now-60000).run();
 if(!lock.meta.changes&&automatic)return {status:'SENDING',message:'초대가 등록되어 있습니다. 목록에서 메일 발송 상태를 확인해 주세요.'};
 check(lock.meta.changes===1,'메일 발송 요청 후 1분이 지나면 다시 보낼 수 있습니다.',429,'INVITATION_COOLDOWN');
 let success=false,error;
 try{
  const response=await (env.INVITATION_FETCH??fetch)('https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key='+encodeURIComponent(env.FIREBASE_WEB_API_KEY),{
   method:'POST',headers:{'Content-Type':'application/json','X-Firebase-Locale':'ko'},
   body:JSON.stringify({requestType:'EMAIL_SIGNIN',email:row.email,continueUrl:joinUrl(id),canHandleCodeInApp:true}),signal:AbortSignal.timeout(10000)});
  const result=await response.json();success=response.ok;error=success?null:mailProblem(result.error?.message?.split(' : ')[0]);
 }catch{error=mailProblem('NETWORK');}
 const status=success?'SENT':'FAILED';
 await stmt(db,`UPDATE store_invitation SET mail_status=?,mail_error=?,mail_sent_at=CASE WHEN ? THEN ? ELSE mail_sent_at END WHERE id=? AND mail_attempt_id=?`,status,error,Number(success),now,id,attempt).run();
 return {status,message:success?'Firebase가 초대메일 발송 요청을 처리했습니다. 받은편지함과 스팸함을 확인해 주세요.':error};
}
export async function acceptInvitation(db,env,request,body){
 const user=await verifyIdentity(env,bearer(request)),row=await invitation(db,body.id);
 check(row.email.toLowerCase()===user.email,'초대받은 이메일로 로그인해 주세요.',403,'INVITATION_EMAIL_MISMATCH');
 check(!row.accepted_uid||row.accepted_uid===user.uid,'이미 다른 계정으로 연결된 초대입니다.',409,'INVITATION_ACCEPTED');
 const account=await stmt(db,'SELECT enabled FROM staff_account WHERE uid=?',user.uid).first();
 check(!account||account.enabled===1,'사용이 중지된 계정입니다.',403,'ACCOUNT_DISABLED');
 const existing=await stmt(db,'SELECT enabled,role FROM store_member WHERE store_id=? AND uid=?',row.store_id,user.uid).first();
 check(!existing||existing.enabled===1,'매장 이용 권한이 중지되었습니다. 본사에 문의해 주세요.',403,'STORE_FORBIDDEN');
 const gate=`EXISTS(SELECT 1 FROM store_invitation i JOIN store s ON s.id=i.store_id WHERE i.id=? AND i.email=? AND i.revoked=0 AND i.expires>? AND s.enabled=1 AND (i.accepted_uid IS NULL OR i.accepted_uid=?))`;
 const args=[row.id,user.email,Date.now(),user.uid];
 await db.batch([
  stmt(db,`INSERT OR IGNORE INTO staff_account(uid,email) SELECT ?,? WHERE ${gate}`,user.uid,user.email,...args),
  stmt(db,`INSERT OR IGNORE INTO store_member(store_id,uid,role,setup_required) SELECT ?,?,?,? WHERE ${gate}`,row.store_id,user.uid,row.role,Number(row.role==='OWNER'),...args),
  stmt(db,`INSERT INTO account_audit(store_id,actor,action,target) SELECT ?,?,'INVITE_ACCEPT',? WHERE ${gate} AND EXISTS(SELECT 1 FROM store_invitation WHERE id=? AND accepted_uid IS NULL)`,row.store_id,user.uid,row.id,...args,row.id),
  stmt(db,`UPDATE store_invitation SET accepted_uid=? WHERE id=? AND accepted_uid IS NULL AND ${gate}`,user.uid,row.id,...args)
 ]);
 const accepted=await invitation(db,row.id);
 check(accepted.accepted_uid===user.uid,'초대 상태가 변경되었습니다. 다시 확인해 주세요.',409,'INVITATION_CHANGED');
 return {store:{id:row.store_id,name:row.store_name},role:existing?.role??row.role};
}
