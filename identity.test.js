const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
function setup(){
  const routes=new Map(), users=new Map(), identities=new Map([
    ['000000000001',{full_name:'Ananya Sharma',mobile:'0000000001'}],
    ['000000000002',{full_name:'Rahul Kumar',mobile:'0000000002'}]
  ]);
  const app={set(){},use(){},listen(){}};
  for(const verb of ['get','post','patch'])app[verb]=(path,...handlers)=>routes.set(verb+path,handlers);
  const express=()=>app; express.json=express.static=()=>()=>{};
  const multer=()=>({single:()=> (req,res,next)=>next()});
  multer.memoryStorage=()=>({});multer.MulterError=class extends Error{};
  const pool={async query(sql,params=[]){
    if(sql.startsWith('SELECT demo_identity_id'))return {rows:[]};
    if(sql.startsWith('SELECT id FROM demo_identities')){
      const [id,mobile,name]=params,r=identities.get(id);
      return r&&r.mobile===mobile&&r.full_name.toLowerCase()===name?{rowCount:1,rows:[{id}]}:{rowCount:0,rows:[]};
    }
    if(sql.startsWith('INSERT INTO users')){
      const [email,salt,hash,demo_identity_id]=params;
      if(users.has(email)||[...users.values()].some(u=>u.demo_identity_id===demo_identity_id))throw Object.assign(Error('duplicate'),{code:'23505'});
      const id=users.size+1;users.set(email,{id,email,salt,hash,demo_identity_id});return {rows:[{id}]};
    }
    if(sql.startsWith('SELECT * FROM users'))return {rows:users.has(params[0])?[users.get(params[0])]:[]};
    if(sql.startsWith('UPDATE users SET demo_identity_id')){
      const [identity,id]=params;
      if([...users.values()].some(u=>u.demo_identity_id===identity))throw Object.assign(Error('duplicate'),{code:'23505'});
      const u=[...users.values()].find(u=>u.id===id&&!u.demo_identity_id);
      if(!u)return {rowCount:0};u.demo_identity_id=identity;return {rowCount:1,rows:[{id}]};
    }
    throw Error('Unexpected SQL in test: '+sql);
  }};
  const mocks={express,multer,sharp:()=>{},dotenv:{config(){}},pg:{Pool:class{constructor(){return pool;}}},'@supabase/supabase-js':{createClient:()=>({storage:{from:()=>({})}})},'./logic':{}};
  vm.runInNewContext(fs.readFileSync(__dirname+'/server.js','utf8'),{Buffer,require:k=>mocks[k]||require(k),__dirname,process:{env:{DATABASE_URL:'test',SUPABASE_URL:'test',SUPABASE_SECRET_KEY:'test',ADMIN_PASSWORD:'admin-test'},exit(){throw Error('unexpected exit');}},console,setInterval:()=>({unref(){}})});
  async function call(path,body,token,verb='post'){
    const handlers=routes.get(verb+path);
    return new Promise((resolve,reject)=>{
      const req={body,ip:'test',get:()=>token};const res={code:200,status(n){this.code=n;return this;},json(data){resolve({status:this.code,data});}};
      let i=0;function next(e){if(e){resolve({status:e.status||500,data:{error:e.message}});return;}const h=handlers[i++];if(!h){reject(Error('No response'));return;}try{Promise.resolve(h(req,res,next)).catch(next);}catch(err){next(err);}}
      next();
    });
  }
  return {call,users};
}
const identity={aadhaar:'0000 0000 0001',mobile:'0000000001',fullName:'Ananya Sharma',demoConsent:true};
const credentials={email:'citizen@example.test',password:'test-password'};
test('matching fictional identity registers, allows session; duplicates fail',async()=>{
  const {call}=setup();
  const r=await call('/api/register',{...credentials,...identity});
  assert.equal(r.status,200);assert.ok(r.data.demoVerified);
  assert.equal((await call('/api/session',{},r.data.token,'get')).status,200);
  assert.equal((await call('/api/register',{...credentials,...identity,email:'another@example.test'})).status,409);
});
test('mismatch, non-demo number and missing consent rejected',async()=>{
  const {call}=setup();
  for(const change of [{fullName:'Wrong Name'},{mobile:'0000000002'},{aadhaar:'123456789012'},{demoConsent:false}]){
    assert.equal((await call('/api/register',{...credentials,...identity,...change})).status,400);
  }
  assert.equal((await call('/api/reports',{},undefined)).status,401);
});
test('legacy account requires matching identity after password, then signs in normally',async()=>{
  const {call,users}=setup();const salt='test-salt';
  users.set(credentials.email,{id:1,email:credentials.email,salt,hash:crypto.scryptSync(credentials.password,salt,64).toString('hex'),demo_identity_id:null});
  let r=await call('/api/login',credentials);
  assert.equal(r.status,403);assert.equal(r.data.code,'DEMO_VERIFICATION_REQUIRED');
  assert.equal((await call('/api/login',{...credentials,...identity,password:'wrong'})).status,401);
  r=await call('/api/login',{...credentials,...identity});assert.equal(r.status,200);
  assert.equal(users.get(credentials.email).demo_identity_id,'000000000001');
  assert.equal((await call('/api/login',credentials)).status,200);
  assert.equal((await call('/api/login',{role:'admin',password:'admin-test'})).data.role,'admin');
});
