const express=require('express'),http=require('http'),crypto=require('crypto'),{WebSocketServer}=require('ws'),{Pool}=require('pg'),{Chess}=require('chess.js');
const T=process.env.BOT_TOKEN,ADMINS=(process.env.ADMIN_IDS||'').split(',').map(Number),HOST=process.env.RENDER_EXTERNAL_URL||process.env.PUBLIC_URL;
const SECRET=crypto.createHash('sha256').update('wh'+T).digest('hex').slice(0,32);
const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},max:8});
const tg=(m,b)=>fetch(`https://api.telegram.org/bot${T}/${m}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(r=>r.json()).catch(()=>({}));
const q=(s,a)=>db.query(s,a).then(r=>r.rows);
function auth(init){try{const p=new URLSearchParams(init),h=p.get('hash');p.delete('hash');
if(Date.now()/1e3-Number(p.get('auth_date'))>604800)return null;
const s=[...p.entries()].map(([k,v])=>k+'='+v).sort().join('\n'),k=crypto.createHmac('sha256','WebAppData').update(T).digest();
return crypto.createHmac('sha256',k).update(s).digest('hex')===h?JSON.parse(p.get('user')):null}catch{return null}}
const isAdmin=id=>ADMINS.includes(Number(id));
async function init(){await q(`CREATE TABLE IF NOT EXISTS users(id bigint PRIMARY KEY,name text,wins int DEFAULT 0,games int DEFAULT 0,rating int DEFAULT 1200,rated int DEFAULT 0);
ALTER TABLE users ADD COLUMN IF NOT EXISTS rated int DEFAULT 0;
CREATE TABLE IF NOT EXISTS games(id serial PRIMARY KEY,white bigint,black bigint,pgn text,result text,kind text,ts timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS paid(game_id int,user_id bigint,PRIMARY KEY(game_id,user_id));
CREATE TABLE IF NOT EXISTS channels(id serial PRIMARY KEY,chat_id text,link text,kind text);
CREATE TABLE IF NOT EXISTS joinreq(chat_id text,user_id bigint,PRIMARY KEY(chat_id,user_id));
CREATE INDEX IF NOT EXISTS g_w ON games(white);CREATE INDEX IF NOT EXISTS g_b ON games(black);CREATE INDEX IF NOT EXISTS u_r ON users(rating DESC);`)}
const subCache=new Map();
async function missing(uid){if(isAdmin(uid))return[];const c0=subCache.get(uid);if(c0&&Date.now()-c0.t<60000)return c0.v;const out=[];
for(const c of await q('SELECT * FROM channels')){const r=await tg('getChatMember',{chat_id:c.chat_id,user_id:uid});let ok=['member','administrator','creator','restricted'].includes(r.result?.status);
if(!ok&&c.kind==='request')ok=(await q('SELECT 1 FROM joinreq WHERE chat_id=$1 AND user_id=$2',[String(c.chat_id),uid])).length>0;
if(!ok)out.push(c.link)}subCache.set(uid,{t:Date.now(),v:out});return out}
const app=express();app.disable('x-powered-by');app.use(express.json({limit:'100kb'}));app.use(express.static('public'));
app.get('/health',(_,r)=>r.send('ok'));
const mw=(req,res,next)=>{req.u=auth(req.headers['x-init']);req.u?next():res.status(401).json({e:'auth'})};
const adm=(req,res,next)=>isAdmin(req.u.id)?next():res.status(403).json({e:'admin'});
const wrap=f=>(req,res)=>f(req,res).catch(e=>{console.error(e);res.status(500).json({e:'server'})});
app.get('/api/me',mw,wrap(async(req,res)=>{const u=req.u;
const me=(await q('INSERT INTO users(id,name) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET name=$2 RETURNING rating,wins,games',[u.id,u.first_name]))[0];
res.json({id:u.id,admin:isAdmin(u.id),missing:await missing(u.id),link:process.env.BOT_LINK||'',...me})}));
app.get('/api/top',mw,wrap(async(req,res)=>res.json(await q('SELECT name,wins,games,rating FROM users WHERE rated>0 ORDER BY rating DESC,wins DESC LIMIT 10'))));
app.get('/api/games',mw,wrap(async(req,res)=>res.json(await q(`SELECT g.id,g.result,g.kind,g.white,g.black,uw.name wn,ub.name bn,(p.user_id IS NOT NULL) paid FROM games g LEFT JOIN users uw ON uw.id=g.white LEFT JOIN users ub ON ub.id=g.black LEFT JOIN paid p ON p.game_id=g.id AND p.user_id=$1 WHERE g.white=$1 OR g.black=$1 ORDER BY g.id DESC LIMIT 20`,[req.u.id]))));
app.post('/api/botgame',mw,wrap(async(req,res)=>{const{pgn,result}=req.body;if(typeof pgn!=='string'||pgn.length>5000)return res.status(400).json({});
const r=await q('INSERT INTO games(white,black,pgn,result,kind) VALUES($1,0,$2,$3,\'bot\') RETURNING id',[req.u.id,pgn,String(result).slice(0,7)]);res.json({id:r[0].id})}));
app.get('/api/game/:id',mw,wrap(async(req,res)=>{const g=(await q('SELECT * FROM games WHERE id=$1',[+req.params.id||0]))[0];
if(!g||(![g.white,g.black].map(Number).includes(req.u.id)&&!isAdmin(req.u.id)))return res.status(404).json({});
const ok=isAdmin(req.u.id)||(await q('SELECT 1 FROM paid WHERE game_id=$1 AND user_id=$2',[g.id,req.u.id])).length;
ok?res.json({pgn:g.pgn,white:Number(g.white)===req.u.id}):res.status(402).json({})}));
app.post('/api/invoice',mw,wrap(async(req,res)=>{const id=+req.body.gameId||0;const g=(await q('SELECT white,black FROM games WHERE id=$1',[id]))[0];
if(!g||![g.white,g.black].map(Number).includes(req.u.id))return res.status(404).json({});
const r=await tg('createInvoiceLink',{title:"Yurishlar tahlili",description:"O'yindagi xato va to'g'ri yurishlar tahlili",payload:`rv:${id}:${req.u.id}`,currency:'XTR',prices:[{label:'Tahlil',amount:3}]});res.json({link:r.result})}));
app.get('/api/admin/stats',mw,adm,wrap(async(req,res)=>res.json((await q('SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM games) games,(SELECT count(*) FROM paid) paid'))[0])));
app.get('/api/admin/channels',mw,adm,wrap(async(req,res)=>res.json(await q('SELECT * FROM channels ORDER BY id'))));
app.post('/api/admin/channels',mw,adm,wrap(async(req,res)=>{const{chat_id,link,kind}=req.body;if(!chat_id||!link)return res.status(400).json({});await q('INSERT INTO channels(chat_id,link,kind) VALUES($1,$2,$3)',[chat_id,link,kind==='request'?'request':'public']);subCache.clear();res.json({})}));
app.delete('/api/admin/channels/:id',mw,adm,wrap(async(req,res)=>{await q('DELETE FROM channels WHERE id=$1',[+req.params.id]);subCache.clear();res.json({})}));
app.post('/tg/'+SECRET,async(req,res)=>{res.sendStatus(200);if(req.headers['x-telegram-bot-api-secret-token']!==SECRET)return;const u=req.body;
try{if(u.pre_checkout_query)tg('answerPreCheckoutQuery',{pre_checkout_query_id:u.pre_checkout_query.id,ok:true});
const m=u.message,sp=m?.successful_payment;
if(sp&&sp.currency==='XTR'){const[,gid,uid]=sp.invoice_payload.split(':');if(Number(uid)===m.from.id)await q('INSERT INTO paid VALUES($1,$2) ON CONFLICT DO NOTHING',[gid,uid])}
if(m?.text?.startsWith('/start'))tg('sendMessage',{chat_id:m.chat.id,text:"♟ Shaxmat\nDo'stlar bilan, online yoki bot bilan o'ynang.",reply_markup:{inline_keyboard:[[{text:"♟ O'ynash",web_app:{url:HOST}}]]}});
if(u.chat_join_request){subCache.delete(u.chat_join_request.from.id);await q('INSERT INTO joinreq VALUES($1,$2) ON CONFLICT DO NOTHING',[String(u.chat_join_request.chat.id),u.chat_join_request.from.id])}}catch(e){console.error(e)}});
// ---------- o'yin ----------
const server=http.createServer(app),wss=new WebSocketServer({server,path:'/ws',maxPayload:2048});
let queue=[];const rooms=new Map(),games=new Set(),byUser=new Map(),conn=new Map();
const sendU=(id,o)=>{const w=conn.get(id);w&&w.readyState===1&&w.send(JSON.stringify(o))};
const snap=(g,id,t)=>({t,color:g.p.w===id?'w':'b',opp:g.p.w===id?g.n.b:g.n.w,kind:g.kind,pgn:g.chess.pgn(),wt:g.t.w,bt:g.t.b});
function start(a,b,kind){if(Math.random()<.5)[a,b]=[b,a];
const g={chess:new Chess(),p:{w:a.u.id,b:b.u.id},n:{w:a.u.first_name,b:b.u.first_name},t:{w:9e5,b:9e5},last:Date.now(),over:false,kind,draw:null,dc:{}};
games.add(g);byUser.set(a.u.id,g);byUser.set(b.u.id,g);sendU(a.u.id,snap(g,a.u.id,'start'));sendU(b.u.id,snap(g,b.u.id,'start'))}
const tick=g=>{const c=g.chess.turn(),n=Date.now();g.t[c]-=n-g.last;g.last=n};
async function elo(w,b,res){const[a,c]=await Promise.all([w,b].map(id=>q('SELECT rating,rated FROM users WHERE id=$1',[id]).then(r=>r[0])));
const s=res==='1-0'?1:res==='0-1'?0:.5,ex=1/(1+10**((c.rating-a.rating)/400)),K=r=>r<20?40:24;
const na=Math.round(a.rating+K(a.rated)*(s-ex)),nc=Math.round(c.rating+K(c.rated)*(ex-s));
await q('UPDATE users SET rating=$2,rated=rated+1,wins=wins+$3 WHERE id=$1',[w,na,s===1?1:0]);await q('UPDATE users SET rating=$2,rated=rated+1,wins=wins+$3 WHERE id=$1',[b,nc,s===0?1:0]);
return{w:na-a.rating,b:nc-c.rating}}
async function finish(g,res,why){if(g.over)return;g.over=true;games.delete(g);byUser.delete(g.p.w);byUser.delete(g.p.b);
try{if(g.chess.history().length<2){for(const id of[g.p.w,g.p.b])sendU(id,{t:'end',res:'*',why:'O\'yin bekor qilindi'});return}
const r=await q('INSERT INTO games(white,black,pgn,result,kind) VALUES($1,$2,$3,$4,$5) RETURNING id',[g.p.w,g.p.b,g.chess.pgn(),res,g.kind]);
await q('UPDATE users SET games=games+1 WHERE id=ANY($1)',[[g.p.w,g.p.b]]);const d=g.kind==='online'?await elo(g.p.w,g.p.b,res):{w:0,b:0};
sendU(g.p.w,{t:'end',res,why,gameId:r[0].id,d:d.w,kind:g.kind});sendU(g.p.b,{t:'end',res,why,gameId:r[0].id,d:d.b,kind:g.kind})}catch(e){console.error(e)}}
wss.on('connection',(ws,req)=>{const u=auth(new URL(req.url,'http://x').searchParams.get('i'));if(!u)return ws.close();ws.u=u;ws.alive=true;
const old=conn.get(u.id);if(old&&old!==ws){old.u=null;old.close()}conn.set(u.id,ws);
let g=byUser.get(u.id);if(g&&!g.over){delete g.dc[u.id];sendU(u.id,snap(g,u.id,'resume'))}
ws.on('pong',()=>ws.alive=true);
ws.on('message',d=>{let m;try{m=JSON.parse(d)}catch{return}const g=byUser.get(u.id);
if(m.t==='queue'&&!g){queue=queue.filter(x=>x.readyState===1&&x.u&&x.u.id!==u.id);const o=queue.shift();o?start(o,ws,'online'):queue.push(ws)}
if(m.t==='create'&&!g){for(const[c,w]of rooms)if(w.u.id===u.id)rooms.delete(c);const c=Math.random().toString(36).slice(2,6).toUpperCase();rooms.set(c,ws);sendU(u.id,{t:'code',code:c})}
if(m.t==='join'&&!g){const c=String(m.code).toUpperCase().slice(0,4),h=rooms.get(c);if(h&&h.u&&h.u.id!==u.id&&h.readyState===1){rooms.delete(c);start(h,ws,'friend')}else sendU(u.id,{t:'err',m:'Xona topilmadi'})}
if(m.t==='cancel')queue=queue.filter(x=>x!==ws);
if(!g||g.over)return;const col=g.p.w===u.id?'w':'b',opp=col==='w'?g.p.b:g.p.w;
if(m.t==='resign')finish(g,col==='w'?'0-1':'1-0',"Taslim bo'ldi");
if(m.t==='draw'){if(g.draw&&g.draw!==col)finish(g,'1/2-1/2','Durang kelishildi');else{g.draw=col;sendU(opp,{t:'drawoffer'})}}
if(m.t==='nodraw')g.draw=null;
if(m.t==='move'&&g.chess.turn()===col){tick(g);const promo='qrbn'.includes(m.promo)?m.promo:'q';let mv=null;try{mv=g.chess.move({from:String(m.from),to:String(m.to),promotion:promo})}catch{}
if(!mv){g.last=Date.now();return sendU(u.id,snap(g,u.id,'resume'))}g.draw=null;g.last=Date.now();
for(const id of[g.p.w,g.p.b])sendU(id,{t:'move',from:mv.from,to:mv.to,san:mv.san,wt:g.t.w,bt:g.t.b});
if(g.chess.game_over())finish(g,g.chess.in_checkmate()?(col==='w'?'1-0':'0-1'):'1/2-1/2',g.chess.in_checkmate()?'Mat':g.chess.in_stalemate()?'Pat':'Durang')}});
ws.on('close',()=>{queue=queue.filter(x=>x!==ws);for(const[c,w]of rooms)if(w===ws)rooms.delete(c);if(!ws.u)return;if(conn.get(ws.u.id)===ws)conn.delete(ws.u.id);const g=byUser.get(ws.u.id);if(g&&!g.over)g.dc[ws.u.id]=Date.now()})});
setInterval(()=>{for(const g of[...games]){if(!g.over){tick(g);const c=g.chess.turn();if(g.t[c]<=0)finish(g,c==='w'?'0-1':'1-0','Vaqt tugadi');
for(const[id,t]of Object.entries(g.dc))if(Date.now()-t>45000)finish(g,Number(id)===g.p.w?'0-1':'1-0','Rakib ulanishni yo\'qotdi')}}},1000);
setInterval(()=>wss.clients.forEach(w=>{if(!w.alive)return w.terminate();w.alive=false;w.ping()}),30000);
init().then(()=>server.listen(process.env.PORT||3000,()=>{console.log('ok');
if(HOST)tg('setWebhook',{url:`${HOST}/tg/${SECRET}`,secret_token:SECRET,allowed_updates:['message','pre_checkout_query','chat_join_request']})}));
