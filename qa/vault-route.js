// Private website only. The client holds the passphrase and validates the book.
export async function walletRoute(req,db,hash,respond){
 const user=req.headers.get('oai-authenticated-user-id');
 if(!user)return respond({},401);
 const id='vault44.'+await hash(user);
 const raw=(await db.prepare('SELECT json FROM settings WHERE id=?').bind(id).first())?.json;
 const current=raw?JSON.parse(raw):{revision:null};
 if(req.method==='GET')return respond(current);
 if(!['PUT','DELETE'].includes(req.method))return respond({},405);
 if(req.headers.get('origin')!==new URL(req.url).origin||req.headers.get('x-sarraf-sync')!=='44'||req.headers.get('content-type')!=='application/json')return respond({},403);
 if(+req.headers.get('content-length')>1450000)return respond({},413);
 const body=await req.text();
 if(body.length>1450000)return respond({},413);
 let d;try{d=JSON.parse(body)}catch{return respond({},400)}
 if(d?.revision!==current.revision)return respond({},409);
 let query;
 if(req.method==='DELETE'){
   if(!raw)return respond({},404);
   query=db.prepare('DELETE FROM settings WHERE id=? AND json=?').bind(id,raw);
 }else{
   const b=d.box;
   try{
    if(!b||Object.keys(b).sort().join()!=='data,format,iv,salt'||b.format!=='sarraf-encrypted-1')throw Error();
    for(const [k,n] of [['salt',16],['iv',12],['data',0]]){
      const x=b[k],v=atob(x);
      if(btoa(v)!==x||(n?v.length!==n:v.length<32))throw Error();
    }
   }catch{return respond({},400)}
   const next=JSON.stringify({revision:crypto.randomUUID(),stamp:Date.now(),box:b});
   query=raw?db.prepare('UPDATE settings SET json=? WHERE id=? AND json=?').bind(next,id,raw):
    db.prepare('INSERT OR IGNORE INTO settings(id,json) VALUES(?,?)').bind(id,next);
 }
 const result=await query.run();
 return result.meta.changes?respond({ok:true}):respond({},409);
}
