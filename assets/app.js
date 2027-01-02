var DEFAULT_SITE_URL = 'https://eng-amr-khaled-academy.vercel.app';
var TEACHER_WHATSAPP = '201008454029';
var ENGINEER_WHATSAPP = '201008454029';
var GRADES = ['أولى ثانوي بكالوريا','تانية ثانوي بكالوريا','أساسيات برمجة'];
var MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
var STORAGE_KEY = 'technominds_academy_v60_data';
var OLD_STORAGE_KEY = 'mf_science_v11_data';
var PUBLIC_STORAGE_KEY = 'technominds_academy_v60_public_cache';
var LAST_STUDENT_CODE_KEY = 'mf_last_student_code';
var LAST_EXAM_CODE_KEY = 'mf_last_exam_code';
var EXAM_DRAFT_PREFIX = 'mf_exam_draft_v2_';
var HOMEWORK_DRAFT_PREFIX = 'mf_homework_draft_v1_';
var HOMEWORK_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
var PENDING_BOOKING_REQUEST_KEY = 'mf_pending_booking_request_v1';
var cloudSaveTimer = null;
var staffCacheTimer = null;
var MF_ASSET_VERSION = '70.0.11';
var mfLazyScriptPromises = Object.create(null);

function setupInteractionPerformance(){
  if(window.__tmPerformanceBound)return;window.__tmPerformanceBound=true;window.__tmPerformanceSamples=[];
  document.addEventListener('click',event=>{const button=event.target.closest('button,.btn,.small-btn');if(!button)return;const started=performance.now(),name=String(button.dataset.performanceName||button.textContent||button.getAttribute('aria-label')||'button').trim().replace(/\s+/g,' ').slice(0,80);button.classList.add('tm-pressed');requestAnimationFrame(()=>{button.classList.remove('tm-pressed');const visualMs=Math.round((performance.now()-started)*100)/100,record={name,visualMs,totalMs:null,at:new Date().toISOString()};window.__tmPerformanceSamples.push(record);if(window.__tmPerformanceSamples.length>100)window.__tmPerformanceSamples.shift();const finish=()=>{record.totalMs=Math.round((performance.now()-started)*100)/100;};let checks=0;const poll=()=>{checks+=1;if(!button.isConnected||(!button.disabled&&!button.classList.contains('is-loading'))||checks>=200)return finish();setTimeout(poll,50);};setTimeout(poll,0);});},{capture:true});
}

function setupFastNavigationPrefetch(){
  if(window.__tmNavigationPrefetchBound)return;window.__tmNavigationPrefetchBound=true;
  const seen=new Set();
  const prefetch=event=>{
    if(seen.size>=12||navigator.connection?.saveData)return;
    const anchor=event.target.closest?.('a[href]');if(!anchor||anchor.hasAttribute('download'))return;
    let url;try{url=new URL(anchor.href,location.href);}catch(_){return;}
    if(url.origin!==location.origin||url.search||(!url.pathname.endsWith('.html')&&url.pathname!=='/'))return;
    url.hash='';if(seen.has(url.href))return;seen.add(url.href);
    fetch(url.href,{method:'GET',cache:'force-cache',credentials:'same-origin'}).catch(()=>seen.delete(url.href));
  };
  document.addEventListener('pointerover',prefetch,{passive:true});
  document.addEventListener('touchstart',prefetch,{passive:true});
  document.addEventListener('focusin',prefetch);
}

function setupValidationFeedback(){
  if(window.__tmValidationBound)return;window.__tmValidationBound=true;
  let notifiedForm=null;
  document.addEventListener('invalid',event=>{
    const control=event.target;if(!(control instanceof HTMLElement))return;
    control.setAttribute('aria-invalid','true');const form=control.closest('form');
    if(form!==notifiedForm){notifiedForm=form;toast('راجع الحقل المحدد وأكمل البيانات المطلوبة.');setTimeout(()=>{if(notifiedForm===form)notifiedForm=null;},800);}
  },true);
  const clear=event=>{const control=event.target;if(control instanceof HTMLElement&&control.matches('input,select,textarea')&&control.checkValidity?.())control.removeAttribute('aria-invalid');};
  document.addEventListener('input',clear,{passive:true});document.addEventListener('change',clear,{passive:true});
}

function setupDuplicateSubmitGuard(){
  if(window.__tmSubmitGuardBound)return;window.__tmSubmitGuardBound=true;
  document.addEventListener('submit',event=>{
    const form=event.target;if(!(form instanceof HTMLFormElement)||form.dataset.allowRapidSubmit==='true')return;
    // Entry bootstrap is not a business submission; its own pending guard coalesces it.
    if(['studentSearchForm','parentSearchForm'].includes(form.id)&&window.TMPortalEntry?.needsBootstrap?.())return;
    const now=Date.now(),lockedUntil=Number(form.dataset.tmSubmitLockedUntil||0);
    if(lockedUntil>now){event.preventDefault();event.stopImmediatePropagation();toast('الطلب قيد التنفيذ بالفعل…');return;}
    form.dataset.tmSubmitLockedUntil=String(now+900);
    setTimeout(()=>{if(Number(form.dataset.tmSubmitLockedUntil||0)<=Date.now())delete form.dataset.tmSubmitLockedUntil;},950);
  },true);
}

// The production build fills this map with content hashes. Source previews
// revalidate unversioned assets instead.
const MF_ASSET_REVISIONS = {};
function versionAssetUrl(source){
  const url=new URL(source,document.baseURI);
  const revision=url.origin===location.origin&&MF_ASSET_REVISIONS[url.pathname];
  if(revision){url.searchParams.set('v',MF_ASSET_VERSION);url.searchParams.set('rev',revision);}
  return url;
}
function loadLazyScript(key, source, readyCheck){
  if(typeof readyCheck==='function'&&readyCheck())return Promise.resolve(true);
  if(mfLazyScriptPromises[key])return mfLazyScriptPromises[key];
  mfLazyScriptPromises[key]=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.async=true;
    script.dataset.mfLazy=key;
    const url=versionAssetUrl(source);
    if(url.origin===location.origin)url.searchParams.set('v',MF_ASSET_VERSION);
    script.src=url.href;
    script.onload=()=>{
      if(typeof readyCheck!=='function'||readyCheck())resolve(true);
      else reject(new Error(`Lazy asset did not initialize: ${key}`));
    };
    script.onerror=()=>reject(new Error(`Lazy asset failed to load: ${key}`));
    document.head.appendChild(script);
  }).catch(error=>{delete mfLazyScriptPromises[key];throw error;});
  return mfLazyScriptPromises[key];
}

window.MFAssets={
  loadQrScanner:()=>loadLazyScript('qr-scanner','assets/vendor/html5-qrcode-2.3.8.min.js?v=65.0.8',()=>typeof window.Html5Qrcode==='function'),
  loadSpreadsheet:()=>loadLazyScript('spreadsheet','assets/vendor/xlsx-0.18.5.full.min.js',()=>typeof window.XLSX!=='undefined')
};

async function ensureQrScannerLibrary(){
  if(typeof window.Html5Qrcode==='function')return true;
  try{await window.MFAssets?.loadQrScanner?.();}
  catch(error){console.warn('QR scanner library failed to initialize; trying the browser fallback.',error);}
  return typeof window.Html5Qrcode==='function';
}
async function startCompatibleQrCamera(scanner,onDecoded,size=240){
  const config={fps:10,qrbox:{width:size,height:size},aspectRatio:1};
  const attempts=[{facingMode:'environment'},{facingMode:{ideal:'environment'}}];
  let lastError=null;
  for(const camera of attempts){try{await scanner.start(camera,config,onDecoded,()=>{});return true;}catch(error){lastError=error;}}
  const cameras=await window.Html5Qrcode.getCameras().catch(error=>{lastError=error;return[];});
  const back=(cameras||[]).find(item=>/back|rear|environment|خلف/i.test(item.label||''))||(cameras||[]).at(-1);
  if(back){try{await scanner.start(back.id,config,onDecoded,()=>{});return true;}catch(error){lastError=error;}}
  throw lastError||new Error('camera-unavailable');
}
window.startCompatibleQrCamera=startCompatibleQrCamera;
function cameraStartMessage(error){
  const name=String(error?.name||''),message=String(error?.message||error||'');
  if(!window.isSecureContext)return 'الكاميرا تحتاج فتح الموقع من رابط HTTPS الآمن.';
  if(/NotAllowed|Permission|denied/i.test(name+' '+message))return 'إذن الكاميرا مرفوض. افتح إعدادات الموقع وفعّل الكاميرا ثم أعد المحاولة.';
  if(/NotFound|DevicesNotFound|no camera/i.test(name+' '+message))return 'لم يتم العثور على كاميرا متاحة على هذا الجهاز.';
  if(/NotReadable|TrackStart|in use|Could not start/i.test(name+' '+message))return 'الكاميرا مستخدمة في تطبيق آخر. أغلقه ثم أعد المحاولة.';
  return 'تعذر تشغيل الكاميرا. فعّل إذن الكاميرا أو استخدم إدخال الكود يدويًا.';
}
window.cameraStartMessage=cameraStartMessage;
var icons = {
  code:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m8 5-6 7 6 7M16 5l6 7-6 7M14 3l-4 18" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  brain:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M12 4v16M8 3C5 2 3 5 4 8c-3 1-3 5-1 7-1 4 3 7 6 5 2 1 3-1 3-3M16 3c3-1 5 2 4 5 3 1 3 5 1 7 1 4-3 7-6 5-2 1-3-1-3-3M7 8l2 2M17 8l-2 2M6 15h3M18 15h-3" stroke-linecap="round"/></svg>',
  briefcase:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="7" width="18" height="14" rx="3"/><path d="M8 7V4h8v3M3 12h18M10 11v4h4v-4"/></svg>',
  shield:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m12 2 9 4v6c0 5-5 8-9 10-4-2-9-5-9-10V6l9-4Z"/><path d="m7 12 3 3 7-7" stroke-linecap="round" stroke-linejoin="round"/></svg>',

  atom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="2"></circle><path d="M12 2c3 3.8 5 7.1 5 10s-2 6.2-5 10c-3-3.8-5-7.1-5-10s2-6.2 5-10Z"></path><path d="M2 12c3.8-3 7.1-5 10-5s6.2 2 10 5c-3.8 3-7.1 5-10 5S5.8 15 2 12Z"></path></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M8 2v4M16 2v4M3 10h18"></path><rect x="3" y="5" width="18" height="17" rx="3"></rect></svg>',
  bookOpen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M12 7v14"></path><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H12V5H6.5A2.5 2.5 0 0 0 4 7.5v12Z"></path><path d="M20 19.5a2.5 2.5 0 0 0-2.5-2.5H12V5h5.5A2.5 2.5 0 0 1 20 7.5v12Z"></path></svg>',
  clipboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="5" y="4" width="14" height="18" rx="2"></rect><path d="M9 4a3 3 0 0 1 6 0"></path><path d="M9 12h6M9 16h4"></path></svg>',
  barChart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 20V4"></path><path d="M4 20h17"></path><rect x="7" y="11" width="3" height="6" rx="1"></rect><rect x="12" y="7" width="3" height="10" rx="1"></rect><rect x="17" y="13" width="3" height="4" rx="1"></rect></svg>',
  userCheck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"></path><circle cx="9.5" cy="7" r="4"></circle><path d="m16 11 2 2 4-5"></path></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>',
  phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.45 2.1L8.1 9.9a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.45c1 .35 1.9.6 2.9.7A2 2 0 0 1 22 16.9Z"></path></svg>',
  sparkles: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z"></path><path d="M19 14l.9 2.6L22 17.5l-2.1.9L19 21l-.9-2.6-2.1-.9 2.1-.9L19 14ZM4 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2Z"></path></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m22 2-7 20-4-9-9-4 20-7Z"></path><path d="M22 2 11 13"></path></svg>',
  database: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><ellipse cx="12" cy="5" rx="8" ry="3"></ellipse><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5"></path><path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"></path></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M20 21a8 8 0 0 0-16 0"></path><circle cx="12" cy="7" r="4"></circle></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path></svg>',
  fileText: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"></path><path d="M14 2v6h6M8 13h8M8 17h6"></path></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m12 2 3.1 6.3 6.9 1-5 4.8 1.2 6.9L12 17.8 5.8 21 7 14.1 2 9.3l6.9-1L12 2Z"></path></svg>',
  externalLink: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M15 3h6v6"></path><path d="M10 14 21 3"></path><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"></path></svg>',
  instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="3" width="18" height="18" rx="5"></rect><circle cx="12" cy="12" r="4"></circle><circle cx="17.5" cy="6.5" r="1"></circle></svg>',
  facebook: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M22 12.06C22 6.5 17.52 2 12 2S2 6.5 2 12.06C2 17.08 5.66 21.25 10.44 22v-7.03H7.9v-2.91h2.54V9.84c0-2.52 1.49-3.91 3.77-3.91 1.09 0 2.24.2 2.24.2v2.47h-1.26c-1.24 0-1.63.78-1.63 1.57v1.89h2.77l-.44 2.91h-2.33V22C18.34 21.25 22 17.08 22 12.06Z"/></svg>',
  helpCircle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"></circle><path d="M9.1 9a3 3 0 1 1 5.6 1.5c-.8 1.2-2.7 1.5-2.7 3"></path><path d="M12 17h.01"></path></svg>',
  qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect><path d="M14 14h3v3h-3zM18 14h3M14 19h7M19 18v3"></path></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M4 6h16M4 12h16M4 18h16"></path></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="M19 6l-1 15H6L5 6"></path><path d="M10 11v6M14 11v6"></path></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><path d="M17 8l-5-5-5 5"></path><path d="M12 3v12"></path></svg>',
  refreshCw: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M20 7h-5V2"></path><path d="M20 2v5l-3.5-3.5A9 9 0 1 0 21 12"></path></svg>',
  alertTriangle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M10.3 3.6 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z"></path><path d="M12 9v4M12 17h.01"></path></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6 1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"></path></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"></path></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path></svg>'
};

var PRODUCTION_MODE = true;
// Consistent outline icons for the student navigation.
const studentNavigationPaths={
  studentHome:'<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
  studentLessons:'<path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Zm0 0v14"/>',
  studentHomework:'<path d="M6 3h9l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h5M8 12h7M8 16h5"/>',
  studentExam:'<rect x="5" y="5" width="14" height="16" rx="3"/><path d="M9 5V3h6v2M9 12l2 2 4-4M9 17h6"/>',
  studentGrades:'<path d="M4 20h16M7 16v-4m5 4V8m5 8V4"/>',
  studentAttendance:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5 2 2 5-5"/>',
  studentPresent:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  studentAbsent:'<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m0-6-6 6"/>',
  studentAward:'<circle cx="12" cy="9" r="6"/><path d="m8 14-2 7 6-3 6 3-2-7M12 6l1 2 2 .5-1.5 1.5.4 2-1.9-1-1.9 1 .4-2L9 8.5l2-.5Z"/>',
  studentPractice:'<rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  studentPayments:'<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18m-6 5h3M6 6V4h12v2"/>',
  studentTransfer:'<path d="M4 8h15l-3-3m3 3-3 3M20 16H5l3-3m-3 3 3 3"/>',
  studentAlerts:'<path d="M18 9a6 6 0 0 0-12 0c0 5-2 7-3 8h18c-1-1-3-3-3-8ZM10 20h4"/>'
};
for(const [name,paths] of Object.entries(studentNavigationPaths)){
  icons[name]='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths+'</svg>';
}
var appDataLoadFailed = false;

function iconNameToKey(name){return String(name||'').replace(/-([a-z])/g,(_,c)=>c.toUpperCase());}
// Complete the existing inline icon catalog, shared by all current renderers.
icons.bell||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"/><path d="M10 21h4"/></svg>';
icons.home||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m3 10 9-7 9 7v11h-6v-7H9v7H3Z"/></svg>';
icons.cpu||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 9h6v6H9ZM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg>';
icons.printer||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8V3h12v5M6 17H3V9h18v8h-3"/><path d="M6 14h12v7H6zM17 11h1"/></svg>';
icons.download||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></svg>';
icons.copy||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/></svg>';
function hydrateIcons(root=document){(root?.querySelectorAll?root:document).querySelectorAll('[data-icon]').forEach(el=>{const key=iconNameToKey(el.dataset.icon);if(!icons[key]||el.dataset.iconRendered===key)return;el.innerHTML=icons[key];el.dataset.iconRendered=key;});}
function toast(msg){const t=document.getElementById('toast'); if(!t) return; t.textContent=msg; t.classList.add('show'); setTimeout(()=>t.classList.remove('show'),2800);}
function firebaseFriendlyError(err,fallback){const raw=`${err?.code||''} ${err?.message||''}`;if(/BACKEND_VERSION_MISMATCH/i.test(raw))return 'يوجد تحديث غير مكتمل للمنصة. حاول لاحقًا أو تواصل مع الإدارة.';if(/functions\/not-found|secure .* (?:function|service).*unavailable/i.test(raw))return 'الخدمة غير مفعّلة حاليًا. تواصل مع المدرس أو حاول لاحقًا.';if(/resource-exhausted/i.test(raw)){const message=raw.split(':').pop().trim();return /اكتمل عدد|تعذر إنشاء/.test(message)?message:'تم إرسال طلبات كثيرة لهذا الكود. انتظر لحظة ثم حاول مرة أخرى.';}if(/failed-precondition/i.test(raw))return raw.split(':').pop().trim()||'الاختيار لم يعد متاحًا. حدّث الصفحة وحاول مرة أخرى.';if(/invalid-argument/i.test(raw)){const message=raw.split(':').pop().trim();return /firebase|firestore|function|permission|internal/i.test(message)?(fallback||'تعذر إتمام الطلب. راجع البيانات وحاول مرة أخرى.'):message;}if(/deadline-exceeded/i.test(raw)){const message=raw.split(':').pop().trim();return /انتهى (?:وقت الامتحان|موعد تسليم)/.test(message)?message:'استغرق الاتصال وقتًا أطول من المعتاد. حاول مرة أخرى.';}if(/already-exists/i.test(raw)){const message=raw.split(':').pop().trim();return /الطالب موجود|كود الطالب|رقم الطالب|ولي الأمر/.test(message)?message:'تم تنفيذ العملية بالفعل.';}if(/permission-denied|unauthenticated/i.test(raw))return 'لا يمكن تنفيذ الطلب حاليًا. حدّث الصفحة ثم حاول مرة أخرى.';if(/unavailable|network|internal|fetch|offline|timeout/i.test(raw))return 'تعذر الاتصال بالخدمة. تحقق من الإنترنت وحاول مرة أخرى.';if(/not-found/i.test(raw))return 'الكود غير صحيح أو غير موجود.';return fallback||'حدث خطأ غير متوقع.';}
function studentCodeFriendlyError(err,fallback){const raw=`${err?.code||''} ${err?.message||''}`;if(/functions\/not-found|\bnot-found\b/i.test(raw))return 'الكود غير صحيح أو غير موجود.';return firebaseFriendlyError(err,fallback);}
function esc(v){return String(v??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}
// Render/navigation boundaries only: do not alter stored business data.
function httpsFileUrl(value){const raw=String(value??'');if(!/^https:\/\//i.test(raw)||/[\u0000-\u0020\u007f]/.test(raw))return '';try{const url=new URL(raw);return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';}catch(_){return '';}}
function googleDriveUrl(value){const raw=httpsFileUrl(value);if(!raw)return '';return ['drive.google.com','docs.google.com'].includes(new URL(raw).hostname)?raw:'';}
function internalRouteUrl(value){const raw=String(value??'');if(!raw||/^[a-z][a-z0-9+.-]*:/i.test(raw)||raw.startsWith('//')||/[\u0000-\u0020\u007f\\]/.test(raw))return '';try{return new URL(raw,location.href).origin===location.origin?raw:'';}catch(_){return '';}}
function legacyRasterDataUrl(value){const raw=String(value??'');return /^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(raw)?raw:'';}
function attachmentUrl(value){return httpsFileUrl(value)||legacyRasterDataUrl(value);}
function requireCurriculumFileUrl(value){
  const raw=String(value||''),runtime=window.TM_LOCAL_EMULATORS;
  if(window.TM_LOCAL_PREVIEW===true&&runtime?.projectId==='demo-technominds'&&['127.0.0.1','localhost'].includes(location.hostname)&&Number.isInteger(runtime.storage)&&runtime.storage>=1024&&runtime.storage<=65535&&!/[\u0000-\u0020\u007f]/.test(raw)){
    try{const url=new URL(raw);if(url.origin==='http://127.0.0.1:'+runtime.storage&&!url.username&&!url.password&&url.pathname.startsWith('/demo-technominds.appspot.com/'))return url.href;}catch(_){}
  }
  return requireHttpsFileUrl(value);
}
function requireHttpsFileUrl(value){const url=httpsFileUrl(value);if(!url)throw new Error('رابط الملف غير صالح.');return url;}
const TM_RENDER_ACTIONS=new Set(["downloadParentSummary","openPaymentReminder","confirmPaymentReminder","openOverduePayments","approveBooking","approveReview","confirmStudentGroupMove","copyBookingCode","copyParentReport","copyStudentCodes","correctAttendanceRecord","correctAttempt","deleteBooking","deleteClientError","deleteItem","deleteSchedule","deleteStudent","downloadAutomaticBackup","editLiveExam","editPracticalLecture","editSchedule","editStudent","editStudentBasics","goAdminSection","grantHomeworkRetakeAdmin","markStudentPaid","moveStudentToGroup","openAdminExamDetails","recoverExpiredExamSessions","openClassSession","openHomeworkAdminFile","openMonthlyPaymentForm","openPaperExamGrades","openParentWhatsApp","openStudentGroupManager","printStudentReport","quickPresent","regenerateStudentCode","removeLearningContent","restoreArchivedContent","restoreAutomaticBackup","reviewStudentTransferRequestAdmin","saveAttemptCorrection","saveHomeworkCorrection","saveStudentGroupChange","sendAbsenceWarningWhatsApp","sendExamGradeToParent","sendParentMonthlyReport","setAttendanceStatus","setPaid","setSessionAttendance","setSessionPractical","toggleClassProgress","toggleLiveExam","toggleLiveHomework","toggleSchedule"]);
function renderActionAttrs(name,args=[],element=false){if(!TM_RENDER_ACTIONS.has(name))throw new Error('Unknown renderer action');return `data-tm-action="${esc(name)}" data-tm-args="${esc(JSON.stringify(args))}"${element?' data-tm-element="last"':''}`;}
function invokeRenderAction(button){const name=button?.dataset?.tmAction;if(!TM_RENDER_ACTIONS.has(name)||typeof window[name]!=='function')return;let args;try{args=JSON.parse(button.dataset.tmArgs||'[]');}catch(_){return;}if(!Array.isArray(args))return;if(button.dataset.tmElement==='last')args.push(button);const result=window[name](...args);if(button.dataset.tmCloseAttention==='true')window.toggleAdminAttentionPanel?.(false);return result;}
document.addEventListener('click',event=>{const button=event.target.closest?.('[data-tm-action]');if(!button||button.disabled)return;try{Promise.resolve(invokeRenderAction(button)).catch(error=>window.toast?.(error?.message||'تعذر تنفيذ الإجراء.'));}catch(error){window.toast?.(error?.message||'تعذر تنفيذ الإجراء.');}});

function toEnglishDigits(v){return String(v||'').replace(/[٠-٩]/g,digit=>String(digit.charCodeAt(0)-1632)).replace(/[۰-۹]/g,digit=>String(digit.charCodeAt(0)-1776));}
function normalizeText(v){return toEnglishDigits(v).trim().toLowerCase().replace(/\s+/g,' ');}
function academicBaseValue(value){return normalizeText(String(value||'').normalize('NFKC').replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g,'').replace(/\u0640/g,'').replace(/[إأآٱ]/g,'ا').replace(/ى/g,'ي'));}
function canonicalAcademicKey(value){
  const key=academicBaseValue(value),aliases={
    'اولي ثانوي برمجة':'اولي ثانوي بكالوريا','اولي ثانوي برمجه':'اولي ثانوي بكالوريا','اولي ثانوي':'اولي ثانوي بكالوريا',
    'تانيه ثانوي بكالوريا':'تانية ثانوي بكالوريا','ثانية ثانوي بكالوريا':'تانية ثانوي بكالوريا','ثانيه ثانوي بكالوريا':'تانية ثانوي بكالوريا',
    'تانية ثانوي عام':'تانية ثانوي بكالوريا','تانيه ثانوي عام':'تانية ثانوي بكالوريا','ثانية ثانوي عام':'تانية ثانوي بكالوريا','ثانيه ثانوي عام':'تانية ثانوي بكالوريا',
    'تانية ثانوي':'تانية ثانوي بكالوريا','تانيه ثانوي':'تانية ثانوي بكالوريا','ثانية ثانوي':'تانية ثانوي بكالوريا','ثانيه ثانوي':'تانية ثانوي بكالوريا',
    'اساسيات برمجه':'اساسيات برمجة','اساسيات python':'اساسيات برمجة','اساسيات بايثون':'اساسيات برمجة','تطبيقات ومراجعة':'اساسيات برمجة','تطبيقات و مراجعة':'اساسيات برمجة',
    'مبتدئين برمجة':'أساسيات برمجة','مبتدئين برمجه':'أساسيات برمجة','مبتدئين':'أساسيات برمجة'
  };
  return academicBaseValue(aliases[key]||key);
}
function canonicalAcademicLabel(value){const key=canonicalAcademicKey(value),labels=new Map(GRADES.map(label=>[academicBaseValue(label),label]));return labels.get(key)||String(value||'').trim();}
function sameAcademicValueClient(left,right){const a=canonicalAcademicKey(left),b=canonicalAcademicKey(right);return Boolean(a&&b&&a===b);}
function phoneDigits(v){return toEnglishDigits(v).replace(/\D/g,'');}
function validBookingPhone(v){const phone=phoneDigits(v);return phone.length>=10&&phone.length<=15&&!/^(\d)\1+$/.test(phone);}
function formatTime12(value){
  const normalized=toEnglishDigits(value||'').trim();
  const match=normalized.match(/^(\d{1,2}):(\d{2})/);
  if(!match)return String(value||'');
  const hour=Math.min(23,Math.max(0,Number(match[1]))),minute=match[2];
  const shown=hour%12||12,suffix=hour<12?'ص':'م';
  return `${shown}:${minute} ${suffix}`.replace(/\d/g,d=>'٠١٢٣٤٥٦٧٨٩'[Number(d)]);
}
function uid(prefix='ST'){const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';const bytes=new Uint8Array(8);if(window.crypto?.getRandomValues)window.crypto.getRandomValues(bytes);else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);const body=[...bytes].map(x=>alphabet[x%alphabet.length]).join('');return `${prefix}-${body.slice(0,4)}-${body.slice(4,8)}`;}
function isoDate(d=new Date()){return d.toISOString().slice(0,10);}
function localDateTimeToIso(value){
  if(!value)return '';
  const raw=String(value).trim(),local=raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if(!local){const date=new Date(raw);return Number.isFinite(date.getTime())?date.toISOString():'';}
  // datetime-local has no timezone. Interpret the teacher's schedule as Cairo
  // time regardless of the phone/computer timezone, then store an ISO value.
  const desired=Date.UTC(Number(local[1]),Number(local[2])-1,Number(local[3]),Number(local[4]),Number(local[5]),Number(local[6]||0));
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  let guess=desired;
  for(let attempt=0;attempt<3;attempt+=1){
    const parts=Object.fromEntries(formatter.formatToParts(new Date(guess)).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));
    const represented=Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day),Number(parts.hour),Number(parts.minute),Number(parts.second));
    const adjustment=desired-represented;if(!adjustment)break;guess+=adjustment;
  }
  return new Date(guess).toISOString();
}
function isoToLocalDateTimeInput(value){
  if(!value)return '';
  const date=new Date(value);if(!Number.isFinite(date.getTime()))return String(value).slice(0,16);
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
function arStatus(status){return status==='present'?'حاضر':status==='absent'?'غائب':(status||'-');}
function statusClass(status){return status==='present'||status==='حاضر'||status===true?'good':status==='absent'||status==='غائب'||status===false?'danger':'warn';}
function whatsappLink(phone,msg){return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;}
function whatsappPhone(v){const d=phoneDigits(v); if(!d) return ''; if(d.startsWith('20')) return d; if(d.startsWith('0')) return '2'+d; return d;}
function monthLabel(st){return st?.month || MONTHS[new Date().getMonth()] || '';}
function safeStorageGet(key){try{return localStorage.getItem(key)||'';}catch(e){return '';}}
function safeStorageSet(key,value){try{localStorage.setItem(key,String(value??''));return true;}catch(e){return false;}}
function safeStorageRemove(key){try{localStorage.removeItem(key);}catch(e){}}
function portalSessionGet(key){try{return sessionStorage.getItem(key)||'';}catch(e){return '';}}
function portalSessionSet(key,value){try{sessionStorage.setItem(key,String(value??''));return true;}catch(e){return false;}}
function portalSessionRemove(key){try{sessionStorage.removeItem(key);}catch(e){}}
function clearLegacyPortalCodeFromUrl(){
  try{
    const url=new URL(location.href);
    if(!url.searchParams.has('code'))return;
    url.searchParams.delete('code');
    const query=url.searchParams.toString();
    history.replaceState(null,'',`${url.pathname}${query?`?${query}`:''}${url.hash}`);
  }catch(e){}
}
function formatPortalDate(value){if(!value)return '-'; try{return new Date(value).toLocaleDateString('ar-EG',{year:'numeric',month:'short',day:'numeric'});}catch(e){return String(value);}}
function formatPortalMoney(value){const number=Number(value);return `${new Intl.NumberFormat('ar-EG',{maximumFractionDigits:2}).format(Number.isFinite(number)?number:0)} ج.م`;}
function scoreLabel(score){const n=Number(score); if(Number.isNaN(n)) return 'بانتظار التصحيح'; return n>=90?'ممتاز':n>=75?'جيد جدًا':n>=60?'جيد':'يحتاج متابعة';}
function scoreClass(score){const n=Number(score); if(Number.isNaN(n)) return 'warn'; return n>=75?'good':n>=60?'warn':'danger';}
function getSiteBase(){return (appData.settings?.siteUrl || DEFAULT_SITE_URL || location.origin).replace(/\/$/,'');}
function assignmentPublishMillis(value){const millis=Date.parse(String(value||''));return Number.isFinite(millis)?millis:0;}
function assignmentIsReleasedClient(item,now=Date.now()){return item?.active!==false&&item?.published!==false&&item?.archived!==true&&item?.cancelled!==true&&!['مسودة','cancelled','archived'].includes(item?.status)&&(!assignmentPublishMillis(item?.publishAt)||assignmentPublishMillis(item.publishAt)<=now);}
function defaultData(){return {students:[],bookings:[],materials:[],questions:[],exams:[],examAttempts:[],grades:[],reviews:[],groups:[],assignments:[],studentTransferRequests:[],settings:{siteUrl:DEFAULT_SITE_URL||'',teacherPhone:TEACHER_WHATSAPP||''}};}
function mergeData(data){const d=defaultData(); const p=data||{}; return {...d,...p,settings:{...d.settings,...(p.settings||{})},students:Array.isArray(p.students)?p.students:[],bookings:Array.isArray(p.bookings)?p.bookings:[],materials:Array.isArray(p.materials)?p.materials:[],questions:Array.isArray(p.questions)?p.questions:[],exams:Array.isArray(p.exams)?p.exams:[],examAttempts:Array.isArray(p.examAttempts)?p.examAttempts:[],grades:Array.isArray(p.grades)?p.grades:[],reviews:Array.isArray(p.reviews)?p.reviews:[],groups:Array.isArray(p.groups)?p.groups:[],assignments:Array.isArray(p.assignments)?p.assignments:[],studentTransferRequests:Array.isArray(p.studentTransferRequests)?p.studentTransferRequests:[]};}
function isStaffWorkspace(){return (location.pathname.split('/').pop()||'')==='teacher-login.html';}
function publicDataOnly(data){const d=mergeData(data),settings=d.settings||{};return {...defaultData(),materials:d.materials,questions:d.questions,reviews:d.reviews.filter(r=>r.approved===true),groups:d.groups,assignments:d.assignments.filter(item=>assignmentIsReleasedClient(item)),settings:{siteUrl:settings.siteUrl||DEFAULT_SITE_URL,teacherPhone:settings.teacherPhone||TEACHER_WHATSAPP,teacherName:settings.teacherName||'م. عمرو خالد',homeNotice:settings.homeNotice||'',academicYear:settings.academicYear||window.currentAcademicYear?.()||'',term:settings.term||'الترم الأول',...(Array.isArray(settings.learningTracks)?{learningTracks:settings.learningTracks,learningTracksVersion:Number(settings.learningTracksVersion)||0}:{})}};}
function staffCacheOnly(data){
  const d=mergeData(data);
  // Keep the browser cache intentionally small. Historical attendance, grades,
  // homework and exam attempts remain in Firestore and are loaded in the
  // background for staff instead of being JSON-stringified on every click.
  const students=d.students.map(raw=>{const student={...raw};delete student.attendance;delete student.grades;delete student.homeworks;delete student.recitations;return student;});
  return {...d,students,examAttempts:[],grades:[]};
}
function loadData(){
  try{
    if(isStaffWorkspace()){
      const current=sessionStorage.getItem(STORAGE_KEY);
      const legacy=current||localStorage.getItem(STORAGE_KEY)||'{}';
      if(!current&&legacy!=='{}'){sessionStorage.setItem(STORAGE_KEY,legacy);localStorage.removeItem(STORAGE_KEY);}
      return mergeData(JSON.parse(legacy));
    }
    return publicDataOnly(JSON.parse(localStorage.getItem(PUBLIC_STORAGE_KEY)||'{}'));
  }catch(e){return defaultData();}
}
function saveData(data){
  try{
    if(isStaffWorkspace()){
      clearTimeout(staffCacheTimer);
      staffCacheTimer=setTimeout(()=>{
        try{sessionStorage.setItem(STORAGE_KEY,JSON.stringify(staffCacheOnly(data)));localStorage.removeItem(STORAGE_KEY);}catch(_){ }
      },120);
    }else{
      localStorage.setItem(PUBLIC_STORAGE_KEY,JSON.stringify(publicDataOnly(data)));
    }
  }catch(e){}
}
function bookingFingerprint(payload){return [payload.name,payload.studentPhone,payload.parentPhone,payload.grade,payload.month,payload.scheduleId,payload.group].map(value=>normalizeText(value||'')).join('|');}
function newRequestId(){
  if(window.crypto?.randomUUID)return window.crypto.randomUUID();
  const bytes=new Uint8Array(16);window.crypto?.getRandomValues?.(bytes);
  return `booking-${Date.now()}-${[...bytes].map(value=>value.toString(16).padStart(2,'0')).join('')}`;
}
function bookingRequestId(payload){
  const fingerprint=bookingFingerprint(payload);
  try{
    const pending=JSON.parse(sessionStorage.getItem(PENDING_BOOKING_REQUEST_KEY)||'null');
    if(pending?.id&&pending.fingerprint===fingerprint&&Date.now()-Number(pending.createdAt||0)<15*60*1000)return pending.id;
  }catch(_){ }
  const id=newRequestId();
  try{sessionStorage.setItem(PENDING_BOOKING_REQUEST_KEY,JSON.stringify({id,fingerprint,createdAt:Date.now()}));}catch(_){ }
  return id;
}
function clearBookingRequest(){try{sessionStorage.removeItem(PENDING_BOOKING_REQUEST_KEY);}catch(_){ }}
var appData = loadData();
function queueCloudSave(){ if(!window.MFCloud?.ready || !window.MFCloud.saveSiteData) return; clearTimeout(cloudSaveTimer); cloudSaveTimer=setTimeout(()=>window.MFCloud.saveSiteData(appData).catch(()=>{}),500); }
function persist(msg){saveData(appData); queueCloudSave(); if(msg) toast(msg); refreshActiveViews();}
function dataErrorHTML(message='تعذر تحميل بيانات الطالب'){return `<div class="empty-state compact-empty-v29"><span class="iconbox" data-icon="database"></span><h3>${esc(message)}</h3><p>راجع الكود واتصال الإنترنت وحاول مرة أخرى. لو استمرت المشكلة تواصل مع المدرس.</p></div>`;}
async function initFirebaseData(){
  // The admin bundle performs a staged staff load (core first, records later).
  // Starting the public full-data loader here as well caused duplicate reads
  // and was a major source of freezes on the teacher page.
  if(isStaffWorkspace())return;
  if(document.getElementById('studentSearchForm')||document.getElementById('parentSearchForm'))return;
  if(!window.MFCloud?.ready || !window.MFCloud.loadSiteData) return;
  try{
    const cloudData = await window.MFCloud.loadSiteData();
    if(cloudData){ appData = mergeData(cloudData); saveData(appData); refreshActiveViews(); }
  }catch(e){ appDataLoadFailed=true; refreshActiveViews(); }
  const schedulesLabel=document.getElementById('bookingSchedulesLive');
  if(schedulesLabel) schedulesLabel.hidden=true;
}
function applyPublicSiteMedia(){
  const settings=appData.settings||{};if(!settings.siteMedia&&!window.TMSiteMedia)return;
  if(window.TMSiteMedia){window.TMSiteMedia.apply(settings);return;}
  loadLazyScript('site-media','assets/site-media.js',()=>!!window.TMSiteMedia).then(()=>window.TMSiteMedia.apply(appData.settings||{})).catch(()=>{});
}
function refreshActiveViews(){
  const path=(location.pathname.split('/').pop()||'index.html');
  applyPublicSiteMedia();
  try{
    if(document.getElementById('liveCounts')) renderHomeCounts();
    else if(document.getElementById('learningTracks')) renderLearningTracks();
    if(document.getElementById('publicLeaderboard')) renderPublicLeaderboard();
    if(document.getElementById('reviewsList')) renderReviews();
    if(document.getElementById('bookingGroup')) renderBookingScheduleOptions();
    if(path==='materials.html'||path==='theory-lectures.html') renderUnifiedResourcesPage();
  }catch(e){}
}
function setupUnifiedHeader(){
  const file=(location.pathname.split('/').pop()||'index.html').toLowerCase();
  if(file==='teacher-login.html')return;
  let header=document.querySelector('.site-header');
  if(!header){header=document.createElement('header');header.className='site-header';document.body.insertAdjacentElement('afterbegin',header);}
  const links=[['index.html','الرئيسية'],['index.html#tracks','المسارات'],['index.html#top-students','أوائل الشهر'],['about.html','عن م. عمرو'],['reviews.html','الآراء'],['index.html#contact','تواصل معنا']];
  const secondary=[['parent.html','ولي الأمر'],['materials.html','محاضرات عملي'],['theory-lectures.html','محاضرات نظري'],['practical.html','المعمل العملي'],['questions.html','بنوك الأسئلة'],['exams.html','الاختبارات']];
  const glyphs=['home','book-open','star','user','clipboard','phone','users','book-open','file-text','code','clipboard','calendar'];
  const iconsByHref=Object.fromEntries([...links,...secondary].map(([href],i)=>[href,glyphs[i]]));
  const link=([href,label])=>{const [target,hash='']=href.split('#'),active=hash?file==='index.html'&&location.hash===('#'+hash):target===file&&!location.hash;return '<a href="'+href+'"'+(active?' class="active" aria-current="page"':'')+'><span data-icon="'+iconsByHref[href]+'" aria-hidden="true"></span><span>'+label+'</span></a>';};
  header.innerHTML='<div class="container navbar"><a aria-label="Techno Minds" class="logo" href="index.html"><img src="'+versionAssetUrl('assets/technominds-logo.webp').href+'" width="40" height="40" alt=""><span>TECHNO <b>MINDS</b><small>Programming &amp; AI</small></span></a><nav aria-label="روابط الموقع" class="navlinks">'+links.map(link).join('')+'<details class="tm-header-more"><summary aria-label="المزيد: المحاضرات والاختبارات وولي الأمر"><span data-icon="menu" aria-hidden="true"></span>المزيد</summary><div>'+secondary.map(link).join('')+'</div></details></nav><div class="header-actions"><button aria-label="تغيير الوضع" class="theme-toggle" id="themeToggle" type="button"></button><a class="btn primary tm-header-login" href="student.html" aria-label="دخول بوابة الطالب"><span data-icon="user" aria-hidden="true"></span> دخول الطالب</a><a class="btn gold tm-header-booking" href="index.html#booking"><span data-icon="calendar" aria-hidden="true"></span> احجز الآن</a></div></div>';
  if(file==='student.html')header.querySelector('.tm-header-login')?.remove();
}

function setupResourceAccountHeader(student){
  if(!student?.studentCode||document.body.classList.contains('tm-account-active'))return;
  const header=document.querySelector('.site-header'),bar=header?.querySelector('.navbar');if(!bar||header.dataset.resourceReturn)return;
  const nav=bar.querySelector('.navlinks')||document.querySelector('.v56-public-menu .navlinks');if(!nav)return;
  if(nav.parentElement!==bar)bar.insertBefore(nav,bar.querySelector('.header-actions'));
  const back=document.createElement('a');back.href=portalUrl('student.html',student.studentCode);back.textContent='العودة لحساب الطالب ←';
  (nav.querySelector('.tm-header-more > div')||nav).append(back);
  header.dataset.resourceReturn='true';
}
function setupPublicAppNavigation(){
  const nav=document.querySelector('.mobile-bottom');if(!nav||nav.dataset.accountMarketing)return;nav.dataset.accountMarketing='true';
  let more=nav.querySelector('.tm-public-more');
  if(!more){more=document.createElement('details');more.className='tm-public-more';more.innerHTML='<summary aria-label="الأقسام: الحسابات والمحتوى والاختبارات"><span data-icon="menu"></span><span>المزيد</span></summary><div class="tm-public-more-list"></div>';nav.append(more);}
  const list=more.querySelector('.tm-public-more-list'),links=[...nav.querySelectorAll('a[href]')];
  const take=(href,label,glyph)=>{let item=links.find(a=>a.getAttribute('href')===href);if(!item){item=document.createElement('a');item.href=href;item.innerHTML='<span data-icon="'+glyph+'"></span><span>'+label+'</span>';}return item;};
  const primary=[take('index.html','الرئيسية','home'),take('index.html#tracks','المسارات','book-open'),take('index.html#booking','الحجز','calendar'),take('index.html#top-students','الأوائل','star')];
  links.filter(a=>!primary.includes(a)).forEach(a=>list.append(a));
  primary.forEach(a=>nav.insertBefore(a,more));
  const summary=more.querySelector('summary');summary.querySelector('span:last-child').textContent='المزيد';summary.setAttribute('aria-label','المزيد: الحسابات والمحتوى والاختبارات');list.id='tmPublicMoreList';summary.setAttribute('aria-controls',list.id);summary.setAttribute('aria-expanded',String(more.open));
  more.addEventListener('toggle',()=>summary.setAttribute('aria-expanded',String(more.open)));
  document.addEventListener('click',event=>{if(more.open&&!more.contains(event.target))more.open=false;});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&more.open){event.preventDefault();more.open=false;summary.focus({preventScroll:true});}});
  list.addEventListener('click',event=>{if(event.target.closest('a[href]'))more.open=false;});
}

function setupImageLazyLoading(){
  document.querySelectorAll('img').forEach(image=>{
    image.decoding='async';
    if(image.getAttribute('fetchpriority')==='high'||image.closest('.teacher-photo,.about-photo'))return;
    if(!image.hasAttribute('loading'))image.loading='lazy';
    if(!image.hasAttribute('fetchpriority'))image.setAttribute('fetchpriority','low');
  });
}
function setupTheme(){
  const root=document.documentElement;
  let saved='light';
  try{
    if(document.querySelector('#adminRoot,#studentSearchForm,#parentSearchForm')&&localStorage.getItem('tm-visual-theme-version')!=='5.4'){
      localStorage.setItem('theme','light');localStorage.setItem('tm-visual-theme-version','5.4');
    }
    saved=localStorage.getItem('theme')==='dark'?'dark':'light';
  }catch(_){}
  root.dataset.theme=saved;
  document.querySelectorAll('#themeToggle,#themeToggleAdmin').forEach(btn=>{
    btn.innerHTML=icons[saved==='dark'?'sun':'moon'];
    btn.onclick=()=>{
      const next=root.dataset.theme==='dark'?'light':'dark';
      root.classList.add('theme-switching');
      root.dataset.theme=next;
      try{localStorage.setItem('theme',next);}catch(_){}
      document.querySelectorAll('#themeToggle,#themeToggleAdmin').forEach(toggle=>{toggle.innerHTML=icons[next==='dark'?'sun':'moon'];});
      requestAnimationFrame(()=>requestAnimationFrame(()=>root.classList.remove('theme-switching')));
    };
  });
}
function fillSelects(){
  const grade=document.getElementById('bookingGrade'); if(grade) grade.innerHTML=GRADES.map(g=>`<option>${esc(g)}</option>`).join('');
  const month=document.getElementById('bookingMonth'); if(month) month.innerHTML=MONTHS.map(m=>`<option>${esc(m)}</option>`).join('');
  if(month){const currentMonth=MONTHS[new Date().getMonth()];if(currentMonth)month.value=currentMonth;}
  if(grade&&!grade.dataset.scheduleBound){grade.dataset.scheduleBound='true';grade.addEventListener('change',()=>{const search=document.getElementById('bookingGroupSearch');if(search)search.value='';renderBookingScheduleOptions();});}
  const groupSearch=document.getElementById('bookingGroupSearch');if(groupSearch&&!groupSearch.dataset.bound){groupSearch.dataset.bound='true';groupSearch.addEventListener('input',renderBookingScheduleOptions);}
  renderBookingScheduleOptions();
}
function activeSchedulesForGrade(grade){
  return (appData.groups||[]).filter(item=>item&&item.active!==false&&sameAcademicValueClient(item.grade,grade));
}
function scheduleOptionLabel(item){const time=[item.startTime,item.endTime].filter(Boolean).map(formatTime12).join(' - ');return [item.name,item.days,time].filter(Boolean).join(' — ');}
function renderBookingScheduleOptions(){
  const select=document.getElementById('bookingGroup');if(!select)return;
  const grade=document.getElementById('bookingGrade')?.value||GRADES[0];
  const query=normalizeText(document.getElementById('bookingGroupSearch')?.value||'');
  const allSchedules=activeSchedulesForGrade(grade);
  const schedules=query?allSchedules.filter(item=>normalizeText([item.name,item.days,item.startTime,item.endTime].filter(Boolean).join(' ')).includes(query)):allSchedules;
  const currentId=document.getElementById('bookingScheduleId')?.value||'';
  const scheduleIdInput=document.getElementById('bookingScheduleId');
  const submit=document.querySelector('#bookingForm button[type="submit"]');
  const hint=document.getElementById('bookingGroupHint');
  select.disabled=false;
  select.onchange=()=>{const option=select.selectedOptions[0];if(scheduleIdInput)scheduleIdInput.value=option?.dataset.scheduleId||'';};
  if(!allSchedules.length){
    select.innerHTML='<option value="">سأسجل الآن وأحدد المجموعة لاحقًا</option>';
    if(scheduleIdInput)scheduleIdInput.value='';
    if(submit)submit.disabled=false;
    if(hint)hint.innerHTML='<b>لا توجد مواعيد معلنة حاليًا.</b> أكمل الحجز عادي، وسيتم نقلك إلى المجموعة المناسبة من لوحة الإدارة.';
    return;
  }
  if(!schedules.length){
    select.innerHTML='<option value="">سأسجل بدون مجموعة الآن</option>';
    if(scheduleIdInput)scheduleIdInput.value='';
    if(submit)submit.disabled=false;
    if(hint)hint.textContent='لا توجد مجموعة مطابقة للبحث؛ تقدر تكمل الحجز بدون مجموعة أو تمسح البحث.';
    return;
  }
  if(submit)submit.disabled=false;
  select.innerHTML='<option value="">التسجيل بدون مجموعة — أحددها لاحقًا</option>'+schedules.map(item=>`<option value="${esc(item.name||'')}" data-schedule-id="${esc(item.id||'')}">${esc(scheduleOptionLabel(item))}</option>`).join('');
  const retained=[...select.options].find(option=>option.dataset.scheduleId===currentId);
  if(retained)retained.selected=true;else if(scheduleIdInput)scheduleIdInput.value='';
  if(hint)hint.textContent=`اختيار المجموعة اختياري. يوجد ${allSchedules.length} موعدًا لـ ${grade}${query?` — نتائج البحث ${schedules.length}`:''}.`;
}
function groupOptions(){return (appData.groups||[]).filter(item=>item&&item.active!==false).map(item=>item.name).filter(Boolean);}
function classRecordComplete(record){return record?.completed===true||record?.approved===true||/^تم/.test(String(record?.status||''));}
function classRecordDate(record){const value=String(record?.date||record?.submittedAt||record?.createdAt||'');return value.slice(0,10);}
function calcStudent(st){
  const monthly=st.monthlyReport||null;
  if(st.monthlyReportError)return {attendancePct:null,avg:null,gradeCount:0,gradeState:'error',hwPct:null,homeworkPct:null,homeworkGradeAvg:null,homeworkCount:0,homeworkRequired:0,recitationPct:null,homeworkLastGrade:null,recitationCount:0,sessions:0,final:null,level:'تعذر تحميل بيانات الشهر',totalAttendance:0,present:0,absent:0,lastGrade:null};
  const attendance = getAttendanceRows(st);
  const total = attendance.length;
  const present = attendance.filter(a=>(a.status==='present'||a.status==='حاضر'||a.status==='متأخر')).length;
  const attendancePct = monthly?.attendance?.percentage??null;
  const unified=window.TMResults.normalizeUnifiedResults({grades:[...(st.results||[]),...(st.grades||[])],examAttempts:st.examAttempts||[],homeworks:st.homeworks||[]});
  const graded=window.TMResults.latestResults(unified).filter(g=>g.type!=='practical'&&g.status==='graded'&&g.score!==null&&g.maxScore>0);
  const gradePercent=g=>Number(g.maxScore)>0?Number(g.score)/Number(g.maxScore)*100:Number(g.score);
  const avg=graded.length?Math.round(graded.reduce((s,g)=>s+gradePercent(g),0)/graded.length):0;
  const recitations=(st.recitations||[]).filter(classRecordComplete),homeworks=(st.homeworks||[]).filter(classRecordComplete);
  const classDates=new Set(attendance.map(classRecordDate).filter(Boolean));
  recitations.forEach(row=>{const date=classRecordDate(row);if(date)classDates.add(date);});
  homeworks.forEach(row=>{const date=classRecordDate(row);if(date)classDates.add(date);});
  const sessions=classDates.size;
  const completedDates=rows=>new Set(rows.map(classRecordDate).filter(Boolean)).size;
  const homeworkSummary=st.homeworkMetrics||window.TMResults.homeworkMetrics(st.assignments||[],st.homeworks||[]);
  const recitationCount=completedDates(recitations),homeworkCount=homeworkSummary.submittedCount;
  const recitationPct=sessions?Math.min(100,Math.round(recitationCount/sessions*100)):0;
  const homeworkPct=homeworkSummary.submissionPercentage;
  const homeworkGradeAvg=homeworkSummary.averageGrade;
  const monthlyOverall=monthly?.overallScore;
  const final=monthlyOverall===null||monthlyOverall===undefined||monthlyOverall===''?null:Number.isFinite(Number(monthlyOverall))?Number(monthlyOverall):null;
  const level=monthly?.level||'بيانات الشهر غير متاحة';
  const ordered=graded.slice().sort((a,b)=>String(b.date||b.submittedAt||'').localeCompare(String(a.date||a.submittedAt||'')));
  return {attendancePct,avg:monthly?monthly.results?.average??null:graded.length?avg:null,gradeCount:monthly?.results?.gradedCount??graded.length,gradeState:st.monthlyReportError?'error':st.gradeRecordsLoaded===false?'loading':st.gradeRecordsError?'error':graded.length?'graded':'empty',hwPct:monthly?.homework?monthly.homework.completionPercentage:homeworkPct,homeworkPct:monthly?.homework?monthly.homework.completionPercentage:homeworkPct,homeworkGradeAvg:monthly?.homework?monthly.homework.averageGrade:homeworkGradeAvg,homeworkCount:monthly?.homework?monthly.homework.submitted:homeworkCount,homeworkRequired:monthly?.homework?monthly.homework.required:homeworkSummary.requiredCount,recitationPct,homeworkLastGrade:homeworkSummary.lastGrade||null,recitationCount,sessions,final,level,totalAttendance:monthly?.attendance?.total??total,present:monthly?.attendance?.present??present,absent:monthly?.attendance?.absent??attendance.filter(a=>(a.status==='absent'||a.status==='غائب')).length,lastGrade:ordered[0]||null};
}
function normalizedStudent(st){const code=toEnglishDigits(st?.studentCode||st?.code||st?.id||'').trim().toUpperCase(); return {...(st||{}),id:code,code,studentCode:code,parentCode:code,name:st?.studentName||st?.name||'',studentName:st?.studentName||st?.name||'',grade:canonicalAcademicLabel(st?.grade)};}
function findStudentByCode(code){const q=normalizeText(code); return (appData.students||[]).map(normalizedStudent).find(s=>normalizeText(s.code)===q || normalizeText(s.studentCode)===q) || null;}
function attendanceDocId(st,date){return `${st.studentCode||st.code}_${date}`.replace(/[\\/#?\[\]]/g,'-');}
function getAttendanceRows(st){
  const report=st?.monthlyReport;
  if(!compatibleMonthlyReport(report,st?.studentCode))return [];
  return [...(report.attendance.rows||[])].sort((a,b)=>String(b.date).localeCompare(String(a.date)));
}
function attendanceSummaryHTML(st){
  const summary=st.monthlyReport?.attendance,rows=summary?.rows||getAttendanceRows(st); const total=summary?.required??null,present=summary?.present??null,absent=summary?.absent??null,pct=summary?.percentage??null;
  return `<div class="attendance-public-card"><div class="section-head mini"><div><span class="kicker"><span data-icon="calendar"></span> الحضور والغياب</span><h3>ملخص حضور الطالب</h3></div></div><div class="metric-grid parent-metrics-v29"><div class="metric"><b>${total??'—'}</b><small>إجمالي الحصص</small></div><div class="metric"><b>${present??'—'}</b><small>أيام الحضور</small></div><div class="metric"><b>${absent??'—'}</b><small>أيام الغياب</small></div><div class="metric"><b>${pct==null?'—':`${pct}%`}</b><small>نسبة الحضور</small></div></div><div class="mobile-card-table">${rows.slice(0,12).map(r=>`<div class="mobile-row"><b>${esc(r.date||'-')}</b><span class="badge ${statusClass(r.status)}">${arStatus(r.status)}</span><small>${esc(formatTime12(r.time)||'-')} · ${esc(r.group||st.group||'-')}</small></div>`).join('')||'<p class="section-desc">لا توجد سجلات حضور بعد.</p>'}</div><div class="table-wrap attendance-table"><table><thead><tr><th>التاريخ</th><th>الحالة</th><th>الوقت</th><th>المجموعة</th></tr></thead><tbody>${rows.slice(0,12).map(r=>`<tr><td>${esc(r.date||'-')}</td><td><span class="badge ${statusClass(r.status)}">${arStatus(r.status)}</span></td><td>${esc(formatTime12(r.time)||'-')}</td><td>${esc(r.group||st.group||'-')}</td></tr>`).join('')||'<tr><td colspan="4">لا توجد سجلات حضور بعد</td></tr>'}</tbody></table></div></div>`;
}
function qrValue(st){return st.attendanceCode||st.studentCode||st.code||'';}
const QR_ALPHA='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
function qrGfTables(){
  const exp=new Array(512).fill(0), log=new Array(256).fill(0); let x=1;
  for(let i=0;i<255;i++){exp[i]=x; log[x]=i; x<<=1; if(x&0x100) x^=0x11d;}
  for(let i=255;i<512;i++) exp[i]=exp[i-255];
  return {exp,log};
}
const QR_GF=qrGfTables();
function qrGfMul(x,y){return (!x||!y)?0:QR_GF.exp[(QR_GF.log[x]+QR_GF.log[y])%255];}
function qrRsDivisor(deg){
  const res=new Array(deg).fill(0); res[deg-1]=1; let root=1;
  for(let i=0;i<deg;i++){
    for(let j=0;j<deg;j++){res[j]=qrGfMul(res[j],root); if(j+1<deg) res[j]^=res[j+1];}
    root=qrGfMul(root,2);
  }
  return res;
}
function qrRsRemainder(data,deg){
  const div=qrRsDivisor(deg), rem=new Array(deg).fill(0);
  for(const b of data){const factor=b^rem.shift(); rem.push(0); for(let i=0;i<deg;i++) rem[i]^=qrGfMul(div[i],factor);}
  return rem;
}
function qrAppendBits(arr,val,len){for(let i=len-1;i>=0;i--) arr.push((val>>>i)&1);}
function qrDataCodewords(text){
  const bits=[],alpha=[...text].every(ch=>QR_ALPHA.includes(ch));
  if(alpha){
    qrAppendBits(bits,0b0010,4);qrAppendBits(bits,text.length,9);
    for(let i=0;i<text.length;i+=2){
      if(i+1<text.length)qrAppendBits(bits,QR_ALPHA.indexOf(text[i])*45+QR_ALPHA.indexOf(text[i+1]),11);
      else qrAppendBits(bits,QR_ALPHA.indexOf(text[i]),6);
    }
  }else{
    // Attendance tokens may contain '_' from base64url: QR byte mode preserves it.
    qrAppendBits(bits,0b0100,4);qrAppendBits(bits,text.length,8);
    for(const ch of text)qrAppendBits(bits,ch.charCodeAt(0),8);
  }
  const capacity=19*8; qrAppendBits(bits,0,Math.min(4,capacity-bits.length));
  while(bits.length%8) bits.push(0);
  const data=[]; for(let i=0;i<bits.length;i+=8){let b=0; for(let j=0;j<8;j++) b=(b<<1)|bits[i+j]; data.push(b);}
  for(let p=0;data.length<19;p++) data.push(p%2?0x11:0xec);
  return data;
}
function qrFormatBits(ecl,mask){
  const data=(ecl<<3)|mask; let rem=data;
  for(let i=0;i<10;i++) rem=(rem<<1)^(((rem>>>9)&1)*0x537);
  return ((data<<10)|rem)^0x5412;
}
function qrMatrix(value){
  const size=21, modules=Array.from({length:size},()=>Array(size).fill(false)), reserved=Array.from({length:size},()=>Array(size).fill(false));
  const set=(x,y,v)=>{if(x>=0&&x<size&&y>=0&&y<size){modules[y][x]=!!v; reserved[y][x]=true;}};
  const finder=(x,y)=>{for(let dy=-1;dy<=7;dy++)for(let dx=-1;dx<=7;dx++){const xx=x+dx, yy=y+dy; if(xx<0||xx>=size||yy<0||yy>=size) continue; const dark=dx>=0&&dx<=6&&dy>=0&&dy<=6&&(dx===0||dx===6||dy===0||dy===6||(dx>=2&&dx<=4&&dy>=2&&dy<=4)); set(xx,yy,dark);}};
  finder(0,0); finder(size-7,0); finder(0,size-7);
  for(let i=8;i<size-8;i++){set(i,6,i%2===0); set(6,i,i%2===0);}
  const f=qrFormatBits(1,0), bit=i=>((f>>>i)&1)===1;
  for(let i=0;i<6;i++) set(8,i,bit(i)); set(8,7,bit(6)); set(8,8,bit(7)); set(7,8,bit(8));
  for(let i=9;i<15;i++) set(14-i,8,bit(i));
  for(let i=0;i<8;i++) set(size-1-i,8,bit(i));
  for(let i=8;i<15;i++) set(8,size-15+i,bit(i));
  set(8,size-8,true);
  const data=qrDataCodewords(value), all=data.concat(qrRsRemainder(data,7)), bits=[];
  for(const b of all) for(let i=7;i>=0;i--) bits.push((b>>>i)&1);
  let idx=0, upward=true;
  for(let x=size-1;x>0;x-=2){
    if(x===6) x--;
    for(let step=0;step<size;step++){
      const y=upward ? size-1-step : step;
      for(const dx of [0,1]){const xx=x-dx; if(!reserved[y][xx]){let v=idx<bits.length?bits[idx++]:0; if((xx+y)%2===0) v^=1; modules[y][xx]=!!v;}}
    }
    upward=!upward;
  }
  return modules;
}
function makeQR(value){
  const text=String(value||'').trim().toUpperCase();
  const fits=[...text].every(ch=>QR_ALPHA.includes(ch))?text.length<=25:text.length<=17&&/^[\x20-\x7e]+$/.test(text);
  if(!text || !fits) return `<div class="qr-card real-qr-svg"><span>${esc(text||'NO CODE')}</span></div>`;
  const m=qrMatrix(text), size=21, border=4, total=size+border*2, cell=5;
  let rects='';
  m.forEach((row,y)=>row.forEach((dark,x)=>{if(dark) rects+=`<rect x="${(x+border)*cell}" y="${(y+border)*cell}" width="${cell}" height="${cell}"/>`;}));
  return `<div class="qr-card real-qr-svg" title="${esc(text)}"><svg viewBox="0 0 ${total*cell} ${total*cell}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="QR ${esc(text)}"><rect width="100%" height="100%" fill="#fff"/><g fill="#0d1730">${rects}</g></svg></div>`;
}
// Clipboard friction for active assessments; this is not encryption or an anti-cheating security boundary.
function setupAssessmentCopyGuard(){
  if(window.__tmAssessmentCopyGuardBound||!document.querySelector('#liveExamForm,.assignment-answer-form'))return;
  window.__tmAssessmentCopyGuardBound=true;
  let lastNotice=-Infinity;
  const editable=node=>node?.nodeType===1&&Boolean(node.closest('input:not([type="radio"]):not([type="checkbox"]),textarea,select,[contenteditable]:not([contenteditable="false"])'));
  const active=prompt=>{
    if(prompt.closest('[hidden],[inert],[aria-hidden="true"]'))return false;
    const panel=prompt.closest('[data-student-panel]');if(panel&&!panel.classList.contains('show'))return false;
    const exam=prompt.closest('#liveExamForm');
    if(exam){const overlay=exam.closest('#examOverlay');return !overlay||overlay.classList.contains('show')&&overlay.getAttribute('aria-hidden')!=='true';}
    return Boolean(prompt.closest('.student-assignment-card')?.querySelector('.assignment-answer-form'));
  };
  const selectedPrompt=event=>{
    if(editable(event.target))return null;
    const selection=window.getSelection?.();
    if(!selection||selection.isCollapsed||!selection.rangeCount)return null;
    for(const prompt of document.querySelectorAll('[data-assessment-copy]')){
      if(!active(prompt))continue;
      for(let index=0;index<selection.rangeCount;index++){
        const range=selection.getRangeAt(index);
        if(!range.collapsed&&range.intersectsNode(prompt))return prompt;
      }
    }
    return null;
  };
  const reference=()=>{
    try{return 'TM-PROTECTED-QUESTION-'+Array.from(crypto.getRandomValues(new Uint8Array(8)),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();}
    catch(_){return 'TM-PROTECTED-QUESTION';}
  };
  const notify=()=>{if(Date.now()-lastNotice<1500)return;lastNotice=Date.now();toast('لحماية التقييم، تم نسخ مرجع فقط بدل نص السؤال. اكتب إجابتك من فهمك.');};
  const protect=event=>{
    if(!selectedPrompt(event))return;
    event.preventDefault();
    event.clipboardData?.clearData();
    event.clipboardData?.setData('text/plain',reference());
    notify();
  };
  document.addEventListener('copy',protect);
  document.addEventListener('cut',protect);
  document.addEventListener('dragstart',event=>{if(selectedPrompt(event)){event.preventDefault();notify();}});
}

// Only explicit fenced blocks receive code formatting. Written bank text stays text.
window.tmQuestionBankWrittenHtml=function(value){
  const source=String(value??'').replace(/\r\n?/g,'\n'),fence=String.fromCharCode(96).repeat(3);
  const pattern=new RegExp(fence+'([a-zA-Z0-9_+#.-]*)[^\\S\\n]*\\n([\\s\\S]*?)'+fence,'g');
  let html='',offset=0;
  for(const match of source.matchAll(pattern)){
    html+=esc(source.slice(offset,match.index));
    html+='<span class="tm-homework-code-block" dir="ltr" data-assessment-code-prompt data-code-language="'+esc(match[1])+'">'+esc(match[2])+'</span>';
    offset=match.index+match[0].length;
  }
  return html+esc(source.slice(offset));
};
function homeworkQuestionHtml(question,index){const type=['mcq','truefalse','code','text','fill'].includes(question.type)?question.type:'text';if(type==='mcq'||type==='truefalse')return `<fieldset class="homework-question-card" data-homework-question="${index}"><legend>السؤال ${index+1} <small>· ${esc(question.mark||1)} درجة</small></legend><div class="homework-question-prompt" data-assessment-copy="prompt">${homeworkPromptHtml(question.question)}</div><div class="assignment-choices">${(question.choices||[]).map((choice,choiceIndex)=>`<label><input type="radio" name="q${index}" value="${choiceIndex}" required><span data-assessment-copy="choice">${esc(choice)}</span></label>`).join('')}</div></fieldset>`;return `<label class="homework-question-card ${type==='code'?'assignment-code-answer':'assignment-text-answer'}" data-homework-question="${index}">${type==='code'?`<span>السؤال ${index+1} <small>(${esc(question.mark||1)} درجة)</small></span>${`<span data-assessment-copy="prompt">${homeworkPromptHtml(question.question,true)}</span>`}`:`<span data-assessment-copy="prompt">${index+1}. ${homeworkPromptHtml(question.question)} <small>(${esc(question.mark||1)} درجة)</small></span>`}<textarea name="q${index}" rows="${type==='code'?9:type==='fill'?2:5}" maxlength="${type==='code'?20000:5000}" required ${type==='code'?`dir="ltr" spellcheck="false" data-assessment-code-editor data-code-language="${esc(question.language||'Code')}"`:''} placeholder="${type==='code'?'اكتب الكود هنا':type==='fill'?'أكمل الفراغ بإجابتك':'اكتب إجابتك هنا'}">${type==='code'?esc(question.starterCode||''):''}</textarea></label>`;}
function homeworkPromptHtml(value,wholeCode=false){
  const fence=String.fromCharCode(96).repeat(3),source=String(value??'').replace(/\r\n?/g,'\n');
  const block=(text,language='')=>'<span class="tm-homework-code-block" dir="ltr" data-assessment-code-prompt'+(language?' data-code-language="'+esc(language)+'"':'')+'>'+esc(text.endsWith('\n')?text.slice(0,-1):text)+'</span>';
  // Fences identify code independently of the answer type.
  const pattern=new RegExp(fence+'([a-zA-Z0-9_+#.-]*)[^\\S\\n]*\\n([\\s\\S]*?)'+fence,'g');
  let last=0,html='';
  for(const match of source.matchAll(pattern)){html+=esc(source.slice(last,match.index))+block(match[2],match[1]);last=match.index+match[0].length;}
  if(last)return html+esc(source.slice(last));
  // Plain code in older questions has no Markdown fence. Keep surrounding
  // Arabic prose in its original direction and only isolate code lines.
  const lines=source.split(String.fromCharCode(10));
  const codeLine=line=>/^\s*(?:<!doctype\s+html|<\/?[a-zA-Z][\w:-]*(?:\s[^>]*|\s*\/?)>|<!--)/i.test(line)||/^\s*(?:def\s+\w+\s*\(|class\s+\w+|(?:async\s+)?function\s*\w*\s*\(|(?:const|let|var|import|from|return|elif|else|for|while|if|public|private|int|void)\b.*[:;{(=]|(?:print|console\.log|printf)\s*\(|#include\s*[<"])/.test(line)||/^\s*[A-Za-z_$][\w.$\[\]]*\s*(?:=(?!=)|\+=|-=|\*=|:=)/.test(line)||/^\s*[A-Za-z_$][\w.$]*\s*\([^\n]*\)\s*;?\s*$/.test(line)||/^\s*(?:[\w$.[\]]+\s*=>|\(?[\w$, ]+\)?\s*=>|lambda\s+\w+\s*:|[\w$.[\]]+\s*(?:===?|!==?|[+*/%<>-])\s*[\w$(])/ .test(line);
  if(wholeCode&&!/[\u0600-\u06ff]/.test(source)&&
    (lines.some(codeLine)||/^\s*<\/?[a-zA-Z][^>]*>/.test(source)||/^[\w$.[\]]+\s*;?$/.test(source.trim())))return block(source);
  if(!lines.some(codeLine))return esc(source);
  const output=[];let code=[];
  const flush=()=>{if(code.length){output.push(block(code.join(String.fromCharCode(10))));code=[];}};
  for(const line of lines){
    // Unfenced script tags in mixed prose remain inert text.
    if(/^\s*<script\b/i.test(line)){flush();output.push(esc(line));continue;}
    if(codeLine(line)||(code.length&&(/^\s+\S/.test(line)||/^\s*[{};]+\s*$/.test(line))))code.push(line);
    else{flush();output.push(esc(line));}
  }
  flush();return output.join(String.fromCharCode(10));
}
function homeworkCorrectionHtml(submission){
  if(!submission?.answersRevealed)return '';
  const all=Array.isArray(submission.answers)?submission.answers:[],wrong=Array.isArray(submission.wrongAnswers)?submission.wrongAnswers:all.filter(row=>row.correct===false);
  if(!wrong.length)return '<div class="homework-perfect-result"><span aria-hidden="true">✓</span><div><b>إجاباتك كلها صحيحة</b><small>ممتاز! لا يوجد نموذج إضافي لأنك لم تخطئ في أي سؤال.</small></div></div>';
  return `<details class="homework-wrong-review" open><summary>نموذج حل الأسئلة الخاطئة فقط <span class="badge danger">${wrong.length}</span></summary><div class="homework-wrong-list">${wrong.map((row,index)=>`<article class="homework-wrong-item"><header><span>السؤال الخاطئ ${index+1}</span><small>${esc(row.awardedMark??0)} من ${esc(row.mark||1)}</small></header><h5>${esc(row.question||'السؤال')}</h5><div class="homework-answer-compare"><p><b>إجابتك</b><span>${esc(row.answer||'لم تُسجل إجابة')}</span></p><p class="correct"><b>الإجابة الصحيحة</b><span>${esc(row.correctAnswer||'لم يُضف المدرس نموذج إجابة لهذا السؤال')}</span></p></div></article>`).join('')}</div></details>`;
}
function studentAssignmentCard(assignment,studentCode,isParent=false,submission=null){
  const type=['mcq','truefalse','code','text','file','multi'].includes(assignment.type)?assignment.type:'text';
  const extra=assignment.extraAttemptAvailable===true;
  const closed=assignment.submissionClosed===true&&!extra;
  const typeName={mcq:'واجب اختياري',truefalse:'واجب صح وغلط',code:'واجب كود',text:'واجب كتابي',file:'ملف واجب',multi:'واجب الحصة'}[type];
  const due=assignment.dueDate?`آخر موعد: ${esc(assignment.dueDate)}`:'بدون موعد نهائي';
  const choices=Array.isArray(assignment.choices)?assignment.choices:[];
  let answer='';
  if(!isParent&&(type==='mcq'||type==='truefalse'))answer=`<div class="assignment-choices">${choices.map((choice,index)=>`<label><input type="radio" name="selectedOption" value="${index}" required><span data-assessment-copy="choice">${esc(choice)}</span></label>`).join('')}</div>`;
  if(!isParent&&type==='code')answer=`<label class="assignment-code-answer"><span>كودك — ${esc(assignment.language||'code')}</span><textarea name="answer" data-assessment-code-editor data-code-language="${esc(assignment.language||'Code')}" dir="ltr" rows="9" maxlength="20000" required spellcheck="false">${esc(assignment.starterCode||'')}</textarea></label>`;
  if(!isParent&&type==='text')answer='<label class="assignment-text-answer"><span>إجابتك</span><textarea name="answer" rows="5" maxlength="5000" required placeholder="اكتب إجابة الواجب هنا"></textarea></label>';
  if(!isParent&&type==='multi')answer=`<div class="homework-question-list">${(assignment.questions||[]).map(homeworkQuestionHtml).join('')}</div>`;
  if(!isParent&&type==='file'&&assignment.submissionMode==='file')answer='<label class="assignment-text-answer"><span>ملف إجابتك</span><input type="file" name="answerFile" accept="application/pdf,image/jpeg,image/png,image/webp" required><small>PDF أو صورة JPG أو PNG أو WebP، حتى 10MB. اختيار الملف لا يُحفظ بعد إغلاق الصفحة.</small></label><button type="button" class="btn ghost" data-cancel-file-upload hidden>إلغاء الرفع</button>';
  const download=assignment.fileUrl?`<a class="btn ghost assignment-download" href="${esc(httpsFileUrl(assignment.fileUrl))}" target="_blank" rel="noopener noreferrer"><span data-icon="book-open"></span> فتح ${esc(assignment.fileName||'ملف الواجب')}</a>`:'';
  const form=!isParent&&(type!=='file'||assignment.submissionMode==='file')&&!closed&&(!submission||extra)?`<form class="assignment-answer-form" data-student-code="${esc(studentCode)}" data-assignment-id="${esc(assignment.id)}" data-assignment-type="${esc(type)}" ${type==='multi'?'novalidate':''}>${answer}<div class="assignment-submit-row"><span class="assignment-form-state" aria-live="polite">${extra?`المحاولة الإضافية رقم ${esc(assignment.extraAttemptNumber||2)} متاحة الآن.`:''}</span><button class="btn primary" type="submit"><span data-icon="upload"></span> ${extra?'تسليم المحاولة الإضافية':'تسليم الواجب'}</button></div></form>`:'';
  const max=Number(submission?.maxScore||assignment.totalScore||1),percentage=submission?.score===null||submission?.score===undefined?null:Math.round(Number(submission.score||0)/Math.max(1,max)*100);
  const result=submission?`<div class="homework-submission-result" role="status"><b>${submission.needsManualReview?'تم التسليم وقيد التصحيح':`تم التصحيح: ${esc(submission.score??0)} من ${esc(max)} — ${esc(percentage)}%`}</b><small>المحاولة ${esc(submission.attemptNumber||1)} · ${esc(formatPortalDate(submission.submittedAt)||'')}</small>${submission.needsManualReview?'<p class="homework-review-wait">سيظهر نموذج الحل للأسئلة الخاطئة فور انتهاء المدرس من التصحيح.</p>':homeworkCorrectionHtml(submission)}</div>`:'';
  const status=extra?'محاولة إضافية متاحة':submission?(submission.needsManualReview?'قيد التصحيح':'تم التصحيح'):closed?'انتهى بدون تسليم':'مطلوب الآن';
  const badge=extra?'warn':submission?(submission.needsManualReview?'warn':'good'):closed?'danger':'warn';
  return `<details class="student-assignment-card"><summary class="student-assignment-head"><span class="student-assignment-icon" data-icon="studentHomework" aria-hidden="true"></span><div><span class="record-eyebrow">${typeName}${assignment.lessonNumber?` · الحصة ${esc(assignment.lessonNumber)}`:''}</span><h4${form?' data-assessment-copy="prompt"':''}>${esc(assignment.title||'واجب جديد')}</h4><small>${esc(assignment.lessonTitle||'')} · ${due}</small></div><span class="badge ${badge}">${status}</span><svg class="student-assignment-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></summary><div class="student-assignment-body"><p${form?' data-assessment-copy="prompt"':''}>${esc(assignment.description||'')}</p><small>${esc(assignment.questionCount||1)} سؤال · من ${esc(assignment.totalScore||1)} درجة</small>${download}${result}${!isParent&&submission?.answerType==='file'&&submission?.id?`<button type="button" class="btn ghost" data-open-assignment-file="${esc(submission.id)}" data-student-code="${esc(studentCode)}">فتح ملف الإجابة</button>`:''}${form}${isParent&&!submission?'<p class="assignment-parent-note">يستطيع الطالب تسليم الواجب من بوابة الطالب.</p>':''}</div></details>`;
}
const MONTHLY_REPORT_POLICY='monthly-v12-scheduled-session-attendance';
function compatibleMonthlyReport(report,code){return report?.schemaVersion===11&&report.policyVersion===MONTHLY_REPORT_POLICY&&report.student?.studentCode===code&&/^\d{4}-\d{2}$/.test(report.monthKey)&&typeof report.monthlyTitle==='string'&&!!report.attendance&&!!report.homework&&!!report.results&&typeof report.level==='string'&&Object.prototype.hasOwnProperty.call(report,'overallScore');}
function monthlyReportTitle(report,failed=false){return report?report.monthlyTitle:failed?'تعذر تحميل بيانات الشهر':'جاري تحميل بيانات الشهر';}
var studentPanelFactories=new Map();
function studentTransferPanelHTML(raw){
  const st=normalizedStudent(raw),transferOptions=Array.isArray(st.transferOptions)?st.transferOptions:[],transferRequest=st.transferRequest||null,transferPending=transferRequest?.status==='pending';
  return `<div class="student-panel-title"><div><span class="kicker"><span data-icon="user-check"></span> طلب نقل</span><h3>الانتقال إلى مجموعة أخرى</h3><p>تظهر فقط مجموعات Firebase النشطة المطابقة لمسارك والترم الحالي.</p></div>${transferRequest?`<span class="badge ${transferRequest.status==='approved'?'good':transferRequest.status==='rejected'?'danger':'warn'}">${transferRequest.status==='approved'?'تمت الموافقة':transferRequest.status==='rejected'?'تم الرفض':'قيد المراجعة'}</span>`:''}</div>${transferRequest?`<article class="student-transfer-status-card"><small>آخر طلب</small><h4>${esc(transferRequest.currentGroup||st.group||'-')} ← ${esc(transferRequest.targetGroup||'-')}</h4><p>${esc(transferRequest.reason||'')}</p>${transferRequest.teacherNote?`<small>رد المدرس: ${esc(transferRequest.teacherNote)}</small>`:''}</article>`:''}${transferPending?'<div class="portal-empty"><h3>طلبك قيد المراجعة</h3><p>لا يمكن إرسال طلب جديد قبل مراجعة الطلب الحالي.</p></div>':transferOptions.length?`<form class="student-transfer-form" data-student-code="${esc(st.studentCode)}"><label><span>المجموعة الجديدة</span><select name="targetScheduleId" required><option value="">اختر مجموعة متاحة</option>${transferOptions.map(item=>`<option value="${esc(item.id)}">${esc(item.name)} — ${esc(item.days||'')} ${item.startTime?`· ${esc(formatTime12(item.startTime))}`:''}${item.availableSeats!==null&&item.availableSeats!==undefined?` · متبقي ${esc(item.availableSeats)} مكان`:''}</option>`).join('')}</select></label><label><span>سبب طلب النقل</span><textarea name="reason" rows="4" maxlength="800" required placeholder="اكتب سبب طلب النقل"></textarea></label><button class="btn primary" type="submit"><span data-icon="user-check"></span> إرسال الطلب للإدارة</button></form>`:'<div class="portal-empty"><h3>لا توجد مجموعات أخرى متاحة</h3><p>أي مجموعة مكتملة أو غير مطابقة لمسارك لا تظهر هنا.</p></div>'}`;
}
function studentHomeTasksHTML(required,report,extra=[]){
  const dateLabel=(prefix,date,fallback)=>Number.isFinite(Date.parse(date))?`${prefix} ${new Intl.DateTimeFormat('ar-EG',{timeZone:'Africa/Cairo',day:'numeric',month:'short',...(String(date).includes('T')?{hour:'numeric',minute:'2-digit'}:{})}).format(new Date(date))}`:fallback;
  const tasks=[
    ...(required||[]).map(row=>({id:row.id,tab:'homework',title:row.title||'واجب مطلوب',date:row.dueDate,priority:1,detail:dateLabel('آخر تسليم',row.dueDate,'بدون موعد تسليم محدد'),label:'حل الواجب',icon:'file-text'})),
    ...extra.map(row=>({id:row.id,tab:'homework',title:row.title||'واجب',priority:1,detail:'محاولة إضافية متاحة',label:'فتح الواجب',icon:'file-text'})),
    ...(report?.results?.rows||[]).filter(row=>row.examId&&row.assessmentMode!=='paper'&&['available','upcoming'].includes(row.status)).map(row=>{
      const available=row.status==='available';
      return {id:row.examId,tab:'exams',title:row.examTitle||row.activityName||'اختبار',date:row.date,priority:available?0:2,detail:available?'اختبار متاح الآن':dateLabel('يفتح',row.date,'اختبار قادم'),label:available?'فتح الاختبار':'عرض الموعد',icon:'clipboard'};
    })
  ].filter(row=>row.id);
  const unique=[...new Map(tasks.map(row=>[row.tab+':'+row.id,row])).values()];
  unique.sort((a,b)=>a.priority-b.priority||(Date.parse(a.date)||Infinity)-(Date.parse(b.date)||Infinity)||a.title.localeCompare(b.title,'ar'));
  return unique.slice(0,3).map(row=>`<button type="button" class="student-record-card student-task-action" data-student-task-tab="${row.tab}" data-student-task-id="${esc(row.id)}"><span aria-hidden="true" data-icon="${row.icon}"></span><span class="student-task-copy"><b>${esc(row.title)}</b><small>${esc(row.detail)}</small></span><span class="student-task-label">${esc(row.label)}</span></button>`).join('')||'<p class="student-widget-empty">لا توجد مهام مطلوبة في البيانات الحالية.</p>';
}
function studentProfileHTML(raw, isParent=false){
  const st=normalizedStudent(raw),monthlyReport=compatibleMonthlyReport(st.monthlyReport,st.studentCode)?st.monthlyReport:null;
  st.monthlyReport=monthlyReport;
  st.monthlyReportError=!monthlyReport&&st.accessStatus!=='pending';
  const c=calcStudent(st),metric=value=>value===null||value===undefined?'غير متاح':`${esc(value)}%`;
  const monthlyTrend=monthlyReport?parentReportTrend(monthlyReport):null,monthlyTitle=monthlyReportTitle(monthlyReport,st.monthlyReportError);
  const pending=st.accessStatus==='pending'||st.active===false||/لم يتم قبول|انتظار|قيد التسجيل/.test(String(st.approvalStatus||''));
  const attempts=[...(st.examAttempts||[]),...(appData.examAttempts||[]).filter(a=>normalizeText(a.studentCode)===normalizeText(st.studentCode))];
  const unifiedProfileResults=window.TMResults?.normalizeUnifiedResults?window.TMResults.normalizeUnifiedResults({grades:[...(st.results||[]),...(st.grades||[])],examAttempts:attempts,homeworks:st.homeworks||[]}):[...(st.results||[]),...(st.grades||[]),...attempts,...(st.homeworks||[])];
  const grades=(window.TMResults?.latestResults?window.TMResults.latestResults(unifiedProfileResults):unifiedProfileResults).slice().sort((a,b)=>String(b.date||b.submittedAt||b.reviewedAt||'').localeCompare(String(a.date||a.submittedAt||a.reviewedAt||'')));
  const attendance=getAttendanceRows(st);
  const homeworks=(st.homeworks||[]).slice().reverse();
  const latestExam=grades.find(row=>row.type==='exam'||row.examId||row.examTitle||row.exam),latestHomework=grades.find(row=>row.type==='homework'||row.assignmentId||row.homeworkTitle);
  const assignments=(st.assignments||[]).slice().sort((a,b)=>String(b.createdAt||b.dueDate||'').localeCompare(String(a.createdAt||a.dueDate||'')));
  const materials=(st.materials||[]).slice().reverse();
  const theoryMaterials=sortStudentResources(materials.filter(item=>item.lectureCategory==='theory'||item.resourceType==='class-link'));
  const completedLectures=theoryMaterials.filter(item=>Number(item.progress||0)>=100).length;
  const continueLecture=theoryMaterials.filter(item=>Number(item.progress||0)>0&&Number(item.progress||0)<100).sort((a,b)=>Date.parse(b.lastOpenedAt||0)-Date.parse(a.lastOpenedAt||0))[0]||theoryMaterials.find(item=>Number(item.progress||0)<100)||null;
  const recitations=(st.recitations||[]).slice().reverse();
  const monthlyPayments=(st.monthlyPayments||[]).slice().reverse();
  const paymentCairoParts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit'}).formatToParts(new Date());
  const cairoPart=type=>Number(paymentCairoParts.find(part=>part.type===type)?.value||0);
  const paymentYear=cairoPart('month')>=7?cairoPart('year'):cairoPart('year')-1;
  const paymentPeriod=st.paymentPeriod||{month:MONTHS[cairoPart('month')-1],academicYear:`${paymentYear}/${paymentYear+1}`};
  const periodPayments=monthlyPayments.filter(row=>row.month===paymentPeriod.month&&row.academicYear===paymentPeriod.academicYear);
  const periodDue=periodPayments.reduce((sum,row)=>sum+Number(row.expectedAmount||0),0);
  const periodPaid=periodPayments.reduce((sum,row)=>sum+Number(row.paidAmount||0),0);
  const paymentLabels={paid:'تم الدفع',partial:'دفع جزئي',unpaid:'لم يتم الدفع',exempt:'معفى',free:'مجاني',unconfigured:'السعر غير مؤكد',review:'يحتاج مراجعة مالية'};
  const paymentLabel=st.paymentHistoryUnavailable?'الحالة غير متاحة':paymentLabels[st.paymentAccountState?.status]||(periodPaid<=0?'لم يتم الدفع':periodDue>periodPaid?'دفع جزئي':'تم الدفع');
  const initials=String(st.name||'ط').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('');
  const gradeCards=()=>grades.length?grades.slice(0,12).map(g=>{
    const hasScore=g.score!==null&&g.score!==undefined&&g.score!=='';
    const max=Number(g.maxScore||100),percent=hasScore&&max>0?Math.round(Number(g.score)/max*100):Number(g.score||0);return `<article class="student-record-card grade-record-card"><div><span class="record-eyebrow">${esc(g.typeLabel||({exam:'امتحان',homework:'واجب',practical:'عملي',manual:'درجة يدوية'}[g.type])||'نتيجة')} · ${esc(formatPortalDate(g.date||g.submittedAt))}</span><h4>${esc(g.activityName||g.exam||g.examTitle||g.homeworkTitle||g.title||'نشاط')}</h4><small>${hasScore?`${esc(g.score)} من ${esc(max)} — ${esc(percent)}%`:'سيظهر التقييم بعد تصحيح المدرس'}</small></div><strong class="score-pill ${hasScore?scoreClass(percent):'warn'}">${hasScore?`${esc(percent)}%`:'قيد التصحيح'}</strong></article>`;
  }).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="bar-chart"></span><h3>لا توجد درجات بعد</h3><p>ستظهر نتائج الامتحانات والواجبات والعملي هنا بعد تسجيلها.</p></div>';
  const attendanceCards=()=>attendance.length?attendance.slice(0,14).map(r=>`<article class="student-record-card"><div><span class="record-eyebrow">${esc(formatTime12(r.time)||'موعد الحصة')}</span><h4>${esc(r.date||'-')}</h4><small>${esc(r.group||st.group||'-')}</small></div><span class="badge ${statusClass(r.status)}">${arStatus(r.status)}</span></article>`).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="calendar"></span><h3>لا توجد سجلات حضور</h3><p>يضيف المدرس سجل الحضور، وسيظهر هنا تلقائيًا.</p></div>';
  const cairoParts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit'}).formatToParts(new Date()),currentAttendanceMonth=`${cairoParts.find(x=>x.type==='year')?.value}-${cairoParts.find(x=>x.type==='month')?.value}`;
  const attendanceMonthKeys=[...new Set([currentAttendanceMonth,...attendance.map(row=>String(row.date||'').slice(0,7)).filter(key=>/^\d{4}-\d{2}$/.test(key))])].sort().reverse();
  const attendanceMonthLabel=key=>{const [year,month]=key.split('-').map(Number);return new Intl.DateTimeFormat('ar-EG',{timeZone:'Africa/Cairo',year:'numeric',month:'long'}).format(new Date(Date.UTC(year,month-1,2)));};
  const attendanceMonthView=key=>{const rows=attendance.filter(row=>String(row.date||'').startsWith(key)),summary=monthlyReport?.monthKey===key?monthlyReport.attendance:null,present=summary?.present??null,absent=summary?.absent??null,total=summary?.required??null,pct=summary?.percentage??null,cards=rows.length?rows.map(r=>`<article class="student-record-card"><div><span class="record-eyebrow">${esc(formatTime12(r.time)||'موعد الحصة')}</span><h4>${esc(r.date||'-')}</h4><small>${esc(r.group||st.group||'-')}</small></div><span class="badge ${statusClass(r.status)}">${arStatus(r.status)}</span></article>`).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="calendar"></span><h3>لا توجد حصص مسجلة في هذا الشهر</h3><p>يبدأ عداد كل شهر من الصفر وتظل الشهور السابقة محفوظة في الفلتر.</p></div>';return `<div class="attendance-month-view ${key===currentAttendanceMonth?'show':''}" data-attendance-month-view="${esc(key)}"><div class="attendance-mini-kpis"><span class="student-metric-tile"><span data-icon="studentAttendance" aria-hidden="true"></span><b>${total??'—'}</b><small>إجمالي الحصص</small></span><span class="student-metric-tile"><span data-icon="studentPresent" aria-hidden="true"></span><b>${present??'—'}</b><small>حضور</small></span><span class="student-metric-tile"><span data-icon="studentAbsent" aria-hidden="true"></span><b>${absent??'—'}</b><small>غياب</small></span><span class="student-metric-tile"><span data-icon="studentGrades" aria-hidden="true"></span><b>${pct==null?'—':`${pct}%`}</b><small>النسبة</small></span></div><div class="student-record-list">${cards}</div></div>`;};
  const homeworkCards=()=>homeworks.length?homeworks.slice(0,12).map(h=>{const graded=h.score!==null&&h.score!==undefined&&Number(h.maxScore||h.totalScore||0)>0,max=Number(h.maxScore||h.totalScore||100),percent=graded?Math.round(Number(h.score)/max*100):null;return `<article class="student-record-card"><div><span class="record-eyebrow">واجب دراسي</span><h4>${esc(h.title||h.homeworkTitle||'واجب')}</h4><small>${graded?`${esc(h.score)} من ${esc(max)} · ${esc(percent)}%`:esc(h.notes||formatPortalDate(h.date||h.submittedAt)||'بانتظار التصحيح')}</small></div><span class="badge ${graded?'good':classRecordComplete(h)?'warn':'warn'}">${graded?`${esc(percent)}%`:esc(h.status||(classRecordComplete(h)?'قيد التصحيح':'قيد المتابعة'))}</span></article>`;}).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="file-text"></span><h3>لا توجد واجبات مسجلة</h3><p>يمكنك رفع ملف الواجب من الزر الموجود بالأسفل.</p></div>';
  const submissionByAssignment=new Map();homeworks.filter(row=>row.assignmentId).forEach(row=>{const key=String(row.assignmentId),current=submissionByAssignment.get(key);if(!current||Number(row.attemptNumber||1)>=Number(current.attemptNumber||1))submissionByAssignment.set(key,row);});
  const assignmentGroups={required:[],pending:[],graded:[],missed:[],extra:[]};
  assignments.forEach(assignment=>{const submission=submissionByAssignment.get(String(assignment.id));if(assignment.extraAttemptAvailable)assignmentGroups.extra.push(assignment);else if(submission?.needsManualReview||submission&&submission.score===null)assignmentGroups.pending.push(assignment);else if(submission)assignmentGroups.graded.push(assignment);else if(assignment.submissionClosed)assignmentGroups.missed.push(assignment);else assignmentGroups.required.push(assignment);});
  const assignmentSection=(key,title,badge)=>assignmentGroups[key].length?`<section class="assignment-status-section" data-assignment-section="${key}"><div class="student-panel-title"><h4>${title}</h4><span class="badge ${badge}">${assignmentGroups[key].length}</span></div>${assignmentGroups[key].map((assignment,index)=>`<div ${index>=6?'hidden data-assignment-lazy':''}>${studentAssignmentCard(assignment,st.studentCode,isParent,submissionByAssignment.get(String(assignment.id)))}</div>`).join('')}${assignmentGroups[key].length>6?'<button class="btn ghost assignment-show-more" type="button">عرض المزيد</button>':''}</section>`:'';
  const assignmentCards=()=>assignments.length?[assignmentSection('required','مطلوب الآن','warn'),assignmentSection('extra','محاولة إضافية متاحة','warn'),assignmentSection('pending','تم التسليم وقيد التصحيح','warn'),assignmentSection('graded','تم التصحيح','good'),assignmentSection('missed','انتهى بدون تسليم','danger')].join(''):st.assignmentLoadError?'<div class="portal-empty portal-assignment-error"><span class="iconbox" data-icon="alert-circle"></span><h3>تعذّر تحميل الواجبات</h3><p>نسخة Firebase Functions الخاصة بالواجبات غير متاحة حاليًا. أبلغ المدرس أو حاول بعد قليل.</p></div>':'<div class="portal-empty"><span class="iconbox" data-icon="file-text"></span><h3>لا يوجد واجب جديد لصفك</h3><p>عندما ينشر المدرس الواجب سيظهر هنا تلقائيًا.</p></div>';
  const recitationCards=()=>recitations.length?recitations.slice(0,12).map(r=>`<article class="student-record-card"><div><span class="record-eyebrow">متابعة التطبيق العملي</span><h4>${esc(r.title||'تطبيق عملي الحصة')}</h4><small>${esc(formatPortalDate(r.date||r.createdAt))}</small></div><span class="badge ${classRecordComplete(r)?'good':'warn'}">${esc(r.status||(classRecordComplete(r)?'تم التطبيق العملي':'قيد المتابعة'))}</span></article>`).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="book-open"></span><h3>لا يوجد تطبيق عملي مسجل</h3><p>عندما يعلّم المدرس على التطبيق العملي سيظهر هنا تلقائيًا.</p></div>';
  const paymentCards=()=>monthlyPayments.length?monthlyPayments.slice(0,24).map(row=>{const status=paymentLabels[row.status]||'الحالة غير متاحة',badge=row.status==='paid'?'good':['partial','review','unconfigured'].includes(row.status)?'warn':'danger';return `<article class="student-record-card"><div><span class="record-eyebrow">${esc(row.academicYear||'-')} · ${esc(row.course||st.grade||'-')}</span><h4>${esc(row.month||'-')}</h4>${row.status==='review'?'<small>السجل محتاج مراجعة من الإدارة.</small>':`<small>المطلوب ${esc(formatPortalMoney(row.expectedAmount))} · المدفوع ${esc(formatPortalMoney(row.paidAmount))} · المتبقي ${esc(formatPortalMoney(row.remainingAmount))}</small>`}</div><span class="badge ${badge}">${status}</span></article>`;}).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="clipboard"></span><h3>لا توجد دفعات شهرية مسجلة</h3><p>ستظهر هنا كل دفعة شهرية فور تسجيلها من الإدارة.</p></div>';
  const motivationTransactions=Array.isArray(st.motivation?.transactions)?st.motivation.transactions:[];
  const motivationCurrent=monthlyReport?.motivation||null;
  const motivationCards=()=>motivationTransactions.length?motivationTransactions.slice(0,20).map(row=>`<article class="student-record-card motivation-record"><div><span class="record-eyebrow">${esc(row.month||'-')} · ${esc(row.academicYear||'-')}</span><h4>${esc(row.reason||'نقاط تحفيز')}</h4><small>${esc(row.notes||formatPortalDate(row.createdAt)||'')}</small></div><strong class="score-pill ${Number(row.points)>=0?'good':'danger'}">${Number(row.points)>=0?'+':''}${esc(row.points)} نقطة</strong></article>`).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="star"></span><h3>لا توجد نقاط تحفيز بعد</h3><p>ستظهر هنا نقاط الحضور والمشاركة والالتزام عند تسجيلها من المدرس.</p></div>';
  const now=Date.now(),latestMotivation=motivationTransactions[0],latestMotivationTime=Date.parse(latestMotivation?.createdAt||'');
  const soonAssignments=assignmentGroups.required.filter(item=>{const time=Date.parse(item.dueDate||'');return Number.isFinite(time)&&time>=now&&time-now<=3*86400000;});
  const deadlineAlert=soonAssignments.length?`<section class="portal-action-alert deadline"><span data-icon="alert-circle"></span><div><b>${soonAssignments.length===1?'واجب يقترب موعد إغلاقه':`${soonAssignments.length} واجبات تقترب مواعيد إغلاقها`}</b><small>افتح قسم الواجبات وسلّم قبل الموعد المحدد.</small></div></section>`:'';
  const motivationAlert=latestMotivation&&Number.isFinite(latestMotivationTime)&&now-latestMotivationTime<7*86400000?`<section class="portal-action-alert motivation"><span data-icon="star"></span><div><b>لديك ${Number(latestMotivation.points)>=0?'نقاط تحفيز جديدة':'تحديث جديد في نقاط التحفيز'}</b><small>${Number(latestMotivation.points)>=0?'+':''}${esc(latestMotivation.points)} — ${esc(latestMotivation.reason)}</small></div></section>`:'';
  const markup=`<div class="student-app-dashboard" data-student-code="${esc(st.studentCode)}">
    <div class="student-dashboard-layout">
    <nav class="student-tabbar" aria-label="أقسام ملف الطالب">
      <button class="active" type="button" data-student-tab="overview"><span data-icon="student-home"></span><span>الرئيسية</span></button>
      <button type="button" data-student-tab="lectures"><span data-icon="student-lessons"></span><span>المحاضرات</span></button>
      <button type="button" data-student-tab="homework"><span data-icon="student-homework"></span><span>الواجبات</span></button>
      <button type="button" data-student-tab="exams"><span data-icon="student-exam"></span><span>الاختبارات</span></button>
      <button type="button" data-student-tab="grades"><span data-icon="student-grades"></span><span>الدرجات</span></button>
      <button type="button" data-student-tab="attendance"><span data-icon="student-attendance"></span><span>الحضور</span></button>
      <button type="button" data-student-tab="motivation"><span data-icon="student-award"></span><span>التحفيز</span></button>
      <button type="button" data-student-tab="recitation"><span data-icon="student-practice"></span><span>العملي</span></button>
      <button type="button" data-student-tab="payments"><span data-icon="student-payments"></span><span>المدفوعات</span></button>
      ${isParent||pending?'':'<button type="button" data-student-tab="transfer"><span data-icon="student-transfer"></span><span>طلب نقل</span></button>'}
      <button type="button" data-student-tab="notifications"><span data-icon="student-alerts"></span><span>الإشعارات</span></button>
    </nav>
    <div class="student-dashboard-content">
    ${pending?`<section class="portal-pending-banner" role="status"><span data-icon="alert-circle"></span><div><b>لم يتم قبول الحجز حتى الآن</b><small>تم تسجيل بياناتك ويمكنك فتح بوابة الطالب بنفس الكود. ستتفعّل المحاضرات والواجبات والاختبارات بعد قبول الحجز.</small></div></section>`:''}
    ${pending?'':deadlineAlert}${motivationAlert}
    ${monthlyReport?.concerns?.length?`<section class="portal-action-alert" role="status"><span data-icon="alert-triangle"></span><div><b>نقاط تحتاج متابعة هذا الشهر</b><small>${monthlyReport.concerns.slice(0,2).map(esc).join(' · ')}</small></div></section>`:''}
    <section class="student-app-header">
      <div class="student-identity"><img class="student-dashboard-logo" src="${versionAssetUrl('assets/technominds-logo.webp').href}" width="52" height="52" alt="Techno Minds"><span class="student-avatar">${esc(initials||'ط')}</span><div><span class="kicker"><span data-icon="user-check"></span> ${isParent?'تقرير ولي الأمر':'مرحبًا بك'}</span><h2>${esc(st.name)}</h2><p>${esc(st.grade||'-')} <span>•</span> ${esc(st.group||'-')}${st.scheduleDays?` <span>•</span> ${esc(st.scheduleDays)}`:''}${st.scheduleStartTime?` <span>•</span> ${esc(formatTime12(st.scheduleStartTime))}`:''}</p><code>${esc(st.studentCode)}</code></div></div>
      <details class="student-qr-details"><summary><span data-icon="qr"></span> عرض QR الحضور</summary><div class="real-qr-wrap"><div data-student-qr-content></div><small>رمز الحضور منفصل عن كود فتح البوابة</small></div></details>
    </section>
<section class="student-kpi-grid"><article class="motivation-kpi"><span data-icon="star"></span><b>${esc(motivationCurrent?.totalPoints??'—')}</b><small>نقاط تحفيز الشهر</small></article><article><span data-icon="calendar"></span><b>${metric(c.attendancePct)}</b><small>نسبة الحضور</small></article><article><span data-icon="star"></span><b>${metric(c.avg)}</b><small>متوسط الدرجات</small></article><article><span data-icon="file-text"></span><b dir="ltr">${c.homeworkCount} / ${c.homeworkRequired}</b><small>الواجبات المسلّمة</small></article><details class="student-secondary-kpis"><summary>عرض باقي المؤشرات</summary><div class="reference-extra-kpis"><article><span data-icon="bar-chart"></span><b>${metric(c.final)}</b><small>المستوى العام</small></article><article><span data-icon="clipboard"></span><b>${grades.filter(row=>row.type==='exam'||row.examId||row.examTitle||row.exam).length}</b><small>نتائج الامتحانات المسجلة</small></article></div><div><span><b>${metric(c.homeworkPct)}</b> نسبة تسليم الواجبات</span><span><b>${metric(c.homeworkGradeAvg)}</b> متوسط درجات الواجبات</span><span><b>${metric(c.recitationPct)}</b> انتظام العملي</span><span><b>${paymentLabel}</b> حالة دفع ${esc(paymentPeriod.month||'')} ${esc(paymentPeriod.academicYear||'')}</span></div></details></section>
    <section class="student-tab-panel show" data-student-panel="overview">
      <div class="student-dashboard-widgets">
        <section class="student-dashboard-widget"><div class="student-section-heading"><h3>النشاط الأخير</h3><span>سجلك الدراسي</span></div><div class="student-record-list">${grades.slice(0,3).map(row=>`<article class="student-record-card"><span data-icon="bar-chart"></span><div><h4>${esc(row.activityName||row.examTitle||row.homeworkTitle||row.title||'نتيجة دراسية')}</h4><small>${esc(formatPortalDate(row.date||row.submittedAt))} · ${row.score==null?'قيد التصحيح':esc(row.score)+' / '+esc(row.maxScore||100)}</small></div></article>`).join('')||'<p class="student-widget-empty">ستظهر نتائج أنشطتك هنا عند تسجيلها.</p>'}</div></section>
        <section class="student-dashboard-widget student-home-tasks"><div class="student-section-heading"><h3>مطلوب منك دلوقتي</h3></div><div class="student-record-list">${pending?'<p class="student-widget-empty">هتظهر المهام هنا بعد قبول الحجز.</p>':studentHomeTasksHTML(assignmentGroups.required,monthlyReport,assignmentGroups.extra)}</div></section>
      </div>
      <article class="teacher-note-card"><span data-icon="clipboard"></span><div><small>ملاحظات المدرس</small><p>${esc(st.notes||'لا توجد ملاحظات حالية. استمر في المذاكرة والمتابعة.')}</p></div></article>

      <div class="student-section-heading"><h3>أدوات التعلم</h3><span>اختر ما تريد متابعته</span></div>
      ${pending?'<div class="portal-empty"><span class="iconbox" data-icon="calendar"></span><h3>الخدمات التعليمية في انتظار القبول</h3><p>بعد قبول الحجز ستظهر هنا روابط المحاضرات والأسئلة والاختبارات تلقائيًا.</p></div>':`<div class="student-quick-links"><a href="${esc(portalUrl('materials.html',st.studentCode))}"><span data-icon="book-open"></span><b>محاضرات المسار</b><small>راجع شرح وملفات مسارك</small></a><a href="${esc(portalUrl('theory-lectures.html',st.studentCode))}"><span data-icon="book-open"></span><b>محاضرات النظري</b><small>افتح محاضرات النظري الخاصة بمسارك</small></a><a href="${esc(portalUrl('questions.html',st.studentCode))}"><span data-icon="help-circle"></span><b>أسئلة المسار</b><small>تدرب على أسئلة ومراجعات مسارك</small></a><a href="${esc(portalUrl('exams.html',st.studentCode))}"><span data-icon="clipboard"></span><b>الاختبارات</b><small>افتح اختبارات صفك</small></a><a href="index.html#contact"><span data-icon="phone"></span><b>تواصل مع المدرس</b><small>للاستفسار والمتابعة</small></a></div>`}
      <div class="student-overview-grid">
        <article class="student-highlight-card monthly-title-card ${esc(monthlyReport?.monthlyTitleTone||'neutral')}"><span class="iconbox" data-icon="star"></span><div><small>لقبك هذا الشهر</small><h3>${monthlyReport?parentReportTitleIcon(monthlyTitle):''} ${esc(monthlyTitle)}</h3><p>${esc(monthlyReport?monthlyTrend?.detail||'سيظهر تقدمك مقارنة بالشهر السابق بعد اكتمال بيانات الشهر.':st.monthlyReportError?'لم يصل التقرير الموحّد. حاول تحميله مجددًا.':'جاري تحميل التقرير الشهري.')}</p>${st.monthlyReportError&&!isParent?'<button class="small-btn" type="button" data-retry-monthly-report>إعادة المحاولة</button>':''}</div></article>
        <article class="student-highlight-card continue-learning-card"><span class="iconbox" data-icon="book-open"></span><div><small>${continueLecture&&Number(continueLecture.progress)>0?'كمّل من حيث توقفت':'المحاضرة التالية'}</small><h3>${esc(continueLecture?.title||'لا توجد محاضرة جديدة')}</h3><p>${theoryMaterials.length?`${completedLectures} من ${theoryMaterials.length} محاضرة مكتملة`:'ستظهر المحاضرات المنشورة هنا.'}</p>${continueLecture?`<a class="small-btn primary" href="${esc(portalUrl('theory-lectures.html',st.studentCode))}" data-continue-lecture="${esc(continueLecture.id)}">${Number(continueLecture.progress)>0?'متابعة المحاضرة':'ابدأ المحاضرة'}</a>`:''}</div></article>
        <article class="student-highlight-card"><span class="iconbox" data-icon="file-text"></span><div><small>المطلوب الآن</small><h3>${assignmentGroups.required.length} واجب</h3><p>${assignmentGroups.extra.length?`ولديك ${assignmentGroups.extra.length} محاولة إضافية متاحة.`:'افتح قسم الواجبات لمتابعة أقرب موعد.'}</p></div></article>
        <article class="student-highlight-card"><span class="iconbox" data-icon="clipboard"></span><div><small>درجة آخر امتحان</small><h3>${latestExam&&latestExam.score!==null&&latestExam.score!==undefined?`${esc(latestExam.score)} من ${esc(latestExam.maxScore||100)}`:'لا توجد بعد'}</h3><p>${latestExam?esc(latestExam.activityName||latestExam.exam||latestExam.examTitle||'آخر امتحان'):'ستظهر آخر نتيجة امتحان هنا.'}</p></div></article>
        <article class="student-highlight-card"><span class="iconbox" data-icon="file-text"></span><div><small>درجة آخر واجب</small><h3>${latestHomework&&latestHomework.score!==null&&latestHomework.score!==undefined?`${esc(latestHomework.score)} من ${esc(latestHomework.maxScore||100)}`:'لا توجد بعد'}</h3><p>${latestHomework?esc(latestHomework.activityName||latestHomework.homeworkTitle||latestHomework.title||'آخر واجب'):'ستظهر آخر نتيجة واجب هنا.'}</p></div></article>
      </div>
    </section>
    <section class="student-tab-panel" data-student-panel="notifications"><template data-student-lazy data-student-factory="notifications"></template></section>
    <section class="student-tab-panel" data-student-panel="exams"><template data-student-lazy data-student-factory="exams"></template></section>
    <section class="student-tab-panel" data-student-panel="grades"><template data-student-lazy data-student-factory="grades"></template></section>
    <section class="student-tab-panel" data-student-panel="attendance"><template data-student-lazy data-student-factory="attendance"></template></section>
    <section class="student-tab-panel" data-student-panel="recitation"><template data-student-lazy data-student-factory="recitation"></template></section>
    <section class="student-tab-panel" data-student-panel="motivation"><template data-student-lazy data-student-factory="motivation"></template></section>
    <section class="student-tab-panel" data-student-panel="homework"><template data-student-lazy data-student-factory="homework"></template></section>
    <section class="student-tab-panel" data-student-panel="lectures"><template data-student-lazy data-student-factory="lectures"></template></section>
    <section class="student-tab-panel" data-student-panel="payments"><template data-student-lazy data-student-factory="payments"></template></section>
    ${isParent||pending?'':`<section class="student-tab-panel" data-student-panel="transfer"><template data-student-lazy data-student-factory="transfer"></template></section>`}
    </div>
    </div>
  </div>`;
  studentPanelFactories.set(String(st.studentCode),{"notifications":()=>`<div class="student-panel-title"><h3>إشعارات حسابك</h3></div><div id="studentAccountInbox"></div>`,"exams":()=>`<div class="student-panel-title"><h3>اختباراتي</h3><a class="small-btn" href="exams.html">فتح صفحة الاختبارات</a></div><div id="examStudentResult"></div>`,"grades":()=>`<div class="student-panel-title"><div><span class="kicker"><span data-icon="bar-chart"></span> سجل موحد</span><h3>درجات الامتحانات والواجبات والعملي</h3></div><span class="badge">${grades.length} نتيجة</span></div><div class="homework-metric-pair"><span class="student-metric-tile"><span data-icon="studentHomework" aria-hidden="true"></span><b>${metric(c.homeworkPct)}</b><small>نسبة تسليم الواجبات</small></span><span class="student-metric-tile"><span data-icon="studentGrades" aria-hidden="true"></span><b>${metric(c.homeworkGradeAvg)}</b><small>متوسط درجات الواجبات</small></span></div><div class="student-record-list">${gradeCards()}</div>`,"attendance":()=>`<div class="student-panel-title"><div><span class="kicker"><span data-icon="calendar"></span> المتابعة الشهرية</span><h3>سجل الحضور والغياب</h3><p>كل شهر له عداد مستقل، مع الاحتفاظ بسجل الشهور السابقة.</p></div><label class="attendance-month-filter"><span>الشهر</span><select data-attendance-month-select>${attendanceMonthKeys.map(key=>`<option value="${esc(key)}" ${key===currentAttendanceMonth?'selected':''}>${esc(attendanceMonthLabel(key))}</option>`).join('')}</select></label></div>${attendanceMonthKeys.map(attendanceMonthView).join('')}`,"recitation":()=>`<div class="student-panel-title"><div><span class="kicker"><span data-icon="book-open"></span> التطبيق العملي</span><h3>سجل تطبيق عملي الطالب</h3></div><span class="badge good">${c.recitationCount} مرة</span></div><div class="student-record-list">${recitationCards()}</div>`,"motivation":()=>`<div class="student-panel-title"><div><span class="kicker"><span data-icon="star"></span> التحفيز الشهري</span><h3>نقاط المشاركة والالتزام</h3><p>نقاط الشهر تشمل الحضور والنقاط اليدوية؛ درجات الامتحانات والواجبات تدخل في تقييم المستوى والترتيب.</p></div><span class="badge good">${esc(motivationCurrent?.totalPoints??'—')} نقطة</span></div><div class="student-ranking-card" data-student-ranking data-student-code="${esc(st.studentCode)}"><span class="portal-loading"><b>جارٍ حساب مركزك في ترتيب الشهر…</b></span></div><div class="student-record-list">${motivationCards()}</div>`,"homework":()=>`<div class="student-panel-title"><div><span class="kicker"><span data-icon="file-text"></span> الواجبات</span><h3>واجباتك حسب الحالة</h3></div><span class="badge warn">${assignments.length} واجب</span></div><div class="homework-metric-pair"><span class="student-metric-tile"><span data-icon="studentHomework" aria-hidden="true"></span><b>${c.homeworkCount} من ${c.homeworkRequired}</b><small>تم تسليمها</small></span><span class="student-metric-tile"><span data-icon="studentGrades" aria-hidden="true"></span><b>${metric(c.homeworkGradeAvg)}</b><small>متوسط الدرجات المصححة</small></span></div><div class="student-assignment-list">${assignmentCards()}</div><details class="student-homework-history"><summary>سجل المتابعة والدرجات السابق</summary><div class="student-record-list">${homeworkCards()}</div></details>`,"lectures":()=>`<div class="student-panel-title"><div><span class="kicker"><span data-icon="book-open"></span> المحاضرات</span><h3>محاضرات صفك ومجموعتك</h3></div><span class="badge good">${materials.length} محاضرة</span></div><div data-account-lecture-host></div>`,"payments":()=>`<div class="student-panel-title"><div><span class="kicker"><span data-icon="database"></span> السجل المالي</span><h3>تاريخ الدفعات الشهرية</h3></div><span class="badge">${monthlyPayments.length} شهر</span></div><div class="student-record-list">${paymentCards()}</div>`,"transfer":()=>studentTransferPanelHTML(st)});
  return markup;
}
function bindStudentDashboard(){
  const dashboard=document.querySelector('.student-app-dashboard'); if(!dashboard)return;
  const buttons=[...dashboard.querySelectorAll('[data-student-tab]')];
  const qr=dashboard.querySelector('.student-qr-details'),qrHost=qr?.querySelector('[data-student-qr-content]');qr?.addEventListener('toggle',()=>{if(qr.open&&qrHost&&!qrHost.dataset.ready&&lastPortalStudent){qrHost.innerHTML=makeQR(qrValue(normalizedStudent(lastPortalStudent)));qrHost.dataset.ready='true';}});
  dashboard.querySelectorAll('[data-student-task-tab]').forEach(button=>button.addEventListener('click',()=>{if(window.TMAccount?.openActivity)window.TMAccount.openActivity(button.dataset.studentTaskTab,button.dataset.studentTaskId);else dashboard.querySelector('[data-student-tab="'+button.dataset.studentTaskTab+'"]')?.click();}));
  const panels=[...dashboard.querySelectorAll('[data-student-panel]')];
  const attendanceMonthSelect=dashboard.querySelector('[data-attendance-month-select]');
  dashboard.querySelector('.student-tabbar')?.setAttribute('role','tablist');
  buttons.forEach(button=>{const key=button.dataset.studentTab,panel=panels.find(item=>item.dataset.studentPanel===key);button.id=`student-tab-${key}`;button.setAttribute('role','tab');button.setAttribute('aria-selected',String(button.classList.contains('active')));button.tabIndex=button.classList.contains('active')?0:-1;if(panel){panel.id=`student-panel-${key}`;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);panel.setAttribute('tabindex','0');button.setAttribute('aria-controls',panel.id);}});
  const tabbar=dashboard.querySelector('.student-tabbar');tabbar?.setAttribute('aria-orientation','vertical');
  tabbar?.addEventListener('keydown',event=>{const button=event.target.closest('[data-student-tab]'),index=buttons.indexOf(button);if(index<0)return;const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:event.key==='ArrowDown'?(index+1)%buttons.length:event.key==='ArrowUp'?(index+buttons.length-1)%buttons.length:-1;if(next<0)return;event.preventDefault();buttons[next].focus({preventScroll:true});buttons[next].click();});
  dashboard.querySelectorAll('[data-continue-lecture],[data-dashboard-lecture]').forEach(link=>link.addEventListener('click',()=>{const lectureId=link.dataset.continueLecture||link.dataset.dashboardLecture||'';try{sessionStorage.setItem('tm-theory-focus',lectureId);}catch(_){}if(link.dataset.dashboardLecture&&lastPortalStudent?.studentCode&&window.MFCloud?.recordLectureProgress)window.MFCloud.recordLectureProgress(lastPortalStudent.studentCode,lectureId,25,'materials').catch(()=>{});}));
  attendanceMonthSelect?.addEventListener('change',()=>dashboard.querySelectorAll('[data-attendance-month-view]').forEach(view=>view.classList.toggle('show',view.dataset.attendanceMonthView===attendanceMonthSelect.value)));
  // Presentation for the student's sections. Keep the existing panel controls and data.
  const sectionDesign={
    homework:['studentHomework','تابع الواجبات المطلوبة وتسليماتك ودرجاتك.'],
    grades:['studentGrades','راجع نتائجك في الامتحانات والواجبات والتطبيق العملي.'],
    attendance:['studentAttendance','تابع حضورك وغيابك شهر بشهر.'],
    exams:['studentExam','الاختبارات المتاحة وسجل محاولاتك في مكان واحد.'],
    lectures:['studentLessons','تصفح وحدات مسارك وتابع تقدمك في الدراسة.'],
    notifications:['studentAlerts','آخر التحديثات الخاصة بحسابك.'],
    motivation:['studentAward','تابع نقاط المشاركة ومركزك في الشهر.'],
    recitation:['studentPractice','راجع سجل تطبيقاتك العملية.'],
    payments:['studentPayments','راجع سجل دفعاتك الشهرية.'],
    transfer:['studentTransfer','تابع طلب النقل أو اختر مجموعة متاحة.']
  };
  const decorateStudentPanel=(panel,key)=>{
    const design=sectionDesign[key],title=panel.querySelector('.student-panel-title');
    if(!design||!title||title.dataset.sectionDesigned)return;
    title.dataset.sectionDesigned='true';
    const content=document.createElement('div');
    content.className='student-section-heading-copy';
    const heading=title.querySelector('h3');
    if(!heading)return;
    const oldCopy=heading.parentElement;
    if(oldCopy!==title){
      while(oldCopy.firstChild)content.append(oldCopy.firstChild);
      oldCopy.replaceWith(content);
    }else{title.insertBefore(content,heading);content.append(heading);}
    if(!content.querySelector('p')){
      const description=document.createElement('p');
      description.textContent=design[1];content.append(description);
    }
    const icon=document.createElement('span');
    icon.className='student-section-heading-icon';
    icon.dataset.icon=design[0];icon.setAttribute('aria-hidden','true');
    title.prepend(icon);
  };
  const mountPanel=key=>{
    const panel=panels.find(item=>item.dataset.studentPanel===key),template=panel?.querySelector('template[data-student-lazy]');
    if(!template)return;const factory=studentPanelFactories.get(String(dashboard.dataset.studentCode))?.[template.dataset.studentFactory];if(factory){panel.insertAdjacentHTML("beforeend",factory());}else panel.appendChild(template.content);template.remove();
    decorateStudentPanel(panel,key);
    hydrateIcons(panel);
    if(key==='homework'){
      bindHomeworkForms();panel.querySelectorAll('.assignment-show-more').forEach(button=>button.addEventListener('click',()=>{const section=button.closest('[data-assignment-section]'),rows=[...section.querySelectorAll('[data-assignment-lazy][hidden]')];rows.slice(0,6).forEach(row=>row.hidden=false);if(rows.length<=6)button.remove();}));
    }
    if(key==='recitation'){
      const library=dashboard.querySelector('.student-quick-links a[href*="materials.html"]'),title=panel.querySelector('.student-panel-title');
      if(library&&title){library.className='btn ghost small';library.querySelector('b').textContent='محاضرات وتطبيقات العملي';title.append(library);}
    }
    if(key==='transfer')bindStudentTransferForms(document.getElementById('studentSearchForm'),dashboard.dataset.studentCode);
    if(key==='attendance')panel.querySelector('[data-attendance-month-select]')?.addEventListener('change',event=>panel.querySelectorAll('[data-attendance-month-view]').forEach(view=>view.classList.toggle('show',view.dataset.attendanceMonthView===event.target.value)));
    panel.querySelectorAll('[data-dashboard-lecture]').forEach(link=>link.addEventListener('click',()=>{const lectureId=link.dataset.dashboardLecture||'';try{sessionStorage.setItem('tm-theory-focus',lectureId);}catch(_){}if(lastPortalStudent?.studentCode&&window.MFCloud?.recordLectureProgress)window.MFCloud.recordLectureProgress(lastPortalStudent.studentCode,lectureId,25,'materials').catch(()=>{});}));
  };
  buttons.forEach(btn=>btn.addEventListener('click',async()=>{
    const key=btn.dataset.studentTab;mountPanel(key);
    buttons.forEach(x=>x.classList.toggle('active',x===btn));
    buttons.forEach(x=>{x.setAttribute('aria-selected',String(x===btn));x.tabIndex=x===btn?0:-1;});
    panels.forEach(x=>x.classList.toggle('show',x.dataset.studentPanel===key));
    const target=panels.find(panel=>panel.dataset.studentPanel===key);
    if(lastPortalStudent&&lastPortalStudent.accessStatus!=='pending')window.TMAccount?.onTab(key,lastPortalStudent);

    if(window.innerWidth<700&&!window.TMAccount) target?.scrollIntoView({behavior:'auto',block:'start'});
    if(key==='motivation'&&target&&!target.dataset.rankingLoaded&&lastPortalStudent&&window.MFCloud?.getStudentLeaderboardPosition){
      target.dataset.rankingLoaded='loading';const ranking=target.querySelector('[data-student-ranking]');
      try{
        const result=await window.MFCloud.getStudentLeaderboardPosition(lastPortalStudent.studentCode);target.dataset.rankingLoaded='true';
        if(ranking){
          const bonus=Number(result.motivationBonus||0),rank=result.rank,delta=Number(result.scoreDelta||0),trend=result.scoreDelta===null||result.scoreDelta===undefined?'أول شهر لك':delta>0?`تحسن +${delta}`:delta<0?`تراجع ${delta}`:'ثابت';
          ranking.innerHTML=`<div><small>مركزك في المسار</small><b>${rank?`رقم ${esc(rank)}`:'لم تدخل الترتيب بعد'}</b><span>${rank?`من ${esc(result.totalStudents)} طالب · المجموعة رقم ${esc(result.groupRank||'-')}`:'ابدأ نشاطك لتحصل على مركز'}</span></div><div><small>${esc(result.level||'المستوى')}</small><b>${esc(result.score||0)}%</b><span>${esc(trend)} · بونص ${bonus>=0?'+':''}${esc(bonus)}</span></div><div class="student-motivation-detail"><div class="motivation-score-breakdown-v683"><span>درجات الامتحانات <b>${result.gradePct==null?'—':`${esc(result.gradePct)}%`}</b></span><span>تسليم الواجبات <b>${result.homeworkPct==null?'—':`${esc(result.homeworkPct)}%`}</b></span><span>درجات الواجبات <b>${result.homeworkGradePct==null?'—':`${esc(result.homeworkGradePct)}%`}</b></span><span>الحضور <b>${esc(result.attendancePct||0)}%</b></span></div><p><b>خطوتك القادمة:</b> ${esc(result.nextAction||'استمر في التقدم')}</p>${result.nextRankGap?`<small>تحتاج ${esc(result.nextRankGap)} نقطة لتتجاوز المركز السابق.</small>`:''}<div class="motivation-achievements">${(result.achievements||[]).map(item=>`<span class="badge good">${esc(item)}</span>`).join('')||'<span class="badge">ابدأ نشاطك لتحصل على إنجاز</span>'}</div>${(result.penaltyReasons||[]).length?`<div class="motivation-penalties">${result.penaltyReasons.map(item=>`<span class="badge danger">${esc(item.label)} (${esc(item.points)})</span>`).join('')}</div>`:''}</div>`;
        }
      }
      catch(error){target.dataset.rankingLoaded='';if(ranking)ranking.innerHTML=dataErrorHTML(firebaseFriendlyError(error,'تعذر حساب المركز الآن. حاول مرة أخرى.'));}
    }
    if(key==='transfer'&&lastPortalStudent&&!lastPortalStudent.transferDataLoaded&&window.MFCloud?.getStudentByCode){
      if(!target||target.dataset.transferLoading==='true')return;
      const owner=lastPortalStudent,studentCode=owner.studentCode;target.dataset.transferLoading='true';
      target.innerHTML='<div class="portal-loading"><span></span><b>جاري تحميل المجموعات المتاحة…</b></div>';
      try{
        const refreshed=await window.MFCloud.getStudentByCode(studentCode,{includeTransfers:true});
        if(!dashboard.isConnected||lastPortalStudent!==owner)return;
        lastPortalStudent={...owner,...refreshed,transferDataLoaded:true};
        portalStudentCache.set(normalizeText(studentCode),{student:lastPortalStudent,time:Date.now()});
        target.innerHTML=studentTransferPanelHTML(lastPortalStudent);
        bindStudentTransferForms(document.getElementById('studentSearchForm'),studentCode);hydrateIcons(target);
      }catch(error){if(dashboard.isConnected&&lastPortalStudent===owner)target.innerHTML=dataErrorHTML(firebaseFriendlyError(error,'تعذر تحميل المجموعات المتاحة.'));}
      finally{delete target.dataset.transferLoading;}
    }
  }));
  try{const requested=sessionStorage.getItem('tm-student-target-tab');if(requested){sessionStorage.removeItem('tm-student-target-tab');buttons.find(button=>button.dataset.studentTab===requested)?.click();}}catch(_){ }
  dashboard.querySelectorAll('.assignment-show-more').forEach(button=>button.addEventListener('click',()=>{const section=button.closest('[data-assignment-section]'),rows=[...section.querySelectorAll('[data-assignment-lazy][hidden]')];rows.slice(0,6).forEach(row=>row.hidden=false);if(rows.length<=6)button.remove();}));
}
function renderStudentPortal(box,student,options={}){
  if(!box||!student)return;
  const portalForm=options.portalForm||document.getElementById('studentSearchForm');
  const activeTab=options.activeTab||box.querySelector('[data-student-tab].active')?.dataset.studentTab||'overview';
  box.innerHTML=studentProfileHTML(student,false);
  window.TMAccount?.mountStudent(box,student,{refresh:options.backgroundRefresh===true});
  document.querySelector('.phase53-student .portal-access-switch')?.removeAttribute('open');
  box.querySelector('[data-retry-monthly-report]')?.addEventListener('click',()=>portalForm?.requestSubmit());
  bindStudentDashboard();
  bindHomeworkForms();
  bindStudentTransferForms(portalForm,student.studentCode);
  hydrateIcons();
  if(options.backgroundRefresh&&window.TMAccount?.restoreStudentRefreshSection)window.TMAccount.restoreStudentRefreshSection(activeTab);
  else if(activeTab!=='overview')[...box.querySelectorAll('[data-student-tab]')].find(button=>button.dataset.studentTab===activeTab)?.click();
}
var portalStudentCache=new Map();
var lastPortalStudent=null;
var portalStudentRequests=new Map();
var studentPortalEpoch=0,studentRefreshRevision=0;
function invalidateStudentPortalLifecycle(){
  ++studentPortalEpoch;++studentRefreshRevision;
  lastPortalStudent=null;portalStudentCache.clear();portalStudentRequests.clear();
}
window.invalidateStudentPortalLifecycle=invalidateStudentPortalLifecycle;
function studentRefreshSnapshot(box){
  const focused=document.activeElement;
  const path=[];
  if(focused&&box.contains(focused)){
    for(let node=focused;node&&node!==box;node=node.parentElement){
      if(!node.parentElement)return null;
      path.unshift([...node.parentElement.children].indexOf(node));
    }
  }
  return {x:window.scrollX,y:window.scrollY,focused:!!path.length,path,tag:focused?.tagName};
}
function restoreStudentRefreshSnapshot(box,snapshot){
  if(!snapshot)return;
  if(snapshot.focused){
    const target=snapshot.path.reduce((node,index)=>node?.children[index],box);
    if(target?.tagName===snapshot.tag)target.focus({preventScroll:true});
  }
  window.scrollTo({left:snapshot.x,top:snapshot.y,behavior:'instant'});
}
function sameStudentRefreshData(a,b){
  const serialize=value=>JSON.stringify(value,(key,item)=>key==='portalSessionToken'||key==='portalSessionExpiresAt'?undefined:item);
  return serialize(a)===serialize(b);
}
async function loadStudentForPortal(code,options={}){
  const epoch=studentPortalEpoch;
  options={...options,isCurrent:options.isCurrent||(()=>epoch===studentPortalEpoch)};
  const key=normalizeText(code), cached=portalStudentCache.get(key);
  if(options.force!==true&&cached&&Date.now()-cached.time<15000)return cached.student;
  const requestKey=key+':'+(options.scope??studentPortalEpoch);
  if(portalStudentRequests.has(requestKey))return portalStudentRequests.get(requestKey);
  const assertCurrent=()=>{if(options.isCurrent&&!options.isCurrent())throw Object.assign(new Error('Student request superseded'),{code:'portal-request-stale'});};
  assertCurrent();
  const request=(async()=>{
  if(window.MFCloud?.ready && window.MFCloud.getStudentByCode){
    const student=await window.MFCloud.getStudentByCode(code,{resumeOnly:options.resumeOnly,isCurrent:options.isCurrent,background:options.background});
    assertCurrent();
    if(student&&(!compatibleMonthlyReport(student.monthlyReport,student.studentCode)||student.monthlyReportError))student.monthlyReportError=true;
    // A partially deployed Firebase backend can still return the old portal
    // payload without the assignments field. Try the secure resources endpoint
    // once and show its failure instead of pretending the grade has no homework.
    if(student&&!Array.isArray(student.assignments)&&window.MFCloud.getStudentResources){
      try{
        const resources=await window.MFCloud.getStudentResources(code);
        student.assignments=Array.isArray(resources?.assignments)?resources.assignments:[];
        if(resources?.student?.grade)student.grade=resources.student.grade;
      }catch(error){student.assignments=[];student.assignmentLoadError=String(error?.code||error?.message||'assignment-service-unavailable');}
    }
    assertCurrent();
    if(student)portalStudentCache.set(key,{student,time:Date.now()});
    return student;
  }
  if(window.MF_FIREBASE_CONFIG?.useSecureFunctions===false){
    const student=findStudentByCode(code);if(student)portalStudentCache.set(key,{student,time:Date.now()});return student;
  }
  throw new Error('Secure student portal is unavailable');
  })();portalStudentRequests.set(requestKey,request);
  try{return await request;}finally{if(portalStudentRequests.get(requestKey)===request)portalStudentRequests.delete(requestKey);}
}
async function setupStudent(){
  const form=document.getElementById('studentSearchForm'); if(!form) return;
  const input=form.querySelector('[name="query"],#studentQuery');
  const quickCode=toEnglishDigits(new URLSearchParams(location.search).get('code')||'').trim().toUpperCase();
  const rememberedCode=portalSessionGet(LAST_STUDENT_CODE_KEY)||'';
  if(input && (quickCode||rememberedCode))input.value=quickCode||rememberedCode;
  input?.addEventListener('input',()=>{input.value=input.value.toUpperCase().replace(/\s+/g,'');});
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const code=toEnglishDigits(input?.value).trim().toUpperCase(); const box=document.getElementById('studentResult'); const button=form.querySelector('[type="submit"]');
    if(button?.disabled)return;
    if(!code) return toast('اكتب كود الطالب أولًا');
    invalidateStudentPortalLifecycle();const epoch=studentPortalEpoch;
    const isCurrent=()=>epoch===studentPortalEpoch&&form.isConnected;
    button?.classList.add('is-loading'); if(button)button.disabled=true; form.setAttribute('aria-busy','true');
    box.innerHTML='<div class="portal-loading"><span></span><b>جاري تحميل ملف الطالب...</b><small>لحظات بسيطة</small></div>';
    try{
      // Public account code can load alongside the scoped server request.
      // Capture errors immediately so an invalid code cannot leave a rejected promise.
      const accountReady=Promise.resolve(window.TMPortalEntry?.loadAccount?.()).then(()=>null,error=>error);
      const st=form.dataset.resumeOnly==='true'?await loadStudentForPortal(code,{force:true,resumeOnly:true,isCurrent,scope:epoch}):await loadStudentForPortal(code,{force:true});
      if(!st){box.innerHTML=`<div class="portal-empty portal-empty-large"><span class="iconbox" data-icon="search"></span><h3>الكود غير صحيح</h3><p>راجع الكود المكتوب وحاول مرة أخرى، مع التأكد من الحروف والأرقام.</p><button class="btn ghost" type="button" onclick="document.getElementById('studentQuery')?.focus()">إعادة المحاولة</button></div>`; hydrateIcons(); return;}
      const accountError=await accountReady;if(accountError)throw accountError;
      if(!isCurrent())return;
      lastPortalStudent=st;
      portalSessionSet(LAST_STUDENT_CODE_KEY,st.studentCode||code);
      if(quickCode&&history.replaceState)history.replaceState(null,'',location.pathname+location.hash);
      renderStudentPortal(box,st,{portalForm:form});
      document.dispatchEvent(new CustomEvent('technominds:student-loaded',{detail:{student:st,code}}));
      box.scrollIntoView({behavior:'smooth',block:'start'});
    }catch(err){if(!isCurrent())return;if(form.dataset.resumeOnly==='true'&&/unauthenticated|permission-denied/.test(String(err?.code||''))){window.MFCloud?.clearPortalSession?.(code,'student');portalSessionRemove(LAST_STUDENT_CODE_KEY);}const raw=String(err?.code||'')+' '+String(err?.message||'');const message=/not-found/i.test(raw)?'الكود غير موجود في بيانات الطلاب. لو سجلت حجزًا جديدًا استخدم نفس الكود، أو راجع الإدارة للتأكد أن الطالب محفوظ ونشط.':/invalid-argument/i.test(raw)?'اكتب كود الطالب كاملًا كما يظهر في لوحة الإدارة.':/internal|unavailable|failed-precondition|function.*unavailable/i.test(raw)?'تعذر الاتصال ببوابة الطالب الآن. حدّث الصفحة وحاول مرة أخرى، وإن استمرت المشكلة تواصل مع الإدارة.':firebaseFriendlyError(err,'تعذر تحميل بيانات الطالب');box.innerHTML=dataErrorHTML(message);hydrateIcons();}
    finally{delete form.dataset.resumeOnly;button?.classList.remove('is-loading'); if(button)button.disabled=false; form.removeAttribute('aria-busy');}
  });
  if(quickCode&&!form.dataset.autoLoaded){form.dataset.autoLoaded='true';setTimeout(()=>form.requestSubmit(),120);}
  else if(rememberedCode&&!form.dataset.autoLoaded){try{const session=JSON.parse(sessionStorage.getItem('tm-portal-session-v64:student:'+rememberedCode)||'null');if(/^[A-Za-z0-9_-]{43}$/.test(session?.token||'')&&Number(session.expiresAt)>Date.now()+15000){form.dataset.autoLoaded='true';form.dataset.resumeOnly='true';setTimeout(()=>form.requestSubmit(),120);}}catch(_){}}
  if(!window.__studentPortalAutoRefreshBound){let lastRefresh=0;const refresh=async()=>{
    if(document.hidden||!lastPortalStudent||Date.now()-lastRefresh<15000||protectedStudentWorkOpen())return;
    lastRefresh=Date.now();
    const box=document.getElementById('studentResult'),dashboard=box?.querySelector('.student-app-dashboard');
    const owner=lastPortalStudent,code=String(owner.studentCode),epoch=studentPortalEpoch,revision=++studentRefreshRevision;
    const isCurrent=()=>epoch===studentPortalEpoch&&revision===studentRefreshRevision&&lastPortalStudent===owner&&
      String(lastPortalStudent?.studentCode)===code&&box?.isConnected&&dashboard?.isConnected&&
      document.getElementById('studentResult')===box&&box.querySelector('.student-app-dashboard')===dashboard;
    if(!isCurrent())return;
    try{
      const refreshed=await loadStudentForPortal(code,{force:true,resumeOnly:true,background:true,isCurrent,scope:epoch});
      if(!isCurrent()||!refreshed||String(refreshed.studentCode)!==code||protectedStudentWorkOpen()||
        document.querySelector('dialog[open]')||box.contains(document.activeElement)&&document.activeElement?.matches('input,textarea,select,[contenteditable=true]'))return;
      if(sameStudentRefreshData(owner,refreshed))return;
      const active=dashboard.querySelector('[data-student-tab].active')?.dataset.studentTab||'overview';
      const snapshot=studentRefreshSnapshot(box);
      if(!isCurrent()||protectedStudentWorkOpen())return;
      lastPortalStudent=refreshed;
      renderStudentPortal(box,refreshed,{portalForm:form,activeTab:active,backgroundRefresh:true});
      restoreStudentRefreshSnapshot(box,snapshot);
    }
    catch(error){console.warn('student-portal-background-refresh',error?.code||error?.message||error);}
  };document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});window.addEventListener('focus',refresh);window.__studentPortalAutoRefreshBound=true;}
}
var parentQrScanner = null;
var lastParentStudent = null;
var lastParentReportMonth = '';
var lastParentMonthlyReport = null;

function cairoMonthKey(date=new Date()){return new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit'}).format(date);}
function previousMonthKey(monthKey){const match=String(monthKey||'').match(/^(\d{4})-(\d{2})$/);if(!match)return '';const date=new Date(Date.UTC(Number(match[1]),Number(match[2])-2,1));return `${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}`;}
function reportMonthLabel(key){const [year,month]=String(key||'').split('-').map(Number);if(!year||!month)return String(key||'');return new Intl.DateTimeFormat('ar-EG',{year:'numeric',month:'long',timeZone:'Africa/Cairo'}).format(new Date(Date.UTC(year,month-1,2)));}

function studentReportRows(st){
  const attendance = getAttendanceRows(st);
  const grades = Array.isArray(st.results) ? st.results : [...(st.grades||[]),...(st.examAttempts||[])];
  const homeworks = st.homeworks || [];
  const recitations = st.recitations || [];
  return { attendance, grades, homeworks, recitations };
}

function parentReportText(raw){
  const report=raw?.monthlyReport;
  return report?parentMonthlyReportText({...report,student:report.student||normalizedStudent(raw)}):'التقرير الشهري الموحّد غير متاح بعد. افتح التقرير واختر الشهر ثم أعد المحاولة.';
}

function parentReportHTML(raw){
  const report=raw?.monthlyReport;
  if(compatibleMonthlyReport(report,normalizedStudent(raw).studentCode))return parentMonthlyReportHTML(report);
  return `<div class="parent-report-loading-v70" role="status"><span class="loader" aria-hidden="true"></span><b>جاري تحميل التقرير الشهري الموحّد…</b><small>لن نعرض أرقامًا تقديرية قبل وصول بيانات الشهر من المصدر الموحّد.</small></div>`;
}
function monthlyResultStatus(row){
  return ({absent:'غائب عن الامتحان',available:'متاح للبدء',upcoming:'لم يبدأ موعده',started:'بدأ ولم يسلّم',pending_review:'قيد التصحيح'})[row.status]||(row.score===null||row.score===undefined?'قيد التصحيح':`${row.score} من ${row.maxScore} — ${row.percentage===null||row.percentage===undefined?'-':Math.round(row.percentage*100)/100}%`);
}
function parentReportTitleIcon(title=''){
  return /إنذار|تراجع|متأخر|تدخل/.test(title)?'⚠️':title.includes('مبرمج')?'💻':title.includes('مهندس')?'⚙️':title.includes('حضور')?'⭐':title.includes('واجب')?'🏅':title.includes('تطور')?'📈':title.includes('التزام')?'⭐':title.includes('متفوق')?'📚':'🏆';
}
function parentReportPaymentLabel(pay){
  return pay?(pay.status==='paid'?'مدفوع':pay.status==='partial'?'دفع جزئي':'غير مدفوع'):'غير مسجل';
}
function parentReportRankText(motivation={},scope='path'){
  if(scope==='group')return motivation.groupRank?`${motivation.groupRank} / ${motivation.groupTotalStudents||'-'}`:'غير متاح';
  return motivation.rank?`${motivation.rank} / ${motivation.totalStudents||'-'}`:'غير متاح';
}
function parentReportTrend(report={}){
  const trend=report.trend||{},current=Number(report.overallScore),previous=Number(trend.previousScore),delta=Number(trend.delta);
  if(trend.delta===null||trend.delta===undefined||trend.previousScore===null||trend.previousScore===undefined||!Number.isFinite(current)||!Number.isFinite(previous)||!Number.isFinite(delta))return {available:false,short:'لا توجد مقارنة كافية',detail:'لا توجد بيانات كافية لمقارنة هذا الشهر بالشهر السابق.'};
  const amount=Math.round(Math.abs(delta)*10)/10,direction=delta>0?'تحسن':delta<0?'تراجع':'ثبات',symbol=delta>0?'↑':delta<0?'↓':'•';
  return {available:true,status:delta>0?'improved':delta<0?'declined':'stable',short:delta===0?'ثبات عن الشهر السابق':`${symbol} ${direction} ${amount} نقطة`,detail:delta===0?`المستوى ثابت عند ${current}% مقارنة بالشهر السابق.`:`${direction} ${amount} نقطة مئوية عن الشهر السابق — من ${previous}% إلى ${current}%.`};
}
function parentHomeworkStatus(row){
  const submission=row?.submission;
  if(submission?.method==='teacher_class_check'&&submission.type==='homework'&&!submission.assignmentId)return 'تم عمل الواجب';
  if(row.status==='missing')return 'لم يسلّم';
  if(row.status==='available')return 'متاح';
  if(!submission)return 'غير مسجل';
  if(submission.needsManualReview===true||['pending','pending_review','pending-review','pending_manual','awaiting_review','بانتظار تصحيح المدرس'].includes(submission.status)&&submission.approved!==true&&submission.reviewed!==true)return 'قيد التصحيح';
  if(submission.score!==null&&submission.score!==undefined)return `${submission.score} من ${submission.maxScore||row.assignment?.totalScore||100}`;
  return 'تم التسليم';
}
function parentAttendanceStatus(row={}){
  return ({present:'حاضر',absent:'غائب',late:'متأخر',excused:'بعذر',unrecorded:'غير مسجل',scheduled:'غير مسجل'})[row.status]||'غير مسجل';
}
function parentReportCount(done,total,label=''){
  return `${Number(done||0)} من ${Number(total||0)}${label?` ${label}`:''}`;
}
function parentMonthlyReportText(report){
  const st=report.student||{},a=report.attendance||{},r=report.results||{},h=report.homework||{},pay=report.payment,motivation=report.motivation||{},lines=[];
  const title=monthlyReportTitle(report,true),score=value=>value===null||value===undefined?'غير محسوب':`${value}%`,trend=parentReportTrend(report);
  lines.push('Techno Minds — تقرير ولي الأمر الشهري',`الطالب: ${st.name||'-'} — ${st.studentCode||'-'}`,`اللقب الشهري: ${parentReportTitleIcon(title)} ${title}`,`الشهر: ${reportMonthLabel(report.monthKey)} — المسار: ${st.grade||'-'} — المجموعة: ${st.group||'-'}`,'',
    `المستوى العام: ${score(report.overallScore)} — متوسط الدرجات: ${score(r.average)}`,`التقدم: ${trend.detail}`,`الحضور: ${score(a.percentage)} — حاضر ${a.present||0} · غائب ${a.absent||0} · متأخر ${a.late||0} · بعذر ${a.excused||0}`,
    `الواجبات: ${h.submitted||0} من ${h.required||0} — متوسط المصحح: ${score(h.averageGrade)}`,
    `ترتيب المسار: ${parentReportRankText(motivation)} — ترتيب المجموعة: ${parentReportRankText(motivation,'group')}`,
    `التحفيز: ${motivation.totalPoints??0} نقطة · ${motivation.transactionCount??0} حركة${motivation.lastReason?` · آخر سبب: ${motivation.lastReason}`:''}`,
    `الدفع: ${parentReportPaymentLabel(pay)}`,'','الأداء الأكاديمي',
    `الامتحانات: سلّم ${r.submittedExams||0} من ${r.requiredExams||0} · قيد التصحيح ${r.pendingReview||0} · غياب ${r.missedExams||0}`,
    ...(r.rows||[]).slice(0,3).map(row=>`• ${row.activityName||row.examTitle||'امتحان'}: ${monthlyResultStatus(row)}`));
  if((r.rows||[]).length>3)lines.push(`+ ${r.rows.length-3} امتحانات أخرى`);
  lines.push('','الواجبات',...(h.rows||[]).slice(0,3).map(row=>`• ${row.assignment?.title||'واجب'}: ${parentHomeworkStatus(row)}`));
  if((h.rows||[]).length>3)lines.push(`+ ${h.rows.length-3} واجبات أخرى`);
  lines.push('','ملخص المتابعة',`✓ نقطة القوة: ${report.strengths?.[0]||report.summaryNote||'الأداء مستقر هذا الشهر.'}`,`△ يحتاج متابعة: ${report.concerns?.[0]||'الأداء مستقر ولا توجد ملاحظات سلبية هذا الشهر.'}`,`ملاحظة المدرس: ${report.teacherNotes||'لا توجد ملاحظة إضافية.'}`,'',`آخر تحديث: ${reportMonthLabel(report.monthKey)} — Techno Minds`);
  return lines.join('\n');
}
window.parentMonthlyReportText=parentMonthlyReportText;

function parentMonthlyReportHTMLLegacy(report){
  const st=report?.student||{},attendance=report?.attendance||{},results=report?.results||{},homework=report?.homework||{},study=report?.study||{},practical=report?.practical||{},pay=report?.payment,motivation=report?.motivation||{};
  const score=value=>value===null||value===undefined?'—':`${esc(value)}%`,monthOptions=(report.availableMonths||[report.monthKey]).map(key=>`<option value="${esc(key)}" ${key===report.monthKey?'selected':''}>${esc(reportMonthLabel(key))}</option>`).join('');
  const title=monthlyReportTitle(report,true),examRows=(results.rows||[]).slice(0,4),homeworkRows=(homework.rows||[]).slice(0,4),moreExams=Math.max(0,(results.rows||[]).length-examRows.length),moreHomework=Math.max(0,(homework.rows||[]).length-homeworkRows.length);
  const stableNote=(report.concerns||[]).length?'':'الأداء مستقر ولا توجد ملاحظات سلبية هذا الشهر.',trend=parentReportTrend(report),recommendation=report.recommendations?.[0]||'الاستمرار على نفس مستوى المتابعة والتواصل مع المدرس عند ظهور أي ملاحظة.';
  return `<div class="parent-monthly-report-v70" id="parentMonthlyReport">
    <div class="parent-report-toolbar-v70 no-print"><label><span>شهر التقرير</span><select onchange="renderParentMonth(this.value)">${monthOptions}</select></label><div><button class="btn primary" type="button" onclick="printParentReport()">طباعة / PDF</button><button class="btn ghost" type="button" ${renderActionAttrs("copyParentReport",[String((st.studentCode||'')??'')])}>نسخ</button>${st.parentPhone?`<button class="btn whatsapp-report-btn" type="button" ${renderActionAttrs("openParentWhatsApp",[String((st.studentCode||'')??'')],true)}>صورة + واتساب</button>`:''}</div></div>
    <article class="parent-report-sheet-v70 parent-report-sheet-v71">
      <header class="parent-report-header-v70"><img src="${versionAssetUrl('assets/technominds-logo.png').href}" alt="Techno Minds"><div><span>Techno Minds · تقرير ولي الأمر الشهري</span><h2>${esc(st.name||'-')}</h2><strong class="monthly-title-${esc(report.monthlyTitleTone||'neutral')}">${parentReportTitleIcon(title)} ${esc(title)}</strong><p>${esc(reportMonthLabel(report.monthKey))} · ${esc(st.grade||'-')} · ${esc(st.group||'-')}</p></div></header>
      <section class="parent-report-status-v71" aria-label="حالة الطالب"><div><small>حالة الطالب</small><b>${esc(report.level||'بيانات غير كافية')} · ${score(report.overallScore)}</b></div><div><small>المستوى الأكاديمي</small><b>${esc(report.academicLevel||'بيانات غير كافية')} · ${score(report.academicScore)}</b></div><div><small>الالتزام والمتابعة</small><b>${esc(report.commitmentLevel||'بيانات غير كافية')} · ${score(report.commitmentScore)}</b></div></section>
      <section class="parent-report-progress-v71"><div><small>التقدم عن الشهر السابق</small><b class="${esc(trend.status||'insufficient')}">${esc(trend.detail)}</b></div><span>كود الطالب الموحّد: <strong>${esc(st.studentCode||'-')}</strong></span></section>
      <section class="parent-report-kpis-v70 parent-report-kpis-v71" aria-label="ملخص مؤشرات الشهر">
        <div class="primary"><b>${score(report.overallScore)}</b><small>المستوى العام</small><span class="parent-report-trend-v70 ${esc(trend.status||'insufficient')}">${esc(trend.short)}</span></div><div><b>${score(results.average)}</b><small>متوسط الامتحانات</small></div><div><b>${score(homework.averageGrade)}</b><small>متوسط درجات الواجب</small></div><div><b>${score(attendance.percentage)}</b><small>الحضور المسجل</small></div>
        <div><b>${esc(homework.submitted||0)} / ${esc(homework.required||0)}</b><small>تسليم الواجبات</small></div><div><b>${esc(study.lecturesCompleted||0)} / ${esc(study.lecturesAvailable||0)}</b><small>المحاضرات المكتملة</small></div><div><b dir="ltr">${esc(parentReportRankText(motivation,'group'))}</b><small>ترتيب المجموعة</small></div><div><b>${Number(motivation.totalPoints||0)>0?'+':''}${esc(motivation.totalPoints??0)}</b><small>التحفيز</small></div>
      </section>
      <div class="parent-report-content-grid-v71">
        <section class="parent-report-section-v70 academic"><div class="parent-report-section-head-v70"><h3>الامتحانات والدرجات</h3><p>سلّم ${esc(results.submittedExams||0)} من ${esc(results.requiredExams||0)} · متوسط المصحح ${score(results.average)}</p></div><div class="parent-report-list-v70">${examRows.map(row=>`<div><span><b>${esc(row.activityName||row.examTitle||'امتحان')}</b><small>${esc(formatPortalDate(row.date||row.submittedAt))} · ${esc(row.assessmentMode==='paper'?'ورقي':'إلكتروني')} · ${esc(row.status==='started'?'بدأ ولم يسلّم':row.status==='absent'?'غائب':row.status==='pending_review'?'قيد التصحيح':'تم التصحيح')}</small></span><strong>${esc(monthlyResultStatus(row))}</strong></div>`).join('')||'<p>لا يوجد نشاط امتحانات مسجل في هذا الشهر.</p>'}${moreExams?`<small class="parent-report-more-v70">+ ${moreExams} امتحانات أخرى</small>`:''}</div></section>
        <section class="parent-report-section-v70 homework"><div class="parent-report-section-head-v70"><h3>الواجبات ودرجاتها</h3><p>${esc(homework.submitted||0)} تسليم · ${esc(homework.graded||0)} مصحح · متوسط ${score(homework.averageGrade)}</p></div><div class="parent-report-list-v70">${homeworkRows.map(row=>`<div><span><b>${esc(row.assignment?.title||row.submission?.homeworkTitle||'واجب')}</b><small>${row.status==='missing'?'لم يسلّم':row.status==='available'?'مطلوب ولم ينته موعده':row.submission?.needsManualReview?'قيد التصحيح':'تم التسليم والتصحيح'}</small></span><strong>${esc(parentHomeworkStatus(row))}</strong></div>`).join('')||'<p>لا توجد واجبات مطلوبة أو مسجلة في هذا الشهر.</p>'}${moreHomework?`<small class="parent-report-more-v70">+ ${moreHomework} واجبات أخرى</small>`:''}</div></section>
      </div>
      <div class="parent-report-duo-v70 parent-report-engagement-v71">
        <section class="parent-report-section-v70"><h3>الحضور والانضباط</h3><b class="parent-report-inline-score-v70">${score(attendance.percentage)}</b><p>${esc(attendance.present||0)} حاضر · ${esc(attendance.absent||0)} غائب · ${esc(attendance.late||0)} متأخر · ${esc(attendance.excused||0)} بعذر</p><small>${esc(attendance.unrecorded||0)} حصة غير مسجلة · لا تُحسب كغياب حتى يسجل المدرس حالتها</small></section>
        <section class="parent-report-section-v70"><h3>التعلّم والتطبيق</h3><b class="parent-report-inline-score-v70">${score(study.lectureCompletionPercentage)}</b><p>${esc(study.lecturesCompleted||0)} مكتملة من ${esc(study.lecturesAvailable||0)} محاضرة · ${esc(practical.completed||0)} تطبيق عملي مكتمل</p><small>فتح المحاضرة وحده لا يعني إكمالها؛ الاعتماد على التقدم المثبت فقط.</small></section>
      </div>
      <section class="parent-report-facts-v70 parent-report-facts-v71"><div><small>ترتيب المسار</small><b dir="ltr">${esc(parentReportRankText(motivation))}</b></div><div><small>ترتيب المجموعة</small><b dir="ltr">${esc(parentReportRankText(motivation,'group'))}</b></div><div><small>الدفع</small><b>${esc(parentReportPaymentLabel(pay))}</b></div><div><small>التحفيز</small><b>${esc(motivation.totalPoints??0)} نقطة · ${esc(motivation.transactionCount??0)} حركة</b><span>${esc(motivation.lastReason||'لا توجد حركة مسجلة')}</span></div><div><small>الحالة الأكاديمية</small><b>${esc(report.academicLevel||'غير محسوبة')}</b><span>${score(report.academicScore)}</span></div></section>
      <section class="parent-report-section-v70 parent-report-followup-v70 parent-report-followup-v71"><h3>خطة متابعة ولي الأمر</h3><div><p class="strength"><b>نقطة قوة:</b> ${esc(report.strengths?.[0]||report.summaryNote||'الأداء مستقر هذا الشهر.')}</p><p class="concern"><b>يحتاج متابعة:</b> ${esc(report.concerns?.[0]||stableNote)}</p><p class="action"><b>الخطوة المقترحة:</b> ${esc(recommendation)}</p><p class="teacher"><b>ملاحظة المدرس:</b> ${esc(report.teacherNotes||'لا توجد ملاحظة إضافية.')}</p></div></section>
      ${(report.warnings||[]).length?`<details class="parent-report-data-note-v71"><summary>ملاحظات اكتمال البيانات (${esc(report.warnings.length)})</summary><ul>${report.warnings.slice(0,4).map(item=>`<li>${esc(item)}</li>`).join('')}</ul></details>`:''}
      <footer>آخر تحديث: ${esc(reportMonthLabel(report.monthKey))}<span>Techno Minds</span></footer>
    </article>
  </div>`;
}

function parentReportGradeDisplay(row,homework=false,activity={}){
  const pending=row?.needsManualReview||['pending_review','started','available','upcoming','absent'].includes(row?.status);
  if(!pending&&row?.score!==null&&row?.score!==undefined&&Number.isFinite(Number(row.score))&&Number(row.maxScore)>0)return `${row.score} من ${row.maxScore}`;
  return homework?parentHomeworkStatus(activity):monthlyResultStatus(row||{});
}
function parentMonthlyReportHTML(report){
  const st=report?.student||{},attendance=report?.attendance||{},results=report?.results||{},homework=report?.homework||{},study=report?.study||{},practical=report?.practical||{},pay=report?.payment,motivation=report?.motivation||{};
  const score=value=>value===null||value===undefined?'—':`${esc(value)}%`,monthOptions=(report.availableMonths||[report.monthKey]).map(key=>`<option value="${esc(key)}" ${key===report.monthKey?'selected':''}>${esc(reportMonthLabel(key))}</option>`).join('');
  const title=monthlyReportTitle(report,true),examRows=results.rows||[],homeworkRows=homework.rows||[],attendanceRows=attendance.rows||[],trend=parentReportTrend(report);
  const feedback=parentReportFeedback(report),stableNote='البيانات المتاحة لا تسجل ملاحظة إضافية.',recommendation=feedback.plan||'لا توجد توصية محددة مدعومة ببيانات هذا الشهر.';
  return `<div class="parent-monthly-report-v70" id="parentMonthlyReport">
    <div class="parent-report-toolbar-v70 no-print"><label><span>شهر التقرير</span><select onchange="renderParentMonth(this.value)">${monthOptions}</select></label><div><button class="btn primary report-action report-action-primary" type="button" onclick="printParentReport()"><span class="report-action-icon" aria-hidden="true">${icons.printer}</span><span>طباعة / PDF</span></button><button class="btn ghost report-action" type="button" ${renderActionAttrs("downloadParentSummary",[],true)}><span class="report-action-icon" aria-hidden="true">${icons.download}</span><span>تنزيل ملخص الصورة</span></button><button class="btn ghost report-action" type="button" ${renderActionAttrs("copyParentReport",[String((st.studentCode||'')??'')])}><span class="report-action-icon" aria-hidden="true">${icons.copy}</span><span>نسخ</span></button>${st.parentPhone?`<button class="btn whatsapp-report-btn report-action report-action-share" type="button" ${renderActionAttrs("openParentWhatsApp",[String((st.studentCode||'')??'')],true)}><span class="report-action-icon" aria-hidden="true">${icons.send}</span><span>إرسال الصورة على واتساب</span></button>`:''}</div></div>
    <article class="parent-report-sheet-v70 parent-report-sheet-v71 parent-report-sheet-v72 phase53-parent-sheet parent-report-refined">
      <header class="parent-report-header-v70 parent-report-header-v72"><img src="${versionAssetUrl('assets/technominds-logo.webp').href}" width="64" height="64" alt="Techno Minds"><div><span>TECHNO MINDS · تقرير ولي الأمر</span><h2>${esc(st.name||'-')}</h2><p>${esc(reportMonthLabel(report.monthKey))} · ${esc(st.grade||'-')} · ${esc(st.group||'-')}</p></div><div class="parent-report-title-v72"><small>اللقب الشهري</small><strong class="monthly-title-${esc(report.monthlyTitleTone||'neutral')}"><span class="report-title-icon" aria-hidden="true">${icons.star}</span> ${esc(title)}</strong><code>${esc(st.studentCode||'-')}</code></div></header>
      <section class="parent-report-overview-v72" aria-label="حالة الطالب"><div class="parent-report-score-v72"><small>المستوى العام</small><b>${score(report.overallScore)}</b><span>${esc(report.level||'بيانات غير كافية')}</span></div><div class="parent-report-overview-copy-v72"><b>ملخص الشهر</b><p>${esc(feedback.summary)}</p><small class="parent-report-trend ${esc(trend.status||'insufficient')}">${esc(trend.status==='insufficient'?trend.detail:trend.short+' · '+trend.detail)}</small><div><span>أكاديميًا <strong>${esc(report.academicLevel||'غير محسوب')} · ${score(report.academicScore)}</strong></span></div></div></section>
      <section class="parent-report-kpis-v70 parent-report-kpis-v71" aria-label="ملخص مؤشرات الشهر">
        <div class="primary"><i class="parent-report-metric-icon" aria-hidden="true">${icons.calendar}</i><b>${score(attendance.percentage)}</b><small>الحضور والانضباط</small><span>${esc(parentReportCount(attendance.present,attendance.required??attendance.total))} حصة</span></div><div><i class="parent-report-metric-icon" aria-hidden="true">${icons.barChart}</i><b>${score(results.average)}</b><small>متوسط الامتحانات</small><span>${esc(results.gradedCount??results.gradedExams??0)} مصحح</span></div><div><i class="parent-report-metric-icon" aria-hidden="true">${icons.clipboard}</i><b>${score(homework.averageGrade)}</b><small>درجات الواجب</small><span>تسليم الواجبات: ${esc(parentReportCount(homework.submitted,homework.required))}</span></div><div><i class="parent-report-metric-icon" aria-hidden="true">${icons.userCheck}</i><b>${score(report.commitmentScore)}</b><small>الالتزام</small><span>${esc(report.commitmentLevel||'غير محسوب')}</span></div>
        <details class="parent-secondary-metrics"><summary>باقي مؤشرات التقدّم الشهري</summary><div><div><b>${esc(parentReportCount(study.lecturesCompleted,study.lecturesAvailable))}</b><small>المحاضرات المكتملة</small></div><div><b>${esc(practical.completed||0)}</b><small>تطبيق عملي مكتمل</small></div><div><b>${motivation.groupRank?`${esc(motivation.groupRank)} من ${esc(motivation.groupTotalStudents||'-')}`:'غير متاح'}</b><small>ترتيب المجموعة</small></div><div><b>${Number(motivation.totalPoints||0)>0?'+':''}${esc(motivation.totalPoints??0)}</b><small>نقاط التحفيز</small></div></div></details>
      </section>
      <section class="parent-report-section-v70 parent-report-attendance-v72"><div class="parent-report-section-head-v70"><h3>سجل الحضور خلال الشهر</h3><b class="parent-attendance-count">حضر ${esc(parentReportCount(attendance.present,attendance.required??attendance.total))} حصة</b><progress class="parent-attendance-progress" max="100" ${Number.isFinite(Number(attendance.percentage))&&attendance.percentage!==null&&attendance.percentage!==undefined?`value="${Math.max(0,Math.min(100,Number(attendance.percentage)))}"`:""} aria-label="نسبة الحضور"></progress><p>${esc(attendance.present||0)} حاضر · ${esc(attendance.absent||0)} غائب · ${esc(attendance.late||0)} متأخر · ${esc(attendance.excused||0)} بعذر</p></div><div class="parent-report-attendance-list-v72">${attendanceRows.map(row=>`<span class="${esc(row.status||'unrecorded')}"><b>${esc(formatPortalDate(row.date))}</b><small>${esc(parentAttendanceStatus(row))}</small></span>`).join('')||'<p>لا توجد حصص مسجلة في هذا الشهر.</p>'}</div>${attendance.unrecorded?`<small>${esc(attendance.unrecorded)} حصة غير مسجلة لا تُحسب غيابًا حتى يسجل المدرس حالتها.</small>`:''}</section>
      <div class="parent-report-content-grid-v71 parent-report-activity-grid-v72">
        <section class="parent-report-section-v70 academic"><div class="parent-report-section-head-v70"><h3>الامتحانات والدرجات</h3><p>${esc(parentReportCount(results.submittedExams,results.requiredExams,'تم تسليمها'))} · متوسط ${score(results.average)}</p></div><div class="parent-report-list-v70">${examRows.map(row=>`<div><span><b>${esc(row.activityName||row.examTitle||'امتحان')}</b><small>${esc(formatPortalDate(row.date||row.submittedAt))} · ${esc(row.assessmentMode==='paper'?'ورقي':'إلكتروني')} · ${esc(row.status==='started'?'بدأ ولم يسلّم':row.status==='absent'?'غائب عن الامتحان':row.status==='pending_review'?'قيد التصحيح':'تم التصحيح')}</small></span><strong>${esc(parentReportGradeDisplay(row))}</strong></div>`).join('')||'<p>لا يوجد نشاط امتحانات مسجل في هذا الشهر.</p>'}</div></section>
        <section class="parent-report-section-v70 homework"><div class="parent-report-section-head-v70"><h3>الواجبات ودرجاتها</h3><p>${esc(parentReportCount(homework.submitted,homework.required,'تم تسليمها'))} · متوسط ${score(homework.averageGrade)}</p></div><div class="parent-report-list-v70">${homeworkRows.map(row=>`<div><span><b>${esc(row.assignment?.title||row.submission?.homeworkTitle||'واجب')}</b><small>${esc(formatPortalDate(row.submission?.submittedAt||row.assignment?.dueDate))} · ${row.status==='missing'?'لم يسلّم':row.status==='available'?'مطلوب ولم ينته موعده':row.submission?.needsManualReview?'قيد التصحيح':'تم التسليم والتصحيح'}</small></span><strong>${esc(parentReportGradeDisplay(row.submission,true,row))}</strong></div>`).join('')||'<p>لا توجد واجبات مطلوبة أو مسجلة في هذا الشهر.</p>'}</div></section>
      </div>
      <section class="parent-report-facts-v70 parent-report-facts-v71"><div><small>ترتيب المسار</small><b dir="ltr">${esc(parentReportRankText(motivation))}</b></div><div><small>ترتيب المجموعة</small><b dir="ltr">${esc(parentReportRankText(motivation,'group'))}</b></div><div><small>الدفع</small><b>${esc(parentReportPaymentLabel(pay))}</b></div><div><small>التحفيز</small><b>${esc(motivation.totalPoints??0)} نقطة · ${esc(motivation.transactionCount??0)} حركة</b><span>${esc(motivation.lastReason||'لا توجد حركة مسجلة')}</span></div><div><small>التعلّم والتطبيق</small><b>${score(study.lectureCompletionPercentage)}</b><span>${esc(study.lecturesCompleted||0)} محاضرة · ${esc(practical.completed||0)} تطبيق</span></div></section>
      <section class="parent-report-feedback-v7002 parent-report-section-v70 parent-report-followup-v70 parent-report-followup-v71" aria-label="تقييم حالة الطالب هذا الشهر"><h3>ملخص المتابعة وخطة ولي الأمر</h3><div class="parent-report-guidance"><div class="strength"><b>نقاط القوة</b><ul>${(feedback.strengths.length?feedback.strengths:['لا توجد نقطة قوة محددة في البيانات المتاحة.']).map(item=>`<li>${esc(item)}</li>`).join('')}</ul></div><div class="concern"><b>يحتاج متابعة</b><ul>${(feedback.focus.length?feedback.focus:[stableNote]).map(item=>`<li>${esc(item)}</li>`).join('')}</ul></div><div class="action"><b>خطة الشهر القادم</b><p>${esc(recommendation)}</p></div></div><div class="parent-report-teacher-note"><b>ملاحظة المدرس</b><p>${esc(report.teacherNotes||'لا توجد ملاحظة إضافية.')}</p><small>م. عمرو خالد · Techno Minds</small></div></section>
      ${(report.warnings||[]).length?`<details class="parent-report-data-note-v71"><summary>ملاحظات اكتمال البيانات (${esc(report.warnings.length)})</summary><ul>${report.warnings.map(item=>`<li>${esc(item)}</li>`).join('')}</ul></details>`:''}
      <footer><span>Techno Minds · Programming & AI</span><b>آخر تحديث: ${esc(reportMonthLabel(report.monthKey))}</b></footer>
    </article>
  </div>`;
}

let parentReportLoadGeneration=0;
async function loadParentMonthlyReport(monthKey){
  if(!lastParentStudent||!window.MFCloud?.getParentMonthlyReport)return null;
  const generation=++parentReportLoadGeneration;lastParentMonthlyReport=null;
  const existing=lastParentStudent.monthlyReport;
  const report=compatibleMonthlyReport(existing,lastParentStudent.studentCode)&&existing.monthKey===monthKey?existing:await window.MFCloud.getParentMonthlyReport(lastParentStudent.studentCode,monthKey);
  if(generation!==parentReportLoadGeneration)return null;
  if(report.monthKey!==monthKey)throw new Error('فترة التقرير غير مطابقة للطلب');
  if(!compatibleMonthlyReport(report,lastParentStudent.studentCode))throw new Error('نسخة التقرير غير متوافقة أو لا تخص الطالب المحدد. يرجى تحديث الخدمة.');
  lastParentMonthlyReport=report;lastParentReportMonth=report.monthKey;
  const box=document.getElementById('parentResult');if(box)box.innerHTML=parentMonthlyReportHTML(report);window.TMAccount?.mountParent(report);document.querySelector('.phase53-parent .portal-access-switch')?.removeAttribute('open');hydrateIcons();return report;
}

async function showParentReportByCode(code){
  const box=document.getElementById('parentResult');
  if(!code){toast('اكتب كود الحساب الموحد'); return;}
  if(box) box.innerHTML='<div class="skeleton" style="height:160px"></div>';
  let st=null,lookupError=null;
  if(window.MFCloud?.ready && window.MFCloud.getParentStudent){
    try{st=await window.MFCloud.getParentStudent(code);}catch(error){lookupError=error;}
  }
  if(!st && window.MF_FIREBASE_CONFIG?.useSecureFunctions===false) st=findStudentByCode(code);
  if(!st&&lookupError){
    const raw=String(lookupError?.code||'')+' '+String(lookupError?.message||'');
    const message=/not-found|invalid-argument/i.test(raw)?'كود الحساب غير صحيح أو غير موجود.':firebaseFriendlyError(lookupError,'تعذر تحميل تقرير ولي الأمر. تحقق من الإنترنت وحاول مرة أخرى.');
    if(box)box.innerHTML=dataErrorHTML(message);
    hydrateIcons();
    return;
  }
  if(!st){
    if(box) box.innerHTML=`<div class="empty-state compact-empty-v29"><span class="iconbox" data-icon="search"></span><h3>كود الحساب غير صحيح.</h3><p>اكتب نفس الكود الموحّد الموجود مع الطالب أو امسح الباركود.</p></div>`;
    hydrateIcons();
    return;
  }
  await window.TMPortalEntry?.loadAccount?.();
  lastParentStudent = normalizedStudent(st);
  portalSessionSet(LAST_STUDENT_CODE_KEY,lastParentStudent.studentCode);
  clearLegacyPortalCodeFromUrl();
  const input=document.querySelector('#parentSearchForm [name="parentCode"]'); if(input) input.value=lastParentStudent.studentCode;
  if(window.MFCloud?.getParentMonthlyReport){
    const cairoDay=Number(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',day:'2-digit'}).format(new Date())),current=cairoMonthKey(),initial=lastParentReportMonth||(cairoDay<=7?previousMonthKey(current):current);
    try{await loadParentMonthlyReport(initial);}catch(error){await window.TMPortalEntry?.loadLegacyResults?.();if(box)box.innerHTML=parentReportHTML(lastParentStudent);hydrateIcons();console.warn('parent-monthly-report-load',error?.code||error?.message||error);}
  }else{await window.TMPortalEntry?.loadLegacyResults?.();if(box)box.innerHTML=parentReportHTML(lastParentStudent);hydrateIcons();}
}

async function setupParent(){
  const form=document.getElementById('parentSearchForm'); if(!form) return;
  const input=form.querySelector('[name="parentCode"],[name="code"],[name="query"]');
  const quickCode=toEnglishDigits(new URLSearchParams(location.search).get('code')||'').trim().toUpperCase();
  if(input&&quickCode)input.value=quickCode;
  form.addEventListener('submit', async e=>{
    e.preventDefault();
    const code=toEnglishDigits(form.querySelector('[name="parentCode"],[name="code"],[name="query"]')?.value).trim().toUpperCase();
    const button=form.querySelector('[type="submit"]');if(button?.disabled)return;
    button?.classList.add('is-loading');if(button)button.disabled=true;form.setAttribute('aria-busy','true');
    try{await showParentReportByCode(code);}
    finally{button?.classList.remove('is-loading');if(button)button.disabled=false;form.removeAttribute('aria-busy');}
  });
  if(quickCode&&!form.dataset.autoLoaded){form.dataset.autoLoaded='true';setTimeout(()=>form.requestSubmit(),120);}
  if(!window.__parentPortalAutoRefreshBound){let lastRefresh=0;const refresh=async()=>{if(document.hidden||!lastParentStudent||Date.now()-lastRefresh<15000)return;lastRefresh=Date.now();try{await showParentReportByCode(lastParentStudent.studentCode);}catch(error){console.warn('parent-portal-background-refresh',error?.code||error?.message||error);}};document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});window.addEventListener('focus',refresh);window.__parentPortalAutoRefreshBound=true;}
}

window.renderParentMonth=async function(month){lastParentReportMonth=month;const box=document.getElementById('parentResult');if(!box||!lastParentStudent)return;box.innerHTML='<div class="skeleton" style="height:220px"></div>';try{if(await loadParentMonthlyReport(month))return;}catch(error){toast(firebaseFriendlyError(error,'تعذر تحميل تقرير الشهر.'));}lastParentMonthlyReport=null;box.innerHTML='<p role="alert">تعذر تحميل تقرير الشهر. أعد المحاولة؛ لم يتم عرض بيانات شهر آخر.</p>';hydrateIcons();};

window.copyParentReport = async function(code){
  const st = (lastParentStudent && lastParentStudent.studentCode===code) ? lastParentStudent : (window.MF_FIREBASE_CONFIG?.useSecureFunctions===false ? findStudentByCode(code) : null);
  if(!st) return toast('لم يتم العثور على الطالب');
  try{await navigator.clipboard.writeText(lastParentMonthlyReport?.student?.studentCode===code?parentMonthlyReportText(lastParentMonthlyReport):parentReportText(st,lastParentReportMonth)); toast('تم نسخ التقرير');}
  catch(e){toast('تعذر النسخ، جرّب من متصفح أحدث');}
};

function parentReportFeedback(report){
  const attendance=report?.attendance||{},results=report?.results||{},homework=report?.homework||{},practical=report?.practical||{},study=report?.study||{};
  const pct=value=>value===null||value===undefined||!Number.isFinite(Number(value))?null:Number(value);
  const overall=pct(report?.overallScore),att=pct(attendance.percentage),exam=pct(results.average),hwGrade=pct(homework.averageGrade);
  const hasEvidence=[overall,att,exam,hwGrade].some(value=>value!==null)||Number(homework.required||0)>0||Number(practical.count||0)>0||Number(study.lecturesAvailable||0)>0;
  if(!hasEvidence)return {summary:'البيانات المتاحة هذا الشهر غير كافية لتقييم كامل.',strengths:[],focus:[],plan:'',teacherNote:String(report?.teacherNotes||''),insufficient:true};
  const strengths=[...(report.strengths||[])],focus=[...(report.concerns||[])],recommendations=[...(report.recommendations||[])];
  const add=(array,value)=>{if(value&&!array.includes(value))array.push(value);};
  if(att!==null){if(att>=95)add(strengths,'ملتزم جدًا بالحضور.');else if(att<85){add(focus,'الحضور يحتاج متابعة.');add(recommendations,'راجع مواعيد الحصص القادمة وخطة تعويض الغياب مع المعلم.');}}
  if(attendance.consecutiveAbsenceWarning?.active)add(focus,'الغياب المتكرر يحتاج متابعة.');
  if(exam!==null){if(exam>=85)add(strengths,'نتائج الامتحانات قوية.');else if(exam>=60)add(focus,'المستوى جيد ويحتاج تثبيت بالمراجعة.');else{add(focus,'يحتاج مراجعة المفاهيم الأساسية والتدريب قبل الامتحان.');add(recommendations,'راجع الأسئلة الصعبة وتدرّب على نموذج قصير قبل الامتحان التالي.');}}
  if(Number(homework.missing||0)>0){add(focus,`يوجد ${homework.missing} واجب مستحق لم يتم تسليمه.`);add(recommendations,'استكمل الواجبات الناقصة قبل موعد الحصة القادمة.');}
  if(hwGrade!==null&&hwGrade>=85)add(strengths,'حل الواجبات بمستوى جيد.');
  if(Number(practical.count||0)>0&&Number(practical.completed||0)<Number(practical.count)/2){add(focus,'يحتاج زيادة التطبيق العملي.');add(recommendations,'خصص تدريبًا عمليًا قصيرًا على المهارات التي لم تكتمل.');}
  if(Number(study.lecturesAvailable||0)>0&&Number(study.lecturesCompleted||0)<Number(study.lecturesAvailable)/2){add(focus,'المحاضرات المتاحة تحتاج متابعة.');add(recommendations,'حدد موعدًا لمتابعة المحاضرات غير المكتملة.');}
  const rows=(results.rows||[]).filter(row=>row.status==='graded'&&pct(row.percentage)!==null),paper=rows.filter(row=>row.assessmentMode==='paper'),online=rows.filter(row=>row.assessmentMode!=='paper');
  if(paper.length&&online.length){const avg=items=>items.reduce((sum,row)=>sum+Number(row.percentage),0)/items.length;if(avg(online)-avg(paper)>=15)add(focus,'نتائج الامتحان الورقي أقل من الإلكتروني؛ يحتاج تدريبًا على الحل المستقل.');}
  const trend=parentReportTrend(report);if(trend.status==='improved')add(strengths,trend.detail);if(trend.status==='declined')add(focus,trend.detail);
  const summary=overall===null?`${report?.student?.name||'الطالب'} لديه مؤشرات هذا الشهر تحتاج استكمال البيانات قبل تقييم المستوى العام.`:`${report?.student?.name||'الطالب'} حقق مستوى ${report.level||'قابل للمتابعة'} هذا الشهر بنسبة ${overall}%${att>=95?'، مع التزام قوي بالحضور':exam>=85?'، ونتائج قوية في الامتحانات':''}.`;
  return {summary,strengths:strengths.slice(0,2),focus:focus.slice(0,2),plan:recommendations[0]||'',teacherNote:String(report.teacherNotes||''),insufficient:false};
}
window.parentReportFeedback=parentReportFeedback;
function parentReportWhatsAppIntro(report,firstDelivery=false){
  const st=report?.student||{},portal='https://eng-amr-khaled-academy.vercel.app/parent.html',feedback=parentReportFeedback(report);
  const score=report?.overallScore===null||report?.overallScore===undefined?'غير محسوب':`${report.overallScore}%`;
  const details=[`${firstDelivery?'حالة الطالب':'المستوى العام'}: ${report?.level||'بيانات غير كافية'} — ${score}`,
    feedback.strengths[0]?`نقطة القوة: ${feedback.strengths[0]}`:'',feedback.focus[0]?`يحتاج متابعة: ${feedback.focus[0]}`:'',feedback.plan?`التركيز الفترة القادمة: ${feedback.plan}`:'',feedback.teacherNote?`ملاحظة المعلم: ${feedback.teacherNote}`:''].filter(Boolean).join('\n');
  if(!firstDelivery)return `السلام عليكم،
مرفق تقرير ${st.name||'-'} عن شهر ${reportMonthLabel(report.monthKey)}، وصورة التقرير كاملة.

${feedback.summary}
${details}

بوابة ولي الأمر:
${portal}
كود الطالب: ${st.studentCode||'-'}

م. عمرو خالد — Techno Minds`;
  return `السلام عليكم ورحمة الله وبركاته،
مع حضرتك م. عمرو خالد، مدرس البرمجة والذكاء الاصطناعي ومؤسس Techno Minds.

ده التقرير الشهري الخاص بالطالب/ة ${st.name||'-'} عن شهر ${reportMonthLabel(report.monthKey)}، ومرفق لحضرتك صورة التقرير كاملة.

${feedback.summary}
${details}

تقدر تتابع مستوى ابنك في أي وقت من بوابة ولي الأمر:
${portal}
كود الطالب الموحد: ${st.studentCode||'-'}
الكود ده تستخدمه لعرض الحضور والواجبات والامتحانات والتقدم.

مع تحياتي،
م. عمرو خالد
Techno Minds`;
}
window.parentReportWhatsAppIntro=parentReportWhatsAppIntro;

let parentReportLogoPromise=null;
function loadParentReportLogo(){
  if(parentReportLogoPromise)return parentReportLogoPromise;
  parentReportLogoPromise=new Promise(resolve=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>resolve(null);image.src=versionAssetUrl('assets/technominds-logo.png').href;});
  return parentReportLogoPromise;
}

async function parentReportImageBlobLegacy(report){
  const [,logo]=await Promise.all([document.fonts?.ready,loadParentReportLogo()]);
  const canvas=document.createElement('canvas'),width=1080,height=1600,margin=48,ctx=canvas.getContext('2d'),student=report?.student||{},attendance=report?.attendance||{},results=report?.results||{},homework=report?.homework||{},study=report?.study||{},practical=report?.practical||{},motivation=report?.motivation||{};
  if(!ctx)throw new Error('المتصفح لا يدعم إنشاء صورة التقرير');
  canvas.width=width;canvas.height=height;ctx.direction='rtl';ctx.textAlign='right';ctx.textBaseline='middle';
  const font=(size,weight=700)=>`${weight} ${size}px Cairo, Arial, sans-serif`,score=value=>value===null||value===undefined?'—':`${Math.round(Number(value)*10)/10}%`;
  const rounded=(x,y,w,h,r=20)=>{const radius=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x+radius,y);ctx.arcTo(x+w,y,x+w,y+h,radius);ctx.arcTo(x+w,y+h,x,y+h,radius);ctx.arcTo(x,y+h,x,y,radius);ctx.arcTo(x,y,x+w,y,radius);ctx.closePath();};
  const card=(x,y,w,h,fill='#fff',stroke='#dce7f2')=>{rounded(x,y,w,h);ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=stroke;ctx.lineWidth=2;ctx.stroke();};
  const fit=(value,maxWidth,size=24,weight=700)=>{ctx.font=font(size,weight);let out=String(value||'-');while(out.length>4&&ctx.measureText(out).width>maxWidth)out=out.slice(0,-2);return out===String(value||'-')?out:`${out.trim()}…`;};
  const write=(value,x,y,size=24,color='#18324d',weight=700,maxWidth=Infinity)=>{ctx.font=font(size,weight);ctx.fillStyle=color;ctx.fillText(fit(value,maxWidth,size,weight),x,y);};
  const wrap=(value,x,y,maxWidth,lineHeight=28,maxLines=2,size=20,color='#18324d',weight=700)=>{ctx.font=font(size,weight);ctx.fillStyle=color;const words=String(value||'-').split(/\s+/),lines=[];let line='';for(const word of words){const next=line?`${line} ${word}`:word;if(ctx.measureText(next).width<=maxWidth)line=next;else{if(line)lines.push(line);line=word;if(lines.length===maxLines-1)break;}}if(line&&lines.length<maxLines)lines.push(line);if(words.length&&lines.join(' ').length<String(value||'').length&&lines.length)lines[lines.length-1]=fit(`${lines.at(-1)}…`,maxWidth,size,weight);lines.forEach((text,index)=>ctx.fillText(text,x,y+index*lineHeight));return lines.length;};
  const title=monthlyReportTitle(report,true),trend=parentReportTrend(report),examRows=(results.rows||[]).slice(0,3),homeworkRows=(homework.rows||[]).slice(0,3);
  ctx.fillStyle='#f2f6fb';ctx.fillRect(0,0,width,height);
  const header=ctx.createLinearGradient(0,0,width,250);header.addColorStop(0,'#0d527f');header.addColorStop(1,'#071827');ctx.fillStyle=header;ctx.fillRect(0,0,width,250);ctx.fillStyle='#3ed3f3';ctx.fillRect(0,242,width,8);
  if(logo){const max=146,ratio=(logo.naturalWidth||logo.width)/(logo.naturalHeight||logo.height),w=ratio>=1?max:max*ratio,h=ratio>=1?max/ratio:max;ctx.drawImage(logo,margin,48+(max-h)/2,w,h);}
  write('TECHNO MINDS · تقرير ولي الأمر الشهري',width-margin,38,24,'#55daf5',900,760);write(student.name||'-',width-margin,84,41,'#fff',900,760);write(`${parentReportTitleIcon(title)} ${title}`,width-margin,132,27,report.monthlyTitleTone==='negative'?'#ffb7ae':'#f4d17c',900,760);write(`${reportMonthLabel(report.monthKey)} · ${student.grade||'-'} · ${student.group||'-'}`,width-margin,177,22,'#d8e6f4',700,760);write(`كود الطالب: ${student.studentCode||'-'}`,width-margin,216,19,'#aeeeff',800,500);

  const gap=12;card(margin,270,width-2*margin,90,'#fff','#dce7f2');write(`حالة الطالب: ${report.level||'بيانات غير كافية'} · ${score(report.overallScore)}`,width-margin-18,296,24,'#12314f',900,460);write(`الأكاديمي: ${report.academicLevel||'غير محسوب'} · ${score(report.academicScore)}`,width-margin-18,333,18,'#5d7288',800,430);ctx.textAlign='left';write(trend.detail,margin+18,314,18,trend.status==='declined'?'#b84336':trend.status==='improved'?'#16845b':'#657a90',800,470);ctx.textAlign='right';

  const metrics=[['المستوى العام',score(report.overallScore)],['متوسط الامتحانات',score(results.average)],['درجات الواجب',score(homework.averageGrade)],['الحضور',score(attendance.percentage)],['تسليم الواجبات',`${homework.submitted||0} / ${homework.required||0}`],['المحاضرات المكتملة',`${study.lecturesCompleted||0} / ${study.lecturesAvailable||0}`],['ترتيب المجموعة',motivation.groupRank?`${motivation.groupRank} من ${motivation.groupTotalStudents||'-'}`:'غير متاح'],['التحفيز',`${Number(motivation.totalPoints||0)>0?'+':''}${motivation.totalPoints??0}`]],tileW=(width-2*margin-gap*3)/4,tileH=94;
  metrics.forEach(([label,value],index)=>{const col=index%4,row=Math.floor(index/4),x=width-margin-tileW-col*(tileW+gap),y=378+row*(tileH+12);card(x,y,tileW,tileH,index===0?'#e8f7fb':'#fff',index===0?'#8cd8e8':'#dce7f2');write(label,x+tileW-14,y+25,16,'#6b7f93',800,tileW-28);write(value,x+tileW-14,y+63,27,index===0?'#08739a':'#12314f',900,tileW-28);});

  const duoW=(width-2*margin-gap)/2;let y=584;card(width-margin-duoW,y,duoW,302);card(margin,y,duoW,302);write('الامتحانات والدرجات',width-margin-18,y+29,24,'#0c3151',900,duoW-36);write(`متوسط المصحح ${score(results.average)} · ${results.submittedExams||0} من ${results.requiredExams||0}`,width-margin-18,y+63,17,'#657a90',700,duoW-36);
  if(examRows.length)examRows.forEach((row,index)=>{const lineY=y+111+index*57;write(row.activityName||row.examTitle||'امتحان',width-margin-18,lineY,18,'#18324d',800,duoW-36);write(monthlyResultStatus(row),width-margin-18,lineY+27,16,row.status==='absent'?'#b84336':row.status==='pending_review'||row.status==='started'?'#a56700':'#16845b',800,duoW-36);});else write('لا توجد امتحانات مسجلة في هذا الشهر.',width-margin-18,y+122,18,'#657a90',700,duoW-36);
  write('الواجبات ودرجاتها',margin+duoW-18,y+29,24,'#0c3151',900,duoW-36);write(`متوسط المصحح ${score(homework.averageGrade)} · ${homework.submitted||0} تسليم`,margin+duoW-18,y+63,17,'#657a90',700,duoW-36);
  if(homeworkRows.length)homeworkRows.forEach((row,index)=>{const lineY=y+111+index*57;write(row.assignment?.title||row.submission?.homeworkTitle||'واجب',margin+duoW-18,lineY,18,'#18324d',800,duoW-36);write(parentHomeworkStatus(row),margin+duoW-18,lineY+27,16,row.status==='missing'?'#b84336':row.submission?.needsManualReview?'#a56700':'#16845b',800,duoW-36);});else write('لا توجد واجبات مسجلة في هذا الشهر.',margin+duoW-18,y+122,18,'#657a90',700,duoW-36);

  y=902;card(width-margin-duoW,y,duoW,176);card(margin,y,duoW,176);write('الحضور والانضباط',width-margin-18,y+29,23,'#0c3151',900);write(score(attendance.percentage),width-margin-18,y+68,29,'#08739a',900);write(`${attendance.present||0} حاضر · ${attendance.absent||0} غائب · ${attendance.late||0} متأخر`,width-margin-18,y+111,18,'#445e77',700,duoW-36);write(`${attendance.unrecorded||0} حصة غير مسجلة لا تُحسب غيابًا`,width-margin-18,y+143,16,'#718399',700,duoW-36);
  write('التعلّم والتطبيق',margin+duoW-18,y+29,23,'#0c3151',900);write(score(study.lectureCompletionPercentage),margin+duoW-18,y+68,29,'#6d4bc1',900);write(`${study.lecturesCompleted||0} من ${study.lecturesAvailable||0} محاضرة مكتملة`,margin+duoW-18,y+111,18,'#445e77',700,duoW-36);write(`${practical.completed||0} تطبيق عملي مكتمل`,margin+duoW-18,y+143,16,'#718399',700,duoW-36);

  y=1094;const facts=[['ترتيب المسار',motivation.rank?`${motivation.rank} من ${motivation.totalStudents||'-'}`:'غير متاح'],['ترتيب المجموعة',motivation.groupRank?`${motivation.groupRank} من ${motivation.groupTotalStudents||'-'}`:'غير متاح'],['التحفيز',`${motivation.totalPoints??0} نقطة · ${motivation.transactionCount??0} حركة`],['الدفع',parentReportPaymentLabel(report.payment)]],factW=(width-2*margin-gap*3)/4;facts.forEach(([label,value],index)=>{const x=width-margin-factW-index*(factW+gap);card(x,y,factW,116,'#f9fbfd');write(label,x+factW-13,y+27,16,'#73869a',800,factW-26);write(value,x+factW-13,y+71,17,'#18324d',900,factW-26);});

  y=1226;card(margin,y,width-2*margin,304,'#fffdf8','#eadfbe');write('خطة متابعة ولي الأمر',width-margin-20,y+31,25,'#473a20',900);wrap(`نقطة القوة: ${report.strengths?.[0]||report.summaryNote||'الأداء مستقر هذا الشهر.'}`,width-margin-20,y+70,width-2*margin-40,26,2,18,'#237351',700);wrap(`يحتاج متابعة: ${report.concerns?.[0]||'لا توجد ملاحظات سلبية مسجلة هذا الشهر.'}`,width-margin-20,y+130,width-2*margin-40,26,2,18,'#9a6020',700);wrap(`الخطوة المقترحة: ${report.recommendations?.[0]||'الاستمرار على نفس مستوى المتابعة والتواصل مع المدرس عند ظهور أي ملاحظة.'}`,width-margin-20,y+190,width-2*margin-40,26,2,18,'#245b86',700);wrap(`ملاحظة المدرس: ${report.teacherNotes||'لا توجد ملاحظة إضافية.'}`,width-margin-20,y+250,width-2*margin-40,26,2,18,'#435b72',700);

  ctx.fillStyle='#071827';ctx.fillRect(0,1550,width,50);write(`آخر تحديث: ${reportMonthLabel(report.monthKey)}`,width-margin,1575,18,'#dce8f4',700,420);ctx.textAlign='left';write('Techno Minds',margin,1575,18,'#f4d17c',900,260);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('تعذر إنشاء صورة التقرير')),'image/png'));
}

async function parentReportImageBlob(report,options={}){
  const summary=options.summary===true;
  const [,logo]=await Promise.all([document.fonts?.ready,loadParentReportLogo()]);
  const width=1080,margin=48,gap=12,student=report?.student||{},attendance=report?.attendance||{},results=report?.results||{},homework=report?.homework||{},study=report?.study||{},practical=report?.practical||{},motivation=report?.motivation||{};
  const examRows=results.rows||[],homeworkRows=homework.rows||[],attendanceRows=attendance.rows||[],activityRows=Math.max(1,examRows.length,homeworkRows.length),activityHeight=112+activityRows*54,attendanceHeight=attendanceRows.length?100+Math.ceil(attendanceRows.length/4)*66:132;
  const headerHeight=220,overviewHeight=122,feedbackHeight=204,metricsHeight=summary?94:202,factsHeight=122,footerHeight=54;
  const height=headerHeight+18+overviewHeight+18+feedbackHeight+18+metricsHeight+18+(summary?0:activityHeight+18+attendanceHeight+18+factsHeight+18)+footerHeight;
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw new Error('المتصفح لا يدعم إنشاء صورة التقرير');canvas.width=width;canvas.height=height;ctx.direction='rtl';ctx.textAlign='right';ctx.textBaseline='middle';
  const font=(size,weight=700)=>`${weight} ${size}px Cairo, Arial, sans-serif`,score=value=>value===null||value===undefined?'—':`${Math.round(Number(value)*10)/10}%`;
  const rounded=(x,y,w,h,r=20)=>{const radius=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x+radius,y);ctx.arcTo(x+w,y,x+w,y+h,radius);ctx.arcTo(x+w,y+h,x,y+h,radius);ctx.arcTo(x,y+h,x,y,radius);ctx.arcTo(x,y,x+w,y,radius);ctx.closePath();};
  const card=(x,y,w,h,fill='#fff',stroke='#dce7f2')=>{rounded(x,y,w,h);ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=stroke;ctx.lineWidth=2;ctx.stroke();};
  const fit=(value,maxWidth,size=24,weight=700)=>{ctx.font=font(size,weight);let out=String(value??'-');while(out.length>4&&ctx.measureText(out).width>maxWidth)out=out.slice(0,-2);return out===String(value??'-')?out:`${out.trim()}…`;};
  const write=(value,x,y,size=24,color='#18324d',weight=700,maxWidth=Infinity)=>{ctx.font=font(size,weight);ctx.fillStyle=color;ctx.fillText(fit(value,maxWidth,size,weight),x,y);};
  const wrap=(value,x,y,maxWidth,lineHeight=28,maxLines=2,size=19,color='#18324d',weight=700)=>{ctx.font=font(size,weight);ctx.fillStyle=color;const words=String(value||'-').split(/\s+/),lines=[];let line='';for(const word of words){const next=line?`${line} ${word}`:word;if(ctx.measureText(next).width<=maxWidth)line=next;else{if(line)lines.push(line);line=word;if(lines.length===maxLines-1)break;}}if(line&&lines.length<maxLines)lines.push(line);if(lines.join(' ').length<String(value||'').length&&lines.length)lines[lines.length-1]=fit(`${lines.at(-1)}…`,maxWidth,size,weight);lines.forEach((text,index)=>ctx.fillText(text,x,y+index*lineHeight));};
  const title=monthlyReportTitle(report,true),trend=parentReportTrend(report),feedback=parentReportFeedback(report);
  ctx.fillStyle='#f3f7fb';ctx.fillRect(0,0,width,height);
  const header=ctx.createLinearGradient(0,0,width,headerHeight);header.addColorStop(0,'#0d527f');header.addColorStop(1,'#071827');ctx.fillStyle=header;ctx.fillRect(0,0,width,headerHeight);ctx.fillStyle='#3ed3f3';ctx.fillRect(0,headerHeight-7,width,7);
  if(logo){const max=132,ratio=(logo.naturalWidth||logo.width)/(logo.naturalHeight||logo.height),w=ratio>=1?max:max*ratio,h=ratio>=1?max/ratio:max;ctx.drawImage(logo,margin,42+(max-h)/2,w,h);}
  write(summary?'TECHNO MINDS · ملخص تقرير ولي الأمر':'TECHNO MINDS · تقرير ولي الأمر',width-margin,32,23,'#55daf5',900,720);write(student.name||'-',width-margin,76,40,'#fff',900,720);write(`${reportMonthLabel(report.monthKey)} · ${student.grade||'-'} · ${student.group||'-'}`,width-margin,122,20,'#d8e6f4',700,720);write(`${parentReportTitleIcon(title)} ${title}`,width-margin,164,26,report.monthlyTitleTone==='negative'?'#ffb7ae':'#f4d17c',900,650);write(`كود الطالب: ${student.studentCode||'-'}`,width-margin,198,17,'#aeeeff',800,500);
  let y=headerHeight+18;card(margin,y,width-2*margin,overviewHeight,'#fff','#cfe0ed');
  card(width-margin-170,y+14,150,overviewHeight-28,'#e8f7fb','#8cd8e8');write('المستوى العام',width-margin-38,y+35,16,'#61798e',800,116);write(score(report.overallScore),width-margin-38,y+69,34,'#08739a',900,116);write(report.level||'غير محسوب',width-margin-38,y+96,16,'#173750',800,116);
  write(trend.status==='insufficient'?'ملخص الشهر':'ملخص الشهر · '+trend.short,width-margin-196,y+30,21,trend.status==='declined'?'#b84336':trend.status==='improved'?'#16845b':'#405d78',900,700);wrap(feedback.summary,width-margin-196,y+60,700,22,2,17,'#405d78');write(`أكاديميًا: ${report.academicLevel||'غير محسوب'} · ${score(report.academicScore)}     الالتزام: ${report.commitmentLevel||'غير محسوب'} · ${score(report.commitmentScore)}`,width-margin-196,y+94,16,'#294963',800,700);
  y+=overviewHeight+18;card(margin,y,width-2*margin,feedbackHeight,'#eff8fb','#a9d5e4');write('ملخص المتابعة وخطة ولي الأمر',width-margin-20,y+30,23,'#0c3151',900);if(feedback.strengths.length)wrap(`نقاط القوة: ${feedback.strengths.join(' · ')}`,width-margin-20,y+72,width-2*margin-42,25,1,17,'#237351');if(feedback.focus.length)wrap(`يحتاج تركيز: ${feedback.focus.join(' · ')}`,width-margin-20,y+106,width-2*margin-42,25,1,17,'#9a6020');if(feedback.plan)wrap(`خطة الشهر القادم: ${feedback.plan}`,width-margin-20,y+140,width-2*margin-42,25,1,17,'#245b86');if(feedback.teacherNote)wrap(`ملاحظة المعلم: ${feedback.teacherNote}`,width-margin-20,y+174,width-2*margin-42,25,1,17,'#435b72');
  y+=feedbackHeight+18;const metrics=[['الحضور والانضباط',score(attendance.percentage)],['متوسط الامتحانات',score(results.average)],['درجات الواجب',score(homework.averageGrade)],['تسليم الواجبات',parentReportCount(homework.submitted,homework.required)],['المحاضرات المكتملة',parentReportCount(study.lecturesCompleted,study.lecturesAvailable)],['التطبيق العملي',`${practical.completed||0} مكتمل`],['ترتيب المجموعة',motivation.groupRank?`${motivation.groupRank} من ${motivation.groupTotalStudents||'-'}`:'غير متاح'],['نقاط التحفيز',`${Number(motivation.totalPoints||0)>0?'+':''}${motivation.totalPoints??0}`]],tileW=(width-2*margin-gap*3)/4,tileH=94;
  (summary?[metrics[0],metrics[1],metrics[2],["الالتزام",score(report.commitmentScore)]]:metrics).forEach(([label,value],index)=>{const col=index%4,row=Math.floor(index/4),x=width-margin-tileW-col*(tileW+gap),tileY=y+row*(tileH+12);card(x,tileY,tileW,tileH,index===0?'#e8f7fb':'#fff',index===0?'#8cd8e8':'#dce7f2');write(label,x+tileW-14,tileY+25,15,'#6b7f93',800,tileW-28);write(value,x+tileW-14,tileY+63,25,index===0?'#08739a':'#12314f',900,tileW-28);});
  y+=metricsHeight+18;if(!summary){const duoW=(width-2*margin-gap)/2;card(width-margin-duoW,y,duoW,activityHeight);card(margin,y,duoW,activityHeight);write('الامتحانات والدرجات',width-margin-18,y+28,23,'#0c3151',900,duoW-36);write(`${parentReportCount(results.submittedExams,results.requiredExams)} · متوسط ${score(results.average)}`,width-margin-18,y+60,16,'#657a90',700,duoW-36);write('الواجبات ودرجاتها',margin+duoW-18,y+28,23,'#0c3151',900,duoW-36);write(`${parentReportCount(homework.submitted,homework.required)} · متوسط ${score(homework.averageGrade)}`,margin+duoW-18,y+60,16,'#657a90',700,duoW-36);
  if(examRows.length)examRows.forEach((row,index)=>{const lineY=y+101+index*54;write(`${row.activityName||row.examTitle||'امتحان'} · ${row.assessmentMode==='paper'?'ورقي':'إلكتروني'}`,width-margin-18,lineY,17,'#18324d',800,duoW-150);ctx.textAlign='left';write(monthlyResultStatus(row),width-margin-duoW+18,lineY,15,row.status==='absent'?'#b84336':row.status==='pending_review'||row.status==='started'?'#9a6200':'#16845b',800,125);ctx.textAlign='right';});else write('لا توجد امتحانات مسجلة.',width-margin-18,y+106,18,'#657a90',700,duoW-36);
  if(homeworkRows.length)homeworkRows.forEach((row,index)=>{const lineY=y+101+index*54;write(row.assignment?.title||row.submission?.homeworkTitle||'واجب',margin+duoW-18,lineY,17,'#18324d',800,duoW-150);ctx.textAlign='left';write(parentHomeworkStatus(row),margin+18,lineY,15,row.status==='missing'?'#b84336':row.submission?.needsManualReview?'#9a6200':'#16845b',800,125);ctx.textAlign='right';});else write('لا توجد واجبات مسجلة.',margin+duoW-18,y+106,18,'#657a90',700,duoW-36);
  y+=activityHeight+18;card(margin,y,width-2*margin,attendanceHeight,'#fff','#dce7f2');write('سجل الحضور خلال الشهر',width-margin-18,y+29,23,'#0c3151',900,450);write(`${attendance.present||0} حاضر · ${attendance.absent||0} غائب · ${attendance.late||0} متأخر · ${attendance.excused||0} بعذر`,width-margin-18,y+62,16,'#657a90',700,540);
  if(attendanceRows.length){const chipGap=10,chipW=(width-2*margin-chipGap*3)/4;attendanceRows.forEach((row,index)=>{const col=index%4,line=Math.floor(index/4),x=width-margin-chipW-col*(chipW+chipGap),chipY=y+88+line*66,status=parentAttendanceStatus(row),tone=row.status==='absent'?'#fff0ed':row.status==='late'?'#fff7e8':row.status==='present'?'#edf9f4':'#f5f7fa',stroke=row.status==='absent'?'#efb5ad':row.status==='late'?'#ead09b':row.status==='present'?'#b8e1d0':'#dce3ea';card(x,chipY,chipW,52,tone,stroke);write(formatPortalDate(row.date),x+chipW-12,chipY+18,14,'#536b82',800,chipW-24);write(status,x+chipW-12,chipY+37,15,row.status==='absent'?'#b84336':row.status==='present'?'#16845b':'#8b631d',900,chipW-24);});}else write('لا توجد حصص مسجلة في هذا الشهر.',width-margin-18,y+102,18,'#657a90',700,600);
  y+=attendanceHeight+18;const facts=[['ترتيب المسار',motivation.rank?`${motivation.rank} من ${motivation.totalStudents||'-'}`:'غير متاح'],['ترتيب المجموعة',motivation.groupRank?`${motivation.groupRank} من ${motivation.groupTotalStudents||'-'}`:'غير متاح'],['التحفيز',`${motivation.totalPoints??0} نقطة · ${motivation.transactionCount??0} حركة`],['الدفع',parentReportPaymentLabel(report.payment)]],factW=(width-2*margin-gap*3)/4;facts.forEach(([label,value],index)=>{const x=width-margin-factW-index*(factW+gap);card(x,y,factW,factsHeight,'#fff');write(label,x+factW-13,y+30,15,'#73869a',800,factW-26);write(value,x+factW-13,y+70,18,'#18324d',900,factW-26);if(index===2&&motivation.lastReason)write(motivation.lastReason,x+factW-13,y+99,13,'#718399',700,factW-26);});
  y+=factsHeight+18;}ctx.fillStyle='#071827';ctx.fillRect(0,y,width,footerHeight);write(`آخر تحديث: ${reportMonthLabel(report.monthKey)}`,width-margin,y+footerHeight/2,17,'#dce8f4',700,420);ctx.textAlign='left';write('Techno Minds · Programming & AI',margin,y+footerHeight/2,17,'#f4d17c',900,380);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('تعذر إنشاء صورة التقرير')),'image/png'));
}
window.parentReportImageBlob=parentReportImageBlob;
let parentSummaryExportPending=false;
window.downloadMonthlyReportSummary=async function(report,button){
  if(!report||parentSummaryExportPending)return;
  parentSummaryExportPending=true;if(button){button.disabled=true;button.classList.add('is-loading');}
  try{const blob=await parentReportImageBlob(report,{summary:true}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`Techno-Minds-summary-${report.monthKey||'report'}.png`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  catch(error){toast('تعذر تجهيز ملخص التقرير. حاول مرة أخرى.');}
  finally{parentSummaryExportPending=false;if(button){button.disabled=false;button.classList.remove('is-loading');}}
};
window.downloadParentSummary=function(button){if(!lastParentMonthlyReport)return toast('اعرض تقرير الطالب أولًا');return window.downloadMonthlyReportSummary(lastParentMonthlyReport,button);};


window.reserveParentWhatsAppWindow=function(parentPhone){
  if(!confirm(`سيتم فتح التقرير على رقم ولي الأمر:\n${parentPhone}\n\nهل تريد المتابعة؟`))return {confirmed:false,popup:null};
  // Reserve browser activation before the report fetch or PNG generation awaits.
  const popup=window.open('about:blank','_blank');if(popup)popup.opener=null;
  return {confirmed:true,popup};
};
window.deliverParentMonthlyReport=async function(report,parentPhone,notify=toast,options={}){
  const phone=whatsappPhone(parentPhone||report?.student?.parentPhone),code=report?.student?.studentCode||'',name=String(report?.student?.name||'student').replace(/[^\p{L}\p{N}-]+/gu,'-');
  if(!phone)throw new Error('رقم ولي الأمر غير موجود في بيانات الطالب');
  const reserved=options.reservedWindow||window.reserveParentWhatsAppWindow(phone);
  if(!reserved.confirmed)return false;
  try{
    if(!compatibleMonthlyReport(report,code))throw new Error('نسخة التقرير غير متوافقة. حمّل أحدث تقرير أولًا.');
    window.parentReportDeliveryMode='';
    notify('جاري إنشاء صورة التقرير…');
    const blob=await parentReportImageBlob(report),fileName=`Techno-Minds-${name}-${report.monthKey||'report'}.png`,message=parentReportWhatsAppIntro(report,options.firstDelivery===true),file=typeof File==='function'?new File([blob],fileName,{type:'image/png'}):null;
    if(file&&navigator.share&&navigator.canShare?.({files:[file]})){
      try{await navigator.share({title:`تقرير ${report?.student?.name||'الطالب'}`,text:message,files:[file]});reserved.popup?.close();window.parentReportDeliveryMode='system-share-opened';notify('تم فتح مشاركة صورة التقرير والنص. تأكد من إرسالهما داخل التطبيق المختار.');return true;}
      catch(error){if(error?.name==='AbortError'){reserved.popup?.close();return false;}/* Fall back to the already reserved desktop window. */}
    }
    const url=URL.createObjectURL(blob),download=document.createElement('a');download.href=url;download.download=fileName;document.body.appendChild(download);download.click();download.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    try{await navigator.clipboard.writeText(message);}catch(_){}
    const opened=reserved.popup&&!reserved.popup.closed?reserved.popup:null;
    if(opened){opened.location.href=whatsappLink(phone,message);window.parentReportDeliveryMode='whatsapp-opened';notify('تم فتح رسالة ولي الأمر وتنزيل صورة التقرير. أرفق الصورة التي تم تنزيلها داخل محادثة واتساب.');return true;}
    notify('تم تنزيل صورة التقرير، لكن المتصفح منع فتح واتساب. اسمح بالنوافذ المنبثقة وأعد المحاولة؛ الصورة لم تُرسل.');return false;
  }catch(error){reserved.popup?.close();throw error;}
};

let parentReportSharePending=false;
window.openParentWhatsApp = async function(code,button){
  if(parentReportSharePending)return toast('جاري تجهيز الصورة بالفعل');
  const st=(lastParentStudent&&lastParentStudent.studentCode===code)?lastParentStudent:(window.MF_FIREBASE_CONFIG?.useSecureFunctions===false?findStudentByCode(code):null);
  if(!st)return toast('لم يتم العثور على الطالب');
  if(!lastParentMonthlyReport||lastParentMonthlyReport?.student?.studentCode!==code)return toast('انتظر تحميل التقرير الشهري أولًا');
  parentReportSharePending=true;if(button){button.disabled=true;button.classList.add('is-loading');}
  try{await window.deliverParentMonthlyReport(lastParentMonthlyReport,st.parentPhone,toast);}catch(error){toast(error?.message||'تعذر تجهيز صورة التقرير');}finally{parentReportSharePending=false;if(button){button.disabled=false;button.classList.remove('is-loading');}}
};

window.printParentReport = function(){
  const result=document.getElementById('parentResult'),root=result?.closest('main');
  if(!result||!result.querySelector('#parentMonthlyReport'))return toast('اعرض تقرير الطالب أولًا');
  const disclosures=[...result.querySelectorAll('details')].map(node=>({node,open:node.open}));disclosures.forEach(item=>item.node.open=true);
  document.body.classList.add('printing-parent-report');
  root?.classList.add('print-root');
  const cleanup=()=>{disclosures.forEach(item=>item.node.open=item.open);document.body.classList.remove('printing-parent-report');root?.classList.remove('print-root');window.removeEventListener('afterprint',cleanup);};
  window.addEventListener('afterprint',cleanup,{once:true});
  setTimeout(()=>{window.print();setTimeout(cleanup,1500);},50);
};

window.openParentQrScanner = async function(){
  const modal=document.getElementById('parentQrModal'); const reader=document.getElementById('parentQrReader');
  if(!modal || !reader) return;
  modal.hidden=false; reader.innerHTML='<p class="section-desc">جاري تجهيز الكاميرا…</p>';
  try{
    const onDecoded = async decoded => { await closeParentQrScanner(); await showParentReportByCode(String(decoded||'').trim()); };
    await ensureQrScannerLibrary();
    reader.innerHTML='';
    if(typeof window.Html5Qrcode==='function'){
      parentQrScanner = new window.Html5Qrcode('parentQrReader');
      await startCompatibleQrCamera(parentQrScanner,onDecoded,250);
    } else if(navigator.mediaDevices?.getUserMedia && 'BarcodeDetector' in window){
      reader.innerHTML='<video id="parentQrVideo" autoplay playsinline></video>';
      const video=document.getElementById('parentQrVideo');
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      video.srcObject=stream;
      video.muted=true;
      await video.play();
      const detector=new window.BarcodeDetector({formats:['qr_code']});
      const loop=async()=>{ if(modal.hidden) return; const codes=await detector.detect(video).catch(()=>[]); if(codes.length) return onDecoded(codes[0].rawValue); setTimeout(loop,700); };
      loop();
    } else {
      reader.innerHTML='<p class="section-desc">المتصفح لا يدعم ماسح QR. استخدم إدخال الكود اليدوي.</p>';
    }
  }catch(error){
    const video=document.getElementById('parentQrVideo');
    if(video?.srcObject){video.srcObject.getTracks().forEach(track=>track.stop());video.srcObject=null;}
    console.warn('Parent QR scanner failed to start.',error);
    reader.innerHTML=`<p class="section-desc">${esc(cameraStartMessage(error))}</p><button class="btn ghost small" type="button" onclick="openParentQrScanner()">إعادة المحاولة</button>`;
  }
};

window.closeParentQrScanner = async function(){
  try{ if(parentQrScanner){ await parentQrScanner.stop(); parentQrScanner.clear(); parentQrScanner=null; } }catch(e){}
  const v=document.getElementById('parentQrVideo'); if(v?.srcObject) v.srcObject.getTracks().forEach(t=>t.stop());
  const modal=document.getElementById('parentQrModal'); if(modal) modal.hidden=true;
};
function homeworkDraftKey(form){return `${HOMEWORK_DRAFT_PREFIX}${String(form?.dataset?.assignmentId||'').replace(/[^\w-]/g,'_')}_${String(form?.dataset?.studentCode||'').replace(/[^\w-]/g,'_')}`;}
function homeworkDraftValues(form){const values={};form?.querySelectorAll('input[name],textarea[name],select[name]').forEach(control=>{if((control.type==='radio'||control.type==='checkbox')&&!control.checked)return;values[control.name]=String(control.value??'').slice(0,20000);});return values;}
function homeworkQuestionAnswered(card){const controls=[...card.querySelectorAll('input[name],textarea[name],select[name]')];return controls.some(control=>(control.type==='radio'||control.type==='checkbox')?control.checked:String(control.value||'').trim()!=='');}
function firstMissingHomeworkQuestion(form){return [...form.querySelectorAll('[data-homework-question]')].findIndex(card=>!homeworkQuestionAnswered(card));}
function cleanupHomeworkDrafts(){
  try{for(let index=localStorage.length-1;index>=0;index-=1){const key=localStorage.key(index)||'';if(!key.startsWith(HOMEWORK_DRAFT_PREFIX))continue;let draft=null;try{draft=JSON.parse(localStorage.getItem(key)||'null');}catch(_){ }if(!draft?.updatedAt||Date.now()-Number(draft.updatedAt)>HOMEWORK_DRAFT_TTL_MS)localStorage.removeItem(key);}}catch(_){ }
}
function saveHomeworkDraft(form){
  if(!form||form.dataset.submitted==='true')return;
  if(form.dataset.assignmentType==='file'){form.dataset.draftDirty=form.querySelector('input[type=file]')?.files?.length?'true':'false';return;}
  const values=homeworkDraftValues(form),snapshot=JSON.stringify(values),changed=snapshot!==String(form.dataset.initialSnapshot||'{}');
  form.dataset.draftDirty=changed?'true':'false';
  if(!changed)return;
  try{localStorage.setItem(homeworkDraftKey(form),JSON.stringify({version:2,values,updatedAt:Date.now()}));}catch(_){ }
  const state=form.querySelector('.assignment-form-state');if(state&&!form.dataset.submitting)state.textContent='تم حفظ المسودة لمدة 7 أيام على هذا الجهاز';
}
function restoreHomeworkDraft(form){
  if(form?.dataset.assignmentType==='file'){form.dataset.initialSnapshot='{}';return false;}
  let draft=null;try{draft=JSON.parse(localStorage.getItem(homeworkDraftKey(form))||'null');}catch(_){ }
  form.dataset.initialSnapshot=JSON.stringify(homeworkDraftValues(form));
  if(!draft?.values||Date.now()-Number(draft.updatedAt||0)>HOMEWORK_DRAFT_TTL_MS){try{localStorage.removeItem(homeworkDraftKey(form));}catch(_){ }return false;}
  Object.entries(draft.values).forEach(([name,value])=>{const controls=[...form.querySelectorAll(`[name="${CSS.escape(name)}"]`)];controls.forEach(control=>{if(control.type==='radio'||control.type==='checkbox')control.checked=String(control.value)===String(value);else control.value=String(value);});});
  form.dataset.draftDirty='true';const state=form.querySelector('.assignment-form-state');if(state)state.textContent='تم استعادة مسودة محفوظة — راجعها ثم سلّم';return true;
}

// Both the staff review panel and the student's own result use the same
// authorization check. Never persist a download URL in the page or a draft.
if(!window.__tmAssignmentFileOpenBound){
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-open-assignment-file]');
    if(!button||button.disabled)return;
    event.preventDefault();button.disabled=true;
    const tab=window.open('about:blank','_blank');if(tab)tab.opener=null;
    try{
      if(!tab)throw new Error('اسمح بفتح نافذة الملف ثم أعد المحاولة.');
      const result=await window.MFCloud.getAssignmentHomeworkFile(button.dataset.openAssignmentFile,button.dataset.studentCode||'');
      const url=new URL(result.url);if(url.protocol!=='https:'&&!(window.TM_LOCAL_PREVIEW===true&&url.hostname==='127.0.0.1'&&String(url.port)===String(window.TM_LOCAL_EMULATORS?.storage)))throw new Error('رابط الملف غير صالح.');
      tab.location.replace(url.href);
    }catch(error){tab?.close();toast(firebaseFriendlyError(error,'تعذر فتح ملف الإجابة.'));}
    finally{button.disabled=false;}
  });
  window.__tmAssignmentFileOpenBound=true;
}
function clearHomeworkDraft(form,submitted=false){try{localStorage.removeItem(homeworkDraftKey(form));}catch(_){ }if(form){form.dataset.draftDirty='false';form.dataset.submitted=submitted?'true':'false';}}
function setupHomeworkStepper(form){
  if(!form||form.dataset.assignmentType!=='multi'||form.dataset.stepperBound==='true')return null;
  const list=form.querySelector('.homework-question-list'),cards=[...(list?.querySelectorAll('[data-homework-question]')||[])];
  if(!list||cards.length<2)return null;
  form.dataset.stepperBound='true';form.noValidate=true;
  list.insertAdjacentHTML('beforebegin',`<div class="homework-stepper"><div class="homework-stepper-head"><b data-homework-step-label>السؤال 1 من ${cards.length}</b><small data-homework-answered aria-live="polite">0 مجاب</small></div><div class="progress"><span data-homework-progress style="width:0%"></span></div><div class="homework-stepper-actions"><small class="homework-draft-privacy">المسودة تبقى 7 أيام. امسحها لو الجهاز مشترك.</small><button type="button" data-homework-clear-draft>مسح المسودة</button></div></div>`);
  list.insertAdjacentHTML('afterend','<nav class="homework-step-navigation" aria-label="التنقل بين أسئلة الواجب"><button type="button" data-homework-prev>السابق</button><button type="button" data-homework-next>التالي</button></nav>');
  const label=form.querySelector('[data-homework-step-label]'),answeredLabel=form.querySelector('[data-homework-answered]'),progress=form.querySelector('[data-homework-progress]'),previous=form.querySelector('[data-homework-prev]'),next=form.querySelector('[data-homework-next]'),clear=form.querySelector('[data-homework-clear-draft]');
  const questionNav=document.createElement('nav');questionNav.className='homework-question-map';questionNav.setAttribute('aria-label','الانتقال بين الأسئلة');
  const questionButtons=cards.map((_,index)=>{const button=document.createElement('button');button.type='button';button.textContent=String(index+1);button.setAttribute('aria-label','السؤال '+(index+1));button.addEventListener('click',()=>goTo(index));questionNav.append(button);return button;});
  list.before(questionNav);
  let current=Math.max(0,cards.findIndex(card=>!homeworkQuestionAnswered(card)));if(current<0)current=0;
  const update=()=>{const answered=cards.filter(homeworkQuestionAnswered).length;label.textContent=`السؤال ${current+1} من ${cards.length}`;answeredLabel.textContent=`${answered} مجاب من ${cards.length}`;progress.style.width=`${Math.round(answered/cards.length*100)}%`;previous.disabled=current===0;next.disabled=current===cards.length-1;
    questionButtons.forEach((button,index)=>{button.dataset.answered=String(homeworkQuestionAnswered(cards[index]));button.setAttribute('aria-current',index===current?'step':'false');button.setAttribute('aria-label','السؤال '+(index+1)+(homeworkQuestionAnswered(cards[index])?'، تمت الإجابة':'، لم تتم الإجابة'));});
  };
  const goTo=(index,focus=true)=>{current=Math.min(Math.max(Number(index)||0,0),cards.length-1);cards.forEach((card,cardIndex)=>card.classList.toggle('homework-step-hidden',cardIndex!==current));update();if(focus)requestAnimationFrame(()=>{const card=cards[current],reducedMotion=window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;card.scrollIntoView({behavior:reducedMotion?'auto':'smooth',block:'center'});card.querySelector('input:not([disabled]),textarea:not([disabled]),select:not([disabled])')?.focus({preventScroll:true});});};
  previous.addEventListener('click',()=>goTo(current-1));next.addEventListener('click',()=>goTo(current+1));
  clear.addEventListener('click',()=>{if(!confirm('مسح كل إجابات المسودة من هذا الجهاز؟'))return;form.reset();form.querySelectorAll('textarea').forEach(area=>area.__tmCodeRefresh?.());clearHomeworkDraft(form);form.dataset.initialSnapshot=JSON.stringify(homeworkDraftValues(form));goTo(0,false);const state=form.querySelector('.assignment-form-state');if(state)state.textContent='تم مسح المسودة من الجهاز';toast('تم مسح مسودة الواجب');});
  form.addEventListener('input',update);form.addEventListener('change',update);goTo(current,false);
  const controller={goTo,firstMissing:()=>firstMissingHomeworkQuestion(form),update};form.__homeworkStepper=controller;return controller;
}
function protectedStudentWorkOpen({visibleHomeworkOnly=false}={}){
  const openHomework='.student-assignment-card[open] .assignment-answer-form';
  const homeworkScope=visibleHomeworkOnly?'[data-student-panel="homework"].show ':'';
  return Boolean(window.__tmExamInProgress||document.body?.classList.contains('exam-open')||document.querySelector(`${homeworkScope}${openHomework},.assignment-answer-form[data-submitting="true"],.assignment-answer-form[data-draft-dirty="true"]`));
}
function refreshHomeworkSummary(student){
  student.homeworkMetrics=window.TMResults.homeworkMetrics(student.assignments||[],student.homeworks||[]);
  const nonHomework=(Array.isArray(student.results)?student.results:[]).filter(row=>row.type!=='homework');
  student.results=window.TMResults.normalizeUnifiedResults({homeworks:student.homeworks||[],grades:nonHomework});
  if(student.gradingPolicy)delete student.gradingPolicy.overallPercentage;
}
function enhanceAssessmentCode(root){
  if(!root?.querySelector('textarea[data-assessment-code-editor],[data-assessment-code-prompt]'))return;
  loadLazyScript('assessment-code-editor','assets/assessment-code-editor.js?rev=20261105b',()=>!!window.TMAssessmentEditor).then(()=>{if(root.isConnected)window.TMAssessmentEditor.enhance(root);}).catch(()=>{/* The original textarea stays usable if the optional editor fails to load. */});
}
function bindHomeworkForms(){
  setupAssessmentCopyGuard();
  if(!window.__tmHomeworkDraftCleanupDone){cleanupHomeworkDrafts();window.__tmHomeworkDraftCleanupDone=true;}
  document.querySelectorAll('.assignment-answer-form').forEach(form=>{
    if(form.dataset.draftBound!=='true'){
      form.dataset.draftBound='true';restoreHomeworkDraft(form);setupHomeworkStepper(form);
      if(form.dataset.assignmentType==='file'){
        const cancel=form.querySelector('[data-cancel-file-upload]');
        cancel?.addEventListener('click',()=>form.__fileUploadState?.controller?.abort());
        form.__fileUploadState={onStage:stage=>{if(cancel)cancel.hidden=stage!=='uploading';const label=form.querySelector('input[type=file]')?.closest('label');if(label&&['preparing','uploading','finalizing'].includes(stage))label.inert=true;}};
        form.querySelector('input[type=file]')?.addEventListener('change',()=>{const uploadState=form.__fileUploadState;uploadState.fileSelectionChanged=true;uploadState.selectionVersion=(uploadState.selectionVersion||0)+1;});
      }
      let draftTimer=null;const scheduleDraft=()=>{clearTimeout(draftTimer);draftTimer=setTimeout(saveHomeworkDraft,250,form);};
      form.addEventListener('input',scheduleDraft);form.addEventListener('change',scheduleDraft);
    }
    const card=form.closest('.student-assignment-card');
    if(card&&form.querySelector('textarea[data-assessment-code-editor],[data-assessment-code-prompt]')){
      if(card.dataset.codeEditorBound!=='true'){card.dataset.codeEditorBound='true';card.addEventListener('toggle',()=>{if(card.open)enhanceAssessmentCode(card);});}
      if(card.open)enhanceAssessmentCode(card);
    }
    form.onsubmit=async event=>{
      event.preventDefault();if(form.dataset.submitting==='true')return;saveHomeworkDraft(form);
      const button=form.querySelector('button[type=submit]'),state=form.querySelector('.assignment-form-state'),type=form.dataset.assignmentType,payload={studentCode:form.dataset.studentCode,assignmentId:form.dataset.assignmentId,type},data=new FormData(form);
      if(type==='file'){
        const file=form.querySelector('input[type=file]')?.files?.[0];
        if(!file||file.size>10*1024*1024||!['application/pdf','image/jpeg','image/png','image/webp'].includes(file.type))return toast('اختار ملف PDF أو صورة مدعومة حتى 10MB');
        payload.file=file;
      }else if(type==='multi'){
        const firstMissing=firstMissingHomeworkQuestion(form);
        if(firstMissing>=0){form.__homeworkStepper?.goTo(firstMissing);return toast(`أجب عن السؤال ${firstMissing+1} قبل تسليم الواجب`);}
        payload.answers={};
        [...form.querySelectorAll('[name^="q"]')].forEach(input=>{const index=input.name.slice(1);if(input.type==='radio'){if(input.checked)payload.answers[index]=input.value;}else payload.answers[index]=input.matches('[data-assessment-code-editor]')?input.value:input.value.trim();});
      }else if(type==='mcq'||type==='truefalse'){
        const selected=data.get('selectedOption');if(selected===null)return toast('اختر إجابة الواجب أولًا');payload.selectedOption=Number(selected);
      }else{
        payload.answer=type==='code'?String(data.get('answer')||''):String(data.get('answer')||'').trim();if(!payload.answer.trim())return toast('اكتب إجابة الواجب أولًا');
      }
      form.dataset.submitting='true';button?.classList.add('is-loading');if(button)button.disabled=true;if(state)state.textContent='جارٍ التسليم…';
      try{
        if(type==='file'&&!window.MFCloud?.submitAssignmentFile||type!=='file'&&!window.MFCloud?.submitAssignmentAnswer)throw new Error('Assignment answer service unavailable');
        const result=type==='file'?await window.MFCloud.submitAssignmentFile(payload.file,payload.studentCode,payload.assignmentId,form.__fileUploadState):await window.MFCloud.submitAssignmentAnswer(payload),message='تم تسليم الواجب بنجاح';
        const displayMessage=result.previousSubmission?'الملف السابق اتسلم بالفعل، والملف البديل لم يُرسل.':message;
        clearHomeworkDraft(form,true);form.querySelectorAll('input,textarea,select,button').forEach(control=>control.disabled=true);form.replaceWith(Object.assign(document.createElement('div'),{className:'assignment-form-state success assignment-locked',textContent:displayMessage}));
        if(lastPortalStudent&&String(lastPortalStudent.studentCode)===String(payload.studentCode)){
          const submission={assignmentId:payload.assignmentId,studentCode:payload.studentCode,submittedAt:new Date().toISOString(),status:result.needsManualReview?'قيد التصحيح':'تم التصحيح',score:result.score,maxScore:result.maxScore,attemptNumber:result.attemptNumber||1,...(result.submission||{})};
          lastPortalStudent.homeworks=[...(lastPortalStudent.homeworks||[]),submission];const assignment=(lastPortalStudent.assignments||[]).find(row=>String(row.id)===String(payload.assignmentId));if(assignment)assignment.extraAttemptAvailable=false;
          refreshHomeworkSummary(lastPortalStudent);portalStudentCache.set(normalizeText(payload.studentCode),{student:lastPortalStudent,time:Date.now()});const box=document.getElementById('studentResult');if(box)renderStudentPortal(box,lastPortalStudent,{activeTab:'homework'});
        }
        toast(displayMessage);
      }catch(error){
        form.dataset.submitting='false';
        delete form.dataset.tmSubmitLockedUntil;
        if(type==='file'){const label=form.querySelector('input[type=file]')?.closest('label');if(label)label.inert=false;}
        const message=error?.code==='storage/canceled'?'تم إلغاء الرفع. تقدر تحاول تاني.':firebaseFriendlyError(error,'تعذر تسليم الواجب. إجابتك محفوظة ويمكنك المحاولة مرة أخرى.');if(state)state.textContent=message;toast(message);button?.classList.remove('is-loading');if(button)button.disabled=false;
      }
    };
  });
  if(!window.__tmHomeworkPageHideBound){window.addEventListener('pagehide',()=>document.querySelectorAll('.assignment-answer-form[data-draft-dirty="true"]').forEach(saveHomeworkDraft));window.__tmHomeworkPageHideBound=true;}
  document.querySelectorAll('.homework-upload-form').forEach(form=>{form.onsubmit=async event=>{event.preventDefault();const input=form.querySelector('input[type=file]'),button=form.querySelector('button[type=submit]'),file=input?.files?.[0],code=form.dataset.studentCode;if(!file)return toast('اختار ملف الواجب أولًا');if(file.size>10*1024*1024)return toast('حجم الملف أكبر من 10MB');button?.classList.add('is-loading');if(button)button.disabled=true;try{if(!window.MFCloud?.uploadHomework)throw new Error('Homework upload service unavailable');await window.MFCloud.uploadHomework(file,code);if(input)input.value='';toast('تم رفع الواجب بنجاح');}catch(error){toast(firebaseFriendlyError(error,'تعذر رفع الواجب. الملف لم يُسجل ويمكنك المحاولة مرة أخرى.'));}finally{button?.classList.remove('is-loading');if(button)button.disabled=false;}};});
}
function bindStudentTransferForms(portalForm,studentCode){
  document.querySelectorAll('.student-transfer-form').forEach(form=>{form.onsubmit=async event=>{
    event.preventDefault();
    const button=form.querySelector('[type=submit]'),payload=Object.fromEntries(new FormData(form).entries());
    if(!payload.targetScheduleId)return toast('اختر المجموعة الجديدة');
    if(String(payload.reason||'').trim().length<3)return toast('اكتب سبب طلب النقل');
    if(button)button.disabled=true;
    try{
      if(!window.MFCloud?.createStudentTransferRequest)throw new Error('Student transfer service unavailable');
      await window.MFCloud.createStudentTransferRequest({studentCode,targetScheduleId:payload.targetScheduleId,reason:String(payload.reason||'').trim()});
      portalStudentCache.delete(normalizeText(studentCode));
      toast('تم إرسال طلب النقل للإدارة');
      portalForm?.requestSubmit();
    }catch(error){toast(firebaseFriendlyError(error,'تعذر إرسال طلب النقل.'));}
    finally{if(button)button.disabled=false;}
  };});
}
function setupBookingSteps(form){if(!form)return;const steps=[...form.querySelectorAll('[data-booking-step]')],indicators=[...form.querySelectorAll('[data-booking-indicator]')];const show=number=>{steps.forEach(step=>step.classList.toggle('active',Number(step.dataset.bookingStep)===number));indicators.forEach(item=>{const value=Number(item.dataset.bookingIndicator);item.classList.toggle('active',value===number);item.classList.toggle('done',value<number);});};form.querySelector('[data-booking-next]')?.addEventListener('click',()=>{const first=steps[0],required=[...first.querySelectorAll('[required]')];for(const input of required){if(!input.checkValidity()){input.reportValidity();return;}}show(2);steps[1]?.scrollIntoView({behavior:'smooth',block:'center'});});form.querySelector('[data-booking-back]')?.addEventListener('click',()=>show(1));form.addEventListener('booking-success',()=>{show(3);form.scrollIntoView({behavior:'smooth',block:'center'});});show(1);}
function setupBooking(){
  const form=document.getElementById('bookingForm');
  if(form){
    setupBookingSteps(form);
    form.addEventListener('submit',async e=>{
      e.preventDefault();
      const button=form.querySelector('button[type="submit"]');
      const b=Object.fromEntries(new FormData(form).entries());
      const selectedSchedule=document.getElementById('bookingGroup')?.selectedOptions?.[0];
      b.studentPhone=phoneDigits(b.studentPhone);
      b.parentPhone=phoneDigits(b.parentPhone);
      b.scheduleId=selectedSchedule?.dataset?.scheduleId||'';
      b.group=selectedSchedule?.value||b.group||'';
      b.academicYear=typeof currentAcademicContext==='function'?currentAcademicContext().academicYear:'';
      const statusBox=document.getElementById('bookingSubmitStatus');
      const showStatus=(message,type='info')=>{if(!statusBox)return;if(!message){statusBox.hidden=true;statusBox.textContent='';statusBox.className='booking-submit-status';return;}statusBox.hidden=false;statusBox.textContent=message;statusBox.className=`booking-submit-status ${type}`;};
      if(!validBookingPhone(b.studentPhone)){form.elements.studentPhone?.focus();showStatus('اكتب رقم الطالب كاملًا من 10 إلى 15 رقمًا.','error');return toast('راجع رقم الطالب.');}
      if(!validBookingPhone(b.parentPhone)){form.elements.parentPhone?.focus();showStatus('اكتب رقم ولي الأمر كاملًا من 10 إلى 15 رقمًا.','error');return toast('راجع رقم ولي الأمر.');}
      if(!window.MFCloud?.ready || !window.MFCloud?.createBooking){showStatus('الاتصال بالحجز لم يكتمل. تأكد من الإنترنت ثم اضغط تأكيد مرة أخرى.','error');return toast('الاتصال بالحجز لم يكتمل.');}
      showStatus('جاري تسجيل الحجز وتأمين الكود… لا تغلق الصفحة.','loading');
      button?.classList.add('is-loading'); if(button)button.disabled=true;
      try{
        b.requestId=bookingRequestId(b);
        const result=await window.MFCloud.createBooking(b);
        Object.assign(b,result||{}); b.id=b.code; b.date=isoDate(); b.status=b.status||'بانتظار الموافقة';
        if(!b.alreadyExists){appData.bookings=Array.isArray(appData.bookings)?appData.bookings:[];appData.bookings.push(b);saveData(appData);}
        renderBookingSuccess(b);
        form.dispatchEvent(new Event('booking-success'));
        toast(b.alreadyExists?'الطالب موجود بالفعل — تم استرجاع الكود المسجل':'تم تسجيل الحجز بنجاح — الحالة: قيد التسجيل');
        showStatus(b.alreadyExists?'الطالب موجود بالفعل؛ لم يتم إنشاء حجز مكرر، وظهر الكود المسجل.':'تم تسجيل الحجز بنجاح. احتفظ بالكود الظاهر أمامك.','success');
        clearBookingRequest();
        form.reset(); fillSelects();
      }catch(err){
        const message=firebaseFriendlyError(err,'لم يكتمل الحجز. بياناتك ما زالت موجودة؛ اضغط تأكيد مرة أخرى.');
        showStatus(message,'error');
        toast(message);
      }finally{button?.classList.remove('is-loading');if(button)button.disabled=false;}
    });
  }
}
function portalUrl(file,code){if(code)portalSessionSet(LAST_STUDENT_CODE_KEY,String(code));return new URL(file,document.baseURI).href;}
function renderBookingSuccess(b){
  const box=document.getElementById('bookingSuccess');if(!box)return;
  const code=b.studentCode||b.code;
  const existing=b.alreadyExists===true;
  box.hidden=false;
  box.innerHTML=`<div class="booking-success-card booking-student-pass compact-booking-pass ${existing?'existing-student-pass':''}">
    <span class="badge ${existing?'warn':'good'}">${existing?'الطالب موجود بالفعل':'تم التسجيل بنجاح'}</span>
    <h3>${existing?'ده كود الطالب المسجل':'الكود الموحّد جاهز'}</h3>
    ${existing?'<p class="existing-student-message">لم يتم إنشاء حجز أو حساب جديد. استخدم نفس الكود للدخول إلى المنصة.</p>':''}
    <div class="booking-code-spotlight student-code"><small>الكود الموحّد</small><code>${esc(code)}</code><button class="small-btn primary" type="button" ${renderActionAttrs("copyBookingCode",[String((code)??'')])}>نسخ الكود</button></div>
    <div class="booking-result-qr"><div class="real-qr-wrap">${makeQR(code)}<small>باركود الحساب الموحّد</small></div></div>
    <div class="hero-cta compact-portal-links"><a class="btn primary" href="${esc(portalUrl('student.html',code))}"><span data-icon="user-check"></span> بوابة الطالب</a><a class="btn ghost" href="${esc(portalUrl('parent.html',code))}"><span data-icon="users"></span> بوابة ولي الأمر</a></div>
    <p class="section-desc booking-approval-note">${existing?'لو البيانات أو المجموعة محتاجة تعديل، تواصل مع الإدارة بدل تسجيل طالب جديد.':'احتفظ بصورة للكود؛ ويمكن للإدارة نقلك إلى المجموعة المناسبة من لوحة التحكم.'}</p>
  </div>`;
  hydrateIcons();
}
window.copyBookingCode=function(code){navigator.clipboard?.writeText(code); toast('تم نسخ الكود');};
function publicTrackArtwork(icon){
  const photos={code:'programming',brain:'ai',cpu:'robotics',settings:'electronics'};
  if(photos[icon]){
    const asset='assets/track-photos/'+photos[icon]+'.webp';
    const url=typeof versionAssetUrl==='function'?versionAssetUrl(asset).href:asset;
    return '<img class="tm-track-photo" src="'+url+'" width="960" height="640" alt="" loading="lazy" decoding="async" fetchpriority="low">';
  }
  if(icon==='code')return '<span class="tm-code"><span class="tm-code-dots"><i></i><i></i><i></i></span><span class="tm-code-line"></span><span class="tm-code-line"></span><span class="tm-code-line"></span><span class="tm-code-line"></span><span class="tm-code-line"></span></span>';
  const kind=icon==='cpu'?'tm-board':icon==='settings'?'tm-pcb':'tm-orb';
  return '<span class="'+kind+'"><span data-icon="'+(window.TMAccountDomain.ICONS.includes(icon)?icon:'book-open')+'"></span></span>';
}
function publicLearningTracks(){
  if(!window.TMAccountDomain)return [];
  const tracks=window.TMAccountDomain.tracks(appData.settings).flatMap(track=>{try{return [window.TMAccountDomain.normalizeTrack(track)];}catch{return [];}});
  return window.TMAccountDomain.activeTracks({learningTracks:tracks});
}
function renderLearningTracks(){
  const box=document.getElementById('learningTracks');if(!box||!window.TMAccountDomain)return;
  const tracks=publicLearningTracks();
  box.innerHTML=tracks.length?tracks.map(track=>'<a class="tm-track-card" data-site-track="'+esc(track.id)+'" href="'+esc(track.destination)+'"><span class="tm-track-art" aria-hidden="true">'+publicTrackArtwork(track.icon)+'</span><div class="tm-track-copy"><h3>'+esc(track.title)+'</h3><p>'+esc(track.description||'')+'</p>'+(track.audienceLabel?'<small>'+esc(track.audienceLabel)+'</small>':'')+'</div><span class="tm-track-open">اكتشف المسار <span data-icon="arrow-left" aria-hidden="true"></span></span>'+(track.image?'<img src="'+esc(track.image)+'" alt="" loading="lazy" decoding="async" width="240" height="120">':'')+'</a>').join(''):'<p class="empty-state">لا توجد مسارات معلنة حاليًا. تواصل معنا لمعرفة مواعيد التدريب.</p>';
  hydrateIcons(box);applyPublicSiteMedia();
}
function renderHomeCounts(){renderLearningTracks();const el=document.getElementById('liveCounts'); if(!el)return; el.innerHTML=`<div class="stat"><b>${(window.TMAccountDomain?publicLearningTracks().length:GRADES.length)}</b><small>مسارات تعليمية</small></div><div class="stat"><b>متاحة</b><small>بوابة الطالب</small></div><div class="stat"><b>QR</b><small>حضور واختبارات</small></div><div class="stat"><b>متاحة</b><small>تقارير ولي الأمر</small></div>`;}
let publicLeaderboardState={rows:null,expiresAt:0,promise:null,grade:''};
let publicLeaderboardRenderId=0;
function selectedLeaderboardGrade(){return document.getElementById('leaderboardGrade')?.value||GRADES[0];}
function setupLeaderboardGradePicker(){
  const select=document.getElementById('leaderboardGrade');if(!select)return;
  const all=document.getElementById('showLeaderboardDetails');if(all){all.setAttribute('aria-label','عرض تفاصيل كل المراكز المتاحة');all.onclick=()=>{const open=all.getAttribute('aria-expanded')!=='true';document.querySelectorAll('#publicLeaderboard .leaderboard-score-details').forEach(details=>details.open=open);all.setAttribute('aria-expanded',String(open));all.textContent=open?'طي التفاصيل':'عرض الكل';};}
  const saved=sessionStorage.getItem('mf_leaderboard_grade');if(saved&&GRADES.includes(saved))select.value=saved;
  select.addEventListener('change',()=>{sessionStorage.setItem('mf_leaderboard_grade',select.value);publicLeaderboardState={rows:null,expiresAt:0,promise:null,grade:select.value};renderPublicLeaderboard(true);});
}
async function renderPublicLeaderboard(force=false){
  const fold=document.getElementById('publicLeaderboard')?.closest('details[data-public-workflow]');if(fold&&!fold.open)return;
  const box=document.getElementById('publicLeaderboard');if(!box)return;
  const selectedGrade=selectedLeaderboardGrade();
  const renderId=++publicLeaderboardRenderId;
  box.innerHTML='<div class="skeleton" style="height:90px"></div>';
  let rows=[],loadError=null;
  try{
    if(!force&&publicLeaderboardState.grade===selectedGrade&&publicLeaderboardState.rows&&Date.now()<publicLeaderboardState.expiresAt)rows=publicLeaderboardState.rows;
    else{
      if(!publicLeaderboardState.promise)publicLeaderboardState.promise=Promise.resolve(window.MFCloud?.getPublicLeaderboard?.(selectedGrade)||[]).finally(()=>{publicLeaderboardState.promise=null;});
      rows=await publicLeaderboardState.promise||[];
      publicLeaderboardState.rows=rows;publicLeaderboardState.grade=selectedGrade;publicLeaderboardState.expiresAt=Date.now()+5*60*1000;
    }
  }catch(error){rows=[];loadError=error;}
  if(renderId!==publicLeaderboardRenderId||selectedGrade!==selectedLeaderboardGrade())return;
  rows=Array.isArray(rows)?rows:[];
  box.className='leaderboard-five';
  if(loadError){box.innerHTML=`<div class="empty-state compact-empty-v29"><span class="iconbox" data-icon="alert-triangle"></span><h3>تعذر تحميل ترتيب الطلاب الآن</h3><p>تأكد من الاتصال ثم اضغط «تحديث الترتيب» للمحاولة مرة أخرى.</p></div>`;hydrateIcons();return;}
  const periodNote=rows[0]?.isPreviousPeriod?`<div class="leaderboard-period-note"><b>ترتيب شهر ${esc(rows[0].periodMonth||'السابق')}</b><span>يظل ظاهرًا لحين تسجيل أول نشاط في الشهر الحالي.</span></div>`:'';
  box.innerHTML=rows.length?periodNote+rows.map((x,i)=>{
    const name=String(x.name||'طالب متميز').trim();
    const score=Math.max(0,Math.min(100,Number(x.score)||0));
    const points=Number(x.motivationPoints??x.totalPoints);
    const placeLabel=['المركز الأول','المركز الثاني','المركز الثالث'][i]||`المركز ${i+1}`;
    const medalIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3h8l-2 6h-4L8 3Z"/><circle cx="12" cy="15" r="6"/><path d="m12 12 1 2 2 .4-1.5 1.5.3 2.1-1.8-1-1.8 1 .3-2.1L9 14.4l2-.4 1-2Z"/></svg>';
    return `<article class="leaderboard-row rank-${i+1}">
      <div class="leaderboard-card-top"><span class="leaderboard-place">${medalIcon}${placeLabel}</span><span class="leaderboard-rank" aria-label="المركز ${i+1}">${i+1}</span></div>
      <div class="leaderboard-student-info">
        <div class="leaderboard-name-line"><span class="leaderboard-avatar" aria-hidden="true">${esc(name.charAt(0)||'★')}</span><div><small class="leaderboard-name-label">اسم الطالب</small><h3>${esc(name)}</h3></div></div>
        <span class="leaderboard-grade">${esc(x.grade||'المسار غير محدد')} · ${esc(x.level||'المستوى')}</span>
      </div>
      <div class="leaderboard-score"><small>مؤشر التقدم</small><b>${score}%</b><div class="progress" aria-label="المجموع ${score}%"><span style="width:${score}%"></span></div><span>${Number.isFinite(points)&&points!==0?`${esc(points)} نقطة تحفيز · `:''}${esc(x.periodMonth||'')}</span></div>
      <details class="leaderboard-score-details"><summary>تفاصيل التقدم</summary><div class="leaderboard-metrics"><span>الحضور <b>${esc(x.attendancePct||0)}%</b></span><span>درجات الامتحانات <b>${x.gradePct==null?'—':`${esc(x.gradePct)}%`}</b></span><span>التطبيق العملي <b>${esc(x.recitationPct||0)}%</b></span><span>تسليم الواجب <b>${x.homeworkPct==null?'—':`${esc(x.homeworkPct)}%`}</b></span><span>درجات الواجب <b>${x.homeworkGradePct==null?'—':`${esc(x.homeworkGradePct)}%`}</b></span><span>بونص التحفيز <b>${Number(x.motivationBonus||0)>=0?'+':''}${esc(x.motivationBonus||0)}</b></span></div>
        <div class="motivation-achievements">${(x.achievements||[]).slice(0,2).map(item=>`<span class="badge good">${esc(item)}</span>`).join('')}${x.scoreDelta!==null&&x.scoreDelta!==undefined?`<span class="badge ${Number(x.scoreDelta)>=0?'good':'danger'}">${Number(x.scoreDelta)>=0?'تحسن +':'تغير '}${esc(x.scoreDelta)}</span>`:''}</div></details>
    </article>`;
  }).join(''):`<div class="empty-state compact-empty-v29"><span class="iconbox" data-icon="star"></span><h3>لا يوجد نشاط مسجل لصف ${esc(selectedGrade)}</h3><p>لم يتم العثور على نشاط في الشهر الحالي أو الشهر السابق. سيظهر الترتيب تلقائيًا بعد تسجيل حضور أو درجة أو واجب أو تطبيق عملي.</p></div>`;
  hydrateIcons();
}
window.refreshPublicLeaderboard=async function(){
  const button=document.getElementById('refreshLeaderboardButton');
  publicLeaderboardState={rows:null,expiresAt:0,promise:null,grade:selectedLeaderboardGrade()};
  if(button){button.disabled=true;button.classList.add('is-loading');}
  try{await renderPublicLeaderboard(true);}
  finally{if(button){button.disabled=false;button.classList.remove('is-loading');}}
};
function setupReviews(){
  const form=document.getElementById('reviewForm'); if(!form)return; setupStarInputs();
  form.addEventListener('submit',async e=>{
    e.preventDefault();
    const button=form.querySelector('button[type="submit"]');
    const review=Object.fromEntries(new FormData(form).entries());
    button?.classList.add('is-loading');if(button)button.disabled=true;
    try{
      if(!window.MFCloud?.saveReview)throw new Error('Review service unavailable');
      await window.MFCloud.saveReview(review);
      toast('تم إرسال التقييم وينتظر مراجعة المدرس'); form.reset(); setupStarInputs();
    }catch(err){console.error(err);toast(firebaseFriendlyError(err,'تعذر إرسال التقييم، حاول لاحقًا.'));}
    finally{button?.classList.remove('is-loading');if(button)button.disabled=false;}
  });
}
function setupStarInputs(){document.querySelectorAll('[data-star-input]').forEach(w=>{const input=w.querySelector('input'); const label=w.querySelector('span'); const buttons=[...w.querySelectorAll('button')]; const paint=n=>{buttons.forEach(b=>b.classList.toggle('active',Number(b.dataset.rate)<=n)); if(label) label.textContent=n+' نجوم';}; buttons.forEach(b=>b.onclick=()=>{input.value=b.dataset.rate; paint(Number(b.dataset.rate));}); paint(Number(input?.value||5));});}
function reviewCardHTML(review){
  const name=String(review.name||'طالب').trim()||'طالب';
  const initials=name.split(/\s+/).slice(0,2).map(part=>part[0]).join('');
  const rating=Math.min(5,Math.max(1,Math.round(Number(review.rating)||5)));
  return `<article class="review-display-card"><header><span class="review-avatar">${esc(initials)}</span><div><h3>${esc(name)}</h3><small>${esc(review.role||'طالب')}</small></div><div class="review-stars">${'★'.repeat(rating)}</div></header><p>${esc(review.text||'')}</p><footer><span data-icon="user-check"></span> تقييم تم اعتماده</footer></article>`;
}
const emptyReviewsHTML='<div class="empty-state compact-empty-v29"><span class="iconbox" data-icon="star"></span><h3>لا توجد تقييمات منشورة بعد</h3><p>التقييمات الجديدة تظهر بعد مراجعة المدرس.</p></div>';
function renderReviews(){
  const box=document.getElementById('reviewsList');
  if(!box||document.getElementById('reviewsPageMore'))return;
  const workflow=box.closest('details[data-public-workflow]');
  if(workflow&&!workflow.open)return;
  const rows=(appData.reviews||[]).filter(review=>review.approved===true).slice(-8).reverse();
  box.innerHTML=rows.length?rows.map(reviewCardHTML).join(''):emptyReviewsHTML;
  hydrateIcons(box);
}
function setupReviewsPage(){
  const button=document.getElementById('reviewsPageMore');
  if(!button)return;
  const box=document.getElementById('reviewsList'),status=document.getElementById('reviewsPageStatus');
  const seen=new Set();
  let cursor=null;
  async function loadPage(focusNew=false){
    button.disabled=true;
    box.setAttribute('aria-busy','true');
    status.textContent='جارٍ تحميل التقييمات…';
    try{
      const {rows,nextCursor}=await window.MFCloud.getApprovedReviewsPage(cursor);
      const firstNew=box.children.length;
      const newRows=rows.filter(row=>{
        if(row.approved!==true||seen.has(row.id))return false;
        seen.add(row.id);
        return true;
      });
      if(newRows.length)box.insertAdjacentHTML('beforeend',newRows.map(reviewCardHTML).join(''));
      else if(!seen.size)box.innerHTML=emptyReviewsHTML;
      cursor=nextCursor;
      button.hidden=!cursor;
      button.textContent='عرض المزيد من التقييمات';
      status.textContent=seen.size?`التقييمات المعروضة: ${seen.size}`:'';
      hydrateIcons(box);
      if(focusNew&&newRows.length){
        const first=box.children[firstNew];
        first.tabIndex=-1;
        first.focus();
      }
    }catch(_){
      status.textContent='تعذر تحميل التقييمات. حاول مرة أخرى.';
      button.hidden=false;
      button.textContent='إعادة المحاولة';
    }finally{
      box.removeAttribute('aria-busy');
      button.disabled=false;
    }
  }
  button.addEventListener('click',()=>loadPage(true));
  loadPage();
}
function attachmentHtml(item){if(item.fileData||item.fileUrl){const url=attachmentUrl(item.fileData||item.fileUrl);if(!url)return ''; if(String(item.fileType||item.type||'').includes('image')||/\.(png|jpe?g|webp|gif)$/i.test(url)) return `<img class="attach-preview" src="${esc(url)}" alt="${esc(item.title||'ملف')}">`; return `<a class="btn ghost" target="_blank" rel="noreferrer" href="${esc(url)}"><span data-icon="external-link"></span> فتح الملف</a>`;} return '';}
var currentStudentResources=null;
function lessonQuestionBanks(lecture){
  const banks=(currentStudentResources?.questions||[]).filter(bank=>bank.sourceCollection==='question_banks'&&bank.lectureSource==='materials'&&String(bank.lectureId)===String(lecture.id));
  if(!banks.length)return '';
  return `<section class="lesson-question-banks" aria-label="بنك أسئلة المحاضرة"><h4>بنك الأسئلة</h4><ul>${banks.map(bank=>`<li><strong>${esc(bank.title)}</strong>${bank.filePath?`<button class="btn ghost" type="button" data-question-bank-file="${esc(bank.id)}" data-question-bank-collection="question_banks">فتح PDF — ${esc(bank.fileName||bank.title)}</button>`:''}${bank.content?`<details><summary>عرض الأسئلة المكتوبة</summary><div class="written-box" dir="auto">${window.tmQuestionBankWrittenHtml(bank.content)}</div></details>`:''}</li>`).join('')}</ul></section>`;
}
function resourceCard(x,kind){
  const meta=[x.unit,x.lecture].filter(Boolean),legacyClassLink=x.resourceType==='class-link'||x.materialType==='class-link',driveUrl=googleDriveUrl(x.linkUrl||(legacyClassLink?x.fileUrl:'')||''),fileUrl=attachmentUrl(x.fileUrl&&x.fileUrl!==driveUrl?x.fileUrl:''),isImage=Boolean(fileUrl)&&((x.fileType||x.type||'').includes('image')||/\.(png|jpe?g|webp|gif)$/i.test(fileUrl));
  const isQuestionBank=kind==='question'&&(x.questionBank===true||['question_banks','bank_questions'].includes(x.sourceCollection)),isTheory=kind==='material'&&(x.lectureCategory==='theory'||legacyClassLink),progress=Math.max(0,Math.min(100,Number(x.progress||0))),assignment=(currentStudentResources?.assignments||[]).find(row=>String(row.id)===String(x.linkedAssignmentId||'')),exam=(currentStudentResources?.exams||[]).find(row=>String(row.id)===String(x.linkedExamId||''));
  const isLecture=kind==='material'&&(['theory','practical'].includes(x.lectureCategory)||['class-link','theory-lecture','practical-lecture'].includes(x.resourceType)||['theory','practical'].includes(x.materialType));
  const preview=isImage&&!(isLecture&&x.filePath)?`<img class="attach-preview" src="${esc(fileUrl)}" alt="${esc(x.title||'ملف المحاضرة')}">`:'';
  const lectureKind=kind==='material'?(isTheory?'نظري':x.lectureCategory==='practical'?'عملي':'محاضرة'):'';
  const summaryAction=isLecture&&x.hasSummaryImage?`<button class="btn ghost" type="button" data-summary-collection="materials" data-summary-id="${esc(x.id)}" data-student-code="${esc(currentStudentResources?.student?.studentCode||'')}"><span data-icon="image"></span> ملخص المحاضرة</button>`:'';
  const actions=[summaryAction,isLecture&&x.filePath?`<button class="btn ghost" type="button" data-lecture-resource-file="${esc(x.id)}"><span data-icon="external-link"></span> ${/pdf/i.test(x.fileType||'')||/\.pdf$/i.test(x.fileName||'')?'فتح PDF':'فتح ملف المحاضرة'}</button>`:'',isQuestionBank&&x.filePath?`<button class="btn primary" type="button" data-question-bank-file="${esc(x.id)}" data-question-bank-collection="${esc(x.sourceCollection||'question_banks')}"><span data-icon="external-link"></span> فتح ملف بنك الأسئلة PDF</button>`:fileUrl&&(!isImage||isLecture)&&!(isLecture&&x.filePath)?`<a class="btn ghost" data-theory-open="${esc(x.id)}" target="_blank" rel="noopener noreferrer" href="${esc(fileUrl)}"><span data-icon="external-link"></span> ${isQuestionBank?'فتح ملف بنك الأسئلة PDF':'فتح ملف الشرح'}</a>`:'',driveUrl?`<a class="btn primary class-link-button" data-theory-open="${esc(x.id)}" target="_blank" rel="noopener noreferrer" href="${esc(driveUrl)}"><span data-icon="external-link"></span> فتح رابط Google Drive</a>`:'',assignment?`<a class="btn ghost" data-student-destination="homework" href="student.html"><span data-icon="file-text"></span> حل ${esc(assignment.title||'الواجب')}</a>`:'',exam?`<a class="btn ghost" data-student-destination="exam" href="exams.html"><span data-icon="clipboard"></span> ${esc(exam.title||'الاختبار')}</a>`:'',isLecture?`<button class="btn ${progress>=100?'ghost':'primary'}" type="button" data-theory-complete="${esc(x.id)}" ${progress>=100?'disabled':''}><span data-icon="user-check"></span> ${progress>=100?'تم إكمال المحاضرة':'تحديد كمكتملة'}</button>`:''].filter(Boolean).join('');
  const bankContent=isQuestionBank&&x.content?`<details class="resource-answer question-bank-written"><summary>عرض الأسئلة المكتوبة</summary><div class="written-box" dir="auto">${window.tmQuestionBankWrittenHtml(x.content)}</div></details>`:'';
  return `<article class="card resource-card student-track-resource ${driveUrl?'class-link-card':''} ${isTheory?'theory-learning-card':''} ${isQuestionBank?'question-bank-card':''}" data-resource-id="${esc(x.id||'')}"><div class="resource-top">${isTheory?`<span class="lecture-order-chip">${Number(x.lectureNumber||x.order||0)||'—'}</span>`:`<span class="iconbox" data-icon="${kind==='question'?'help-circle':'book-open'}"></span>`}<div class="resource-meta-badges">${lectureKind?`<span class="badge lecture-kind-badge">${lectureKind}</span>`:''}${isQuestionBank?'<span class="badge good">بنك أسئلة</span>':''}<span class="badge">${esc(x.grade||'كل المسارات')}</span>${meta.map(value=>`<span class="badge soft">${esc(value)}</span>`).join('')}${driveUrl?'<span class="badge good">رابط Drive</span>':''}${isTheory?`<span class="badge ${progress>=100?'good':progress>0?'warn':''}">${progress>=100?'مكتملة':progress>0?'قيد الدراسة':'جديدة'}</span>`:''}</div></div><h3>${esc(x.title||'بدون عنوان')}</h3><p>${esc(x.desc||(!isQuestionBank?x.content:'')||(driveUrl?'رابط المحاضرة متاح على Google Drive.':' '))}</p>${isTheory?`<div class="theory-progress" aria-label="نسبة إنجاز المحاضرة"><span style="width:${progress}%"></span></div><small class="theory-progress-label">تم إنجاز ${progress}%</small>`:''}${preview}${actions?`<div class="resource-actions">${actions}</div>`:''}${bankContent}${kind==='question'&&!isQuestionBank&&x.answer?`<details class="resource-answer"><summary>عرض الإجابة النموذجية</summary><div class="written-box">${esc(x.answer)}</div></details>`:''}${isTheory?lessonQuestionBanks(x):''}</article>`;
}
function sortStudentResources(rows){return [...(rows||[])].sort((a,b)=>Number(a.order||a.lectureNumber||0)-Number(b.order||b.lectureNumber||0)||[a.unit,a.lecture,a.title].filter(Boolean).join(' ').localeCompare([b.unit,b.lecture,b.title].filter(Boolean).join(' '),'ar',{numeric:true}));}
function theoryStudentList(materials){
  const query=String(document.getElementById('theoryStudentSearch')?.value||'').trim().toLowerCase(),unit=document.getElementById('theoryStudentUnit')?.value||'',state=document.getElementById('theoryStudentState')?.value||'';
  const filtered=materials.filter(item=>(!query||`${item.title||''} ${item.desc||''} ${item.lecture||''}`.toLowerCase().includes(query))&&(!unit||String(item.unit||'')===unit)&&(!state||(state==='completed'?Number(item.progress)>=100:state==='started'?Number(item.progress)>0&&Number(item.progress)<100:Number(item.progress)<=0)));
  const groups=new Map();filtered.forEach(item=>{const key=item.unit||'محاضرات عامة';if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item);});
  return groups.size?[...groups].map(([name,rows])=>`<section class="theory-unit-group"><header><div><span class="kicker">وحدة دراسية</span><h2>${esc(name)}</h2></div><span class="badge">${rows.length} محاضرة</span></header><div class="grid grid-3 resources-grid-v31">${rows.map(item=>resourceCard(item,'material')).join('')}</div></section>`).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="book-open"></span><h3>لا توجد محاضرات مطابقة</h3><p>غيّر البحث أو الفلاتر لعرض باقي المحاضرات.</p></div>';
}
function bindTheoryResourceActions(){
  const code=currentStudentResources?.student?.studentCode||'';
  document.querySelectorAll('[data-theory-open]').forEach(link=>link.addEventListener('click',()=>{const id=link.dataset.theoryOpen,item=(currentStudentResources.materials||[]).find(row=>String(row.id)===String(id));if(!item||!(['theory','practical'].includes(item.lectureCategory)||['class-link','theory-lecture','practical-lecture'].includes(item.resourceType)))return;item.progress=Math.max(Number(item.progress||0),25);window.MFCloud?.recordLectureProgress?.(code,id,25,'materials').catch(()=>{});}));
  document.querySelectorAll('[data-lecture-resource-file]').forEach(button=>button.onclick=async()=>{
    const tab=window.open('about:blank','_blank');if(tab)tab.opener=null;button.disabled=true;
    try{const result=await window.MFCloud.getCurriculumFileUrl(code,'materials',button.dataset.lectureResourceFile),url=requireCurriculumFileUrl(result.url);
      if(tab)tab.location.replace(url);else location.assign(url);
    }catch(error){tab?.close();toast(firebaseFriendlyError(error,'تعذر فتح ملف المحاضرة.'));}
    finally{button.disabled=false;}
  });
  document.querySelectorAll('[data-theory-complete]').forEach(button=>button.onclick=async()=>{button.disabled=true;button.classList.add('is-loading');try{const result=await window.MFCloud.recordLectureProgress(code,button.dataset.theoryComplete,100,'materials'),item=(currentStudentResources.materials||[]).find(row=>String(row.id)===String(button.dataset.theoryComplete));if(item){item.progress=Number(result.percent||100);item.completed=true;item.viewed=true;}renderUnifiedResourcesPage();toast('تم تسجيل المحاضرة كمكتملة');}catch(error){button.disabled=false;button.classList.remove('is-loading');toast(firebaseFriendlyError(error,'تعذر حفظ تقدم المحاضرة.'));}});
  document.querySelectorAll('[data-student-destination]').forEach(link=>link.addEventListener('click',()=>{try{sessionStorage.setItem('tm-student-target-tab',link.dataset.studentDestination);}catch(_){}}));
  const focusId=sessionStorage.getItem('tm-theory-focus')||'';if(focusId){const card=document.querySelector(`[data-resource-id="${CSS.escape(focusId)}"]`);if(card){sessionStorage.removeItem('tm-theory-focus');card.classList.add('focus-pulse');setTimeout(()=>card.scrollIntoView({behavior:'smooth',block:'center'}),80);}}
}
function bindQuestionBankActions(){
  document.querySelectorAll('[data-question-bank-file]').forEach(button=>button.onclick=async()=>{
    const placeholder=window.open('about:blank','_blank');button.disabled=true;button.classList.add('is-loading');
    try{
      if(!window.MFCloud?.getCurriculumFileUrl)throw new Error('question-bank-file-service-unavailable');
      const code=currentStudentResources?.student?.studentCode||'',result=await window.MFCloud.getCurriculumFileUrl(code,button.dataset.questionBankCollection||'question_banks',button.dataset.questionBankFile);
      if(code!==(currentStudentResources?.student?.studentCode||'')){placeholder?.close();return;}
      if(!result?.url)throw new Error('question-bank-file-unavailable');
      const url=requireCurriculumFileUrl(result.url);if(placeholder)placeholder.location.replace(url);else location.assign(url);
    }catch(error){if(placeholder)placeholder.close();toast(firebaseFriendlyError(error,'تعذر فتح ملف بنك الأسئلة. حاول مرة أخرى.'));}
    finally{button.disabled=false;button.classList.remove('is-loading');}
  });
}
function renderUnifiedResourcesPage(){
  const content=document.getElementById('studentResourcesContent'),summary=document.getElementById('resourceStudentSummary'),m=document.getElementById('materialsPageGrid'),q=document.getElementById('questionsPageGrid');
  if(!m&&!q)return;
  if(!currentStudentResources){if(content)content.hidden=true;if(summary)summary.hidden=true;return;}
  const student=currentStudentResources.student||{},resourceMode=document.body.dataset.resourceMode||'materials',allMaterials=sortStudentResources(currentStudentResources.materials),isLegacyClassLink=row=>row.resourceType==='class-link'||row.materialType==='class-link',materials=allMaterials.filter(row=>resourceMode==='theory'?(row.lectureCategory==='theory'||isLegacyClassLink(row)):(row.lectureCategory!=='theory'&&!isLegacyClassLink(row))),questions=sortStudentResources(currentStudentResources.questions);
  if(content)content.hidden=false;
  if(summary){summary.hidden=false;summary.innerHTML=`<span class="student-avatar">${esc((student.name||'ط').trim().charAt(0))}</span><div><small>تم فتح محتوى المسار</small><h2>${esc(student.name||'الطالب')}</h2><p>${esc(student.grade||'')} ${student.group?`<span>•</span> ${esc(student.group)}`:''}</p><code>${esc(student.studentCode||'')}</code></div><button class="small-btn" type="button" onclick="changeResourceStudent()">تغيير الطالب</button>`;}
  document.querySelectorAll('[data-resource-cross-link]').forEach(link=>{const url=new URL(link.getAttribute('href'),document.baseURI);url.searchParams.delete('code');link.href=url.href;});
  const theoryTools=document.getElementById('theoryStudentTools');if(theoryTools){theoryTools.hidden=false;const unitSelect=document.getElementById('theoryStudentUnit'),selected=unitSelect?.value||'',units=[...new Set(materials.map(item=>item.unit).filter(Boolean))];if(unitSelect){unitSelect.innerHTML=`<option value="">كل الوحدات</option>${units.map(value=>`<option ${value===selected?'selected':''}>${esc(value)}</option>`).join('')}`;}}
  if(m)m.innerHTML=materials.length?(resourceMode==='theory'?theoryStudentList(materials):materials.map(x=>resourceCard(x,'material')).join('')):'<div class="portal-empty"><span class="iconbox" data-icon="book-open"></span><h3>لا توجد محاضرات منشورة لهذا المسار بعد</h3><p>ستظهر المحاضرات والملفات هنا فور إضافتها من لوحة الإدارة.</p></div>';
  if(q&&!document.getElementById('studentBankSearch')){
    const tools=document.createElement('div');tools.className='student-bank-tools';
    const label=document.createElement('label'),input=document.createElement('input'),count=document.createElement('p');
    label.textContent='ابحث في بنوكك المتاحة';input.id='studentBankSearch';input.type='search';input.placeholder='العنوان أو الدرس';label.append(input);
    count.id='studentBankCount';count.setAttribute('role','status');tools.append(label,count);q.before(tools);
    input.addEventListener('input',()=>filterStudentBanks());
  }
  if(q)q.innerHTML=questions.length?questions.map(x=>resourceCard(x,'question')).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="help-circle"></span><h3>لا توجد بنوك أسئلة منشورة لهذا المسار بعد</h3><p>ستظهر الأسئلة وملفات PDF هنا فور نشرها من لوحة الإدارة.</p></div>';
  if(q){filterStudentBanks();enhanceAssessmentCode(q);}
  if(q||resourceMode==='theory')bindQuestionBankActions();
  if(m)bindTheoryResourceActions();hydrateIcons();
}
window.changeResourceStudent=function(){const oldCode=currentStudentResources?.student?.studentCode||currentStudentResources?.student?.code;if(oldCode)window.MFCloud?.clearPortalSession?.(oldCode,'student');currentStudentResources=null;const form=document.getElementById('studentResourceCodeForm'),content=document.getElementById('studentResourcesContent'),summary=document.getElementById('resourceStudentSummary'),message=document.getElementById('resourceAccessMessage');if(content){content.hidden=true;content.textContent='';}if(summary){summary.hidden=true;summary.textContent='';}if(message){message.hidden=false;message.textContent='اكتب كود الطالب لفتح محتوى مساره.';message.className='resource-access-message';}form?.querySelector('[name="query"]')?.focus();};
function filterStudentBanks(){
  const grid=document.getElementById('questionsPageGrid'),input=document.getElementById('studentBankSearch'),count=document.getElementById('studentBankCount');
  if(!grid||!input||!count)return;
  const normalize=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[أإآ]/g,'ا').replace(/[\u064B-\u065F\u0670]/g,'');
  const query=normalize(input.value.trim());let visible=0;
  grid.querySelectorAll('.question-bank-card').forEach(card=>{const show=!query||normalize(card.textContent).includes(query);card.hidden=!show;if(show)visible++;});
  count.textContent=visible+' بنك متاح في النتائج المعروضة';
}
function setupStudentResourcesPage(){
  const form=document.getElementById('studentResourceCodeForm');if(!form)return;
  const input=form.querySelector('[name="query"]'),remember=form.querySelector('[name="rememberCode"]'),button=form.querySelector('button[type="submit"]'),message=document.getElementById('resourceAccessMessage');
  const saved=portalSessionGet(LAST_STUDENT_CODE_KEY);if(saved&&input)input.value=saved;
  form.addEventListener('submit',async event=>{
    event.preventDefault();const code=toEnglishDigits(input?.value||'').trim().toUpperCase();if(!code)return toast('اكتب كود الطالب أولًا');
    portalSessionSet(LAST_STUDENT_CODE_KEY,code);
    if(message){message.hidden=false;message.textContent='جاري التحقق من الكود وتحميل محتوى المسار…';message.className='resource-access-message loading';}
    button?.classList.add('is-loading');if(button)button.disabled=true;
    try{
      if(!window.MFCloud?.getStudentResources)throw new Error('resource-service-unavailable');
      const result=await window.MFCloud.getStudentResources(code);if(!result?.student)throw new Error('not-found');
      currentStudentResources=result;window.setupResourceAccountHeader?.(result.student);portalSessionSet(LAST_STUDENT_CODE_KEY,result.student.studentCode||code);clearLegacyPortalCodeFromUrl();if(message)message.hidden=true;renderUnifiedResourcesPage();
    }catch(error){currentStudentResources=null;renderUnifiedResourcesPage();if(message){message.hidden=false;message.textContent=studentCodeFriendlyError(error,'تعذر فتح المحتوى. تأكد من كود الطالب وحاول مرة أخرى.');message.className='resource-access-message error';}}
    finally{button?.classList.remove('is-loading');if(button)button.disabled=false;}
  });
  const quickCode=toEnglishDigits(new URLSearchParams(location.search).get('code')||saved).trim().toUpperCase();if(quickCode&&!form.dataset.autoLoaded){form.dataset.autoLoaded='true';input.value=quickCode;setTimeout(()=>form.requestSubmit(),140);}
  ['theoryStudentSearch','theoryStudentUnit','theoryStudentState'].forEach(id=>document.getElementById(id)?.addEventListener(id==='theoryStudentSearch'?'input':'change',renderUnifiedResourcesPage));
}
function examAnswerLimit(question){
  return question?.type==='code'?20000:question?.type==='mcq'||question?.type==='truefalse'?4000:5000;
}
function examAnswerIssue(questions,answers){
  for(let index=0;index<questions.length;index++){
    const question=questions[index],answer=String(answers[String(index)]??'');
    if(answer.length>examAnswerLimit(question))return {index,message:`إجابة السؤال ${index+1} تتجاوز ${examAnswerLimit(question)} حرفًا. اختصرها قبل التسليم؛ النسخة الكاملة محفوظة على جهازك.`};
  }
  if(new Blob([JSON.stringify(answers)]).size>64*1024)return {index:null,message:'إجمالي الإجابات يتجاوز 64KB. اختصر بعض الإجابات قبل التسليم؛ نسختك محفوظة على جهازك.'};
  return null;
}

function renderExamQuestionHtml(q,i){
  const written=q.type==='essay'||q.type==='code'||q.type==='fill',options=Array.isArray(q.options)?q.options:[];return `<article class="exam-question-card" data-question-index="${i}"><div class="exam-question-number">السؤال ${i+1} · ${esc(q.mark||1)} درجة</div><h3 class="exam-question-prompt" tabindex="-1" data-assessment-copy="prompt" dir="auto" style="white-space:pre-wrap;unicode-bidi:plaintext;tab-size:4">${homeworkPromptHtml(q.question,q.type==='code')}</h3>${written?`<label class="exam-essay-field"><span>${q.type==='code'?'اكتب الكود':q.type==='fill'?'أكمل الفراغ':'اكتب إجابتك بوضوح'} <small id="examAnswerLimit${i}">حتى ${examAnswerLimit(q)} حرف للسؤال؛ إجمالي الإجابات 64KB.</small></span><textarea name="q${i}" maxlength="${examAnswerLimit(q)}" aria-describedby="examAnswerLimit${i}" rows="${q.type==='code'?10:q.type==='fill'?2:6}" ${q.type==='code'?`dir="ltr" spellcheck="false" data-assessment-code-editor data-code-language="${esc(q.language||'Code')}"`:''} placeholder="${q.type==='code'?'اكتب الكود هنا...':'اكتب إجابتك هنا...'}"></textarea></label>`:`<div class="exam-options">${options.map((o,oi)=>`<label class="exam-option"><input type="radio" name="q${i}" value="${oi}"><span class="exam-option-marker">${esc(q.optionLabels?.[oi]||String(oi+1))}</span><span data-assessment-copy="choice">${esc(o)}</span></label>`).join('')}</div>`}</article>`;
}
function examCairoDateTime(value){const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleString('ar-EG',{timeZone:'Africa/Cairo',dateStyle:'medium',timeStyle:'short'}):'';}
function cleanAnswerLine(line){return String(line||'').replace(/^(answer|correct|الإجابة|الاجابة|الإجابة الصحيحة|الاجابة الصحيحة)\s*[:=：-]?\s*/i,'').trim();}
function parseOptionLine(line){
  const raw=toEnglishDigits(line).trim();
  let m=raw.match(/^([A-Da-dأإابجدهـه]|[1-4])\s*[\)\.\-:：]\s*(.+)$/);
  if(m) return {label:m[1].replace('إ','أ').replace('هـ','ه'), text:m[2].trim()};
  m=raw.match(/^-\s*(.+)$/);
  if(m) return {label:'', text:m[1].trim()};
  return null;
}
function parseExamQuestions(text){
  const lines=toEnglishDigits(text).replace(/\r\n?/g,'\n').split('\n'),questions=[];
  let cursor=0;
  const typePattern=/^(type|النوع)\s*[:=：-]?/i,markPattern=/^(mark|points|الدرجة)\s*[:=：-]?/i,answerPattern=/^(answer|correct|الإجابة|الاجابة|الإجابة الصحيحة|الاجابة الصحيحة)\s*[:=：-]?/i,modelPattern=/^(model|النموذج|الإجابة النموذجية)\s*[:=：-]?/i;
  const findMetadata=start=>{for(let index=start;index<lines.length;index+=1){const current=lines[index].trim();if(!typePattern.test(current))continue;let markIndex=index+1;while(markIndex<lines.length&&!lines[markIndex].trim())markIndex+=1;if(markIndex<lines.length&&markPattern.test(lines[markIndex].trim()))return {typeIndex:index,markIndex};}return null;};
  while(cursor<lines.length&&questions.length<200){
    while(cursor<lines.length&&!lines[cursor].trim())cursor+=1;
    if(cursor>=lines.length)break;
    const metadata=findMetadata(cursor);if(!metadata)break;
    const {typeIndex,markIndex}=metadata;
    const rawQuestionLines=lines.slice(cursor,typeIndex);
    while(rawQuestionLines.length&&!rawQuestionLines[0].trim())rawQuestionLines.shift();
    while(rawQuestionLines.length&&!rawQuestionLines[rawQuestionLines.length-1].trim())rawQuestionLines.pop();
    if(rawQuestionLines.length)rawQuestionLines[0]=rawQuestionLines[0].replace(/^(\s*)س\d*\s*[:\-]?\s*/,'$1');
    const question=rawQuestionLines.join('\n').trim().slice(0,1500);
    const declaredType=lines[typeIndex].trim().replace(typePattern,'').trim().toLowerCase();
    const mark=Math.max(.25,Math.min(1000,Number(lines[markIndex].trim().replace(markPattern,'').trim())||1));
    const choiceType=['mcq','truefalse','اختياري','صح وخطأ','صح أو غلط'].includes(declaredType),optionObjs=[];
    let answer='',modelAnswer='',blockEnd=markIndex+1;
    if(choiceType){
      for(let index=markIndex+1;index<lines.length;index+=1){const trimmed=lines[index].trim();if(!trimmed){blockEnd=index;break;}if(answerPattern.test(trimmed)){answer=cleanAnswerLine(trimmed);blockEnd=index+1;break;}const option=parseOptionLine(lines[index]);if(option)optionObjs.push(option);blockEnd=index+1;}
    }else{
      const candidate=markIndex+1;
      if(candidate<lines.length&&modelPattern.test(lines[candidate].trim())){const firstModelLine=lines[candidate].trim().replace(modelPattern,'').trim();let end=candidate+1;while(end<lines.length&&lines[end].trim())end+=1;modelAnswer=[firstModelLine,...lines.slice(candidate+1,end)].join('\n').trim().slice(0,2000);blockEnd=end;}
    }
    if(choiceType&&optionObjs.length)questions.push({type:declaredType==='truefalse'||declaredType==='صح وخطأ'||declaredType==='صح أو غلط'?'truefalse':'mcq',question,options:optionObjs.slice(0,8).map(o=>o.text),optionLabels:optionObjs.slice(0,8).map(o=>o.label),answer,mark,modelAnswer});
    else questions.push({type:declaredType==='code'||declaredType==='كود'?'code':declaredType==='fill'||declaredType==='أكمل'?'fill':'essay',question,options:[],optionLabels:[],answer:'',mark,modelAnswer});
    cursor=Math.max(blockEnd,markIndex+1);
  }
  return questions.filter(item=>item.question);
}
function hasSubmitted(examId, code){
  const attempts=[...(currentExamStudent?.examAttempts||[]),...(appData.examAttempts||[])];
  return attempts.some(a=>String(a.examId)===String(examId)&&normalizeText(a.studentCode||code)===normalizeText(code)&&a.status!=='started');
}
var currentExamStudent=null;
var currentSecureExams=[];
function examAnswerReviewHTML(attempt,open=false){
  const review=Array.isArray(attempt.review)?attempt.review:[];
  if(!review.length)return '';
  const rows=review.map((answer,index)=>({answer,index}));
  const wrong=rows.filter(({answer})=>answer.correct===false);
  const other=rows.filter(({answer})=>answer.correct!==false);
  const title=attempt.answersRevealed===true?'مراجعة الإجابات ونموذج الحل':'مراجعة الإجابات';
  return `<details class="exam-answer-review"${open?' open':''}>
    <summary>${title}${wrong.length?` · ${wrong.length} إجابة غير صحيحة`:''}</summary>
    ${[...wrong,...other].map(({answer,index})=>{
      const state=answer.correct===true?'correct':answer.correct===false?'wrong':'pending';
      const label=state==='correct'?'إجابة صحيحة':state==='wrong'?'إجابة غير صحيحة':'بانتظار التصحيح';
      const badge=state==='correct'?'good':state==='wrong'?'danger':'warn';
      const marks=answer.awardedMark==null?'':`<small>الدرجة: ${esc(answer.awardedMark)} من ${esc(answer.mark??1)}</small>`;
      return `<div class="exam-review-item ${state}"><span class="badge ${badge}">${label}</span><b>السؤال ${index+1}. ${esc(answer.question)}</b><small>إجابتك: ${esc(String(answer.answer??'').trim()?answer.answer:'بدون إجابة')}</small>${marks}${attempt.answersRevealed===true&&answer.correctAnswer?`<small>الإجابة النموذجية: ${esc(answer.correctAnswer)}</small>`:''}</div>`;
    }).join('')}
    ${attempt.answersRevealed===true?'':'<p class="section-desc">بيانات التصحيح محمية وفق سياسة المدرس. الإجابة النموذجية تظهر إذا سمحت الإدارة.</p>'}
  </details>`;
}
function renderExamPortal(st,exams,submittedAttemptId=''){
  window.setupResourceAccountHeader?.(st);
  const box=document.getElementById('examStudentResult');if(!box)return;
  currentExamStudent=normalizedStudent(st);currentSecureExams=(Array.isArray(exams)?exams:currentSecureExams).filter(ex=>ex&&ex.archived!==true&&ex.active!==false&&ex.published!==false&&(ex.scheduleState||'open')!=='inactive');
  window.TMAccount?.rememberExams(currentExamStudent,currentSecureExams);
  const attempts=(st.examAttempts||[]).slice().sort((a,b)=>String(b.submittedAt||'').localeCompare(String(a.submittedAt||'')));
  const available=currentSecureExams.map(ex=>{
    const done=attempts.some(a=>String(a.examId)===String(ex.id)&&a.status!=='started')&&!ex.allowRetake;
    const draft=readExamDraft(ex.id,st.studentCode);
    const state=ex.scheduleState||'open',blocked=done||state!=='open',label=done?'تم تسليم الامتحان':state==='upcoming'?'ترقّب الامتحان وذاكر ببراعة':state==='closed'?'انتهى الوقت، لم تستطع الامتحان هذه المرة':state==='inactive'?'الامتحان متوقف مؤقتًا':draft?'متابعة الامتحان':'بدء الامتحان';const timeNote=state==='open'&&ex.closeAt?`متاح الآن حتى ${examCairoDateTime(ex.closeAt)}`:state==='upcoming'&&ex.openAt?`يفتح ${examCairoDateTime(ex.openAt)}`:'';
    return `<article class="exam-portal-card ${blocked?'completed':''}"><div class="exam-card-top"><span class="iconbox" data-icon="clipboard"></span><div class="exam-card-badges"><span class="badge">${esc(ex.duration||20)} دقيقة</span><span class="badge">${esc(ex.questionCount||'-')} سؤال</span>${state==='open'?'<span class="badge good">متاح الآن</span>':`<span class="badge warn">${esc(label)}</span>`}</div></div><h3>${esc(ex.title)}</h3><p class="exam-card-schedule">${esc(timeNote||ex.instructions||'اقرأ كل سؤال جيدًا قبل اختيار الإجابة.')}</p>${timeNote&&ex.instructions?`<p class="exam-card-instructions">${esc(ex.instructions)}</p>`:''}${ex.encouragement?`<aside class="exam-card-message" role="note"><span data-icon="sparkles"></span><b>${esc(ex.encouragement)}</b></aside>`:''}${ex.pdfUrl?`<a class="small-btn exam-pdf-link" href="${esc(httpsFileUrl(ex.pdfUrl))}" target="_blank" rel="noopener noreferrer"><span data-icon="file-text"></span> فتح ملف الامتحان PDF</a>`:''}<button class="btn ${blocked?'ghost':'primary'} exam-start-btn" type="button" data-exam-id="${esc(ex.id)}" data-student-code="${esc(st.studentCode)}" ${blocked?'disabled':''}><span data-icon="${done?'user-check':'clipboard'}"></span>${esc(label)}</button></article>`;
  }).join('');
  const resultCards=attempts.length?attempts.map(attempt=>{
    const ready=!window.TMResults.isExamGradePending(attempt),max=Number(attempt.maxScore||100);
    const justSubmitted=Boolean(submittedAttemptId)&&String(attempt.id)===String(submittedAttemptId);
    return `<article class="exam-result-card"${justSubmitted?` data-just-submitted="true" tabindex="-1"`:''}><div><span class="record-eyebrow">${esc(formatPortalDate(attempt.submittedAt))}</span><h4>${esc(attempt.examTitle||'امتحان')}</h4><small>${attempt.assessmentMode==='paper'?'ورقي':'إلكتروني'} · ${attempt.status==='absent'?'غائب عن الامتحان':ready?'تم التصحيح الآمن على الخادم':'قيد التصحيح'}</small>${examAnswerReviewHTML(attempt,justSubmitted)}</div><strong class="score-pill ${ready?scoreClass((Number(attempt.score)/max)*100):'warn'}">${attempt.status==='absent'?'غائب عن الامتحان':ready?`${esc(attempt.score)} من ${esc(max)} — ${esc(Math.round(Number(attempt.score)/max*100))}%`:'قيد التصحيح'}</strong></article>`;
  }).join(''):'<div class="portal-empty"><span class="iconbox" data-icon="bar-chart"></span><h3>لا توجد محاولات بعد</h3><p>ستظهر نتائجك هنا بعد التسليم.</p></div>';
  box.innerHTML=`<section class="exam-student-banner"><span class="student-avatar">${esc(String(st.name||'ط').trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join(''))}</span><div><small>اختبارات الطالب</small><h2>${esc(st.name)}</h2><p>${esc(st.grade||'')} <span>•</span> ${esc(st.studentCode)}</p></div></section><div class="exam-security-note"><span data-icon="user-check"></span><div><b>التصحيح مؤمّن</b><small>الإجابات النموذجية تظل محمية، ويتم التصحيح تلقائيًا وبأمان بعد التسليم.</small></div></div><div class="exam-portal-section"><div class="student-panel-title"><div><span class="kicker"><span data-icon="clipboard"></span> المتاح الآن</span><h3>الاختبارات المتاحة</h3></div><span class="badge">${currentSecureExams.length} امتحان</span></div><div class="exam-portal-grid">${available||'<div class="portal-empty"><span class="iconbox" data-icon="clipboard"></span><h3>لا توجد اختبارات حاليًا</h3><p>ستظهر اختبارات مسارك هنا فور نشرها.</p></div>'}</div></div><div class="exam-portal-section"><div class="student-panel-title"><div><span class="kicker"><span data-icon="bar-chart"></span> النتائج</span><h3>سجل الاختبارات</h3></div><span class="badge good">${attempts.length} محاولة</span></div><div class="exam-results-grid">${resultCards}</div></div>`;
  if(document.body.classList.contains('tm-account-active'))box.querySelector('.exam-student-banner')?.remove();
  box.querySelectorAll('.exam-start-btn').forEach(btn=>btn.addEventListener('click',()=>window.startExam(btn.dataset.examId,btn.dataset.studentCode,btn)));
  hydrateIcons();
  const submittedCard=box.querySelector('[data-just-submitted]');
  if(submittedCard){
    submittedCard.focus({preventScroll:true});
    submittedCard.scrollIntoView({block:'start'});
  }
  const resumableExam=currentSecureExams.find(ex=>{const saved=readExamDraft(ex.id,st.studentCode);return (ex.scheduleState||'open')==='open'&&saved?.sessionId&&Array.isArray(saved.questions)&&Number(saved.expiresAt)>examClockNow(saved);});
  if(resumableExam&&!document.body.classList.contains('exam-open')&&!window.__tmExamResumeScheduled){window.__tmExamResumeScheduled=true;setTimeout(()=>{window.__tmExamResumeScheduled=false;if(!document.body.classList.contains('exam-open'))window.startExam(resumableExam.id,st.studentCode);},180);}
}
function setupExamsPage(){
  const form=document.getElementById('examCodeForm');if(!form)return;
  const input=form.querySelector('[name="query"]');const saved=portalSessionGet(LAST_EXAM_CODE_KEY)||portalSessionGet(LAST_STUDENT_CODE_KEY);
  if(saved&&input)input.value=saved;
  form.addEventListener('submit',async e=>{
    e.preventDefault();const code=toEnglishDigits(input.value).trim().toUpperCase();const box=document.getElementById('examStudentResult');const button=form.querySelector('button[type="submit"]');
    if(!code)return;portalSessionSet(LAST_EXAM_CODE_KEY,code);portalSessionSet(LAST_STUDENT_CODE_KEY,code);
    box.innerHTML='<div class="skeleton" style="height:180px"></div>';button?.classList.add('is-loading');if(button)button.disabled=true;
    try{
      const dashboard=await window.MFCloud?.getExamDashboard?.(code);
      if(!dashboard?.student)throw new Error('not-found');
      clearLegacyPortalCodeFromUrl();
      renderExamPortal(dashboard.student,dashboard.exams||[]);
    }catch(err){const offlineDraft=findExamDraftForStudent(code);if(offlineDraft){currentSecureExams=[offlineDraft.exam||{id:offlineDraft.examId,title:'امتحان محفوظ',scheduleState:'open'}];currentExamStudent={studentCode:code,name:'الطالب',examAttempts:[]};renderExamPortal(currentExamStudent,currentSecureExams);toast('تمت استعادة المحاولة المحفوظة على الجهاز، والوقت مستمر حسب الخادم.');}else{box.innerHTML=`<div class="portal-empty"><span class="iconbox" data-icon="search"></span><h3>تعذر فتح الاختبارات</h3><p>${esc(studentCodeFriendlyError(err,'تأكد من كود الطالب واتصال الإنترنت ثم حاول مرة أخرى.'))}</p></div>`;hydrateIcons();}}
    finally{button?.classList.remove('is-loading');if(button)button.disabled=false;}
  });
  const quickCode=toEnglishDigits(new URLSearchParams(location.search).get('code')||saved).trim().toUpperCase();
  if(quickCode&&!form.dataset.autoLoaded){form.dataset.autoLoaded='true';input.value=quickCode;setTimeout(()=>form.requestSubmit(),120);}
}
function examDraftKey(examId,studentCode){return `${EXAM_DRAFT_PREFIX}${String(examId).replace(/[^\w-]/g,'_')}_${String(studentCode).replace(/[^\w-]/g,'_')}`;}
function readExamDraft(examId,studentCode){try{return JSON.parse(portalSessionGet(examDraftKey(examId,studentCode))||'null');}catch(e){return null;}}
function saveExamDraft(examId,studentCode,draft){return portalSessionSet(examDraftKey(examId,studentCode),JSON.stringify(draft));}
function clearExamDraft(examId,studentCode){portalSessionRemove(examDraftKey(examId,studentCode));}
function examClockNow(draft){return Date.now()+Number(draft?.serverOffset||0);}
function findExamDraftForStudent(studentCode){try{for(let i=0;i<sessionStorage.length;i+=1){const key=sessionStorage.key(i)||'';if(!key.startsWith(EXAM_DRAFT_PREFIX))continue;const draft=JSON.parse(sessionStorage.getItem(key)||'null');if(normalizeText(draft?.studentCode)===normalizeText(studentCode)&&draft?.sessionId&&Array.isArray(draft.questions)&&Number(draft.expiresAt)>examClockNow(draft))return draft;}}catch(_){ }return null;}
async function openSecureExam(examId,studentCode){
  const metadata=currentSecureExams.find(e=>String(e.id)===String(examId));
  const st=(currentExamStudent&&normalizeText(currentExamStudent.studentCode)===normalizeText(studentCode)?currentExamStudent:null)||{studentCode};
  if(!metadata)return toast('الامتحان غير متاح. أعد إدخال كود الطالب.');
  let draft=readExamDraft(examId,studentCode);
  const validDraft=draft&&draft.sessionId&&Array.isArray(draft.questions)&&Number(draft.expiresAt)>examClockNow(draft);
  if(!validDraft){
    toast('جاري تجهيز جلسة الامتحان الآمنة...');
    try{
      const session=await window.MFCloud?.startSecureExam?.(examId,studentCode);
      if(!session?.sessionId||!Array.isArray(session.questions))throw new Error('Secure session unavailable');
      if(draft?.sessionId&&draft.sessionId!==session.sessionId)portalSessionSet(examDraftKey(examId,studentCode)+'_history_'+draft.sessionId,JSON.stringify(draft));
      draft={examId:String(examId),studentCode:String(studentCode),sessionId:session.sessionId,questions:session.questions,exam:session.exam||metadata,answers:session.draft?.answers||{},startedAt:session.startedAt,expiresAt:Number(session.expiresAt),current:Number(session.draft?.current||0),revision:Number(session.draft?.revision||0),serverOffset:Number(session.serverNow||Date.now())-Date.now()};
      saveExamDraft(examId,studentCode,draft);
    }catch(err){return toast(firebaseFriendlyError(err,'تعذر بدء الامتحان الآن. حدّث الصفحة وحاول مرة أخرى.'));}
  }
  const ex=draft.exam||metadata,qs=draft.questions;
  if(!qs.length)return toast('الامتحان لا يحتوي على أسئلة صالحة');
  const overlay=document.getElementById('examOverlay'),box=document.getElementById('examBox'),previousFocus=document.activeElement;overlay.classList.add('show');overlay.setAttribute('aria-hidden','false');document.body.classList.add('exam-open');window.__tmExamInProgress=true;
  const examMapHtml=qs.map((_,index)=>`<button type="button" data-exam-question="${index}" aria-label="الانتقال إلى السؤال ${index+1}">${index+1}</button>`).join('');
  box.innerHTML=`<div class="exam-app-shell ${ex.encouragement?'has-teacher-message':''}"><header class="exam-app-header"><div class="exam-title-wrap"><span class="record-eyebrow">${esc(st.name||'الطالب')}</span><h2 id="examDialogTitle">${esc(ex.title)}</h2>${ex.pdfUrl?`<a class="exam-live-pdf" href="${esc(httpsFileUrl(ex.pdfUrl))}" target="_blank" rel="noopener noreferrer"><span data-icon="file-text"></span> فتح PDF</a>`:''}</div><div class="exam-header-actions"><div class="exam-timer" id="examTimer" role="timer" aria-label="الوقت المتبقي"><span data-icon="calendar"></span><b>--:--</b></div><button class="exam-save-exit" id="examExitBtn" type="button" aria-label="حفظ الامتحان والخروج"><span data-icon="external-link"></span><span>حفظ وخروج</span></button></div></header>${ex.encouragement?`<aside class="exam-teacher-message" id="examTeacherMessage" role="note"><span class="exam-teacher-message-icon" data-icon="sparkles"></span><p><small>رسالة من م. عمرو</small><strong>${esc(ex.encouragement)}</strong></p></aside>`:''}<div class="exam-progress-wrap"><div><b id="examProgressLabel">السؤال 1 من ${qs.length}</b></div><div class="progress"><span id="examProgressBar" style="width:${100/qs.length}%"></span></div><div class="exam-progress-actions"><span class="exam-connection-status" id="examConnectionStatus" role="status"></span><button class="exam-review-toggle" id="examReviewToggle" type="button" aria-pressed="false">☆ علّم للمراجعة</button></div><nav class="exam-question-map" id="examQuestionMap" aria-label="خريطة أسئلة الامتحان">${examMapHtml}</nav></div><form id="liveExamForm" novalidate><div id="examQuestionStage"></div><footer class="exam-navigation"><small id="examSaveStatus" role="status">يتم حفظ الإجابات تلقائيًا على جهازك</small><button class="btn ghost" id="examPrevBtn" type="button"><span aria-hidden="true">→</span> السابق</button><button class="btn primary" id="examNextBtn" type="button">السؤال التالي <span aria-hidden="true">←</span></button><button class="btn exam-final-submit" id="examSubmitBtn" type="submit"><span data-icon="send"></span> تسليم الامتحان</button></footer></form></div>`;
  hydrateIcons();
  setupAssessmentCopyGuard();
  const stage=box.querySelector('#examQuestionStage'),form=box.querySelector('#liveExamForm'),next=box.querySelector('#examNextBtn'),prev=box.querySelector('#examPrevBtn'),submit=box.querySelector('#examSubmitBtn'),exit=box.querySelector('#examExitBtn'),questionMap=box.querySelector('#examQuestionMap'),reviewToggle=box.querySelector('#examReviewToggle'),connectionStatus=box.querySelector('#examConnectionStatus');
  let current=Math.min(Math.max(Number(draft.current||0),0),qs.length-1),finished=false,timeExpired=false,timer=null,serverSaveTimer=null,autoSubmitRetryTimer=null,lastServerSnapshot='',autoSubmitTriggered=false;
  draft.reviewFlags=draft.reviewFlags&&typeof draft.reviewFlags==='object'?draft.reviewFlags:{};
  const isAnswered=index=>String(draft.answers?.[String(index)]??'').trim()!=='';
  const answeredCount=()=>Object.values(draft.answers||{}).filter(v=>String(v??'').trim()!=='').length;
  const updateConnectivity=()=>{const online=navigator.onLine!==false;connectionStatus.textContent=online?'● متصل':'● بدون اتصال';connectionStatus.classList.toggle('offline',!online);return online;};
  const updateQuestionMap=()=>{questionMap.querySelectorAll('[data-exam-question]').forEach(button=>{const index=Number(button.dataset.examQuestion),answered=isAnswered(index),flagged=draft.reviewFlags[String(index)]===true;button.classList.toggle('current',index===current);button.classList.toggle('answered',answered);button.classList.toggle('review',flagged);button.setAttribute('aria-current',index===current?'step':'false');button.setAttribute('aria-label',`السؤال ${index+1}${answered?' — تمت الإجابة':' — بدون إجابة'}${flagged?' — معلّم للمراجعة':''}`);});const flagged=draft.reviewFlags[String(current)]===true;reviewToggle.classList.toggle('active',flagged);reviewToggle.setAttribute('aria-pressed',String(flagged));reviewToggle.textContent=flagged?'★ إلغاء علامة المراجعة':'☆ علّم للمراجعة';};
  const examServerSnapshot=()=>JSON.stringify({answers:draft.answers,current});
  const persistServerDraft=async()=>{if(finished||!window.MFCloud?.saveSecureExamProgress)return false;const issue=examAnswerIssue(qs,draft.answers);if(issue){const status=box.querySelector('#examSaveStatus');if(status)status.textContent=issue.message;return false;}const snapshot=examServerSnapshot();if(snapshot===lastServerSnapshot)return true;lastServerSnapshot='';const revision=draft.revision=Math.max(0,Number(draft.revision||0))+1;const isCurrent=()=>!finished&&draft.revision===revision&&examServerSnapshot()===snapshot;try{const saved=await window.MFCloud.saveSecureExamProgress(draft.sessionId,studentCode,draft.answers,current,revision);if(!isCurrent()||saved?.submitted||(readExamDraft(examId,studentCode)?.sessionId&&readExamDraft(examId,studentCode).sessionId!==draft.sessionId))return false;if(saved?.saved!==true){const status=box.querySelector('#examSaveStatus');if(status)status.textContent='لم يؤكد الخادم حفظ هذه النسخة — أعد المحاولة';return false;}lastServerSnapshot=snapshot;if(saved?.serverNow)draft.serverOffset=Number(saved.serverNow)-Date.now();const localSaved=saveExamDraft(examId,studentCode,draft);updateConnectivity();const status=box.querySelector('#examSaveStatus');if(status)status.textContent=`${localSaved?'محفوظ على الجهاز والخادم':'محفوظ على الخادم'} • ${answeredCount()} من ${qs.length}`;return true;}catch(error){if(!isCurrent())return false;connectionStatus.textContent='● تعذر الاتصال';connectionStatus.classList.add('offline');const status=box.querySelector('#examSaveStatus');const local=readExamDraft(examId,studentCode);if(status)status.textContent=local?.sessionId===draft.sessionId&&JSON.stringify(local.answers)===JSON.stringify(draft.answers)?'محفوظ على الجهاز — سيُعاد الحفظ على الخادم عند عودة الاتصال':'تعذر الحفظ على الجهاز والخادم — أبقِ الامتحان مفتوحًا وأعد المحاولة';return false;}};
  const scheduleServerSave=()=>{clearTimeout(serverSaveTimer);serverSaveTimer=setTimeout(persistServerDraft,1200);};
  const persistDraft=()=>{draft.current=current;const localSaved=saveExamDraft(examId,studentCode,draft);scheduleServerSave();updateQuestionMap();const status=box.querySelector('#examSaveStatus');if(status){status.textContent=examAnswerIssue(qs,draft.answers)?.message||(localSaved?`تم الحفظ على الجهاز • ${answeredCount()} من ${qs.length}`:'تعذر الحفظ على هذا الجهاز — أبقِ الامتحان مفتوحًا لحين تأكيد الحفظ على الخادم');status.classList.add('saved');setTimeout(()=>status?.classList.remove('saved'),700);}};
  const saveVisibleAnswer=()=>{const q=qs[current];if(q.type==='mcq'||q.type==='truefalse'){const checked=form.querySelector(`input[name="q${current}"]:checked`);draft.answers[String(current)]=checked?checked.value:'';}else{draft.answers[String(current)]=form.elements[`q${current}`]?.value||'';}persistDraft();};
  const resetQuestionScroll=()=>{if(typeof stage.scrollTo==='function')stage.scrollTo({top:0,left:0,behavior:'auto'});else stage.scrollTop=0;};
  const renderCurrent=()=>{stage.innerHTML=renderExamQuestionHtml(qs[current],current);resetQuestionScroll();const stored=draft.answers[String(current)];if((qs[current].type==='mcq'||qs[current].type==='truefalse')&&stored!==undefined&&stored!==''){const radio=stage.querySelector(`input[value="${CSS.escape(String(stored))}"]`);if(radio)radio.checked=true;}else if(stored!==undefined){const area=stage.querySelector('textarea');if(area)area.value=stored;}enhanceAssessmentCode(stage);stage.querySelectorAll('input').forEach(el=>el.addEventListener('change',saveVisibleAnswer));stage.querySelectorAll('textarea').forEach(el=>el.addEventListener('input',saveVisibleAnswer));box.querySelector('#examProgressLabel').textContent=`السؤال ${current+1} من ${qs.length}`;box.querySelector('#examProgressBar').style.width=`${Math.round((current+1)/qs.length*100)}%`;prev.disabled=current===0;next.hidden=current===qs.length-1;submit.hidden=current!==qs.length-1;persistDraft();requestAnimationFrame(()=>stage.querySelector('.exam-question-prompt')?.focus({preventScroll:true}));};
  next.addEventListener('click',()=>{saveVisibleAnswer();current++;renderCurrent();});
  prev.addEventListener('click',()=>{saveVisibleAnswer();if(current>0){current--;renderCurrent();}});
  questionMap.addEventListener('click',event=>{const button=event.target.closest('[data-exam-question]');if(!button||timeExpired)return;saveVisibleAnswer();current=Math.min(Math.max(Number(button.dataset.examQuestion),0),qs.length-1);renderCurrent();});
  reviewToggle.addEventListener('click',()=>{draft.reviewFlags[String(current)]=draft.reviewFlags[String(current)]!==true;persistDraft();});
  const pageHideSave=()=>{if(!finished){try{saveVisibleAnswer();}catch(_){ }}};
  const unloadGuard=event=>{if(finished)return;pageHideSave();event.preventDefault();event.returnValue='';};
  const examKeydown=event=>{if(event.key==='Escape'&&!finished){event.preventDefault();exit.click();}};
  const onlineHandler=()=>{updateConnectivity();persistServerDraft();},offlineHandler=updateConnectivity;
  window.addEventListener('pagehide',pageHideSave);window.addEventListener('beforeunload',unloadGuard);window.addEventListener('online',onlineHandler);window.addEventListener('offline',offlineHandler);
  document.addEventListener('keydown',examKeydown);
  const closeExamShell=()=>{clearInterval(timer);clearTimeout(serverSaveTimer);clearTimeout(autoSubmitRetryTimer);window.removeEventListener('pagehide',pageHideSave);window.removeEventListener('beforeunload',unloadGuard);window.removeEventListener('online',onlineHandler);window.removeEventListener('offline',offlineHandler);document.removeEventListener('keydown',examKeydown);window.__tmExamInProgress=false;overlay.classList.remove('show');overlay.setAttribute('aria-hidden','true');document.body.classList.remove('exam-open');previousFocus?.focus?.({preventScroll:true});};
  exit.addEventListener('click',async()=>{if(exit.disabled)return;saveVisibleAnswer();const issue=examAnswerIssue(qs,draft.answers);if(issue)return toast(issue.message);if(!confirm('سيتم حفظ إجاباتك والوقت سيستمر. هل تريد الخروج؟'))return;exit.disabled=true;try{const synced=await persistServerDraft();const local=readExamDraft(examId,studentCode);if(!synced&&(!local||local.sessionId!==draft.sessionId||JSON.stringify(local.answers)!==JSON.stringify(draft.answers)))return toast('تعذر تأكيد حفظ الإجابات على الجهاز والخادم. أبقِ الامتحان مفتوحًا وأعد المحاولة.');if(!synced&&!confirm('تعذر تأكيد الحفظ على الخادم. الإجابات محفوظة على هذا الجهاز فقط. هل تريد الخروج مع الاحتفاظ بها هنا؟'))return;closeExamShell();toast(synced?'تم حفظ المحاولة على الخادم، يمكنك متابعتها قبل انتهاء الوقت':'المحاولة محفوظة على هذا الجهاز فقط — افتحها من نفس الجهاز وأعد الاتصال قبل انتهاء الوقت');}finally{exit.disabled=false;}});
  const lockExpiredExam=()=>{timeExpired=true;form.querySelectorAll('input,textarea').forEach(control=>control.disabled=true);questionMap.querySelectorAll('button').forEach(button=>button.disabled=true);reviewToggle.disabled=true;prev.disabled=true;next.disabled=true;exit.disabled=true;submit.hidden=false;submit.textContent='إعادة محاولة التسليم';};
  const finish=async(force=false)=>{if(finished||(force&&autoSubmitTriggered))return;if(force){autoSubmitTriggered=true;saveVisibleAnswer();lockExpiredExam();}else saveVisibleAnswer();const issue=examAnswerIssue(qs,draft.answers);if(issue){const status=box.querySelector('#examSaveStatus');if(status)status.textContent=issue.message;if(force||timeExpired){clearInterval(timer);submit.disabled=true;submit.textContent='الإجابات محفوظة — راجع المدرس';}else if(Number.isInteger(issue.index)){current=issue.index;renderCurrent();}toast(issue.message);return;}const firstMissing=qs.findIndex((q,i)=>String(draft.answers[String(i)]??'').trim()==='');if(firstMissing>=0&&!force&&!timeExpired){current=firstMissing;renderCurrent();return toast(`أجب عن السؤال ${firstMissing+1} قبل التسليم`);}if(!force&&!timeExpired&&!confirm('هل أنت متأكد من تسليم الامتحان؟ لن تستطيع تعديل الإجابات بعد التسليم.'))return;finished=true;clearInterval(timer);clearTimeout(serverSaveTimer);submit.disabled=true;submit.classList.add('is-loading');let committedResult=null;try{const result=await submitExamAttempt(draft.sessionId,st,{...draft.answers});committedResult=result;if(readExamDraft(examId,studentCode)?.sessionId===draft.sessionId)clearExamDraft(examId,studentCode);closeExamShell();currentExamStudent.examAttempts=[...(currentExamStudent.examAttempts||[]).filter(attempt=>String(attempt.id)!==String(result.id)),result];renderExamPortal(currentExamStudent,currentSecureExams,result.id);toast('تم تسليم الامتحان بنجاح ولا يمكن فتحه مرة أخرى');}catch(err){if(committedResult){closeExamShell();toast('تم تسليم الامتحان وحفظ النتيجة. حدّث الصفحة لعرضها.');return;}finished=false;submit.disabled=false;submit.classList.remove('is-loading');autoSubmitTriggered=false;if(!timeExpired){timer=setInterval(updateTimer,1000);updateTimer();}else{submit.hidden=false;}toast(firebaseFriendlyError(err,timeExpired?'انتهى الوقت وإجاباتك مقفلة ومحفوظة. اضغط إعادة محاولة التسليم، أو راجع المدرس لو انتهت مهلة التسليم.':'تعذر تسليم الامتحان. إجاباتك ما زالت محفوظة.'));}};
  form.addEventListener('submit',e=>{e.preventDefault();finish(timeExpired);});
  const updateTimer=()=>{const left=Math.max(0,Number(draft.expiresAt)-examClockNow(draft));const total=Math.ceil(left/1000),m=Math.floor(total/60),sec=total%60,timerBox=box.querySelector('#examTimer'),timerEl=timerBox?.querySelector('b');if(timerEl)timerEl.textContent=`${m}:${String(sec).padStart(2,'0')}`;timerBox?.classList.toggle('warn',total>60&&total<=300);timerBox?.classList.toggle('danger',total<=60);if(left<=0&&!autoSubmitTriggered)finish(true);};
  timer=setInterval(updateTimer,1000);updateConnectivity();renderCurrent();updateTimer();
}
const examStartRequests=new Map();
window.startExam=function(examId,studentCode,triggerButton){
  const key=`${String(examId)}:${normalizeText(studentCode)}`,existing=examStartRequests.get(key);
  if(existing)return existing;
  const buttons=[...document.querySelectorAll('.exam-start-btn')].filter(button=>String(button.dataset.examId)===String(examId)&&normalizeText(button.dataset.studentCode)===normalizeText(studentCode));
  if(triggerButton&&!buttons.includes(triggerButton))buttons.push(triggerButton);
  buttons.forEach(button=>{button.disabled=true;button.classList.add('is-loading');button.setAttribute('aria-busy','true');});
  const request=Promise.resolve().then(()=>openSecureExam(examId,studentCode)).finally(()=>{
    examStartRequests.delete(key);
    buttons.forEach(button=>{if(!button.isConnected)return;button.disabled=false;button.classList.remove('is-loading');button.removeAttribute('aria-busy');});
  });
  examStartRequests.set(key,request);
  return request;
};
async function submitExamAttempt(sessionId,st,answers){
  if(!window.MFCloud?.submitSecureExam)throw new Error('Secure submit function unavailable');
  const result=await window.MFCloud.submitSecureExam(sessionId,st.studentCode||st.code,answers);
  if(!result||typeof result.id!=='string'||!result.id)throw new Error('لم يتم تأكيد نتيجة التسليم من الخادم. إجاباتك محفوظة؛ أعد المحاولة.');
  toast(result?.needsManualReview?'تم التسليم وينتظر تصحيح المدرس':'تم التسليم والتصحيح بأمان');
  return result;
}

function setupContact(){const a=document.getElementById('teacherWhatsapp'); if(a) a.href=whatsappLink(appData.settings?.teacherPhone||TEACHER_WHATSAPP,'مرحبًا م. عمرو خالد، أريد الاستفسار عن الحجز.');}
function setupAdminLink(){document.querySelectorAll('a[href="teacher-login.html"]').forEach(a=>a.remove());}
var studentQrScanner=null,studentQrStream=null,studentQrDecoded=false;
window.startStudentScanner=async function(){
  const box=document.getElementById('qrScannerBox'),reader=document.getElementById('studentQrReader'),video=document.getElementById('qrScannerVideo');
  if(!box||!reader||!video)return;
  if(!window.isSecureContext&&!/^(localhost|127\.0\.0\.1)$/.test(location.hostname))return toast('الكاميرا تحتاج فتح الموقع من رابط HTTPS الآمن');
  await window.stopStudentScanner();studentQrDecoded=false;box.hidden=false;reader.innerHTML='<p class="section-desc">جاري تجهيز الكاميرا…</p>';
  const decoded=async value=>{if(studentQrDecoded)return;studentQrDecoded=true;const input=document.getElementById('studentQuery');if(input)input.value=toEnglishDigits(value).trim().toUpperCase();await window.stopStudentScanner();document.getElementById('studentSearchForm')?.requestSubmit();};
  try{
    await ensureQrScannerLibrary();
    reader.innerHTML='';
    if(typeof window.Html5Qrcode==='function'){
      video.hidden=true;reader.hidden=false;studentQrScanner=new window.Html5Qrcode('studentQrReader');
      await startCompatibleQrCamera(studentQrScanner,decoded,240);
      toast('وجّه الكاميرا على QR الطالب');return;
    }
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('camera-unavailable');
    reader.hidden=true;video.hidden=false;studentQrStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});video.srcObject=studentQrStream;await video.play();
    if(!('BarcodeDetector' in window))throw new Error('scanner-unavailable');
    const detector=new BarcodeDetector({formats:['qr_code']});
    const loop=async()=>{if(box.hidden||studentQrDecoded)return;const codes=await detector.detect(video).catch(()=>[]);if(codes.length)return decoded(codes[0].rawValue);setTimeout(loop,250);};
    toast('وجّه الكاميرا على QR الطالب');loop();
  }catch(error){
    console.warn('Student QR scanner failed to start.',error);await window.stopStudentScanner();box.hidden=false;reader.hidden=false;reader.innerHTML=`<p class="section-desc">${esc(cameraStartMessage(error))}</p><button class="btn ghost small" type="button" onclick="startStudentScanner()">إعادة المحاولة</button>`;toast(cameraStartMessage(error));
  }
};
window.stopStudentScanner=async function(){
  const box=document.getElementById('qrScannerBox'),video=document.getElementById('qrScannerVideo'),reader=document.getElementById('studentQrReader');
  try{if(studentQrScanner){await studentQrScanner.stop();studentQrScanner.clear();}}catch(error){}
  studentQrScanner=null;(studentQrStream?.getTracks?.()||[]).forEach(track=>track.stop());studentQrStream=null;
  if(video?.srcObject)video.srcObject.getTracks().forEach(track=>track.stop());if(video){video.srcObject=null;video.hidden=true;}if(reader)reader.innerHTML='';if(box)box.hidden=true;
};
function setupActiveNavigation(){
  const mobileNav=document.querySelector('.mobile-bottom');
  document.body.classList.toggle('mobile-nav-active',!!mobileNav);
  const update=()=>{
    const currentFile=location.pathname.split('/').pop()||'index.html';
    const currentHash=location.hash||'';
    document.querySelectorAll('.navlinks a,.mobile-bottom a').forEach(a=>{
      const url=new URL(a.getAttribute('href')||'',location.href);
      const linkFile=url.pathname.split('/').pop()||'index.html';
      const sameFile=linkFile===currentFile;
      const alias=currentFile==='learning-path.html'?'#tracks':null;
      const active=url.origin===location.origin&&((sameFile&&(url.hash?url.hash===currentHash:!currentHash))||(!currentHash&&linkFile==='index.html'&&alias===url.hash));
      a.classList.toggle('active',active);
      if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    });
  };
  update();
  window.addEventListener('hashchange',update);
}
function bindLocalizedDigits(){
  if(window.__mfLocalizedDigitsBound)return;window.__mfLocalizedDigitsBound=true;
  const digitsOnly=input=>input.matches('[data-digits-only],[inputmode="numeric"],[inputmode="tel"],input[type="tel"],input[type="number"]');
  document.addEventListener('beforeinput',event=>{
    const input=event.target;if(!(input instanceof HTMLInputElement)||event.data===null)return;
    // Signed amounts retain their exact text until explicit validation at submit.
    if(input.matches('[data-signed-integer]'))return;
    const converted=toEnglishDigits(event.data),cleaned=digitsOnly(input)?converted.replace(/\D/g,''):converted;
    if(digitsOnly(input)&&!cleaned){event.preventDefault();return;}
    if(cleaned===event.data)return;
    event.preventDefault();
    if(input.type==='number'){input.value=`${input.value||''}${cleaned}`;input.dispatchEvent(new Event('input',{bubbles:true}));return;}
    if(typeof input.setRangeText!=='function')return;
    try{const start=input.selectionStart??input.value.length,end=input.selectionEnd??start;input.setRangeText(cleaned,start,end,'end');input.dispatchEvent(new Event('input',{bubbles:true}));}catch(_){ }
  });
  document.addEventListener('input',event=>{
    const input=event.target;if(!(input instanceof HTMLInputElement)||input.matches('[data-signed-integer]'))return;
    let converted=toEnglishDigits(input.value);if(digitsOnly(input))converted=converted.replace(/\D/g,'');if(converted!==input.value)input.value=converted;
  });
}
function registerServiceWorker(){
  if(!('serviceWorker' in navigator)||location.protocol==='file:')return;
  const localDevelopment=['localhost','127.0.0.1','0.0.0.0'].includes(location.hostname);
  if(localDevelopment){
    // A worker left by an older local preview can serve offline.html for valid
    // student/parent links. Development does not need offline caching.
    Promise.all([
      navigator.serviceWorker.getRegistrations().then(rows=>Promise.all(rows.map(row=>row.unregister()))),
      'caches' in window?caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('technominds-')).map(key=>caches.delete(key)))):Promise.resolve()
    ]).catch(()=>{});
    return;
  }
  window.addEventListener('load',async()=>{
    try{
      const registration=await navigator.serviceWorker.register('/service-worker.js',{updateViaCache:'none'});
      await registration.update().catch(()=>{});
      const notifyUpdate=()=>toast('تحديث جديد جاهز؛ احفظ عملك ثم أغلق تبويبات المنصة وأعد فتحها.');
      if(registration.waiting)notifyUpdate();
      registration.addEventListener('updatefound',()=>{const worker=registration.installing;worker?.addEventListener('statechange',()=>{if(worker.state==='installed'&&navigator.serviceWorker.controller)notifyUpdate();});});
    }catch(_){ }
  });
  // Never reload an open document on controller change. A new navigation
  // receives the new shell after the old tabs close.
}
function setupPWAInstall(){
  const button=document.getElementById('installAppButton');
  window.TechnoMindsInstall?.bind(button,()=>toast('يمكنك تثبيت الموقع من قائمة المتصفح'));
}
function setupClientErrorReporting(){const report=(kind,event={})=>{const allowed=['Error','TypeError','ReferenceError','SyntaxError','RangeError','URIError','EvalError','UnhandledRejection'];const payload={kind:allowed.includes(kind)?kind:'Error',page:location.pathname,line:Number(event.lineno)||0,column:Number(event.colno)||0};window.MFCloud?.reportClientError?.(payload).catch(()=>{});};window.addEventListener('error',event=>report(event.error?.name||'Error',event));window.addEventListener('unhandledrejection',()=>report('UnhandledRejection'));}

function setupMotionReveal(){const items=[...document.querySelectorAll('main section,.app-service-card,.path-stage,.certificate-card')].filter(item=>!item.matches('.tm-reference-hero,.tm-learning-areas,.tm-reference-tracks,.tm-reference-stats'));items.forEach((item,index)=>{item.classList.add('tm-reveal');item.style.setProperty('--reveal-delay',`${Math.min(index%6,5)*45}ms`);});if(!('IntersectionObserver'in window)||matchMedia('(prefers-reduced-motion: reduce)').matches){items.forEach(item=>item.classList.add('is-visible'));return;}const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){entry.target.classList.add('is-visible');observer.unobserve(entry.target);}}),{rootMargin:'0px 0px -6% 0px',threshold:.08});items.forEach(item=>observer.observe(item));}
function setupAccessibleDialogs(){
  const dialogs=[...document.querySelectorAll('[id*="Modal"],.modal,[role="dialog"]')];
  let active=null,returnFocus=null;
  const focusable=dialog=>[...dialog.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(node=>!node.hidden&&node.offsetParent!==null);
  const activate=dialog=>{if(active===dialog)return;active=dialog;returnFocus=document.activeElement;dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('tabindex','-1');document.body.classList.add('dialog-open');requestAnimationFrame(()=>{(focusable(dialog)[0]||dialog).focus();});};
  const deactivate=dialog=>{if(active!==dialog)return;active=null;document.body.classList.remove('dialog-open');if(returnFocus?.isConnected)returnFocus.focus();returnFocus=null;};
  dialogs.forEach(dialog=>{if(!dialog.getAttribute('aria-label')&&!dialog.getAttribute('aria-labelledby')){const title=dialog.querySelector('h1,h2,h3');if(title){if(!title.id)title.id=`dialog-title-${dialog.id||Math.random().toString(36).slice(2)}`;dialog.setAttribute('aria-labelledby',title.id);}else dialog.setAttribute('aria-label','نافذة حوار');}const observer=new MutationObserver(()=>{dialog.hidden?deactivate(dialog):activate(dialog);});observer.observe(dialog,{attributes:true,attributeFilter:['hidden','class']});if(!dialog.hidden)activate(dialog);});
  document.addEventListener('keydown',event=>{if(!active)return;if(event.key==='Escape'){event.preventDefault();const close=active.querySelector('[data-dialog-close],.modal-close,[onclick*="close" i]');if(close)close.click();else active.hidden=true;return;}if(event.key==='Tab'){const items=focusable(active);if(!items.length){event.preventDefault();active.focus();return;}const first=items[0],last=items[items.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}});
  document.querySelectorAll('input,select,textarea').forEach(control=>{if(control.type==='hidden'||control.getAttribute('aria-label')||control.getAttribute('aria-labelledby'))return;const label=control.id?document.querySelector(`label[for="${CSS.escape(control.id)}"]`):control.closest('label');if(!label)control.setAttribute('aria-label',control.placeholder||control.name||'حقل إدخال');});
}
function setupPublicWorkflows(){
  const workflows=[...document.querySelectorAll('details[data-public-workflow]')];if(!workflows.length||window.__tmPublicWorkflowsBound)return;window.__tmPublicWorkflowsBound=true;
  const openHash=hash=>{let id;try{id=decodeURIComponent(String(hash||'').slice(1));}catch{return;}const target=workflows.find(details=>details.dataset.publicWorkflow===id);if(target)target.open=true;};
  workflows.forEach(details=>details.addEventListener('toggle',()=>{if(!details.open)return;if(details.dataset.publicWorkflow==='top-students')renderPublicLeaderboard();if(details.dataset.publicWorkflow==='ratings')renderReviews();}));
  window.addEventListener('hashchange',()=>openHash(location.hash));document.addEventListener('click',event=>{const anchor=event.target.closest('a[href]');if(!anchor)return;const url=new URL(anchor.href,location.href);if(url.origin===location.origin&&url.pathname===location.pathname)openHash(url.hash);});openHash(location.hash);
}
function init(){
  if(window.__tmPageInitialized)return;window.__tmPageInitialized=true;
  setupInteractionPerformance();setupFastNavigationPrefetch();setupValidationFeedback();setupDuplicateSubmitGuard();bindLocalizedDigits();registerServiceWorker();setupClientErrorReporting();
  // The staff shell owns its own navigation and section installers.
  if(isStaffWorkspace()){setupTheme();setupImageLazyLoading();setupPWAInstall();setupAccessibleDialogs();hydrateIcons();return;}
  setupUnifiedHeader();setupPublicAppNavigation();setupTheme();setupActiveNavigation();setupImageLazyLoading();setupPWAInstall();hydrateIcons();fillSelects();setupAdminLink();
  if(document.getElementById('studentSearchForm')){setupStudent();setupAccessibleDialogs();initFirebaseData();return;}
  if(document.getElementById('parentSearchForm')){setupParent();setupAccessibleDialogs();initFirebaseData();return;}
  applyPublicSiteMedia();
  setupPublicWorkflows();
  if(document.getElementById('bookingForm'))setupBooking();
  if(document.getElementById('examCodeForm'))setupExamsPage();
  if(document.getElementById('studentResourceCodeForm'))setupStudentResourcesPage();
  if(document.getElementById('reviewForm'))setupReviews();
  setupReviewsPage();
  if(document.getElementById('teacherWhatsapp'))setupContact();
  if(document.getElementById('leaderboardGrade'))setupLeaderboardGradePicker();
  if(document.getElementById('liveCounts'))renderHomeCounts();
  if(document.getElementById('publicLeaderboard'))renderPublicLeaderboard();
  if(document.getElementById('reviewsList'))renderReviews();
  if(document.querySelector('#materialsPageGrid,#questionsPageGrid'))renderUnifiedResourcesPage();
  setupMotionReveal();setupAccessibleDialogs();initFirebaseData();
}

document.addEventListener('DOMContentLoaded',init);

window.printCurrentMonthlyReport=function(){if(!lastParentMonthlyReport)return toast('انتظر تحميل التقرير الصحيح أولًا.');window.printParentReport();};
