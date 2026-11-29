// Only read invitation context; never navigate to a return URL supplied by a link.
export function invitationLink(href){
 const url=new URL(href),nested=url.searchParams.get('link');
 if(nested){try{return invitationLink(nested);}catch{return {id:null,code:null};}}
 let id=url.searchParams.get('invite');
 try{if(!id&&url.searchParams.get('continueUrl'))id=new URL(url.searchParams.get('continueUrl')).searchParams.get('invite');}catch{}
 const code=url.searchParams.get('mode')==='signIn'?url.searchParams.get('oobCode'):null;
 return {id:/^[a-f0-9-]{36}$/.test(id??'')?id:null,code:typeof code==='string'&&code.length>0&&code.length<=2048?code:null};
}
