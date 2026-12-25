const express=require('express'), multer=require('multer'), sharp=require('sharp');
require('dotenv').config();
const {Pool}=require('pg');
const {createClient}=require('@supabase/supabase-js');
const {randomUUID,scryptSync, timingSafeEqual}=require('node:crypto');
const path=require('node:path');
const {metres,ranked,routeHazards}=require('./logic');
const app=express(); app.set('trust proxy',1);
for(const k of ['DATABASE_URL','SUPABASE_URL','SUPABASE_SECRET_KEY','ADMIN_PASSWORD']) if(!process.env[k]) throw Error('Missing '+k);
const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:true},max:5});
const storage=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}}).storage.from(process.env.SUPABASE_BUCKET||'road-images');
async function tx(fn){const c=await db.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
const fail=(status,message)=>Object.assign(Error(message),{status});
const types=['Pothole','Damaged road','Unsafe location','Waterlogging'], statuses=['Reported','In progress','Fixed'];
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5e6,files:1,fields:10}});
const tokens=new Map(), limits=new Map();
function limit(key,max,window){return (req,res,next)=>{const k=key+':'+req.ip, now=Date.now();let v=limits.get(k);if(!v||v.end<now)limits.set(k,v={n:0,end:now+window});if(++v.n>max)return res.status(429).json({error:'Too many requests; try later.'});next();};}
setInterval(()=>{for(const [k,v] of tokens)if(v.end<Date.now())tokens.delete(k);for(const [k,v] of limits)if(v.end<Date.now())limits.delete(k);},60000).unref();
function auth(role){return (req,res,next)=>{const t=tokens.get(req.get('x-token'));if(!t||t.end<Date.now()||(role&&t.role!==role)||(t.role==='citizen'&&!t.demoVerified))return res.status(401).json({error:'Please log in as '+role});req.user=t;next();};}
function session(res,role,id){const token=randomUUID();tokens.set(token,{role,id,demoVerified:role==='citizen',end:Date.now()+8*3600000});res.json({token,role,demoVerified:role==='citizen'});}
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
async function image(file){if(!file)return null;let b;try{const s=sharp(file.buffer,{limitInputPixels:20000000});const m=await s.metadata();if(!['jpeg','png','webp'].includes(m.format))throw Error();b=await s.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).jpeg({quality:85}).toBuffer();}catch{throw Object.assign(Error('Invalid JPEG, PNG or WebP image'),{status:400});}const name=randomUUID()+'.jpg';const {error}=await storage.upload(name,b,{contentType:'image/jpeg'});if(error)throw Error('Image storage failed');return '/uploads/'+name;}
async function remove(p){if(p){const {error}=await storage.remove([path.basename(p)]);if(error)console.error('Image cleanup failed');}}
app.use(express.json({limit:'512kb'}));app.use(express.static(path.join(__dirname,'public'),{dotfiles:'deny'}));
app.get('/uploads/:name',wrap(async(req,res)=>{if(!/^[a-f0-9-]+\.jpg$/.test(req.params.name))return res.sendStatus(404);const {data,error}=await storage.download(req.params.name);if(error)return res.sendStatus(404);res.set({'Content-Type':'image/jpeg','X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=300'}).send(Buffer.from(await data.arrayBuffer()));}));
// Only deliberately invalid, fictional identity numbers are accepted.
function demoDetails(body) {
  if (body.demoConsent !== true) throw fail(400,'Confirm that you are using fictional demo identity details.');
  const id = typeof body.aadhaar === 'string' ? body.aadhaar.replace(/\s/g,'') : '';
  const mobile = typeof body.mobile === 'string' ? body.mobile.replace(/\s/g,'') : '';
  const name = typeof body.fullName === 'string' ? body.fullName.trim().replace(/\s+/g,' ').toLowerCase() : '';
  if (!/^00000000000[123]$/.test(id) || !/^000000000[123]$/.test(mobile) || !name || name.length > 100) {
    throw fail(400,'Use only the fictional Aadhaar and mobile numbers provided for this demo.');
  }
  return {id,mobile,name};
}
async function matchDemo(body) {
  const {id,mobile,name} = demoDetails(body);
  const result = await db.query('SELECT id FROM demo_identities WHERE id=$1 AND mobile=$2 AND lower(full_name)=$3',[id,mobile,name]);
  if (!result.rowCount) throw fail(400,'Demo identity details do not match.');
  return result.rows[0].id;
}
app.post('/api/register',limit('register',10,3600000),wrap(async(req,res)=>{
  const email=String(req.body.email||'').trim().toLowerCase(), password=req.body.password;
  if(!/^\S+@\S+\.\S+$/.test(email)||email.length>254||typeof password!=='string'||password.length<8||password.length>128)
    throw fail(400,'Valid email and password of 8–128 characters required');
  const identity=await matchDemo(req.body);
  const salt=randomUUID(),hash=scryptSync(password,salt,64).toString('hex');
  try {
    const r=await db.query('INSERT INTO users(email,salt,hash,demo_identity_id) VALUES($1,$2,$3,$4) RETURNING id',[email,salt,hash,identity]);
    session(res,'citizen',r.rows[0].id);
  } catch(e) {
    if(e.code==='23505') throw fail(409,'Email or demo identity already registered. Sign in to your existing account.');
    throw e;
  }
}));
app.post('/api/login',limit('login',15,900000),wrap(async(req,res)=>{
  const {email,password,role}=req.body;
  if(typeof password!=='string'||password.length>128) throw fail(401,'Invalid credentials');
  if(role==='admin'){
    if(!process.env.ADMIN_PASSWORD||password!==process.env.ADMIN_PASSWORD) throw fail(401,'Invalid credentials');
    return session(res,'admin',0);
  }
  const u=(await db.query('SELECT * FROM users WHERE email=$1',[String(email||'').trim().toLowerCase()])).rows[0];
  if(!u||!timingSafeEqual(Buffer.from(u.hash,'hex'),scryptSync(password,u.salt,64))) throw fail(401,'Invalid credentials');
  // Existing email/password accounts keep their reports and must match a test identity before receiving a session.
  if(!u.demo_identity_id){
    if(!req.body.aadhaar) return res.status(403).json({code:'DEMO_VERIFICATION_REQUIRED',error:'Complete demo identity verification to continue.'});
    const identity=await matchDemo(req.body);
    try {
      const r=await db.query('UPDATE users SET demo_identity_id=$1 WHERE id=$2 AND demo_identity_id IS NULL RETURNING id',[identity,u.id]);
      if(!r.rowCount) throw fail(409,'Account already updated. Sign in again.');
    } catch(e) {
      if(e.code==='23505') throw fail(409,'This demo identity is already linked to an account.');
      throw e;
    }
  }
  session(res,'citizen',u.id);
}));
app.post('/api/logout',(req,res)=>{tokens.delete(req.get('x-token'));res.json({ok:true});});
app.get('/api/session',auth(),(req,res)=>res.json({role:req.user.role,demoVerified:req.user.demoVerified}));
app.get('/api/mine',auth('citizen'),wrap(async(req,res)=>res.json((await db.query('SELECT report_id FROM votes WHERE user_id=$1',[req.user.id])).rows.map(r=>r.report_id))));
app.get('/api/reports',auth(),wrap(async(req,res)=>res.json(ranked((await db.query('SELECT * FROM reports')).rows))));
app.get('/api/reports/:id/history',auth(),wrap(async(req,res)=>res.json((await db.query('SELECT status,note,photo,created FROM repairs WHERE report_id=$1 ORDER BY id DESC',[Number(req.params.id)])).rows)));
app.post('/api/reports',auth('citizen'),limit('report',30,3600000),upload.single('photo'),wrap(async(req,res)=>{const {type,note=''}=req.body, sev=Number(req.body.sev),lat=Number(req.body.lat),lng=Number(req.body.lng);if(!types.includes(type)||![1,2,3,4,5].includes(sev)||!String(req.body.lat??'').trim()||!String(req.body.lng??'').trim()||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return res.status(400).json({error:'Invalid report'});let photo=null;try{const duplicate=await tx(async c=>{await c.query('LOCK TABLE reports IN SHARE ROW EXCLUSIVE MODE');const dup=(await c.query("SELECT * FROM reports WHERE type=$1 AND status!='Fixed'",[type])).rows.find(r=>metres(r,{lat,lng})<30);if(dup){const v=await c.query('INSERT INTO votes(report_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[dup.id,req.user.id]);if(!v.rowCount)throw fail(409,'You already reported or confirmed this hazard');await c.query('UPDATE reports SET count=count+1,sev=GREATEST(sev,$1) WHERE id=$2',[sev,dup.id]);return true;}photo=await image(req.file);const r=await c.query('INSERT INTO reports(type,sev,note,lat,lng,photo) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[type,sev,String(note).slice(0,200),lat,lng,photo]);await c.query('INSERT INTO votes(report_id,user_id) VALUES($1,$2)',[r.rows[0].id,req.user.id]);return false;});res.status(201).json({duplicate});}catch(e){await remove(photo);throw e;}}));
app.post('/api/reports/:id/confirm',auth('citizen'),limit('confirm',60,3600000),wrap(async(req,res)=>{const id=Number(req.params.id);await tx(async c=>{const r=(await c.query('SELECT * FROM reports WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!r||r.status==='Fixed')throw fail(404,'Open hazard not found');const v=await c.query('INSERT INTO votes(report_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[id,req.user.id]);if(!v.rowCount)throw fail(409,'Already confirmed');await c.query('UPDATE reports SET count=count+1 WHERE id=$1',[id]);});res.json({ok:true});}));
app.patch('/api/reports/:id',auth('admin'),upload.single('photo'),wrap(async(req,res)=>{const id=Number(req.params.id),{status,note=''}=req.body;if(!statuses.includes(status))throw fail(400,'Invalid status');if(status==='Fixed'&&!req.file)throw fail(400,'Upload repair evidence to mark fixed');let photo=null;try{await tx(async c=>{const r=await c.query('SELECT id FROM reports WHERE id=$1 FOR UPDATE',[id]);if(!r.rowCount)throw fail(404,'Report not found');photo=await image(req.file);await c.query('UPDATE reports SET status=$1 WHERE id=$2',[status,id]);await c.query('INSERT INTO repairs(report_id,status,note,photo) VALUES($1,$2,$3,$4)',[id,status,String(note).slice(0,500),photo]);});}catch(e){await remove(photo);throw e;}res.json({ok:true});}));
app.post('/api/detect',auth('citizen'),limit('detect',20,3600000),upload.single('photo'),wrap(async(req,res)=>{if(!process.env.POTHOLE_MODEL_URL)return res.status(503).json({error:'Trained model not configured'});if(!req.file)return res.status(400).json({error:'Photo required'});const b=await sharp(req.file.buffer,{limitInputPixels:20000000}).resize({width:1024,height:1024,fit:'inside'}).jpeg().toBuffer();const response=await fetch(process.env.POTHOLE_MODEL_URL,{method:'POST',headers:{'Content-Type':'application/json',...(process.env.POTHOLE_MODEL_KEY?{'Authorization':'Bearer '+process.env.POTHOLE_MODEL_KEY}:{})},body:JSON.stringify({image:b.toString('base64')}),signal:AbortSignal.timeout(20000)});if(!response.ok)return res.status(502).json({error:'Model service failed'});const data=await response.json();if(!Array.isArray(data.predictions))return res.status(502).json({error:'Invalid model response'});res.json({predictions:data.predictions.filter(p=>String(p.label).toLowerCase()==='pothole'&&Number.isFinite(p.confidence)&&p.confidence>=0.5&&p.confidence<=1)}); }));
let lastGeo=0;const geoCache=new Map();
app.get('/api/places',auth('citizen'),limit('places',30,60000),wrap(async(req,res)=>{const q=String(req.query.q||'').trim();if(q.length<3||q.length>150)return res.status(400).json({error:'Enter a place name (3–150 characters)'});const key=q.toLowerCase();if(geoCache.has(key))return res.json(geoCache.get(key));if(Date.now()-lastGeo<1100)return res.status(429).json({error:'Wait a moment before searching again'});lastGeo=Date.now();const url=new URL('https://nominatim.openstreetmap.org/search');url.search=new URLSearchParams({q,format:'jsonv2',limit:'5',countrycodes:'in'});const r=await fetch(url,{headers:{'User-Agent':'RoadRisk-local-demo/3.0','Accept-Language':'en'},signal:AbortSignal.timeout(10000)});if(!r.ok)return res.status(502).json({error:'Place search unavailable; use map selection'});const data=(await r.json()).map(x=>({label:x.display_name,lat:Number(x.lat),lng:Number(x.lon)}));if(geoCache.size>500)geoCache.clear();geoCache.set(key,data);res.json(data);}));
app.post('/api/route-risk',auth('citizen'),wrap(async(req,res)=>{const points=req.body.points;if(!Array.isArray(points)||points.length<2||points.length>10000||points.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||Math.abs(p[0])>90||Math.abs(p[1])>180))return res.status(400).json({error:'Invalid route'});res.json(routeHazards(points,ranked((await db.query('SELECT * FROM reports')).rows)));}));
app.use((err,req,res,next)=>{console.error(err.message);res.status(err.status|| (err instanceof multer.MulterError?400:500)).json({error:err.status||err instanceof multer.MulterError?err.message:'Server error'});});
db.query('SELECT demo_identity_id FROM users LIMIT 0').then(()=>app.listen(process.env.PORT||3000,()=>console.log('Supabase database connected. RoadRisk running on port '+(process.env.PORT||3000)))).catch(e=>{console.error('Database connection failed:',e.code||e.message);process.exit(1);});
