const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../service-worker.js'),'utf8');

function pushWorker(){
 const events={},stored=new Map(),shown=[],opened=[],messages=[],closed=[];let windows=[];
 const caches={open:async()=>({put:async(k,v)=>stored.set(k,v.clone()),match:async k=>stored.get(k)?.clone()})};
 const self={location:{origin:'https://local.test'},addEventListener:(k,fn)=>(events[k]||=[]).push(fn),registration:{showNotification:async(title,options)=>shown.push({title,options}),getNotifications:async()=>[{data:{audience:'student'},close:()=>closed.push(true)}]}};
 const clients={matchAll:async()=>windows,openWindow:async url=>opened.push(url)};
 vm.runInNewContext(source,{self,clients,caches,URL,Request,Response,Date});
 const dispatch=async(name,event)=>{const pending=[];for(const fn of events[name]||[])fn({...event,waitUntil:p=>pending.push(p)});await Promise.all(pending);};
 return {dispatch,shown,opened,messages,closed,setWindows:value=>windows=value};
}

test('push mocks isolate student accounts, expiry and logout',async()=>{
 const w=pushWorker(),bind=studentCode=>w.dispatch('message',{data:{type:'TM_STUDENT_PUSH_ACCOUNT',studentCode},source:{url:'https://local.test/student.html'}});
 const push=data=>w.dispatch('push',{data:{json:()=>({data})}});
 await bind('ST123456');await push({audience:'student',studentCode:'ST123456',notificationId:'n1',actionTab:'homework'});
 assert.equal(w.shown.length,1);assert.equal(w.shown[0].options.data.url,'/student.html#homework');
 await bind('ST654321');await push({audience:'student',studentCode:'ST123456'});await push({audience:'student',studentCode:'ST654321',expiresAt:1});assert.equal(w.shown.length,1);
 w.setWindows([{url:'https://local.test/student.html',visibilityState:'visible',postMessage:x=>w.messages.push(x)}]);
 await push({audience:'student',studentCode:'ST654321'});assert.equal(w.messages.length,1);assert.equal(w.shown.length,1);
 await bind(null);assert.equal(w.closed.length,1);await push({audience:'student',studentCode:'ST654321'});assert.equal(w.shown.length,1);
});

test('staff booking push opens the local admin route and rejects external click targets',async()=>{
 const w=pushWorker();await w.dispatch('push',{data:{json:()=>({data:{type:'new-booking',bookingCode:'B1',url:'/teacher-login.html?section=bookings'}})}});
 assert.equal(w.shown.length,1);let closed=0;
 await w.dispatch('notificationclick',{notification:{close:()=>closed++,data:w.shown[0].options.data}});
 await w.dispatch('notificationclick',{notification:{close:()=>closed++,data:{url:'https://outside.invalid/'}}});
 assert.equal(closed,2);assert.equal(w.opened[0],'https://local.test/teacher-login.html?section=bookings');assert.equal(w.opened[1],'https://local.test/');
});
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
