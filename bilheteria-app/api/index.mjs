import {Pool} from 'pg';
import {randomUUID,createHmac,timingSafeEqual} from 'node:crypto';
import QRCode from 'qrcode';
const db = new Pool({connectionString:process.env.DATABASE_URL,max:3});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const clean=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const eq=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y);};
function config(){if(!process.env.DATABASE_URL)fail(503,'Banco ainda não configurado.');}
function sign(s){if((process.env.SESSION_SECRET||'').length<32)fail(503,'Autenticação ainda não configurada.');return createHmac('sha256',process.env.SESSION_SECRET).update(s).digest('hex');}
function role(req){const c=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('duke_session='));if(!c)return '';const [r,e,h]=c.slice(13).split('.');if(!['admin','portaria'].includes(r)||!Number.isFinite(+e)||+e<Date.now()||!eq(h,sign(r+'.'+e)))return '';return r;}
function auth(req,admin=false){const r=role(req);if(!r||(admin&&r!=='admin'))fail(401,'Faça login.');return r;}
function origin(req){const o=req.headers.origin;if(!o||o!==('https://'+req.headers.host))fail(403,'Origem inválida.');}
async function limit(req,action,max){const ip=String(req.headers['x-vercel-forwarded-for']||req.headers['x-forwarded-for']||'unknown').split(',')[0].trim();const key=action+':'+ip;
const r=await db.query(`INSERT INTO rate_limits(key,hits,expires_at) VALUES($1,1,now()+interval '10 minutes') ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN rate_limits.expires_at<now() THEN 1 ELSE rate_limits.hits+1 END,expires_at=CASE WHEN rate_limits.expires_at<now() THEN now()+interval '10 minutes' ELSE rate_limits.expires_at END RETURNING hits`,[key]);if(r.rows[0].hits>max)fail(429,'Muitas tentativas. Tente novamente mais tarde.');}
async function mp(path,options={}){if(!process.env.MP_ACCESS_TOKEN)fail(503,'Pix ainda não configurado.');const r=await fetch('https://api.mercadopago.com'+path,{...options,headers:{Authorization:'Bearer '+process.env.MP_ACCESS_TOKEN,'Content-Type':'application/json',...options.headers},signal:AbortSignal.timeout(12000)});if(!r.ok)fail(502,'Mercado Pago indisponível ou pagamento recusado pela API.');return r.json();}
async function lookup(id){return (await db.query('SELECT * FROM ticket_orders WHERE id=$1',[id])).rows[0];}
function verifyPayment(p,o){return p&&String(p.external_reference)===o.id&&Math.round(Number(p.transaction_amount)*100)===o.snapshot.price_cents&&p.currency_id==='BRL'&&p.payment_method_id==='pix'&&(!o.payment_id||String(p.id)===o.payment_id);}
async function refresh(o){
 if(o.snapshot.price_cents===0)return o;
 let p;
 if(o.payment_id)p=await mp('/v1/payments/'+encodeURIComponent(o.payment_id));
 else {const search=await mp('/v1/payments/search?external_reference='+encodeURIComponent(o.id));p=(search.results||[]).find(p=>verifyPayment(p,o));if(!p)return o;}
 if(!verifyPayment(p,o))fail(409,'Pagamento divergente. Procure a organização.');
 const status=p.status==='approved'?'paid':['cancelled','rejected','refunded','charged_back'].includes(p.status)?'void':'pending';
 const pix=p.point_of_interaction?.transaction_data||{};
 await db.query('UPDATE ticket_orders SET status=$2,payment_id=$3,pix_code=COALESCE($4,pix_code),pix_image=COALESCE($5,pix_image) WHERE id=$1',[o.id,status,String(p.id),pix.qr_code||null,pix.qr_code_base64||null]);
 return lookup(o.id);
}
async function ticket(o){const s=o.snapshot;return {id:o.id,status:o.status,name:o.buyer_name,event:s.event_name,ticket:s.name,description:s.description,price:s.price_cents,credit:s.credit_cents,startsAt:s.starts_at,validUntil:s.valid_until,usedAt:o.used_at,pix:o.status==='pending'?o.pix_code:null,pixImage:o.status==='pending'?o.pix_image:null,code:o.status==='paid'?o.ticket_token:null,qr:o.status==='paid'?await QRCode.toDataURL('DUKE:'+o.ticket_token,{width:320,margin:3,errorCorrectionLevel:'M'}):null};}
async function order(req,b){
 await limit(req,'order',25);
 const id=clean(b.id,36),type=clean(b.type,36),name=clean(b.name,120),phone=clean(b.whatsapp,26).replace(/\D/g,''),email=clean(b.email,180),cpf=clean(b.cpf,20).replace(/\D/g,'');
 if(!uuid.test(id)||!uuid.test(type)||name.length<3||phone.length<10||phone.length>13||b.adult!==true||b.privacy!==true)fail(400,'Confira nome, WhatsApp, declaração de idade e privacidade.');
 let o=await lookup(id);
 if(!o){
 const c=await db.connect();try{await c.query('BEGIN');const t=(await c.query('SELECT * FROM ticket_types WHERE id=$1 FOR UPDATE',[type])).rows[0];
 if(!t||!t.active||Date.parse(t.sales_end)<=Date.now())fail(409,'Ingresso indisponível.');
 if(t.price_cents>0&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||cpf.length!==11))fail(400,'Para Pix, informe e-mail e CPF do pagador.');
 if(t.price_cents===0&&(await c.query("SELECT 1 FROM ticket_orders WHERE type_id=$1 AND whatsapp=$2 AND status<>'void' LIMIT 1",[type,phone])).rowCount)fail(409,'Já existe ingresso OFF para este WhatsApp neste lote. Procure a Duke se perdeu o código.');
 const count=Number((await c.query("SELECT count(*) FROM ticket_orders WHERE type_id=$1 AND status<>'void'",[type])).rows[0].count);if(count>=t.capacity)fail(409,'Lote esgotado.');
 await c.query('INSERT INTO ticket_orders(id,ticket_token,type_id,buyer_name,whatsapp,email,snapshot,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING',[id,randomUUID(),type,name,phone,email||null,JSON.stringify(t),t.price_cents===0?'paid':'pending']);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}o=await lookup(id);
 }
 if(o.type_id!==type||o.buyer_name!==name||o.whatsapp!==phone||String(o.email||'')!==email)fail(409,'Pedido incompatível.');
 if(o.snapshot.price_cents>0&&o.status==='pending'&&!o.payment_id){
 if(cpf.length!==11)fail(400,'CPF necessário para iniciar o Pix.');
 const p=await mp('/v1/payments',{method:'POST',headers:{'X-Idempotency-Key':id},body:JSON.stringify({transaction_amount:o.snapshot.price_cents/100,description:(o.snapshot.event_name+' - '+o.snapshot.name).slice(0,200),payment_method_id:'pix',external_reference:id,payer:{email,identification:{type:'CPF',number:cpf}}})});
 if(!verifyPayment(p,o))fail(409,'Pagamento divergente.');
 const pix=p.point_of_interaction?.transaction_data||{};await db.query('UPDATE ticket_orders SET payment_id=$2,pix_code=$3,pix_image=$4,status=$5 WHERE id=$1',[id,String(p.id),pix.qr_code||null,pix.qr_code_base64||null,p.status==='approved'?'paid':'pending']);o=await lookup(id);
 }
 return ticket(o);
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 try{config();const op=String(req.query.op||'');const b=typeof req.body==='string'?JSON.parse(req.body||'{}'):req.body||{};
 if(req.method==='POST'&&op!=='webhook')origin(req);
 let result;
 if(op==='webhook'&&req.method==='POST'){
 const id=String(req.query['data.id']||''),rid=String(req.headers['x-request-id']||''),parts=Object.fromEntries(String(req.headers['x-signature']||'').split(',').map(x=>x.trim().split('='))),secret=process.env.MP_WEBHOOK_SECRET;
 if(!secret||!/^\d+$/.test(id)||!rid||!parts.ts||!parts.v1)fail(401,'Notificação inválida.');
 const expected=createHmac('sha256',secret).update('id:'+id+';request-id:'+rid+';ts:'+parts.ts+';').digest('hex');
 if(!eq(parts.v1,expected))fail(401,'Assinatura inválida.');
 const p=await mp('/v1/payments/'+id);
 if(uuid.test(String(p.external_reference||''))){const o=await lookup(p.external_reference);if(o&&verifyPayment(p,o))await refresh({...o,payment_id:id});}
 result={ok:true};
 }else if(op==='catalog'&&req.method==='GET'){
 result=(await db.query(`SELECT t.*,GREATEST(0,t.capacity-(SELECT count(*) FROM ticket_orders o WHERE o.type_id=t.id AND o.status<>'void')) AS remaining FROM ticket_types t WHERE t.active AND t.sales_end>now() ORDER BY t.starts_at,t.price_cents`)).rows;
 }else if(op==='order'&&req.method==='POST')result=await order(req,b);
 else if(op==='ticket'&&req.method==='POST'){await limit(req,'ticket',180);if(!uuid.test(b.id||''))fail(400,'Código inválido.');const o=await lookup(b.id);if(!o)fail(404,'Pedido não encontrado.');result=await ticket(await refresh(o));}
 else if(op==='login'&&req.method==='POST'){await limit(req,'login',8);const r=clean(b.user,30),p=r==='admin'?process.env.ADMIN_PASSWORD:r==='portaria'?process.env.DOOR_PASSWORD:null;if(!p||p.length<12||!eq(clean(b.password,256),p))fail(401,'Credenciais inválidas.');const s=r+'.'+(Date.now()+8*3600000);res.setHeader('Set-Cookie','duke_session='+s+'.'+sign(s)+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800');result={role:r};}
 else if(op==='logout'&&req.method==='POST'){res.setHeader('Set-Cookie','duke_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0');result={ok:true};}
 else if(op==='session'&&req.method==='GET')result={role:role(req)};
 else if(op==='scan'&&req.method==='POST'){
 auth(req);const token=clean(b.code,80).replace(/^DUKE:/,'');if(!uuid.test(token))fail(400,'QR Code inválido.');
 let o=(await db.query('SELECT * FROM ticket_orders WHERE ticket_token=$1',[token])).rows[0];if(!o)fail(404,'Ingresso inexistente.');o=await refresh(o);
 if(o.status!=='paid')fail(409,'Ingresso não pago ou cancelado.');if(o.used_at)fail(409,'Ingresso já utilizado em '+new Date(o.used_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'}));
 if(Date.parse(o.snapshot.starts_at)>Date.now())fail(409,'Evento ainda não começou.');if(Date.parse(o.snapshot.valid_until)<=Date.now())fail(409,'Horário limite ultrapassado.');
 if(b.consume===true){const u=await db.query("UPDATE ticket_orders SET used_at=now() WHERE id=$1 AND used_at IS NULL AND status='paid' AND now()>=(snapshot->>'starts_at')::timestamptz AND now()<(snapshot->>'valid_until')::timestamptz RETURNING used_at",[o.id]);if(!u.rowCount)fail(409,'Ingresso indisponível ou já utilizado.');}
 result={name:o.buyer_name,event:o.snapshot.event_name,ticket:o.snapshot.name,description:o.snapshot.description,credit:o.snapshot.credit_cents,validUntil:o.snapshot.valid_until,consumed:b.consume===true};
 }else if(op==='admin'&&req.method==='GET'){auth(req,true);result=(await db.query(`SELECT t.*,count(o.id) FILTER(WHERE o.status='paid')::int AS issued,count(o.id) FILTER(WHERE o.status='pending')::int AS pending,count(o.id) FILTER(WHERE o.used_at IS NOT NULL)::int AS checked_in,COALESCE(sum((o.snapshot->>'price_cents')::int) FILTER(WHERE o.status='paid'),0)::int AS gross FROM ticket_types t LEFT JOIN ticket_orders o ON o.type_id=t.id GROUP BY t.id ORDER BY t.starts_at DESC`)).rows;}
 else if(op==='create'&&req.method==='POST'){auth(req,true);const event=clean(b.event,120),name=clean(b.name,100),description=clean(b.description,500),price=Number(b.price),credit=Number(b.credit),capacity=Number(b.capacity),start=Date.parse(b.start),end=Date.parse(b.end),sales=Date.parse(b.sales);if(!event||!name||![price,credit,capacity].every(Number.isSafeInteger)||price<0||credit<0||price>10000000||credit>10000000||capacity<1||capacity>10000||!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(sales)||end<=start||sales>end||sales<=Date.now())fail(400,'Revise valores, quantidade e datas.');const id=randomUUID();await db.query('INSERT INTO ticket_types(id,event_name,name,description,price_cents,credit_cents,capacity,starts_at,valid_until,sales_end,active) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false)',[id,event,name,description,price,credit,capacity,new Date(start),new Date(end),new Date(sales)]);result={id};}
 else if(op==='toggle'&&req.method==='POST'){auth(req,true);if(!uuid.test(b.id||'')||typeof b.active!=='boolean')fail(400,'Dados inválidos.');await db.query('UPDATE ticket_types SET active=$2 WHERE id=$1',[b.id,b.active]);result={ok:true};}
 else fail(404,'Rota inexistente.');
 return res.status(200).json(result);
 }catch(e){return res.status(e.status||500).json({error:e.status?e.message:'Erro interno. Procure a organização.'});}
}
