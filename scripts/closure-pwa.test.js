const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../service-worker.js'),'utf8');
function worker(){
 const events={},stores=new Map();let offline=false,forced=0;
 const key=r=>new URL(typeof r==='string'?r:r.url,'https://local.test').href;
 const caches={
  async open(name){if(!stores.has(name))stores.set(name,new Map());const store=stores.get(name);return {
   async add(r){if(offline)throw Error('offline');store.set(key(r),new Response('shell'));},
   async put(r,v){store.set(key(r),v);},async match(r){return store.get(key(r));}
  };},
  async keys(){return [...stores.keys()];},async delete(n){return stores.delete(n);},
  async match(r){for(const store of stores.values())if(store.has(key(r)))return store.get(key(r));}
 };
 const self={location:{origin:'https://local.test'},addEventListener:(name,fn)=>events[name]=fn,skipWaiting:()=>{forced++;}};
 class LocalRequest extends Request{constructor(url,options){super(new URL(url,'https://local.test'),options);}}
 vm.runInNewContext(source,{self,caches,URL,Request:LocalRequest,Response,Date,fetch:async()=>{if(offline)throw Error('offline');return new Response('network');}});
 return {events,caches,setOffline:v=>offline=v,forced:()=>forced};
}
test('portal shell assets exist and are included in offline installation',async()=>{
 const w=worker();let pending;w.events.install({waitUntil:p=>pending=p});await pending;
 const cache=await w.caches.open((await w.caches.keys())[0]);
 for(const name of ['portal-experience.css','portal-entry.js','account-platform.js']){
  assert.ok(fs.existsSync(path.join(__dirname,'../assets',name)));assert.ok(await cache.match('/assets/'+name));
 }
 assert.equal(w.forced(),0);
});
test('private query requests and writes are not intercepted',()=>{
 const w=worker();
 for(const request of [{method:'POST',url:'https://local.test/assets/example.js'}, {method:'GET',url:'https://local.test/assets/account.js?code=123456',mode:'cors'}, {method:'GET',url:'https://firestore.googleapis.com/private',mode:'cors'}]){
  let intercepted=false;w.events.fetch({request,respondWith:()=>intercepted=true});assert.equal(intercepted,false);
 }
});
test('offline navigation uses the static portal shell without storing the access code',async()=>{
 const w=worker();let pending;w.events.install({waitUntil:p=>pending=p});await pending;w.setOffline(true);
 w.events.fetch({request:{method:'GET',mode:'navigate',url:'https://local.test/student.html?code=123456'},respondWith:p=>pending=p});
 assert.ok(await pending);assert.equal(await w.caches.match('/student.html?code=123456'),undefined);
});
test('dynamic track artwork uses the release asset URL',()=>{
 const app=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8');
 const section=app.slice(app.indexOf('function publicTrackArtwork('),app.indexOf('function publicLearningTracks('));
 const artwork=vm.runInNewContext(section+';publicTrackArtwork',{versionAssetUrl:asset=>({href:asset+'?v=70.0.11&rev=abc123'})});
 assert.match(artwork('code'),/track-photos\/programming\.webp\?v=70\.0\.11&rev=abc123/);
});
