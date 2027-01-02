'use strict';

let adminData = typeof loadData === 'function' ? loadData() : {students:[],bookings:[],materials:[],questions:[],exams:[],examAttempts:[],reviews:[],groups:[],assignments:[],studentTransferRequests:[],settings:{}};
let currentSection = 'overview';
const adminRosterState=window.TMAdminRoster.createRoster();
let currentStaff = null;
let qrScanner = null,qrScanBusy=false,qrLastValue='',qrLastAt=0;
let attendanceDate = isoDateAdmin();
let adminCloudSaveTimer = null;
let bookingNotificationUnsubscribe = null;
let adminGroupsUnsubscribe = null;
let adminStudentsUnsubscribe = null;
let adminTransferRequestsUnsubscribe = null;
let adminAttendanceTransfersLoaded = false;
let adminHomeworkSubmissionsUnsubscribe = null;
let adminExamAttemptsUnsubscribe = null;
let adminMotivationUnsubscribe = null;
let adminAcademicListenersReady = false;
let bookingListenerReady = false;
// Keep the existing listener ownership and singleton guards. An unsubscribe
// also invalidates queued callbacks, including callbacks from a previous login.
function adminLiveSubscription(subscribe,callback){
  let active=true;
  const unsubscribe=subscribe((...args)=>{if(active)callback(...args);});
  return ()=>{if(!active)return;active=false;unsubscribe?.();};
}
let adminRecordsLoadToken = 0;
let adminRecordsPromise=null,adminRecordsReady=false;
let adminContentPromise=null,adminContentReady=true;
const adminContentRequests=window.TMAdminRoster.createRequestPool();
const adminContentWaiters=new Map();
const adminContentLoadedCollections=new Set();
let attendanceCloudDate='',attendanceCloudPending=null,attendanceCloudError=null;
const attendanceCloudSnapshots=new Map();
let offlineAttendanceSyncTimer = null;
let correctionReturnFocus = null;
let correctionInertSiblings = [];
const bookingActionPending = new Set();
const acceptedBookingCodes = new Set();
const classProgressActionPending = new Set();
const studentDeletionPending = new Set();
const parentReportDeliveryPending = new Set();
let adminDrawerReturnFocus = null;

const adminSections = [
  ['overview','bar-chart','الرئيسية'],
  ['classroom','calendar','حصة اليوم'],
  ['students','users','الطلاب'],
  ['motivation','star','التحفيز والترتيب'],
  ['schedules','calendar','المواعيد'],
  ['attendance','qr','الحضور والغياب'],
  ['materials','book-open','محاضرات العملي'],
  ['theoryLectures','book-open','محاضرات النظري'],
  ['assignments','file-text','الواجبات'],
  ['exams','clipboard','الاختبارات'],
  ['questionBanks','help-circle','بنوك الأسئلة'],
  ['payments','database','المدفوعات'],
  ['bookings','calendar','طلبات التسجيل'],
  ['studentRequests','user-check','طلبات النقل'],
  ['warnings','alert-triangle','متابعة الغياب'],
  ['curriculum','book-open','المنهج الدراسي'],
  ['reviews','star','التقييمات'],
  ['backup','database','النسخ والسجل'],
  ['settings','settings','الإعدادات']
];
const adminSectionDescriptions = {
  overview:'المهام والتنبيهات المهمة',classroom:'فتح الحصة وتسجيل الحضور والتطبيق',students:'الملفات والأكواد والسجل الكامل',
  motivation:'النقاط وترتيب الطلاب',schedules:'المجموعات ومواعيدها',attendance:'التسجيل ومراجعة السجل',
  materials:'روابط وملفات العملي',theoryLectures:'روابط ومحاضرات النظري',assignments:'الإنشاء والتسليم',
  exams:'الإنشاء والتصحيح',payments:'الاشتراكات والتحصيل',bookings:'مراجعة الطلاب الجدد',
  questionBanks:'أسئلة مكتوبة وملفات PDF للطلاب',
  studentRequests:'نقل الطلاب بين المجموعات',warnings:'الحالات التي تحتاج متابعة',
  curriculum:'الوحدات ومحتوى المنهج',reviews:'مراجعة آراء الطلاب',backup:'النسخ والاستعادة',settings:'إعدادات المنصة العامة'
};
const adminSectionGroups = [
  ['الرئيسية', ['overview']],
  ['الطلاب', ['students','studentRequests','bookings']],
  ['الحصص والمتابعة', ['classroom','attendance','schedules','warnings']],
  ['التقييمات', ['exams','assignments','questionBanks']],
  ['المالية', ['payments']],
  ['المحتوى التعليمي', ['curriculum','theoryLectures','materials']],
  ['التقارير والتواصل', ['motivation','reviews']],
  ['الإعدادات', ['settings','backup']]
];
const adminGroupIcons = {
  'المتابعة':'bar-chart',
  'إدارة الطلاب':'users',
  'التعليم والتقييم':'book-open',
  'الطلبات والتواصل':'send',
  'النظام والبيانات':'database'
};

function calculatedAdminAcademicYear(date=new Date()){
  const year=date.getFullYear();return date.getMonth()>=6?`${year}/${year+1}`:`${year-1}/${year}`;
}
function adminWorkspaceContext(){
  const settings=adminData?.settings||{},fallbackYear=/^20\d{2}\/20\d{2}$/.test(String(settings.academicYear||''))?settings.academicYear:calculatedAdminAcademicYear();
  return {
    academicYear:sessionStorage.getItem('tm-admin-academic-year')||fallbackYear,
    term:sessionStorage.getItem('tm-admin-term')||settings.term||'الترم الأول',
    month:sessionStorage.getItem('tm-admin-month')||(Array.isArray(MONTHS)?MONTHS[new Date().getMonth()]:'')
  };
}
window.adminWorkspaceContext=adminWorkspaceContext;
window.currentAcademicContext=()=>{const value=adminWorkspaceContext();return {academicYear:value.academicYear,term:value.term};};
function adminAcademicYearOptions(selected){
  const start=Number(calculatedAdminAcademicYear().slice(0,4)),values=[];for(let year=start-2;year<=start+2;year+=1)values.push(`${year}/${year+1}`);
  if(selected&&!values.includes(selected))values.push(selected);
  return values.sort().map(value=>`<option ${value===selected?'selected':''}>${safe(value)}</option>`).join('');
}
function adminWorkspaceBar(){
  const context=adminWorkspaceContext();
  return `<details class="admin-workspace-bar admin-context-v69" aria-label="فترة العمل الحالية"><summary><span data-icon="calendar"></span><span><small>فترة العمل</small><strong>${safe(context.month)} · ${safe(context.term)} · ${safe(context.academicYear)}</strong></span><em>تغيير</em></summary><div class="admin-context-fields-v69"><label><span>العام</span><select id="adminWorkspaceYear">${adminAcademicYearOptions(context.academicYear)}</select></label><label><span>الترم</span><select id="adminWorkspaceTerm"><option ${context.term==='الترم الأول'?'selected':''}>الترم الأول</option><option ${context.term==='الترم الثاني'?'selected':''}>الترم الثاني</option></select></label><label><span>الشهر</span><select id="adminWorkspaceMonth">${(Array.isArray(MONTHS)?MONTHS:[]).map(month=>`<option ${month===context.month?'selected':''}>${safe(month)}</option>`).join('')}</select></label></div></details>`;
}
function bindAdminWorkspaceBar(){
  const year=document.getElementById('adminWorkspaceYear'),term=document.getElementById('adminWorkspaceTerm'),month=document.getElementById('adminWorkspaceMonth');
  const apply=()=>{const previous=adminWorkspaceContext();if(!requestAdminEditorLeave()){if(year)year.value=previous.academicYear;if(term)term.value=previous.term;if(month)month.value=previous.month;return;}sessionStorage.setItem('tm-admin-academic-year',year?.value||'');sessionStorage.setItem('tm-admin-term',term?.value||'');sessionStorage.setItem('tm-admin-month',month?.value||'');document.dispatchEvent(new CustomEvent('technominds:admin-context-change',{detail:adminWorkspaceContext()}));renderAdmin();};
  [year,term,month].forEach(element=>element?.addEventListener('change',apply));
}

function aToast(msg){const t=document.getElementById('toast'); if(!t) return; t.textContent=msg; t.classList.add('show'); setTimeout(()=>t.classList.remove('show'),2800);}
function safe(v){return String(v??'').replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}
function adminActionErrorMessage(error,fallback='تعذر تنفيذ العملية. حاول مرة أخرى.'){
  const nested=[error,error?.directError,error?.callableError].filter(Boolean);
  const raw=nested.map(item=>`${item?.code||''} ${item?.message||''}`).join(' | ');
  if(/الطالب غير موجود|student.*not found/i.test(raw))return 'الطالب غير موجود على قاعدة البيانات أو الحساب غير نشط.';
  if(/functions\/not-found|function.*unavailable|service.*unavailable|not found$/i.test(raw))return 'الخدمة المطلوبة غير منشورة. انشر Firebase Functions والقواعد من النسخة الجديدة.';
  if(/unauthenticated|auth\/user-token-expired/i.test(raw))return 'انتهت جلسة الدخول. سجّل دخول المدرس مرة أخرى.';
  if(/permission-denied|insufficient permissions|not authorized/i.test(raw))return 'الحساب لا يملك الصلاحية أو قواعد Firebase الجديدة لم تُنشر بعد.';
  if(/failed-precondition/i.test(raw)){
    const serverMessage=nested.map(item=>String(item?.message||'').trim()).find(Boolean)||'';
    const cleaned=serverMessage
      .replace(/^FirebaseError:\s*/i,'')
      .replace(/^functions\/failed-precondition[:\s-]*/i,'')
      .replace(/^failed-precondition[:\s-]*/i,'')
      .trim();
    return cleaned||'لا يمكن تنفيذ العملية بالحالة الحالية. راجع موعد المجموعة وتاريخ الحصة.';
  }
  if(/invalid-argument|كود.*غير صالح|بيانات.*غير مكتملة/i.test(raw))return 'البيانات غير مكتملة أو غير صحيحة. راجع المدخلات وحاول مرة أخرى.';
  if(/already-exists/i.test(raw)){const message=raw.split(':').pop().trim();return /الطالب موجود|كود الطالب/.test(message)?message:'السجل موجود بالفعل ولم يتم إنشاء نسخة مكررة.';}
  if(/resource-exhausted|too many/i.test(raw))return 'تم تنفيذ محاولات كثيرة بسرعة. انتظر قليلًا ثم حاول مرة أخرى.';
  if(/unavailable|network|fetch|offline|deadline-exceeded|timeout/i.test(raw))return 'الاتصال بقاعدة البيانات غير متاح الآن. تحقق من الإنترنت وحاول مرة أخرى.';
  return fallback;
}
window.adminActionErrorMessage=adminActionErrorMessage;
const OFFLINE_STAFF_PROFILE_KEY='tm-offline-staff-profile-v1';
async function cacheOfflineStaffProfile(){
  if(!currentStaff?.allowed||currentStaff.role!=='admin')return;
  const preparations=await validOfflinePreparations(currentStaff.uid);
  if(!preparations.length){localStorage.removeItem(OFFLINE_STAFF_PROFILE_KEY);return;}
  try{localStorage.setItem(OFFLINE_STAFF_PROFILE_KEY,JSON.stringify({uid:currentStaff.uid,email:currentStaff.email,role:'admin',allowed:true,expiresAt:Math.max(...preparations.map(p=>Date.parse(p.expiresAt)))}));}catch(_){}
}
function readOfflineStaffProfile(){try{const value=JSON.parse(localStorage.getItem(OFFLINE_STAFF_PROFILE_KEY)||'null');return value?.allowed&&value.role==='admin'&&value.uid&&Number.isFinite(Number(value.expiresAt))&&Number(value.expiresAt)>Date.now()?value:null;}catch(_){return null;}}
async function validOfflinePreparations(uid){
  return (await window.OfflineAttendance?.getPreparations?.().catch(()=>[])||[]).filter(p=>p.ownerUid===uid&&p.preparationId&&p.sessionId&&p.scheduleId&&p.date&&Array.isArray(p.studentCodes)&&Number.isFinite(Date.parse(p.expiresAt))&&Date.parse(p.expiresAt)>Date.now());
}
function stopAdminLiveData(){
  clearTimeout(stopAdminLiveData.groupsIdleTimer);clearTimeout(stopAdminLiveData.studentsIdleTimer);
  stopAdminLiveData.groupsIdleTimer=stopAdminLiveData.studentsIdleTimer=null;
  for(const stop of [bookingNotificationUnsubscribe,adminGroupsUnsubscribe,adminStudentsUnsubscribe,adminTransferRequestsUnsubscribe,adminHomeworkSubmissionsUnsubscribe,adminExamAttemptsUnsubscribe,adminMotivationUnsubscribe])stop?.();
  bookingNotificationUnsubscribe=adminGroupsUnsubscribe=adminStudentsUnsubscribe=adminTransferRequestsUnsubscribe=adminHomeworkSubmissionsUnsubscribe=adminExamAttemptsUnsubscribe=adminMotivationUnsubscribe=null;
  window.stopMonthlyPaymentListeners?.();adminRecordsLoadToken++;
  adminContentRequests.invalidate();adminContentWaiters.clear();
}
async function cacheOfflineAttendanceRoster(){/* Explicit preparation owns the complete roster; do not overwrite it with the 200-row live page. */}
window.prepareAttendanceOffline=async function(button){
  if(!currentStaff?.allowed||navigator.onLine===false)return aToast('التجهيز يحتاج اتصالًا وجلسة إدارة صالحة.');
  const candidates=attendanceStudents(selectedGrade(),selectedGroup()),scheduleId=candidates[0]&&attendanceMembershipFor(candidates[0],attendanceDate).scheduleId;
  if(selectedGroup()==='all'||!scheduleId)return aToast('اختر مجموعة محددة أولًا.');
  const allowed=attendanceDayAllowed(candidates[0]);if(!allowed.ok)return aToast(allowed.message);
  button.disabled=true;button.textContent='جارٍ تجهيز الحصة…';
  try{
    await ensureQrScannerLibrary();
    const prepared=await window.MFCloud.prepareOfflineAttendance({scheduleId,date:attendanceDate});
    await window.OfflineAttendance.cachePreparation(prepared);
    await cacheOfflineStaffProfile();
    // Cache every local script/style in the teacher shell plus the scanner.
    const registration=await navigator.serviceWorker?.ready;
    if(!registration?.active)throw new Error('الحضور محفوظ لكن أصول التطبيق غير جاهزة للأوفلاين؛ افتح الصفحة مجددًا ثم جهّز الحصة.');
    const assets=[...document.querySelectorAll('script[src],link[rel="stylesheet"]')].map(el=>el.src||el.href).filter(url=>new URL(url).origin===location.origin);
    await Promise.all(assets.map(url=>fetch(url).then(r=>{if(!r.ok)throw new Error('تعذر تجهيز أحد أصول الإدارة');})));
    aToast(`تم تجهيز ${prepared.roster.length} طالب لحصة ${attendanceDate}. جرّب إعادة الفتح دون اتصال قبل الاستخدام.`);
    await renderOfflineAttendanceStatus();
  }catch(error){aToast(adminActionErrorMessage(error,'تعذر إكمال التجهيز الأوفلاين.'));}finally{button.disabled=false;button.textContent='تجهيز الحصة أوفلاين';}
};
async function mergeOfflineAttendanceQueue(){
  if(!window.OfflineAttendance)return;
  const [queue,preparations]=await Promise.all([window.OfflineAttendance.getQueue().catch(()=>[]),window.OfflineAttendance.getPreparations?.().catch(()=>[])||[]]);
  // This is a display projection only. The queue itself remains available for sync/review.
  for(const student of adminData.students||[])student.attendance=(student.attendance||[]).filter(record=>record.method!=='offline_qr_pending'||attendanceCloudSnapshots.get(record.date)?.attendance?.includes(record));
  for(const row of queue){
    if(row.ownerUid!==currentStaff?.uid||!['pending','syncing'].includes(row.status))continue;
    const student=adminData.students.find(item=>String(stCode(item))===String(row.studentCode));if(!student)continue;
    const preparation=preparations.find(item=>item.ownerUid===currentStaff.uid&&item.preparationId===row.preparationId&&item.date===row.date&&item.sessionId===row.classSessionId&&Date.parse(item.expiresAt)>Date.now());
    if(!preparation)continue;
    // A day read is authoritative even when its official session differs from a queued one.
    const official=attendanceCloudSnapshots.get(row.date)?.attendance?.filter(item=>String(item.studentCode||item.studentId)===String(row.studentCode))||[];
    if(official.length||student.attendance.some(record=>record.date===row.date&&record.method!=='offline_qr_pending'))continue;
    const existing=student.attendance.find(item=>String(item.date)===String(row.date)&&String(item.classSessionId||item.sessionId||'')===String(row.classSessionId));
    if(existing&&existing.method!=='offline_qr_pending')continue;
    const record={studentCode:row.studentCode,studentId:row.studentCode,studentName:row.studentName,grade:row.grade,group:row.group,scheduleId:row.scheduleId||preparation.scheduleId||'',date:row.date,time:row.scannedAt?new Date(row.scannedAt).toLocaleTimeString('en-GB',{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit',hour12:false}):'',status:row.attendanceStatus||'present',method:'offline_qr_pending',syncStatus:row.status,classSessionId:row.classSessionId,offlineRequestId:row.requestId,createdAt:row.scannedAt};
    if(!existing)student.attendance.push(record);
  }
}
window.recoverLegacyOfflineAttendance=async function(){
  const owner=currentStaff?.uid,service=window.OfflineAttendance;
  if(!owner||!service||navigator.onLine===false)return aToast('يلزم اتصال وحساب صاحب السجل.');
  const ids=await service.legacyRecoverable(owner);
  if(!ids.length){await renderOfflineAttendanceStatus();return aToast('لا توجد سجلات مؤهلة للاسترجاع.');}
  if(!confirm('سيتم تصحيح وقت الغياب المحلي من وقت الحفظ الأصلي وإعادة إرسال '+ids.length+' سجلًا بنفس معرّفات الطلبات. هل تؤكد؟'))return;
  let restored=0;
  try{for(const id of ids){await service.recoverLegacyFailed(id,owner);restored++;}}
  catch(error){aToast(adminActionErrorMessage(error,'تعذر استرجاع بعض السجلات؛ راجع حالة الطابور.'));}
  await renderOfflineAttendanceStatus();
  if(restored){aToast('أُعيد '+restored+' سجل للطابور؛ جارٍ طلب تأكيد الخادم.');await syncOfflineAttendanceNow();}
};
async function renderOfflineAttendanceStatus(){const box=document.getElementById('offlineAttendanceStatus');if(!box||!window.OfflineAttendance)return;const counts=await window.OfflineAttendance.counts(currentStaff?.uid).catch(()=>({pending:0,failed:0,total:0,roster:0})),online=navigator.onLine!==false,legacy=counts.failed?await window.OfflineAttendance.legacyRecoverable(currentStaff?.uid).catch(()=>[]):[];box.className=`offline-attendance-status ${online?'online':'offline'}`;box.innerHTML=`<div><b>${online?'متصل بالإنترنت':'وضع الحضور دون إنترنت'}</b><small>${counts.roster||0} طالب محفوظ على الهاتف · ${counts.pending} ينتظر المزامنة · ${counts.syncing||0} جارٍ رفعه · ${counts.synced||0} متزامن${counts.failed?` · ${counts.failed} يحتاج مراجعة`:''}</small></div><button class="small-btn" type="button" onclick="prepareAttendanceOffline(this)">تجهيز الحصة أوفلاين</button><button class="small-btn danger" type="button" onclick="finalizeOfflineAttendanceSession(this)">إنهاء الحصة وتسجيل الغياب</button><button class="small-btn" type="button" onclick="syncOfflineAttendanceNow()" ${online&&counts.total?'':'disabled'}>مزامنة الآن</button>${legacy.length?`<button class="small-btn" type="button" onclick="recoverLegacyOfflineAttendance()" ${online?'':'disabled'}>مراجعة واسترجاع ${legacy.length} سجل قديم</button>`: ''}`;}
window.finalizeOfflineAttendanceSession=async function(button){
  if(window.__adminOfflineMode&&!offlineCapabilityValid())return aToast('انتهت صلاحية الحضور المحضّر؛ اتصل بالإنترنت.');
  if(!window.OfflineAttendance?.finalizeSession||!currentStaff?.uid)return aToast('خدمة الحضور الأوفلاين غير جاهزة.');
  const candidates=attendanceStudents(selectedGrade(),selectedGroup()),scheduleId=candidates[0]&&attendanceMembershipFor(candidates[0],attendanceDate).scheduleId;
  if(selectedGroup()==='all'||!scheduleId)return aToast('اختر مجموعة محددة أولًا.');
  const allowed=attendanceDayAllowed(candidates[0]);if(!allowed.ok)return aToast(allowed.message);
  if(!confirm('سيُسجل كل طالب لم يُمسح QR الخاص به غائبًا. هل انتهت الحصة بالفعل؟'))return;
  button.disabled=true;
  try{const result=await window.OfflineAttendance.finalizeSession(`${scheduleId}_${attendanceDate}`,currentStaff.uid);await mergeOfflineAttendanceQueue();aToast(result.absentQueued?`تم حفظ غياب ${result.absentQueued} طالب، وسيُرفع تلقائيًا عند عودة الإنترنت`:'كل الطلاب لديهم حالة حضور أو غياب بالفعل');if(navigator.onLine!==false)await syncOfflineAttendanceNow(true);else await renderOfflineAttendanceStatus();renderAttendance();}
  catch(error){aToast(adminActionErrorMessage(error,'تعذر إنهاء الحصة أوفلاين.'));}
  finally{button.disabled=false;}
};
window.syncOfflineAttendanceNow=async function(quiet=false){if(!window.OfflineAttendance||!window.MFCloud?.syncOfflineAttendance||navigator.onLine===false){await renderOfflineAttendanceStatus();return;}clearTimeout(offlineAttendanceSyncTimer);try{const result=await window.OfflineAttendance.sync(events=>window.MFCloud.syncOfflineAttendance(events),currentStaff?.uid);await mergeOfflineAttendanceQueue();await renderOfflineAttendanceStatus();if(!quiet&&result.synced)aToast(`تمت مزامنة ${result.synced} سجل حضور`);if(currentSection==='attendance'&&result.synced){attendanceCloudDate='';attendanceCloudError=null;renderAttendance();}}catch(error){if(!quiet)aToast(adminActionErrorMessage(error,'تعذرت مزامنة الحضور وستتم المحاولة لاحقًا.'));await renderOfflineAttendanceStatus();}};
// adminData is the in-memory source of truth after login. Re-parsing the full
// session cache on every render used to freeze slower phones and duplicate work.
function fresh(){ensureCollections();}
function ensureCollections(){['students','bookings','materials','questions','exams','examAttempts','grades','reviews','groups','assignments','studentTransferRequests'].forEach(k=>{if(!Array.isArray(adminData[k]))adminData[k]=[];}); adminData.settings=adminData.settings||{};}
function persist(msg,meta){
  ensureCollections();
  saveData(adminData);
  if(msg){
    aToast(msg);
    setTimeout(()=>window.MFCloud?.logActivity?.(msg,meta||{}).catch(()=>{}),0);
  }
}
function deferAdminRender(fn){setTimeout(fn,40);}
function phoneDigits(v){return (typeof toEnglishDigits==='function'?toEnglishDigits(v):String(v||'').replace(/[٠-٩]/g,digit=>String(digit.charCodeAt(0)-1632)).replace(/[۰-۹]/g,digit=>String(digit.charCodeAt(0)-1776))).replace(/\D/g,'');}
function isoDateAdmin(d=new Date()){
  const date=d instanceof Date?d:new Date(d);
  if(!Number.isFinite(date.getTime()))return '';
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).reduce((out,part)=>{out[part.type]=part.value;return out;},{});
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function timeNow(){return new Date().toLocaleTimeString('ar-EG',{hour:'numeric',minute:'2-digit',hour12:true});}
function randomAccessCode(){const bytes=new Uint32Array(8);if(window.crypto?.getRandomValues)window.crypto.getRandomValues(bytes);else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*0xffffffff);return String((bytes[0]%9)+1)+[...bytes.slice(1)].map(x=>String(x%10)).join('');}
function uniqueAccessCode(prefix,field){let code;do{code=randomAccessCode(prefix);}while(adminData.students.some(s=>String(s[field]||'').toUpperCase()===code));return code;}
function newStudentCode(){return uniqueAccessCode('ST','studentCode');}
function newParentCode(){return uniqueAccessCode('PR','parentCode');}
function isWeakAccessCode(code){return !/^\d{8}$/.test(String(code||''));}
function adminWhatsAppPhone(v){const d=phoneDigits(v); if(!d) return ''; if(d.startsWith('20')) return d; if(d.startsWith('0')) return '2'+d; return d;}
function monthlyReportTextForStudent(st){const s=normalizeStudent(st);if(s.monthlyReport&&typeof parentMonthlyReportText==='function')return parentMonthlyReportText({...s.monthlyReport,student:s.monthlyReport.student||s});return `تقرير الطالب الشهري غير متاح حاليًا. افتح ملف الطالب واختر الشهر لتحميل التقرير الموحّد قبل النسخ أو الإرسال.`;}
function adminReportMonthKey(){const context=adminWorkspaceContext(),index=MONTHS.indexOf(context.month),start=Number(String(context.academicYear||'').match(/^\d{4}/)?.[0]);if(index<0||!start)return typeof cairoMonthKey==='function'?cairoMonthKey():new Date().toISOString().slice(0,7);const year=index>=6?start:start+1;return `${year}-${String(index+1).padStart(2,'0')}`;}
async function loadAccurateMonthlyReport(st,includeDeliveryState=false){if(!window.MFCloud?.getStudentMonthlyReportAdmin)throw new Error('Monthly report service unavailable');const report=await window.MFCloud.getStudentMonthlyReportAdmin({studentCode:stCode(st),monthKey:adminReportMonthKey(),includeRanking:true,includeDeliveryState});if(!compatibleMonthlyReport(report,stCode(st))||report.monthKey!==adminReportMonthKey())throw new Error('نسخة التقرير غير متوافقة أو لا تخص الفترة المحددة.');st.monthlyReport=report;return report;}
function issuedCodesText(student){const s=normalizeStudent(student);return `اسم الطالب: ${s.name}\nالكود الموحّد للطالب وولي الأمر: ${s.studentCode}`;}
window.closeIssuedCodes=function(){document.getElementById('issuedCodesModal')?.remove();};
window.copyIssuedCodes=async function(){const modal=document.getElementById('issuedCodesModal'),text=modal?.dataset.copyText||'';try{await navigator.clipboard.writeText(text);aToast('تم نسخ الكود الموحّد');}catch(_){prompt('انسخ الكود',text);}};
window.showIssuedCodes=function(student,title='تم تسجيل الطالب بنجاح'){
  const s=normalizeStudent(student);closeIssuedCodes();document.body.insertAdjacentHTML('beforeend',`<div class="issued-codes-modal" id="issuedCodesModal" role="dialog" aria-modal="true" aria-labelledby="issuedCodesTitle" data-copy-text="${safe(issuedCodesText(s))}"><div class="card issued-codes-card"><button class="issued-codes-close" type="button" onclick="closeIssuedCodes()" aria-label="إغلاق">×</button><span class="badge good">تم الحفظ على النظام</span><h2 id="issuedCodesTitle">${safe(title)}</h2><p>${safe(s.name)} · ${safe(s.grade||'')}</p><div class="issued-code-row"><small>الكود الموحّد للطالب وولي الأمر</small><code>${safe(s.studentCode)}</code></div><div class="mobile-actions"><button class="btn primary" type="button" onclick="copyIssuedCodes()"><span data-icon="clipboard"></span> نسخ الكود</button><button class="btn ghost" type="button" onclick="closeIssuedCodes()">تم</button></div></div></div>`);hydrateIcons();
};
function stCode(st){return st.studentCode||st.code||st.id||'';}
function stName(st){return st.studentName||st.name||'';}
function normalizeStudent(st){const normalize=typeof toEnglishDigits==='function'?toEnglishDigits:value=>String(value||'');const code=normalize(stCode(st)||'').toUpperCase(); return {...st,id:code,code,studentCode:code,parentCode:code,studentPhone:phoneDigits(st.studentPhone),parentPhone:phoneDigits(st.parentPhone),name:stName(st),studentName:stName(st),grade:typeof canonicalAcademicLabel==='function'?canonicalAcademicLabel(st.grade):st.grade,active:st.active!==false};}
function groupOptions(){const data=[...(adminData.groups||[]).filter(g=>g.active!==false).map(g=>g.name),...(adminData.students||[]).map(s=>s.group)].filter(Boolean); return [...new Set(data)];}
function adminTargetGroupOptions(includeAll=false){
  const groups=new Map();
  (adminData.groups||[]).filter(group=>group.active!==false).forEach(group=>{const name=group.name||group.group;if(name)groups.set(name,{grade:group.grade||'',id:group.id||group.scheduleId||''});});
  (adminData.students||[]).forEach(student=>{if(student.group&&!groups.has(student.group))groups.set(student.group,{grade:student.grade||student.track||'',id:student.scheduleId||student.groupId||''});});
  const first=includeAll?'<option>كل المجموعات</option>':'<option value="">اختر المجموعة</option>';
  return first+[...groups].map(([name,target])=>`<option value="${safe(name)}" data-grade="${safe(target.grade)}" data-schedule-id="${safe(target.id)}">${safe(name)}</option>`).join('');
}
function selectedScheduleId(form){return String(form?.elements?.group?.selectedOptions?.[0]?.dataset?.scheduleId||'').trim();}
function bindAdminAcademicTarget(formId){
  const form=document.getElementById(formId),grade=form?.elements?.grade,group=form?.elements?.group;if(!grade||!group)return;
  const refresh=()=>{[...group.options].forEach((option,index)=>{const visible=index===0||grade.value==='كل المسارات'||!option.dataset.grade||adminSameAcademic(option.dataset.grade,grade.value);option.hidden=!visible;option.disabled=!visible;});if(group.selectedOptions[0]?.disabled)group.value='';};
  grade.addEventListener('change',refresh);refresh();
}
const adminStudentMetrics={monthKey:'',rows:null,pending:null};
function calcStudentAdmin(st){
  const metric=adminStudentMetrics.monthKey===adminReportMonthKey()?adminStudentMetrics.rows?.[stCode(st)]:null;
  return {attendancePct:metric?.attendancePercentage??null,avg:metric?.resultsAverage??null,homeworkPct:metric?.homeworkCompletionPercentage??null,
    practicalCompleted:metric?.practicalCompleted??null,practicalCount:metric?.practicalCount??null};
}
function adminPracticalLabel(metric){return metric.practicalCompleted==null||metric.practicalCount==null?'—':`${metric.practicalCompleted}/${metric.practicalCount}`;}
async function loadAdminStudentMetricsBatch(force=false){
  const context=adminWorkspaceContext(),monthKey=adminReportMonthKey();
  if(adminStudentMetrics.monthKey===monthKey){if(adminStudentMetrics.pending)return adminStudentMetrics.pending;if(!force&&adminStudentMetrics.rows)return;}
  adminStudentMetrics.monthKey=monthKey;adminStudentMetrics.rows=null;
  if(currentSection==='students'&&document.getElementById('studentsTableBox'))window.refreshStudentsTable();
  const request=window.MFCloud?.getAdminStudentMetricsBatch;
  if(!request)return;
  const pending=Promise.resolve().then(()=>request({academicYear:context.academicYear,month:context.month}));
  adminStudentMetrics.pending=pending;
  try{const result=await pending;if(adminStudentMetrics.pending!==pending||adminStudentMetrics.monthKey!==monthKey)return;
    if(result?.monthKey!==monthKey||!result.metricsByStudent)throw new Error('فترة مؤشرات الطلاب غير مطابقة لفترة العمل.');
    adminStudentMetrics.rows=result.metricsByStudent;
    if(currentSection==='students'&&document.getElementById('studentsTableBox'))window.refreshStudentsTable();
  }catch(error){if(adminStudentMetrics.pending===pending&&currentSection==='students')aToast(adminActionErrorMessage(error,'تعذر تحميل مؤشرات الطلاب لهذا الشهر.'));}
  finally{if(adminStudentMetrics.pending===pending)adminStudentMetrics.pending=null;}
}
function badgeStatus(v){return v===true||v==='present'||v==='حاضر'||v==='تم الدفع'?'good':v===false||v==='absent'||v==='غائب'||v==='لم يدفع'?'danger':'warn';}
function content(html){
  const el=document.getElementById('adminContent');
  // A roster refresh may arrive while the unified profile is loading.
  // Keep the same host connected after the synchronous section replacement.
  const profile=currentSection==='students'?el?.querySelector('#unifiedStudentProfile'):null;
  const keep=profile?.closest('.admin-student-master-detail');
  const focused=keep&&profile.contains(document.activeElement)?document.activeElement:null;
  if(el){
    el.innerHTML=`<section class="admin-section active">${html}</section>`;
    const master=keep&&el.querySelector('#studentsTableBox');
    if(master){
      const layout=document.createElement('div');layout.className='admin-student-master-detail';
      master.before(layout);layout.append(master,profile);
      if(focused?.isConnected)focused.focus({preventScroll:true});
    }
  }
  hydrateIcons(el||document);window.TMSiteMediaAdmin?.mount();
}
function selectedGrade(){return document.getElementById('attendanceGrade')?.value || sessionStorage.getItem('attGrade') || 'all';}
function selectedGroup(){return document.getElementById('attendanceGroup')?.value || sessionStorage.getItem('attGroup') || 'all';}
function filterStudents(grade='all', group='all'){return (adminData.students||[]).map(normalizeStudent).filter(s=>(grade==='all'||adminSameAcademic(s.grade,grade))&&(group==='all'||adminSameAcademic(s.group,group)));}

async function cloudDelete(collection,id){if(!window.MFCloud?.deleteDocument)throw new Error('Delete service unavailable');await window.MFCloud.deleteDocument(collection,id);return true;}
async function saveAdminDataNow(){if(!window.MFCloud?.saveSiteData)throw new Error('Sync service unavailable');await window.MFCloud.saveSiteData(adminData);saveData(adminData);return true;}
async function reloadFromCloud(preparedShell){
  if(!window.MFCloud?.loadSiteData) return;
  adminAttendanceTransfersLoaded=false;
  const data = preparedShell
    ? await window.MFCloud.loadSiteData({fast:true,shell:true},preparedShell)
    : await window.MFCloud.loadSiteData({fast:true,shell:true});
  if(data){
    const previous=new Map((adminData.students||[]).map(row=>[stCode(row),row]));
    adminData=mergeData(data);
    adminData.students=adminData.students.map(row=>adminRosterState.mergeStudentRecord(previous.get(stCode(row)),row));
    saveData(adminData);cacheOfflineStaffProfile();await cacheOfflineAttendanceRoster();
  }
  ++adminRecordsLoadToken;adminRecordsReady=false;adminRecordsPromise=null;
  adminContentRequests.invalidate();adminContentWaiters.clear();
  adminContentReady=false;adminContentPromise=null;adminContentLoadedCollections.clear();
  attendanceCloudDate='';attendanceCloudPending=null;attendanceCloudError=null;attendanceCloudSnapshots.clear();
}

async function hydrateAdminRecords(token){
  if(!window.MFCloud?.loadStaffRecords)return;
  const requested=new Map((adminData.students||[]).map(st=>[stCode(st),Object.fromEntries(adminRosterState.academicFields.map(f=>[f,(st[f]||[]).map(row=>({...row}))]))]));
  try{
    const records=await window.MFCloud.loadStaffRecords([...requested.keys()]);
    if(token!==adminRecordsLoadToken||!records)return;
    const students=(adminData.students||[]).map(student=>({...student,attendance:[],grades:[],homeworks:[],recitations:[],examAttempts:[],gradeRecordsLoaded:true,gradeRecordsError:false}));
    const map=new Map(students.map(student=>[String(student.studentCode||student.code||student.id||'').toUpperCase(),student]));
    const getStudent=code=>map.get(String(code||'').toUpperCase());
    (records.attendance||[]).forEach(row=>{const student=getStudent(row.studentCode||row.studentId);if(student)student.attendance.push(row);});
    (records.grades||[]).forEach(row=>{const student=getStudent(row.studentCode||row.code);if(student)student.grades.push(row);});
    (records.recitations||[]).forEach(row=>{const student=getStudent(row.studentCode);if(student)student.recitations.push(row);});
    (records.homeworks||[]).forEach(row=>{const student=getStudent(row.studentCode);if(student)student.homeworks.push(row);});
    (records.attempts||[]).forEach(row=>{const student=getStudent(row.studentCode);if(student)student.examAttempts.push(row);});
    students.forEach(student=>{student.attendance.sort((a,b)=>String(a.date||'').localeCompare(String(b.date||'')));student.grades.sort((a,b)=>String(a.date||a.submittedAt||'').localeCompare(String(b.date||b.submittedAt||'')));});
    // A historical read must not erase a newer authoritative day or a local mutation.
    for(const [date,snapshot] of attendanceCloudSnapshots){
      for(const student of students){const code=stCode(student),previous=(adminData.students||[]).find(st=>stCode(st)===code);
        student.attendance=student.attendance.filter(row=>row.date!==date).concat((previous?.attendance||snapshot.attendance).filter(row=>row.date===date&&String(row.studentCode||row.studentId).toUpperCase()===code));
        student.recitations=student.recitations.filter(row=>row.date!==date).concat((previous?.recitations||snapshot.recitations).filter(row=>row.date===date&&String(row.studentCode).toUpperCase()===code));
        student.homeworks=student.homeworks.filter(row=>!(row.date===date&&row.method==='teacher_class_check')).concat((previous?.homeworks||snapshot.homeworks||[]).filter(row=>row.date===date&&row.method==='teacher_class_check'&&String(row.studentCode).toUpperCase()===code));
      }
    }
    adminRecordsReady=true;
    const loaded=new Map(students.map(st=>[stCode(st),st]));
    adminData.students=(adminData.students||[]).map(current=>{
      const code=stCode(current),fresh=loaded.get(code),before=requested.get(code);
      if(!fresh||!before)return current;
      const next={...current,gradeRecordsLoaded:true,gradeRecordsError:false};
      for(const field of adminRosterState.academicFields)next[field]=adminRosterState.reconcileAcademic(current[field]||[],fresh[field]||[],before[field]||[]);
      return next;
    });
    adminData.examAttempts=records.attempts||[];adminData.grades=records.grades||[];
    if(!attendanceCloudSnapshots.size)adminData.studentTransferRequests=records.studentTransferRequests||[];adminAttendanceTransfersLoaded=true;
    saveData(adminData);
    const focused=document.activeElement?.matches?.('input,textarea,select');
    const openEditor=document.querySelector('#examCreatorPanel:not([hidden]),#assignmentFormV6061:not([hidden]),form[data-draft-dirty="true"]');
    if(['overview','students','exams','assignments','warnings','backup'].includes(currentSection)&&document.querySelector('.admin-page')&&!focused&&!openEditor&&!document.querySelector('[role="dialog"],.correction-modal-v40'))renderSection();
  }catch(error){(adminData.students||[]).forEach(st=>{st.gradeRecordsLoaded=true;st.gradeRecordsError=true;});console.warn('admin-records-background-load',error);if(currentSection==='students')renderStudents();}
}

async function tryOfflineStaffWorkspace(){
  if(navigator.onLine!==false||!window.OfflineAttendance)return false;
  const profile=readOfflineStaffProfile(),authUid=window.MFCloud?.auth?.currentUser?.uid;
  const preparations=profile&&(!authUid||authUid===profile.uid)?await validOfflinePreparations(profile.uid):[];
  stopAdminLiveData();window.__adminOfflineMode=true;
  const roster=(await window.OfflineAttendance.getRoster().catch(()=>[])).filter(row=>preparations.some(p=>p.scheduleId===row.scheduleId&&p.ownerUid===row.ownerUid&&p.studentCodes.includes(String(row.studentCode).toUpperCase())));
  // Discard the full cached admin dataset before any offline rendering.
  adminData=mergeData({students:roster.map(row=>({studentCode:row.studentCode,id:row.studentCode,attendanceCode:row.attendanceCode,name:row.name||row.studentName,studentName:row.studentName||row.name,grade:row.grade,group:row.group,scheduleId:row.scheduleId,scheduleDays:row.scheduleDays,active:true,attendance:[],grades:[],homeworks:[],recitations:[]})),groups:roster.map(row=>({id:row.scheduleId,name:row.group,grade:row.grade,days:row.scheduleDays}))});
  window.__adminOfflineCapability=preparations.length&&roster.length?{ownerUid:profile.uid,preparations}:null;
  if(!window.__adminOfflineCapability){currentStaff=null;const root=document.getElementById('adminRoot');if(root){root.className='login-page';root.textContent='الحضور دون اتصال يحتاج حصة مجهزة وصالحة على هذا الجهاز. اتصل بالإنترنت وسجّل الدخول.';}return false;}
  currentStaff=profile;await mergeOfflineAttendanceQueue();currentSection='attendance';attendanceDate=preparations.some(p=>p.date===attendanceDate)?attendanceDate:preparations[0].date;renderAdmin();aToast('تم فتح الحضور المحضّر دون إنترنت؛ المزامنة تحتاج اتصالًا وجلسة إدارة صالحة.');return true;
}
function offlineCapabilityValid(){return !!(readOfflineStaffProfile()&&window.__adminOfflineCapability?.ownerUid===currentStaff?.uid&&window.__adminOfflineCapability.preparations.some(p=>Date.parse(p.expiresAt)>Date.now()));}
function renderOfflineAdmin(){
  if(!offlineCapabilityValid()){document.getElementById('adminRoot').textContent='انتهت صلاحية الحضور المحضّر؛ اتصل بالإنترنت.';return;}
  const root=document.getElementById('adminRoot');if(!root)return;
  root.className='admin-page';root.innerHTML='<main class="admin-main"><div class="admin-offline-banner"><b>الحضور المحضّر دون إنترنت</b></div><button type="button" class="btn dark" onclick="adminLogout()">تسجيل الخروج</button><div id="adminContent"></div></main>';
  currentSection='attendance';renderAttendance();hydrateIcons();
}

function adminSectionName(id){return adminSections.find(([sectionId])=>sectionId===id)?.[2]||'الرئيسية';}
function adminSectionGroupName(id){return adminSectionGroups.find(([,ids])=>ids.includes(id))?.[0]||'لوحة الإدارة';}
function adminSectionIcon(id){return adminSections.find(([sectionId])=>sectionId===id)?.[1]||'bar-chart';}
const adminPrimarySections=['overview','classroom','students','attendance','assignments'];
const adminLegacySectionAliases={operations:'classroom',classLinks:'theoryLectures'};
const adminRouteRegistry=window.TMAdminRoster.createRouteRegistry(adminSections,adminLegacySectionAliases);
function adminNavButtonHtml(id,label){
  const section=adminSections.find(item=>item[0]===id);if(!section)return '';
  const [,icon,name]=section,description=adminSectionDescriptions[id]||'',searchValue=`${label} ${name} ${description}`;
  return `<button type="button" data-admin-nav="${id}" data-admin-nav-search="${safe(searchValue)}" class="${id===currentSection?'active':''}"><span class="admin-nav-icon" data-icon="${icon}"></span><span class="admin-nav-copy"><b>${safe(name)}</b><em>${safe(description)}</em></span></button>`;
}
function adminNavigationHtml(){
  const selected=adminSectionGroupName(currentSection);
  const switcher=adminSectionGroups.map(([label,ids])=>`<button type="button" data-admin-workspace="${safe(label)}" aria-expanded="${label===selected}" aria-controls="adminWorkspaceSections${adminSectionGroups.findIndex(group=>group[0]===label)}"><span><i data-icon="${adminSectionIcon(ids[0])}" aria-hidden="true"></i>${safe(label)}</span><small>${ids.length}</small></button>`).join('');
  const sections=adminSectionGroups.map(([label,ids],index)=>`<div class="admin-nav-group" id="adminWorkspaceSections${index}" data-admin-nav-group="${safe(label)}" ${label===selected?'':'hidden'}><span class="admin-nav-section-label">${safe(label)}</span><div class="admin-nav-group-items">${ids.map(id=>adminNavButtonHtml(id,label)).join('')}${label==='التقييمات'?`<details class="admin-review-shortcuts"><summary>التصحيح</summary><button class="small-btn" type="button" ${renderActionAttrs("goAdminSection",["exams"])}>نتائج وتصحيح الامتحانات</button><button class="small-btn" type="button" ${renderActionAttrs("goAdminSection",["assignments"])}>مراجعة تسليمات الواجب</button></details>`:''}</div></div>`).join('');
  return `<div class="admin-workspace-switcher" role="group" aria-label="مساحات لوحة الإدارة">${switcher}</div><div class="admin-workspace-sections">${sections}</div>`;
}
function showAdminWorkspace(label){
  if(!adminSectionGroups.some(group=>group[0]===label))return;
  document.querySelectorAll('[data-admin-workspace]').forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.adminWorkspace===label)));
  document.querySelectorAll('#adminNavList [data-admin-nav-group]').forEach(group=>{group.hidden=group.dataset.adminNavGroup!==label;});
  const box=document.getElementById('adminContent');
  if(box&&document.getElementById('adminRoot')?.classList.contains('admin-workspace-e')){
    const preview=label!==adminSectionGroupName(currentSection);
    box.hidden=preview;
    let prompt=document.getElementById('adminWorkspacePrompt');
    if(!prompt){prompt=document.createElement('div');prompt.id='adminWorkspacePrompt';prompt.className='admin-workspace-prompt';prompt.setAttribute('role','status');box.before(prompt);}
    prompt.hidden=!preview;prompt.textContent=preview?`اختر تبويبًا من مساحة ${label} لبدء العمل.`:'';
    const reportForm=document.getElementById('adminReportsContext');if(reportForm&&preview)reportForm.hidden=true;
  }
}
// Keep the original navigation nodes/handlers; only their presentation owner changes.
function syncAdminDrawerSearchPlacement(){
  const nav=document.getElementById('adminNavList'),sidebar=document.getElementById('adminSidebar');
  if(!nav||!sidebar||!document.getElementById('adminRoot')?.classList.contains('admin-workspace-e'))return;
  const query=document.getElementById('adminNavSearch')?.value.trim();
  const searching=!!query&&window.matchMedia('(max-width:980px)').matches&&document.body.classList.contains('admin-drawer-open');
  if(searching){
    if(!nav.__workspaceHome){nav.__workspaceHome=document.createComment('workspace navigation home');nav.before(nav.__workspaceHome);}
    let results=document.getElementById('adminDrawerSearchResults');
    if(!results){results=document.createElement('div');results.id='adminDrawerSearchResults';results.setAttribute('aria-label','نتائج البحث في الأقسام');document.getElementById('adminNavSearchStatus').after(results);}
    results.hidden=false;results.append(nav);
  }else{
    if(nav.__workspaceHome){nav.__workspaceHome.replaceWith(nav);delete nav.__workspaceHome;}
    const results=document.getElementById('adminDrawerSearchResults');if(results)results.hidden=true;
  }
}
function setAdminDrawer(open){
  const shouldOpen=!!open;
  document.body.classList.toggle('admin-drawer-open',shouldOpen);
  document.getElementById('adminDrawerBackdrop')?.classList.toggle('show',shouldOpen);
  const mobile=window.matchMedia?.('(max-width:980px)').matches;
  const sidebar=document.getElementById('adminSidebar');
  if(!sidebar)return;
  const shouldHide=!!mobile&&!shouldOpen;
  if(!shouldOpen){const search=document.getElementById('adminNavSearch');if(search?.value){search.value='';search.dispatchEvent(new Event('input'));}}
  syncAdminDrawerSearchPlacement();
  if(shouldOpen&&mobile&&document.activeElement instanceof HTMLElement&&!sidebar.contains(document.activeElement)){
    adminDrawerReturnFocus=document.activeElement;
  }
  // Move focus outside before hiding the drawer. Hiding a focused descendant
  // caused Edge's aria-hidden warning and trapped keyboard focus in a closed menu.
  if(shouldHide&&sidebar.contains(document.activeElement)){
    const fallback=document.querySelector('.admin-menu-button');
    const target=adminDrawerReturnFocus?.isConnected?adminDrawerReturnFocus:fallback;
    if(target instanceof HTMLElement)target.focus({preventScroll:true});
    else if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
  }
  sidebar.toggleAttribute('inert',shouldHide);
  sidebar.setAttribute('aria-hidden',shouldHide?'true':'false');
}
window.toggleAdminDrawer=function(open){setAdminDrawer(open ?? !document.body.classList.contains('admin-drawer-open'));};
function syncAdminChrome(){
  document.querySelectorAll('[data-admin-nav]').forEach(btn=>btn.classList.toggle('active',btn.dataset.adminNav===currentSection));
  const search=document.getElementById('adminNavSearch');
  if(search)search.value='';
  document.querySelectorAll('#adminNavList [data-admin-nav]').forEach(button=>{button.hidden=false;button.setAttribute('aria-current',button.dataset.adminNav===currentSection?'page':'false');});
  showAdminWorkspace(adminSectionGroupName(currentSection));
  const status=document.getElementById('adminNavSearchStatus');if(status)status.textContent=`${adminSections.length} قسمًا متاحًا`;
  const activeNavigation=document.querySelector(`[data-admin-nav="${currentSection}"]`);
  activeNavigation?.closest('.admin-nav-group')?.setAttribute('open','');
  activeNavigation?.closest('.admin-all-tools')?.setAttribute('open','');
  const label=document.getElementById('adminCurrentSectionLabel');
  if(label) label.textContent=adminSectionGroupName(currentSection);
  const desktopLabel=document.getElementById('adminDesktopSectionLabel');
  if(desktopLabel)desktopLabel.textContent=adminSectionGroupName(currentSection);
  const breadcrumb=document.getElementById('adminDesktopSectionBreadcrumb');
  if(breadcrumb)breadcrumb.textContent=adminSectionName(currentSection);
  const description=document.getElementById('adminDesktopSectionDescription');
  if(description)description.textContent=adminSectionDescriptions[currentSection]||'';
  const pageIcon=document.getElementById('adminDesktopSectionIcon');
  if(pageIcon){pageIcon.dataset.icon=adminSectionIcon(currentSection);pageIcon.innerHTML='';hydrateIcons();}
  let reports=document.getElementById('adminReportsContext');
  if(!reports){
    reports=document.createElement('form');reports.id='adminReportsContext';reports.className='admin-report-context';
    document.getElementById('adminNavList')?.after(reports);
    reports.addEventListener('submit',event=>{event.preventDefault();const code=reports.elements.studentCode.value;if(code)window.editStudent(code,'reports');});
  }
  if(reports){
    reports.hidden=adminSectionGroupName(currentSection)!=='التقارير والتواصل';
    if(!reports.hidden){
      const selected=reports.elements.studentCode?.value||'';
      reports.innerHTML=`<label for="adminReportStudent">تقرير الطالب للفترة المحددة</label><select name="studentCode" id="adminReportStudent" required><option value="">اختر طالبًا</option>${(adminData.students||[]).map(student=>`<option value="${safe(stCode(student))}" ${stCode(student)===selected?'selected':''}>${safe(student.name||student.studentName||stCode(student))}</option>`).join('')}</select><button class="btn primary" type="submit">معاينة التقرير والمتابعة</button>`;
    }
  }
  updateAdminBookingBadge();
}
function pendingBookingCount(){return pendingBookings().length;}
function updateAdminBookingBadge(){
  const count=pendingBookingCount();
  const badge=document.getElementById('adminBookingAlertCount');
  if(badge){badge.textContent=String(count);badge.hidden=count===0;}
  const button=document.getElementById('adminBookingAlertButton');
  if(button)button.classList.toggle('has-alerts',count>0);
}
let adminRenderVersion=0;
let adminSectionAction=null;
let adminSectionNavigationPending=false;
// Own the history entries created by the admin router. A cancelled pop restores
// the original entry with history.go, keeping both back and forward intact.
const adminRouteHistory=window.__tmAdminRouteHistory={
  started:false,index:0,url:'',state:null,restoring:false,
  start(){
    if(this.started)return;
    this.started=true;this.index=Number.isInteger(history.state?.__tmAdminIndex)?history.state.__tmAdminIndex:0;
    history.replaceState({...history.state,__tmAdminIndex:this.index},'',location.href);
    this.url=location.href;this.state=history.state;
  },
  push(id,url){
    this.start();const index=this.index+1,state={adminSection:id,__tmAdminIndex:index};
    history.pushState(state,'',url);this.index=index;this.url=location.href;this.state=state;
  },
  restore(){
    this.start();
    if(this.restoring){
      if(location.href===this.url)this.restoring=false;
      return;
    }
    if(location.href===this.url)return;
    const next=history.state?.__tmAdminIndex,previous=this.index;
    const hadEditor=window.TMAssessmentEditorGuard?.active();
    if(!requestAdminEditorLeave()){
      if(Number.isInteger(next)&&next!==previous){
        this.restoring=true;history.go(previous-next);
      }else{
        history.replaceState(this.state,'',this.url);
      }
      return;
    }
    this.index=Number.isInteger(next)?next:previous;
    if(!Number.isInteger(next))history.replaceState({...history.state,__tmAdminIndex:this.index},'',location.href);
    this.url=location.href;this.state=history.state;
    const id=adminRouteRegistry.resolve(location.href);
    if(id!==currentSection||hadEditor)window.goAdminSection(id,null,{history:false});
  }
};
window.goAdminSection=function(id,onReady,options={}){
  id=adminRouteRegistry.canonical(id);
  if(window.__adminOfflineMode&&id!=='attendance')return aToast('المتاح دون اتصال هو الحضور المحضّر فقط.');
  if(!adminRouteRegistry.has(id))return;
  if(!requestAdminEditorLeave())return;
  adminSectionAction=typeof onReady==='function'?{section:id,run:onReady}:null;
  adminSectionNavigationPending=true;
  if(currentSection==='payments'&&id!=='payments')window.stopMonthlyPaymentListeners?.();
  if(id==='attendance'&&currentSection!=='attendance'){attendanceDate=isoDateAdmin();attendanceCloudDate='';attendanceCloudError=null;}
  if(!window.__adminOfflineMode&&options.history!==false&&currentSection!==id){
    const url=new URL(location.href);url.searchParams.set('section',id);if(url.hash)url.hash='';
    if(window.__tmAdminRouteHistory)window.__tmAdminRouteHistory.push(id,url);
    else history.pushState({adminSection:id},'',url);
  }
  currentSection=id;
  if(navigator.onLine!==false&&!window.__adminOfflineMode)startAdminLiveData(id);
  syncAdminChrome();
  setAdminDrawer(false);
  window.scrollTo({top:0,behavior:'smooth'});
  const version=++adminRenderVersion,box=document.getElementById('adminContent');
  if(box)box.setAttribute('aria-busy','true');
  requestAnimationFrame(()=>{
    if(version!==adminRenderVersion)return;
    adminSectionNavigationPending=false;
    renderSection();
    document.getElementById('adminContent')?.removeAttribute('aria-busy');
  });
};

function requestAdminEditorLeave(){return window.TMAssessmentEditorGuard?window.TMAssessmentEditorGuard.request():window.TMLessonSummaryEditor?.request()!==false;}

function renderAdmin(){
  if(window.TMAssessmentEditorGuard?.active()||window.TMLessonSummaryEditor?.isOpen())return;
  if(window.__adminOfflineMode){if(window.__adminOfflineCapability)renderOfflineAdmin();return;}
  if(window.__tmAdminBundleState&&window.__tmAdminBundleState!=='ready')return;
  fresh();
  document.querySelector('.site-header')?.remove();
  document.querySelector('.v56-public-menu')?.remove();
  document.querySelector('.v56-public-menu-backdrop')?.remove();
  document.body.classList.add('admin-dashboard-active');
  const root=document.getElementById('adminRoot');
  root.className='admin-page admin-page-v37 admin-page-v38 admin-workspace-b admin-workspace-e phase53-admin';
  // Fill missing entries in the existing icon catalog; no additional bundle or requests.
  if(typeof icons==='object'){
    icons.bell||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Z"></path><path d="M10 21h4"></path></svg>';
    icons.userPlus||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="9" cy="7" r="4"></circle><path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M20 6v6M17 9h6"></path></svg>';
    icons.activity||='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M2 12h5l3-8 4 16 3-8h5"></path></svg>';
  }

  root.innerHTML=`
    <div class="admin-drawer-backdrop" id="adminDrawerBackdrop" onclick="toggleAdminDrawer(false)"></div>
    <div class="admin-attention-backdrop-v69" id="adminAttentionBackdrop" hidden onclick="toggleAdminAttentionPanel(false)"></div>
    <aside class="admin-sidebar" id="adminSidebar" aria-label="أقسام لوحة التحكم">
      <div class="admin-sidebar-head">
        <div class="logo admin-brand"><img class="admin-brand-logo" width="48" height="48" src="assets/technominds-logo.webp" alt="Techno Minds"><span>Techno Minds <small>Programming &amp; AI</small></span></div>
        <button class="admin-sidebar-close" type="button" aria-label="إغلاق القائمة" onclick="toggleAdminDrawer(false)">×</button>
      </div>
      <label class="admin-nav-search" for="adminNavSearch">
        <span data-icon="search" aria-hidden="true"></span>
        <input id="adminNavSearch" type="search" autocomplete="off" placeholder="ابحث عن قسم أو وظيفة" aria-controls="adminNavList">
        <kbd aria-hidden="true">/</kbd>
      </label>
      <div class="admin-nav-search-status" id="adminNavSearchStatus" aria-live="polite">${adminSections.length} قسمًا متاحًا</div>
      <div class="admin-nav" id="adminNavList">${adminNavigationHtml()}</div>
      <div class="admin-sidebar-footer">
        <span class="admin-live-state"><i></i> متصل مباشرة بالموقع</span>
        <div class="admin-staff-card"><span class="admin-staff-avatar">${safe(String(currentStaff?.name||'ع').trim().charAt(0)||'ع')}</span><span><small>الحساب الحالي</small><b>${safe(currentStaff?.name||'م. عمرو خالد')}</b></span><em>${safe(currentStaff?.role||'staff')}</em></div>
        <button class="btn dark" type="button" onclick="adminLogout()">تسجيل الخروج</button>
      </div>
    </aside>
    <main class="admin-main">
      <header class="admin-command-header admin-command-header-v68" aria-label="أوامر لوحة الإدارة"><div class="admin-mobile-header">
        <button class="admin-menu-button" type="button" aria-label="فتح قائمة لوحة التحكم" onclick="toggleAdminDrawer(true)"><span aria-hidden="true">☰</span></button>
        <div class="admin-mobile-brand"><img class="admin-mobile-logo" width="48" height="48" src="assets/technominds-logo.webp" alt="Techno Minds"><span><small>Techno Minds <i class="admin-mobile-live-dot" aria-label="متصل"></i></small><strong id="adminCurrentSectionLabel">${safe(adminSectionName(currentSection))}</strong></span></div>
        <button class="admin-mobile-home admin-mobile-alert-v69" id="adminAttentionMobileButton" type="button" aria-label="فتح تنبيهات المتابعة" onclick="toggleAdminAttentionPanel()"><span data-icon="bell"></span><b id="adminAttentionMobileCount" hidden>0</b></button>
      </div>
        <div class="admin-heading-cluster-v68">
          <span class="admin-page-icon-v68" id="adminDesktopSectionIcon" data-icon="${adminSectionIcon(currentSection)}" aria-hidden="true"></span>
          <div class="admin-welcome-v68">
            <span class="admin-location"><span>لوحة الإدارة</span><i aria-hidden="true">/</i><b id="adminDesktopSectionBreadcrumb">${safe(adminSectionGroupName(currentSection))}</b></span>
            <h1 id="adminDesktopSectionLabel">${safe(adminSectionName(currentSection))}</h1>
            <p id="adminDesktopSectionDescription">${safe(adminSectionDescriptions[currentSection]||'')}</p>
          </div>
        </div>
        <details class="admin-command-more" open><summary aria-label="أدوات الإدارة: البحث والمظهر والتحديث ومعاينة الموقع">⋯</summary><div class="header-actions admin-command-actions">
          <button class="btn ghost admin-global-search phase5-icon-action" title="البحث في الإدارة" type="button" aria-label="البحث في أقسام الإدارة" onclick="toggleAdminDrawer(true);document.getElementById('adminNavSearch')?.focus()"><span data-icon="search"></span><span class="admin-search-label">ابحث عن قسم أو وظيفة...</span></button>
          <button class="btn ghost phase5-icon-action admin-account-action" type="button" aria-label="الحساب الحالي" title="الحساب الحالي" onclick="toggleAdminDrawer(true);document.querySelector('.admin-staff-card')?.scrollIntoView({block:'nearest'})"><span data-icon="user"></span><span class="admin-account-initial">${safe(String(currentStaff?.name||'ع').trim().charAt(0))}</span><span class="admin-account-name">${safe(currentStaff?.name||'م. عمرو خالد')}</span><span class="tm-screen-reader">الحساب الحالي</span></button>
          <button class="admin-hero-theme-icon" id="themeToggleAdmin" type="button" aria-label="تغيير الوضع" title="تغيير الوضع"></button>
          <button class="btn ghost admin-attention-button-v69 phase5-icon-action" id="adminAttentionButton" aria-label="تنبيهات المتابعة" title="تنبيهات المتابعة" aria-controls="adminAttentionPanel" aria-expanded="false" type="button" onclick="toggleAdminAttentionPanel()"><span data-icon="bell"></span><span class="tm-screen-reader">تنبيهات المتابعة</span><b id="adminAttentionCount" class="admin-alert-count" hidden>0</b></button>
          <button class="btn primary phase5-icon-action" id="adminSaveButton" aria-label="تحديث البيانات" title="تحديث البيانات" type="button" onclick="forceFirestoreSync()"><span data-icon="refresh-cw"></span><span class="admin-save-label tm-screen-reader" aria-live="polite">تحديث البيانات</span></button>
          <button class="btn ghost phase5-icon-action" type="button" aria-label="معاينة الموقع" title="معاينة الموقع" onclick="location.href='index.html'"><span data-icon="external-link"></span><span class="tm-screen-reader">معاينة الموقع</span></button>
        </div>
      </header>
      ${window.__adminOfflineMode?'<div class="admin-offline-banner"><b>وضع الحضور دون إنترنت</b><span>سيتم رفع عمليات المسح تلقائيًا عند عودة الاتصال.</span></div>':''}
      ${adminWorkspaceBar()}
      <div id="adminContent"></div>
    </main>
    <aside class="admin-attention-panel-v69" id="adminAttentionPanel" hidden aria-label="تنبيهات متابعة الطلاب" aria-live="polite"><div class="admin-attention-head-v69"><div><span>متابعة تحتاج تدخلك</span><h2>تنبيهات الطلاب</h2></div><button type="button" aria-label="إغلاق" onclick="toggleAdminAttentionPanel(false)">×</button></div><div id="adminAttentionPanelBody" class="admin-attention-body-v69"><div class="portal-loading"><span></span><b>جارٍ تجهيز التنبيهات…</b></div></div><div class="admin-attention-footer-v69"><button type="button" class="small-btn" onclick="refreshAdminAttentionAlerts(true)">تحديث التنبيهات</button><button type="button" class="small-btn ghost" onclick="enableBookingNotifications()">تفعيل إشعارات الحجوزات وطلبات النقل</button></div></aside>
    <nav class="admin-mobile-bottom" aria-label="التنقل السريع في لوحة التحكم">
      ${[['overview','bar-chart','الرئيسية'],['students','users','الطلاب'],['attendance','calendar','الحضور'],['payments','database','المالية']].map(([id,ic,name])=>`<button type="button" data-admin-nav="${id}" class="${id===currentSection?'active':''}"><span data-icon="${ic}"></span><span>${name}</span></button>`).join('')}
      <details class="admin-mobile-more"><summary aria-label="الأقسام: التقييمات والمحتوى والتقارير والإعدادات"><span aria-hidden="true">⋯</span><span>الأقسام</span></summary><div class="admin-mobile-more-list"><button type="button" data-admin-nav="exams"><span data-icon="clipboard"></span><span>التقييمات</span></button><button type="button" data-admin-nav="curriculum"><span data-icon="book-open"></span><span>المحتوى</span></button><button type="button" data-admin-nav="motivation"><span data-icon="bar-chart"></span><span>التقارير</span></button><button type="button" data-admin-nav="settings"><span data-icon="settings"></span><span>الإعدادات</span></button><button type="button" onclick="openStudentNotificationCenter()"><span data-icon="bell"></span><span>إشعارات الطلاب</span></button><button type="button" onclick="toggleAdminDrawer(true)"><span aria-hidden="true">☰</span><span>كل الأقسام</span></button></div></details></nav>`;
  const brand=document.querySelector('#adminRoot .admin-brand'),brandSlot=document.querySelector('#adminRoot .admin-mobile-brand');
  if(brand&&brandSlot){const label=brandSlot.querySelector('#adminCurrentSectionLabel');brandSlot.replaceChildren(brand);if(label)brand.querySelector('span')?.append(label);}
  const navigation=document.getElementById('adminNavList');
  const switcher=navigation?.querySelector('.admin-workspace-switcher');
  const main=document.querySelector('#adminRoot .admin-main');
  if(navigation&&switcher&&main){
    navigation.before(switcher);
    const contentBox=document.getElementById('adminContent');
    contentBox.before(navigation);
    navigation.setAttribute('aria-label','تبويبات مساحة العمل');
    navigation.classList.add('admin-workspace-tabs');
  }
  syncAdminCommandMenu();
  setupTheme();
  bindNav();
  bindAdminNavigationTools();
  bindAdminWorkspaceBar();
  setAdminDrawer(false);
  renderSection();
  syncAdminChrome();
  hydrateIcons();
  if(window.__tmAdminHydrating||window.__tmAdminBootstrapRendering)return;
  if(navigator.onLine!==false&&!window.__adminOfflineMode){startBookingNotifications();startAdminLiveData();}
  setTimeout(()=>{mergeOfflineAttendanceQueue().then(()=>renderOfflineAttendanceStatus()).catch(()=>renderOfflineAttendanceStatus());if(navigator.onLine!==false)syncOfflineAttendanceNow(true);},0);
  // QR camera library is loaded by the existing scanner action when needed.

}

window.enableBookingNotifications=async function(){
  if(!('Notification' in window))return aToast('المتصفح لا يدعم إشعارات الهاتف');
  if(!confirm('السماح بإشعارات الحجوزات وطلبات النقل على هذا الجهاز، حتى لو كانت اللوحة مغلقة؟'))return;
  try{
    const permission=await Notification.requestPermission();
    if(permission!=='granted')return aToast('لم يتم منح إذن الإشعارات. يمكنك تغييره من إعدادات الموقع');
    if(!window.MFCloud?.registerTeacherPushToken)throw new Error('PUSH_UNAVAILABLE');
    const result=await window.MFCloud.registerTeacherPushToken();
    if(result?.registered!==true)throw new Error('PUSH_REGISTRATION_FAILED');
    localStorage.setItem('mf-booking-notifications','1');
    startBookingNotifications();
    aToast('تم تسجيل الجهاز لإشعارات الحجوزات وطلبات النقل');
  }catch(error){
    const raw=`${error?.code||''} ${error?.message||''}`;
    aToast(/VAPID_KEY_REQUIRED/.test(raw)?'إعداد إشعارات الهاتف غير مكتمل':'تعذر تسجيل الجهاز للإشعارات. راجع إذن المتصفح وحاول تاني.');
  }
};
function startBookingNotifications(){if(bookingNotificationUnsubscribe||!window.MFCloud?.subscribeToBookings)return;bookingNotificationUnsubscribe=adminLiveSubscription(callback=>window.MFCloud.subscribeToBookings(callback),(rows,changes)=>{adminData.bookings=rows.filter(row=>{const code=String(row.code||row.id||'');return !bookingActionPending.has(code)&&!acceptedBookingCodes.has(code);});saveData(adminData);updateAdminBookingBadge();window.refreshAdminAttentionFromBookings?.();if(bookingListenerReady){changes.filter(change=>change.type==='added').forEach(change=>{const b=change.doc.data();const code=String(b.code||change.doc.id||'');if(bookingActionPending.has(code)||acceptedBookingCodes.has(code))return;aToast(`حجز جديد: ${b.name||b.studentName||'طالب جديد'}`);if(!navigator.serviceWorker&&'Notification' in window&&Notification.permission==='granted'&&localStorage.getItem('mf-booking-notifications')==='1'){try{const n=new Notification('Techno Minds',{body:b.name||b.studentName||'',tag:'booking-'+code});n.onclick=()=>{window.focus();goAdminSection('bookings');};}catch(_){}}});}bookingListenerReady=true;if(currentSection==='bookings'&&!bookingActionPending.size)renderBookings();});}

function adminCanRefreshLiveSection(){
  if(adminSectionNavigationPending||adminSectionAction?.section===currentSection)return false;
  if(document.querySelector('#examCreatorPanel:not([hidden]),#assignmentFormV6061:not([hidden]),form[data-draft-dirty="true"]'))return false;
  const active=document.activeElement;
  return !(active instanceof HTMLElement&&active.closest('form,.admin-action-modal,.issued-codes-modal'));
}
function stopAdminSectionLiveData(section){
  if(section!=='studentRequests'&&adminTransferRequestsUnsubscribe){adminTransferRequestsUnsubscribe();adminTransferRequestsUnsubscribe=null;}
  if(section!=='assignments'&&adminHomeworkSubmissionsUnsubscribe){adminHomeworkSubmissionsUnsubscribe();adminHomeworkSubmissionsUnsubscribe=null;}
  if(section!=='exams'&&adminExamAttemptsUnsubscribe){adminExamAttemptsUnsubscribe();adminExamAttemptsUnsubscribe=null;}
  if(section!=='motivation'&&adminMotivationUnsubscribe){adminMotivationUnsubscribe();adminMotivationUnsubscribe=null;}
}
let rosterCheckPending=false,rosterLastCheck=0;
async function verifyRetainedStudents(extra=[],force=false){
  if(rosterCheckPending||!window.MFCloud?.getStudentRosterRecordsAdmin||!window.MFCloud.auth?.currentUser)return;
  if(!force&&!extra.length&&(currentSection!=='students'||Date.now()-rosterLastCheck<60000))return;
  const codes=[...new Set([...extra,...(!extra.length&&(force||currentSection==='students')?adminRosterState.retainedIds():[])])];
  if(!codes.length)return;
  const ticket=adminRosterState.ticket(),uid=window.MFCloud.auth.currentUser.uid;
  rosterCheckPending=true;rosterLastCheck=Date.now();
  try{
    const rows=[],missing=[];
    for(let i=0;i<codes.length;i+=100){
      const result=await window.MFCloud.getStudentRosterRecordsAdmin({codes:codes.slice(i,i+100)});
      rows.push(...result.rows);missing.push(...result.missing);
    }
    if(uid!==window.MFCloud.auth?.currentUser?.uid||!adminRosterState.verified(rows,missing,ticket))return;
    const previous=new Map((adminData.students||[]).map(row=>[stCode(row),row]));
    adminData.students=adminRosterState.view().map(row=>adminRosterState.mergeStudentRecord(previous.get(stCode(row)),row));
    if(currentSection==='students'&&adminCanRefreshLiveSection())renderStudents();
  }catch(error){console.warn('roster-verification',error);}
  finally{rosterCheckPending=false;}
}
function startAdminLiveData(section=currentSection){
  if(window.__tmAdminHydrating)return;
  stopAdminSectionLiveData(section);
  const needsGroups=['schedules','attendance','assignments','exams','materials','theoryLectures','curriculum'].includes(section);
  const needsStudents=['overview','students','motivation','attendance','warnings','payments'].includes(section);
  // Keep shared listeners across quick navigation, then release them when idle.
  // This avoids repeated initial snapshots while bounding background reads.
  if(needsGroups){clearTimeout(stopAdminLiveData.groupsIdleTimer);stopAdminLiveData.groupsIdleTimer=null;}
  else if(adminGroupsUnsubscribe&&!stopAdminLiveData.groupsIdleTimer)stopAdminLiveData.groupsIdleTimer=setTimeout(()=>{
    stopAdminLiveData.groupsIdleTimer=null;adminGroupsUnsubscribe?.();adminGroupsUnsubscribe=null;
  },120000);
  if(needsStudents){clearTimeout(stopAdminLiveData.studentsIdleTimer);stopAdminLiveData.studentsIdleTimer=null;}
  else if(adminStudentsUnsubscribe&&!stopAdminLiveData.studentsIdleTimer)stopAdminLiveData.studentsIdleTimer=setTimeout(()=>{
    stopAdminLiveData.studentsIdleTimer=null;adminStudentsUnsubscribe?.();adminStudentsUnsubscribe=null;
  },120000);
  if(needsGroups&&!adminGroupsUnsubscribe&&window.MFCloud?.subscribeToGroups){
    adminGroupsUnsubscribe=adminLiveSubscription(callback=>window.MFCloud.subscribeToGroups(callback),rows=>{
      adminData.groups=Array.isArray(rows)?rows:[];saveData(adminData);
      if(currentSection==='schedules'&&adminCanRefreshLiveSection())renderSchedules();
    });
  }
  if(needsStudents&&!adminStudentsUnsubscribe&&window.MFCloud?.subscribeToStudents){
    adminStudentsUnsubscribe=adminLiveSubscription(callback=>window.MFCloud.subscribeToStudents(callback),(rows,changes)=>{
      const previous=new Map((adminData.students||[]).map(student=>[stCode(student),student]));
      if((rows||[]).some(row=>{const old=previous.get(stCode(row));return old&&(old.paymentAmount!==row.paymentAmount||old.paymentMonth!==row.paymentMonth||old.paymentAcademicYear!==row.paymentAcademicYear||old.paid!==row.paid);}))adminPaymentPeriods.key='';
      adminData.students=adminRosterState.mergeLive((rows||[]).map(row=>({...row,_searchOnly:false}))).map(row=>{const old=previous.get(stCode(row))||{};return adminRosterState.mergeStudentRecord(old,row);});
      saveData(adminData);
      const removed=(changes||[]).filter(change=>change.type==='removed').map(change=>stCode(change.doc.data())).filter(Boolean);
      if(removed.length)verifyRetainedStudents(removed,true);
      else if(currentSection==='students')verifyRetainedStudents();
      if((currentSection==='overview'||currentSection==='students'||currentSection==='payments')&&adminCanRefreshLiveSection())renderSection();
    });
  }
  if(section==='studentRequests'&&!adminTransferRequestsUnsubscribe&&window.MFCloud?.subscribeToStudentTransferRequests){
    adminTransferRequestsUnsubscribe=adminLiveSubscription(callback=>window.MFCloud.subscribeToStudentTransferRequests(callback),rows=>{
      adminData.studentTransferRequests=Array.isArray(rows)?rows:[];adminAttendanceTransfersLoaded=true;saveData(adminData);
      if(currentSection==='studentRequests'&&adminCanRefreshLiveSection())renderStudentRequests();
    });
  }
  const activityNotice=(type,row)=>{adminData.adminNotifications=adminData.adminNotifications||[];const id=`${type}:${row.id||row.studentCode||Date.now()}`;if(adminData.adminNotifications.some(item=>item.id===id))return;const title=type==='homework'?'تسليم واجب جديد':type==='exam'?'محاولة امتحان جديدة':'حركة تحفيز جديدة';adminData.adminNotifications.unshift({id,type,title,studentCode:row.studentCode||'',studentName:row.studentName||'',createdAt:new Date().toISOString(),read:false});adminData.adminNotifications=adminData.adminNotifications.slice(0,100);saveData(adminData);aToast(`${title}: ${row.studentName||row.studentCode||'طالب'}`);};
  if(section==='assignments'&&!adminHomeworkSubmissionsUnsubscribe&&window.MFCloud?.subscribeToHomeworkSubmissions){adminHomeworkSubmissionsUnsubscribe=adminLiveSubscription(callback=>window.MFCloud.subscribeToHomeworkSubmissions(callback),(rows,changes,error)=>{if(error)return console.warn('homework-live',error);adminData.homeworkSubmissions=rows||[];for(const row of rows||[]){const student=(adminData.students||[]).find(st=>stCode(st)===row.studentCode);if(student){student.homeworks=student.homeworks||[];const i=student.homeworks.findIndex(item=>item.id===row.id);if(i<0)student.homeworks.push(row);else student.homeworks[i]=row;}}(adminAcademicListenersReady?changes:[]).filter(change=>change.type==='added').forEach(change=>activityNotice('homework',{id:change.doc.id,...change.doc.data()}));saveData(adminData);if(currentSection==='assignments'&&adminCanRefreshLiveSection())renderAssignments();});}
  if(section==='exams'&&!adminExamAttemptsUnsubscribe&&window.MFCloud?.subscribeToExamAttempts){adminExamAttemptsUnsubscribe=adminLiveSubscription(callback=>window.MFCloud.subscribeToExamAttempts(callback),(rows,changes,error)=>{if(error)return console.warn('exam-live',error);adminData.examAttempts=rows||[];(adminAcademicListenersReady?changes:[]).filter(change=>change.type==='added').forEach(change=>activityNotice('exam',{id:change.doc.id,...change.doc.data()}));saveData(adminData);if(currentSection==='exams'&&adminCanRefreshLiveSection())renderExams();});}
  if(section==='motivation'&&!adminMotivationUnsubscribe&&window.MFCloud?.subscribeToMotivationTransactions){adminMotivationUnsubscribe=adminLiveSubscription(callback=>window.MFCloud.subscribeToMotivationTransactions(callback),(rows,changes,error)=>{if(error)return console.warn('motivation-live',error);adminData.motivationTransactions=rows||[];(adminAcademicListenersReady?changes:[]).filter(change=>change.type==='added').forEach(change=>activityNotice('motivation',{id:change.doc.id,...change.doc.data()}));saveData(adminData);});}
  setTimeout(()=>{adminAcademicListenersReady=true;},0);
}

function syncAdminCommandMenu(){
  const menu=document.querySelector('#adminRoot .admin-command-more'),mobile=document.querySelector('#adminRoot .admin-mobile-header'),actions=menu?.querySelector('.admin-command-actions'),account=document.querySelector('#adminRoot .admin-account-action');
  if(!menu||!mobile||!actions||!account)return;
  const compact=window.matchMedia('(max-width:980px)').matches;
  if(menu.dataset.compact!==String(compact)){menu.open=!compact;menu.dataset.compact=String(compact);}
  if(compact&&account.parentElement!==mobile)mobile.append(account);
  else if(!compact&&account.parentElement!==actions)actions.append(account);
  const context=document.querySelector('#adminRoot .admin-workspace-bar'),header=menu.closest('.admin-command-header');
  if(context&&header){if(compact&&context.parentElement!==header.parentElement)header.after(context);else if(!compact&&context.parentElement!==actions)actions.insertBefore(context,account);}
}
let adminReleaseReviewPending=false;
function confirmAdminContentRelease(item,options={}){
  if(adminReleaseReviewPending)return Promise.resolve(false);
  const when=value=>{if(!value)return 'غير محدد';if(/^\d{4}-\d{2}-\d{2}$/.test(value))return value;const date=new Date(value);return Number.isFinite(date.getTime())?new Intl.DateTimeFormat('ar-EG',{timeZone:'Africa/Cairo',dateStyle:'medium',timeStyle:'short'}).format(date):String(value);};
  const files=options.fileNames||[item.fileName].filter(Boolean),targets=Array.isArray(item.targetStudentCodes)?item.targetStudentCodes:[],visible=item.published!==false&&item.active!==false&&!['draft','hidden','archived'].includes(item.status),rows=[
    ['المحتوى',item.title||'بدون عنوان'],['النوع',options.kind||'محتوى تعليمي'],['الصف',item.grade||'كل الصفوف'],['المجموعة',targets.length?'طلاب محددون: '+targets.length:item.group||'كل المجموعات'],['الفترة',[item.academicYear,item.term].filter(Boolean).join(' · ')||'الفترة الحالية'],['الحالة',options.stateLabel||(visible?'منشور للطلاب':'غير منشور للطلاب')],
    ...(item.questionCount?[['عدد الأسئلة',item.questionCount]]:[]),...(item.duration?[['مدة الامتحان',item.duration+' دقيقة']]:[]),['الإتاحة بتوقيت القاهرة',when(item.openAt||item.publishAt)],['آخر موعد',when(item.closeAt||item.dueDate)],['الملفات',files.length?files.join('، '):'بدون ملف'],['رابط Drive',item.linkUrl||'بدون رابط']
  ];
  const dialog=document.createElement('dialog');dialog.id='adminPublishReview';dialog.className='account-admin-dialog admin-publish-review';dialog.setAttribute('aria-labelledby','adminPublishReviewTitle');
  dialog.innerHTML='<h2 id="adminPublishReviewTitle">راجع قبل '+(visible?'النشر':'الحفظ')+'</h2><p>تأكد من الصف والمجموعة والمواعيد والمرفقات. الرجوع للتعديل لا يحفظ أو يرفع أي ملف.</p><dl>'+rows.map(([label,value])=>'<div><dt>'+safe(label)+'</dt><dd>'+safe(String(value))+'</dd></div>').join('')+'</dl><div class="mobile-actions"><button type="button" class="btn ghost" data-release-cancel autofocus>الرجوع للتعديل</button><button type="button" class="btn primary" data-release-confirm>تأكيد الحفظ</button></div>';
  if(typeof dialog.showModal!=='function')return Promise.resolve(window.confirm(rows.map(row=>row.join(': ')).join('\n')));
  const previous=document.activeElement,originForm=options.form,submitLock=originForm?.dataset.tmSubmitLockedUntil;adminReleaseReviewPending=true;document.body.append(dialog);
  return new Promise(resolve=>{
    let done=false;const cancel=()=>{if(dialog.open)dialog.close('cancel');};
    const finish=()=>{if(done)return;done=true;options.signal?.removeEventListener('abort',cancel);const confirmed=dialog.returnValue==='publish'&&!options.signal?.aborted;dialog.remove();adminReleaseReviewPending=false;if(!confirmed&&originForm?.isConnected&&originForm.dataset.tmSubmitLockedUntil===submitLock)delete originForm.dataset.tmSubmitLockedUntil;if(previous?.isConnected)previous.focus({preventScroll:true});resolve(confirmed);};
    dialog.querySelector('[data-release-cancel]').onclick=cancel;dialog.querySelector('[data-release-confirm]').onclick=()=>dialog.close('publish');dialog.addEventListener('close',finish,{once:true});options.signal?.addEventListener('abort',cancel,{once:true});
    if(options.signal?.aborted){finish();return;}
    try{dialog.showModal();}catch(error){dialog.remove();adminReleaseReviewPending=false;resolve(false);}
  });
}
function openStudentNotificationCenter(){window.__tmOpenNotificationCenter=true;goAdminSection('warnings');}
function bindNav(){
  const more=document.querySelector('#adminRoot .admin-mobile-more');if(more&&!more.__bound){more.addEventListener('click',event=>{if(event.target.closest('button'))more.open=false;});more.__bound=true;}
  document.querySelectorAll('[data-admin-nav]').forEach(btn=>{btn.onclick=()=>goAdminSection(btn.dataset.adminNav);});
  document.querySelectorAll('[data-admin-workspace]').forEach(btn=>{btn.onclick=()=>{const input=document.getElementById('adminNavSearch');if(input){input.value='';input.dispatchEvent(new Event('input'));}showAdminWorkspace(btn.dataset.adminWorkspace);setAdminDrawer(false);};});
  if(!window.__adminEscapeBound){
    document.addEventListener('keydown',event=>{if(event.key==='Escape'){setAdminDrawer(false);document.querySelectorAll('.admin-review-shortcuts[open],.admin-mobile-more[open],.admin-command-more[open]').forEach(menu=>menu.open=false);}});
    document.addEventListener('click',event=>{if(!window.matchMedia('(max-width:980px)').matches)return;for(const menu of document.querySelectorAll('.admin-command-more[open],.admin-mobile-more[open]'))if(!menu.contains(event.target))menu.open=false;});
    window.addEventListener('resize',()=>{if(!window.matchMedia('(max-width:980px)').matches)setAdminDrawer(false);syncAdminDrawerSearchPlacement();syncAdminCommandMenu();});
    window.__adminEscapeBound=true;
  }
}
function bindAdminNavigationTools(){
  const input=document.getElementById('adminNavSearch'),status=document.getElementById('adminNavSearchStatus');
  if(!input)return;
  const normalize=value=>typeof normalizeText==='function'?normalizeText(value):String(value||'').trim().toLocaleLowerCase('ar');
  const filter=()=>{
    syncAdminDrawerSearchPlacement();
    const query=normalize(input.value),buttons=[...document.querySelectorAll('#adminNavList [data-admin-nav]')];
    let visible=0;
    buttons.forEach(button=>{const match=!query||normalize(button.dataset.adminNavSearch).includes(query);button.hidden=!match;if(match)visible+=1;});
    const primary=document.querySelector('#adminNavList .admin-nav-primary');
    if(primary)primary.hidden=!!query&&![...primary.querySelectorAll('[data-admin-nav]')].some(button=>!button.hidden);
    document.querySelectorAll('#adminNavList [data-admin-nav-group]').forEach(group=>{
      const hasVisible=[...group.querySelectorAll('[data-admin-nav]')].some(button=>!button.hidden);
      const selected=document.querySelector('[data-admin-workspace][aria-expanded="true"]')?.dataset.adminWorkspace||adminSectionGroupName(currentSection);
      group.hidden=query?!hasVisible:group.dataset.adminNavGroup!==selected;
    });
    const allTools=document.getElementById('adminAllTools');
    if(allTools&&query){const hasVisible=[...allTools.querySelectorAll('[data-admin-nav]')].some(button=>!button.hidden);allTools.hidden=!hasVisible;allTools.open=hasVisible;}
    else if(allTools)allTools.hidden=false;
    if(status)status.textContent=query?`${visible} نتيجة من ${adminSections.length}`:`${adminSections.length} قسمًا متاحًا`;
  };
  input.addEventListener('input',filter);
  input.addEventListener('keydown',event=>{if(event.key==='Escape'&&input.value){event.stopPropagation();input.value='';filter();}});
  if(!window.__adminNavShortcutBound){
    document.addEventListener('keydown',event=>{
      const target=event.target;
      if(event.key==='/'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!(target instanceof HTMLElement&&target.matches('input,textarea,select,[contenteditable="true"]'))){
        const search=document.getElementById('adminNavSearch');if(!search)return;event.preventDefault();setAdminDrawer(true);search.focus();
      }
    });
    window.__adminNavShortcutBound=true;
  }
}
window.adminLogout=async function(){
  const counts=await window.OfflineAttendance?.counts(currentStaff?.uid);
  if(counts?.total&&!confirm(`يوجد ${counts.total} سجل غير متزامن. سيظل محفوظًا على هذا الجهاز ويحتاج دخول الحساب نفسه للمزامنة. تسجيل الخروج؟`))return;
  try{
    await window.MFCloud?.unregisterTeacherPushToken?.().catch(error=>console.warn('push-unregister',error));
    await window.MFCloud?.signOut?.();
  }catch(error){aToast(adminActionErrorMessage(error,'تعذر تسجيل الخروج. حاول مرة أخرى.'));return;}
  if(!counts?.total)await window.OfflineAttendance?.clearRoster().catch(error=>console.warn('offline-roster-clear',error));
  localStorage.removeItem(OFFLINE_STAFF_PROFILE_KEY);
  if(window.__tmRosterCheckTimer)clearInterval(window.__tmRosterCheckTimer);if(typeof adminRosterState!=='undefined')adminRosterState.clear();currentStaff=null;window.__adminOfflineCapability=null;window.__adminOfflineMode=false;clearTimeout(typeof staffCacheTimer==='undefined'?null:staffCacheTimer);sessionStorage.removeItem(typeof STORAGE_KEY==='undefined'?'technominds_academy_v60_data':STORAGE_KEY);
  stopAdminLiveData();
  location.reload();
};
window.forceFirestoreSync=async function(){const button=document.getElementById('adminSaveButton'),label=button?.querySelector('.admin-save-label');if(button?.disabled)return;try{if(!window.MFCloud?.saveSiteData)throw new Error('Sync service unavailable');if(button)button.disabled=true;if(label)label.textContent='جارٍ الحفظ…';await window.MFCloud.saveSiteData(adminData);saveData(adminData);if(label)label.textContent='تم الحفظ';aToast('تم حفظ جميع التغييرات');setTimeout(()=>{if(label)label.textContent='حفظ التغييرات';},1600);}catch(error){if(label)label.textContent='إعادة المحاولة';aToast(adminActionErrorMessage(error,'تعذر حفظ التغييرات.'));}finally{if(button)button.disabled=false;}};

const adminPaymentPeriods={key:'',statuses:new Map(),rows:new Map(),pending:null,updatedAt:0};
let overviewPaymentLoadQueued=false;
function adminPaymentPeriodKey(context=adminWorkspaceContext()){
  return `${context.academicYear}|${context.month}`;
}
function adminPaymentStatus(student){
  const key=adminPaymentPeriodKey(),code=stCode(student);
  if(student._paymentPeriod===key)return student.paymentStatus||null;
  return adminPaymentPeriods.key===key?adminPaymentPeriods.statuses.get(code)||null:null;
}
function refreshOverviewPaymentSummary(){
  if(currentSection!=='overview')return;
  const root=document.getElementById('adminContent');
  const active=document.activeElement;
  if(root?.contains(active)){
    active.addEventListener('blur',()=>requestAnimationFrame(refreshOverviewPaymentSummary),{once:true});
    return;
  }
  renderOverview();
}
async function loadAdminPaymentStatuses(){
  if(window.__adminOfflineMode||!window.MFCloud?.getStudentPaymentStatusesAdmin)return;
  const context=adminWorkspaceContext(),key=adminPaymentPeriodKey(context),uid=window.MFCloud.auth?.currentUser?.uid;
  const students=(adminData.students||[]).map(s=>({studentCode:stCode(s),grade:s.grade})).filter(s=>s.studentCode);
  const signature=key+'|'+students.map(s=>s.studentCode+':'+s.grade).sort().join(',');
  if(adminPaymentPeriods.signature===signature&&Date.now()-adminPaymentPeriods.updatedAt<15000)return;
  if(adminPaymentPeriods.pending?.signature===signature)return adminPaymentPeriods.pending.promise;
  const request={signature};adminPaymentPeriods.pending=request;
  const current=()=>adminPaymentPeriods.pending===request&&window.MFCloud?.auth?.currentUser?.uid===uid&&adminPaymentPeriodKey()===key;
  request.promise=(async()=>{
    const totals=new Map();
    for(let i=0;i<students.length;i+=100){
      const result=await window.MFCloud.getStudentPaymentStatusesAdmin({students:students.slice(i,i+100),academicYear:context.academicYear,month:context.month});
      if(!current())return;
      for(const row of result.rows||[])totals.set(row.studentCode,row);
    }
    if(!current())return;
    adminPaymentPeriods.key=key;adminPaymentPeriods.signature=signature;adminPaymentPeriods.rows=totals;
    adminPaymentPeriods.statuses=new Map([...totals].map(([code,row])=>[code,row.status]));adminPaymentPeriods.updatedAt=Date.now();
    if(currentSection==='students'&&document.getElementById('studentsTableBox'))window.refreshStudentsTable();
    if(currentSection==='overview')refreshOverviewPaymentSummary();
  })().catch(()=>{if(current())adminPaymentPeriods.key='';}).finally(()=>{if(adminPaymentPeriods.pending===request)adminPaymentPeriods.pending=null;});
  return request.promise;
}
let initialAttentionOwner=null;
function scheduleInitialAdminAttention(uid){
  if(!uid||initialAttentionOwner===uid)return;
  initialAttentionOwner=uid;
  const run=()=>{
    if(initialAttentionOwner!==uid)return;
    initialAttentionOwner=null;
    if(window.MFCloud?.auth?.currentUser?.uid!==uid||currentStaff?.uid!==uid||navigator.onLine===false)return;
    window.refreshAdminAttentionAlerts?.();
  };
  if(typeof window.requestIdleCallback==='function')window.requestIdleCallback(run,{timeout:3000});
  else setTimeout(run,250);
}
function queueOverviewPaymentLoad(){
  if(overviewPaymentLoadQueued||adminPaymentPeriods.key===adminPaymentPeriodKey()||window.__adminOfflineMode)return;
  overviewPaymentLoadQueued=true;
  const uid=window.MFCloud?.auth?.currentUser?.uid;
  requestAnimationFrame(()=>setTimeout(()=>{
    overviewPaymentLoadQueued=false;
    if(currentSection==='overview'&&window.document?.getElementById('adminContent')&&window.MFCloud?.auth?.currentUser?.uid===uid&&adminPaymentPeriods.key!==adminPaymentPeriodKey())loadAdminPaymentStatuses();
  },0));
}
function stats(){fresh();const today=isoDateAdmin(); const att=(adminData.students||[]).filter(s=>(s.attendance||[]).some(a=>String(a.date)===today&&a.status==='present')).length; const bookings=adminData.bookings.filter(b=>!String(b.status||'').includes('تم القبول')).length; return {students:adminData.students.length,bookings,unpaid:adminPaymentPeriods.key===adminPaymentPeriodKey()?(adminData.students||[]).filter(s=>s.active!==false&&adminPaymentPeriods.statuses.get(stCode(s))!=='paid').length:'—',att};}
function renderOverview(){
  queueOverviewPaymentLoad();
  const s=stats(),pendingExam=(adminData.examAttempts||[]).filter(row=>window.TMResults.isExamGradePending(row)).length,pendingTransfers=(adminData.studentTransferRequests||[]).filter(row=>!row.status||row.status==='pending').length;
  const activeGroups=(adminData.groups||[]).filter(group=>group.active!==false).length,urgent=s.bookings+pendingExam+pendingTransfers;
  const today=new Intl.DateTimeFormat('ar-EG',{weekday:'long',day:'numeric',month:'long'}).format(new Date());
  // Chart uses only already loaded attendance, never synthetic percentages or extra reads.
  const loadedMonth=isoDateAdmin().slice(0,7),weekRows=Array.from({length:4},()=>({present:0,total:0}));
  for(const student of adminData.students||[])for(const row of student.attendance||[]){const date=String(row.date||'');if(!date.startsWith(loadedMonth)||!['present','absent','late'].includes(row.status))continue;const index=Math.min(3,Math.floor((Number(date.slice(8,10))-1)/7));if(index<0||!Number.isFinite(index))continue;weekRows[index].total++;if(row.status==='present'||row.status==='late')weekRows[index].present++;}
  const loadedAttendanceChart=weekRows.some(row=>row.total)?`<figure class="reference-attendance-chart" aria-label="نسب الحضور في السجلات المحمّلة لهذا الشهر">${weekRows.map((row,index)=>{const value=row.total?Math.round(row.present/row.total*100):null;return `<div><b>${value===null?'—':value+'%'}</b><i style="--attendance-height:${value??0}%"></i><small>أسبوع ${index+1}</small></div>`;}).join('')}</figure><p class="reference-chart-note">${safe(loadedMonth)} · السجلات المحمّلة في الجلسة فقط</p>`:'<p class="admin-activity-empty">لا توجد سجلات حضور محمّلة لهذا الشهر.</p>';

  // Visual summaries reuse loaded state only; opening Home never fetches for a chart.
  const activeStudents=(adminData.students||[]).filter(student=>student.active!==false).length;
  const paymentReady=typeof s.unpaid==='number',paidCount=paymentReady?Math.max(0,activeStudents-s.unpaid):null;
  const attendanceReady=attendanceCloudDate===isoDateAdmin(),attCount=attendanceReady?s.att:null;
  const homeRing=(count,total,title,note)=>`<div class="admin-mini-ring"><strong style="--ring-progress:${count===null||!total?0:Math.round(Math.min(1,count/total)*100)}%"><span>${count===null?'—':count}<small> / ${total}</small></span></strong><b>${safe(title)}</b><small>${safe(count===null?'البيانات غير محمّلة بعد':note)}</small></div>`;

  // Derive recent activity from records already in memory; never fetch for presentation.
  const activity=[...(adminData.examAttempts||[]).map(row=>({title:row.examTitle||row.exam||'محاولة امتحان',date:row.submittedAt||row.startedAt||row.date,icon:'clipboard'})),...(adminData.bookings||[]).map(row=>({title:`طلب تسجيل · ${row.name||row.studentName||'طالب'}`,date:row.createdAt||row.date,icon:'user-plus'}))].filter(row=>row.date).sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,5);
  const followup=(adminData.students||[]).filter(student=>{const row=adminPaymentPeriods.rows.get(stCode(student));return paymentReady&&student.active!==false&&row&&row.priceConfigured!==false&&Number(row.remaining)>0;}).slice(0,5);
  const upcoming=(adminData.exams||[]).filter(exam=>exam.active!==false&&!exam.archived).slice(0,4);
  const secondary=`<div class="admin-home-secondary"><section class="card"><div class="admin-widget-heading"><div><h3>الطلاب المحتاجون متابعة</h3><p>حالات الاشتراك المتاحة في الجلسة</p></div></div><div class="admin-home-followup-list">${followup.map(student=>{const metrics=calcStudentAdmin(normalizeStudent(student)),status=adminPaymentStatus(student);return `<article class="admin-followup-row"><div><span class="student-avatar">${safe(String(stName(student)).charAt(0))}</span><span><b>${safe(stName(student))}</b><small>${safe(student.grade||'')} · ${safe(stCode(student))}</small></span></div><span class="badge ${status==='partial'?'warn':'danger'}">${status==='partial'?'دفع جزئي':'لم يسدد'}</span><span class="followup-performance">${metrics.avg==null?'—':metrics.avg+'%'}</span><button type="button" class="small-btn" ${renderActionAttrs('printStudentReport',[String(stCode(student))])} aria-label="تفاصيل الطالب">⋯</button></article>`;}).join('')||'<p class="admin-activity-empty">لا توجد حالات متابعة في البيانات المحمّلة.</p>'}</div></section><section class="card"><div class="admin-widget-heading"><div><h3>الاختبارات القادمة</h3><p>الاختبارات المتاحة في الجلسة</p></div></div><div class="admin-home-exam-list">${upcoming.map(exam=>`<article><span data-icon="clipboard"></span><div><b>${safe(exam.title||'اختبار')}</b><small>${safe(exam.grade||'')} · ${safe(exam.duration||exam.durationMinutes||'—')} دقيقة</small></div><time>${safe(String(exam.date||exam.startDate||exam.createdAt||'').slice(0,10))}</time></article>`).join('')||'<p class="admin-activity-empty">افتح الاختبارات لعرض بياناتها؛ لا يتم تحميلها لمجرد عرض الرئيسية.</p>'}</div></section></div><div class="admin-home-utilities"><section class="card"><h3>النظام والمنصة</h3><div class="utility-actions" id="homeSystemActions"></div></section><section class="card"><h3>التواصل والمتابعة</h3><div class="utility-actions" id="homeCommunicationActions"></div></section><section class="card"><h3>التقارير</h3><div class="utility-actions" id="homeReportActions"></div></section><section class="card"><h3>إحصاءات المحتوى</h3><small>من المحتوى المتاح في الجلسة</small><p>${(adminData.materials||[]).length} محاضرة عملية · ${(adminData.theoryLectures||[]).length} محاضرة نظرية</p><div class="utility-actions" id="homeContentActions"></div></section></div>`;
  content(`<section class="admin-overview-hero admin-overview-hero-v69"><div><span class="admin-overview-eyebrow"><i></i> ${safe(today)}</span><h2>مرحبًا، ${safe(currentStaff?.name||'م. عمرو خالد')} <span aria-hidden="true">👋</span></h2><p>نظرة سريعة على أداء المنصة والمهام المطلوبة اليوم</p></div><span class="admin-home-context">${safe(adminWorkspaceContext().term)} · ${safe(adminWorkspaceContext().academicYear)}</span></section><div class="admin-glance-grid-v69"><button type="button" onclick="goAdminSection('students')"><span data-icon="users"></span><small>طالب مسجل</small><b>${s.students}</b></button><button type="button" onclick="goAdminSection('attendance')"><span data-icon="user-check"></span><small>حضور اليوم</small><b>${attendanceCloudDate===isoDateAdmin()?s.att:'—'}</b></button><button type="button" onclick="goAdminSection('exams')"><span data-icon="clipboard"></span><small>ينتظر التصحيح</small><b>${adminRecordsReady?pendingExam:'—'}</b></button><button type="button" onclick="goAdminSection('bookings')"><span data-icon="user-plus"></span><small>طلبات التسجيل</small><b>${s.bookings}</b></button></div><details class="card admin-reveal-card-v69" open><summary><span data-icon="sparkles"></span><span><b>إجراءات سريعة</b><small>أدوات يومك الدراسي</small></span><em>طي</em></summary><div class="admin-task-grid-v37 reference-six-actions"><button type="button" class="admin-task-button" onclick="goAdminSection('students')"><span data-icon="upload"></span><b>استيراد وتصدير</b><small>من أدوات الطلاب</small></button><button type="button" class="admin-task-button primary-task" onclick="goAdminSection('attendance')"><span data-icon="qr"></span><b>تسجيل الحضور</b><small>QR أو كود الطالب</small></button><button type="button" class="admin-task-button" onclick="goAdminSection('assignments')"><span data-icon="file-text"></span><b>إنشاء واجب</b><small>الأسئلة وموعد التسليم</small></button><button type="button" class="admin-task-button" onclick="goAdminSection('exams')"><span data-icon="clipboard"></span><b>إنشاء امتحان</b><small>إعداد ونشر الاختبار</small></button><button type="button" class="admin-task-button" onclick="goAdminSection('materials')"><span data-icon="book-open"></span><b>إضافة محاضرة</b><small>ملف أو رابط جديد</small></button><button type="button" class="admin-task-button" onclick="goAdminSection('motivation')"><span data-icon="star"></span><b>تحفيز طالب</b><small>النقاط والترتيب</small></button></div></details><div class="admin-home-widgets"><section class="card admin-home-activity"><div class="admin-widget-heading"><span data-icon="activity"></span><div><h3>النشاط الأخير</h3><p>آخر السجلات المتاحة في هذه الجلسة</p></div></div><div class="admin-activity-list">${activity.map(row=>`<article><span data-icon="${row.icon}"></span><div><b>${safe(row.title)}</b><small>${safe(String(row.date).slice(0,10))}</small></div></article>`).join('')||'<p class="admin-activity-empty">لا توجد تحديثات مسجلة في البيانات المحمّلة الآن.</p>'}</div></section><section class="card admin-home-attention"><div class="admin-widget-heading"><span data-icon="bell"></span><div><h3>حالات الدفع والمتابعة</h3><p>من البيانات المحمّلة لهذه الجلسة</p></div></div>${homeRing(paidCount,activeStudents,'اشتراك مكتمل','من الطلاب النشطين هذا الشهر')}<div class="admin-overview-hero-meta reference-pending-note"><small>إجراءات معلقة</small><strong>${adminRecordsReady?urgent:'—'}</strong><span>تسجيل وتصحيح ونقل</span></div><div class="admin-hero-actions-v69"><button type="button" class="btn primary" onclick="goAdminSection('attendance')"><span data-icon="qr"></span> تسجيل الحضور</button><button type="button" class="btn ghost" onclick="toggleAdminAttentionPanel(true)"><span data-icon="bell"></span> مراجعة التنبيهات</button></div></section><section class="card admin-home-summary"><div class="admin-widget-heading"><span data-icon="bar-chart"></span><div><h3>الحضور الشهري</h3><p>ملخص البيانات المتاحة في الجلسة الحالية</p></div></div><div class="admin-payment-overview">${loadedAttendanceChart}${homeRing(attCount,s.students,'حضور اليوم','من الطلاب المسجلين')}</div></section></div><details class="card admin-reveal-card-v69 admin-status-reveal-v69" open><summary><span data-icon="bar-chart"></span><span><b>ملخص العمل</b><small>${activeGroups} مجموعة نشطة · ${s.unpaid} لم يسددوا · ${adminAttendanceTransfersLoaded?pendingTransfers:'—'} طلب نقل</small></span><em>طي</em></summary><div class="admin-pulse-list"><button type="button" onclick="goAdminSection('schedules')"><span class="admin-pulse-icon" data-icon="calendar"></span><span><small>المجموعات النشطة</small><b>${activeGroups}</b></span></button><button type="button" onclick="openOverduePayments()"><span class="admin-pulse-icon" data-icon="database"></span><span><small>متأخرون في الدفع</small><b>${window.getLoadedOverduePaymentCount?.()??'—'}</b></span></button><button type="button" onclick="goAdminSection('studentRequests')"><span class="admin-pulse-icon" data-icon="users"></span><span><small>طلبات النقل</small><b>${adminAttendanceTransfersLoaded?pendingTransfers:'—'}</b></span></button></div><div class="admin-system-note"><i></i><span><b>حالة الاتصال</b><small>${navigator.onLine===false?'تعمل محليًا دون إنترنت':'بيانات الجلسة الحالية · التحديث من شريط الأدوات'}</small></span></div></details>`);
  const root=document.getElementById('adminContent');
  root.querySelector('.admin-home-widgets').append(root.querySelector('.admin-home-activity'));
  const widgets=root.querySelector('.admin-home-widgets');widgets.prepend(root.querySelector('.admin-home-summary'));
  widgets.insertAdjacentHTML('afterend',secondary);
  root.querySelector('#homeSystemActions').append(root.querySelector('.admin-system-note'));
  root.querySelector('#homeSystemActions').append(root.querySelector('.admin-pulse-list')); const importAction=root.querySelector('.reference-six-actions button:has([data-icon="upload"])');if(importAction){importAction.classList.add('home-student-reports-entry');}
  root.querySelector('#homeCommunicationActions').append(root.querySelector('.admin-hero-actions-v69'));
  root.querySelector('#homeSystemActions').append(root.querySelector('.admin-overview-hero-meta'));
  const bookingKpi=root.querySelector('.admin-glance-grid-v69>button:last-child');
  const overdue=document.createElement('button');overdue.type='button';overdue.setAttribute('onclick','openOverduePayments()');overdue.innerHTML='<span data-icon="file-text"></span><small>متأخر في الدفع</small><b>'+safe(window.getLoadedOverduePaymentCount?.()??'—')+'</b>';
  root.querySelector('.admin-glance-grid-v69').insertBefore(overdue,bookingKpi.previousElementSibling);
  bookingKpi.classList.add('small-btn');root.querySelector('#homeSystemActions').append(bookingKpi);
  const paymentPanel=root.querySelector('.admin-home-attention'),ring=paymentPanel.querySelector('.admin-mini-ring');
  if(paymentReady){const partial=(adminData.students||[]).filter(student=>student.active!==false&&adminPaymentStatus(student)==='partial').length,unpaid=Math.max(0,s.unpaid-partial),paidPct=activeStudents?Math.round(paidCount/activeStudents*100):0,partialPct=activeStudents?Math.round(partial/activeStudents*100):0;ring.querySelector('strong').style.background='conic-gradient(#167bff '+paidPct+'%,#ffbf32 '+paidPct+'% '+(paidPct+partialPct)+'%,#fd6172 '+(paidPct+partialPct)+'% 100%)';ring.insertAdjacentHTML('afterend','<div class="admin-home-payment-legend"><span><i></i>اشتراك مكتمل <b>'+paidCount+'</b></span><span><i></i>لم يسدد <b>'+unpaid+'</b></span><span><i></i>دفع جزئي <b>'+partial+'</b></span></div>');const row=document.createElement('div');row.className='admin-home-payment-content';ring.before(row);row.append(ring,paymentPanel.querySelector('.admin-home-payment-legend'));}
  hydrateIcons(root);
}

function studentRow(st){const s=normalizeStudent(st), c=calcStudentAdmin(s),payment=adminPaymentStatus(s),paymentLabel=payment==='paid'?'تم الدفع':payment==='partial'?'دفع جزئي':payment===null?'جارٍ التحميل':'لم يتم الدفع'; return `<tr><td><b>${safe(s.studentCode)}</b><small style="display:block">موحّد للطالب وولي الأمر</small></td><td>${safe(s.name)}</td><td>${safe(s.grade)}</td><td>${safe(s.group||'بدون مجموعة')}</td><td><span class="badge ${payment==='paid'?'good':payment==='partial'?'warn':'danger'}">${paymentLabel}</span></td><td>${c.attendancePct==null?'—':`${c.attendancePct}%`}</td><td>${c.avg==null?'—':`${c.avg}%`}</td><td><div class="pay-row"><button type="button" class="small-btn primary" ${renderActionAttrs("moveStudentToGroup",[String((s.studentCode)??'')])}>نقل لمجموعة</button><button type="button" class="small-btn" ${renderActionAttrs("editStudent",[String((s.studentCode)??'')])}>تعديل</button><button type="button" class="small-btn" ${renderActionAttrs("copyStudentCodes",[String((s.studentCode)??'')])}>نسخ الكود</button><button type="button" class="small-btn danger" ${renderActionAttrs("regenerateStudentCode",[String((s.studentCode)??'')])}>تغيير الكود الموحّد</button><button type="button" class="small-btn" ${renderActionAttrs("quickPresent",[String((s.studentCode)??'')])}>حضور</button><button type="button" class="small-btn" ${renderActionAttrs("printStudentReport",[String((s.studentCode)??'')])}>تفاصيل</button><button type="button" class="small-btn whatsapp-report-btn" ${renderActionAttrs("sendParentMonthlyReport",[String((s.studentCode)??'')],true)}>واتساب</button><button type="button" class="small-btn danger" ${renderActionAttrs("deleteStudent",[String((s.studentCode)??'')])}>حذف</button></div></td></tr>`;}
function studentMobileCards(rows){return `<div class="student-mobile-cards">${rows.map(st=>{const s=normalizeStudent(st),c=calcStudentAdmin(s),payment=adminPaymentStatus(s),paymentLabel=payment==='paid'?'تم الدفع':payment==='partial'?'دفع جزئي':payment===null?'جارٍ التحميل':'لم يتم الدفع'; return `<article class="mobile-admin-card"><div class="mobile-admin-card-head"><div><b>${safe(s.name)}</b><small>${safe(s.studentCode)} · ${safe(s.grade)} · ${safe(s.group||'بدون مجموعة')}</small></div><span class="badge ${payment==='paid'?'good':payment==='partial'?'warn':'danger'}">${paymentLabel}</span></div><div class="mobile-card-kpis"><span><small>الحضور</small><b>${c.attendancePct==null?'—':`${c.attendancePct}%`}</b></span><span><small>الدرجات</small><b>${c.avg==null?'—':`${c.avg}%`}</b></span><span><small>التطبيق العملي</small><b>${adminPracticalLabel(c)}</b></span><span><small>الواجب</small><b>${c.homeworkPct==null?'—':`${c.homeworkPct}%`}</b></span></div><div class="mobile-primary-actions"><button type="button" class="small-btn primary" ${renderActionAttrs("moveStudentToGroup",[String((s.studentCode)??'')])}>نقل لمجموعة</button><button type="button" class="small-btn" ${renderActionAttrs("editStudent",[String((s.studentCode)??'')])}>تعديل</button><button type="button" class="small-btn" ${renderActionAttrs("quickPresent",[String((s.studentCode)??'')])}>حضور</button></div><details class="admin-more-actions"><summary>المزيد من الإجراءات</summary><div class="mobile-actions"><button type="button" class="small-btn whatsapp-report-btn" ${renderActionAttrs("sendParentMonthlyReport",[String((s.studentCode)??'')],true)}>واتساب</button><button type="button" class="small-btn" ${renderActionAttrs("copyStudentCodes",[String((s.studentCode)??'')])}>نسخ الكود</button><button type="button" class="small-btn danger" ${renderActionAttrs("regenerateStudentCode",[String((s.studentCode)??'')])}>تغيير الكود الموحّد</button><button type="button" class="small-btn" ${renderActionAttrs("printStudentReport",[String((s.studentCode)??'')])}>التفاصيل</button><button type="button" class="small-btn danger" ${renderActionAttrs("deleteStudent",[String((s.studentCode)??'')])}>حذف الطالب</button></div></details></article>`;}).join('')||'<p class="section-desc">لا يوجد طلاب.</p>'}</div>`;}
function renderStudents(){fresh();loadAdminPaymentStatuses(); const rows=adminData.students.map(normalizeStudent); content(`<div class="section-head student-section-head-v38"><div><span class="kicker"><span data-icon="users"></span> الطلاب</span><h2 class="section-title">بيانات الطلاب والمتابعة</h2><p class="section-desc">ملف موحّد لكل طالب: الحضور والدرجات والواجبات والتقرير الشهري.</p></div><div class="student-head-actions-v38"><span class="student-count-v38"><b>${rows.length}</b> طالب</span><button type="button" class="btn ghost" onclick="upgradeLegacyAccessCodes()">توحيد الأكواد القديمة</button></div></div><div class="card monthly-report-help-v38"><span class="monthly-report-icon-v38" data-icon="message-circle"></span><div><h3>تقارير ولي الأمر</h3><p>جهّز التقرير وراجعه ثم افتح رسالة واتساب يدويًا من بطاقة الطالب.</p></div></div><details class="card student-create-card-v38"><summary><span class="student-create-icon-v38" data-icon="user-plus"></span><span><b>إضافة طالب جديد</b><small>البيانات الأساسية والكود الموحّد</small></span><i>+</i></summary><form id="addStudentForm" class="grid grid-4"><input name="name" placeholder="اسم الطالب" required><input name="studentPhone" inputmode="tel" placeholder="رقم الطالب"><input name="parentPhone" inputmode="tel" placeholder="رقم ولي الأمر" required><select name="grade">${GRADES.map(g=>`<option>${safe(g)}</option>`).join('')}</select><select name="month">${MONTHS.map(m=>`<option>${safe(m)}</option>`).join('')}</select><select name="group">${adminTargetGroupOptions(false)}</select><textarea name="notes" placeholder="ملاحظات المدرس"></textarea><button class="btn primary" type="submit"><span data-icon="user"></span> تسجيل الطالب وإظهار الكود</button></form></details><div class="admin-toolbar student-filter-bar-v38"><label class="student-search-v38"><span data-icon="search"></span><input id="studentSearchAdmin" placeholder="ابحث بالاسم أو الكود أو رقم ولي الأمر"></label><select id="studentGradeAdmin" aria-label="تصفية حسب المسار"><option value="all">كل المسارات</option>${GRADES.map(g=>`<option>${safe(g)}</option>`).join('')}</select><select id="studentPayAdmin" aria-label="تصفية حسب الدفع"><option value="all">كل حالات الدفع</option><option value="paid">تم الدفع</option><option value="partial">دفع جزئي</option><option value="unpaid">غير مكتمل الدفع</option></select><button type="button" class="btn ghost" onclick="loadAdminStudentMetricsBatch(true)" data-roster-refresh><span data-icon="refresh-cw"></span> تحديث</button></div><div id="studentsTableBox">${studentsTable(rows)}</div>`); document.querySelector('[data-roster-refresh]')?.addEventListener('click',()=>verifyRetainedStudents([],true));bindAdminAcademicTarget('addStudentForm'); document.getElementById('addStudentForm').onsubmit=async e=>{e.preventDefault(); const form=e.target; const button=form.querySelector('button[type="submit"]'); const input=Object.fromEntries(new FormData(form).entries()); const schedule=(adminData.groups||[]).find(group=>String(group.id||'')===selectedScheduleId(form)); input.scheduleId=input.groupId=schedule?.id||selectedScheduleId(form); input.scheduleDays=schedule?.days||''; input.scheduleStartTime=schedule?.startTime||''; input.scheduleEndTime=schedule?.endTime||''; input.studentPhone=phoneDigits(input.studentPhone); input.parentPhone=phoneDigits(input.parentPhone); input.studentName=input.name; input.paid=false; input.active=true; input.attendance=[]; input.grades=[]; input.homeworks=[]; input.recitations=[]; button.disabled=true; button.classList.add('is-loading'); try{const created=await window.MFCloud?.createStudentAccess?.(input); if(!created?.studentCode)throw new Error('تعذر إنشاء الكود'); const s={...input,...created,parentCode:created.parentCode||created.studentCode,code:created.studentCode,id:created.studentCode}; adminData.students.push(s);adminRosterState.upsert(s); saveData(adminData); aToast('تم تسجيل الطالب وإنشاء الكود الموحّد'); window.MFCloud?.logActivity?.('تم تسجيل طالب جديد',{studentCode:s.studentCode}).catch(()=>{}); form.reset(); renderStudents(); showIssuedCodes(s,'تم تسجيل الطالب وإصدار الكود الموحّد');}catch(error){aToast(adminActionErrorMessage(error,'تعذر تسجيل الطالب وإنشاء الكود.'));}finally{button.disabled=false; button.classList.remove('is-loading');}}; ['studentSearchAdmin','studentGradeAdmin','studentPayAdmin'].forEach(id=>document.getElementById(id)?.addEventListener('input',refreshStudentsTable));loadAdminStudentMetricsBatch(true);}
function studentsTable(rows){return `${studentMobileCards(rows)}<div class="table-wrap admin-table-desktop"><table><thead><tr><th>الكود</th><th>الطالب</th><th>المسار</th><th>المجموعة</th><th>حالة الدفع</th><th>الحضور</th><th>الدرجات</th><th>إجراء</th></tr></thead><tbody>${rows.map(studentRow).join('')||'<tr><td colspan="8">لا يوجد طلاب</td></tr>'}</tbody></table></div>`;}
window.refreshStudentsTable=function(){let rows=adminData.students.map(normalizeStudent); const q=normalizeText(document.getElementById('studentSearchAdmin')?.value||''); const g=document.getElementById('studentGradeAdmin')?.value||'all'; const pay=document.getElementById('studentPayAdmin')?.value||'all'; if(q) rows=rows.filter(s=>normalizeText([s.name,s.studentCode,s.parentCode,s.parentPhone,s.studentPhone,s.group].join(' ')).includes(q)); if(g!=='all') rows=rows.filter(s=>adminSameAcademic(s.grade,g)); if(pay==='paid') rows=rows.filter(s=>adminPaymentStatus(s)==='paid'); if(pay==='partial') rows=rows.filter(s=>adminPaymentStatus(s)==='partial'); if(pay==='unpaid') rows=rows.filter(s=>['unpaid','partial'].includes(adminPaymentStatus(s))); document.getElementById('studentsTableBox').innerHTML=studentsTable(rows); hydrateIcons();};
window.editStudent=async function(code){const s=adminData.students.find(x=>stCode(x)===code);if(!s)return;const name=prompt('اسم الطالب',stName(s));if(name===null)return;const parentPhone=prompt('رقم ولي الأمر',s.parentPhone||'');if(parentPhone===null)return;const previous={...s};s.name=s.studentName=String(name).trim()||stName(s);s.parentPhone=phoneDigits(parentPhone);s.notes=prompt('ملاحظات المدرس',s.notes||'')??s.notes??'';try{if(!window.MFCloud?.saveStudent)throw new Error('Student service unavailable');await window.MFCloud.saveStudent(s);saveData(adminData);aToast('تم تحديث بيانات الطالب');renderStudents();}catch(error){Object.assign(s,previous);saveData(adminData);aToast(adminActionErrorMessage(error,'تعذر تحديث بيانات الطالب.'));}};
window.moveStudentToGroup=function(code){
  const student=adminData.students.find(item=>stCode(item)===String(code));if(!student)return;
  const groups=(adminData.groups||[]).filter(group=>group.active!==false&&(!student.grade||!group.grade||adminSameAcademic(group.grade,student.grade)));
  let modal=document.getElementById('studentGroupMoveModal');if(!modal){modal=document.createElement('div');modal.id='studentGroupMoveModal';modal.className='admin-action-modal';document.body.appendChild(modal);}
  modal.innerHTML=`<div class="admin-action-dialog" role="dialog" aria-modal="true" aria-labelledby="moveGroupTitle"><button class="modal-close" type="button" onclick="closeStudentGroupMove()" aria-label="إغلاق">×</button><span class="kicker">تنظيم المجموعة</span><h3 id="moveGroupTitle">نقل ${safe(stName(student))}</h3><p>المسار: <b>${safe(student.grade||'غير محدد')}</b>. المواعيد التالية مقروءة مباشرة من صفحة المواعيد والمجموعات.</p><label class="field"><span>المجموعة الجديدة</span><select id="studentGroupMoveSelect"><option value="">بدون مجموعة — تحديد لاحق</option>${groups.map(group=>`<option value="${safe(group.id)}" ${String(group.name||'')===String(student.group||'')?'selected':''}>${safe([group.name,group.days,[group.startTime,group.endTime].filter(Boolean).join(' - ')].filter(Boolean).join(' — '))}</option>`).join('')}</select></label>${groups.length?'':'<div class="empty-state compact-empty-v29"><p>لا توجد مجموعة نشطة لهذا المسار. أضفها أولًا من صفحة المواعيد.</p></div>'}<div class="booking-step-actions"><button class="btn ghost" type="button" onclick="closeStudentGroupMove()">إلغاء</button><button class="btn primary" type="button" ${renderActionAttrs("confirmStudentGroupMove",[String((code)??'')])}>حفظ النقل</button></div></div>`;
  modal.classList.add('show');document.getElementById('studentGroupMoveSelect')?.focus();
};
window.closeStudentGroupMove=function(){document.getElementById('studentGroupMoveModal')?.classList.remove('show');};
window.confirmStudentGroupMove=async function(code){const student=adminData.students.find(item=>stCode(item)===String(code)),select=document.getElementById('studentGroupMoveSelect');if(!student||!select)return;const group=(adminData.groups||[]).find(item=>String(item.id)===String(select.value));Object.assign(student,{group:group?.name||'',groupId:group?.id||'',scheduleId:group?.id||'',scheduleDays:group?.days||'',scheduleStartTime:group?.startTime||'',scheduleEndTime:group?.endTime||'',groupAssignmentPending:!group});try{await window.MFCloud?.saveStudent?.(student);adminRosterState.upsert(student);persist(group?'تم نقل الطالب إلى المجموعة':'تم حفظ الطالب بدون مجموعة');closeStudentGroupMove();renderStudents();}catch(error){aToast(adminActionErrorMessage(error,'تعذر حفظ المجموعة الجديدة.'));}};
window.deleteStudent=async function(code){code=String(code||'');if(studentDeletionPending.has(code)||!confirm('سيتم إنشاء نسخة استرجاع ثم حذف الطالب وكل بياناته. متابعة؟'))return;const student=adminData.students.find(s=>stCode(s)===code);studentDeletionPending.add(code);try{const result=await window.MFCloud?.deleteStudentSafely?.(student||{studentCode:code});if(!result?.ok)throw new Error('تعذر تأكيد الحذف');adminRosterState.invalidate(code);adminData.students=adminData.students.filter(s=>stCode(s)!==code);saveData(adminData);aToast(result.backupMode==='browser'?'تم تنزيل نسخة استرجاع وحذف الطالب':'تم حفظ نسخة استرجاع وحذف الطالب');renderStudents();}catch(error){aToast(adminActionErrorMessage(error,'تعذر حذف الطالب بأمان، ولم يتم حذفه من القائمة.'));}finally{studentDeletionPending.delete(code);}};
window.printStudentReport=async function(code){
  const s=adminData.students.find(x=>stCode(x)===code);if(!s)return aToast('لم يتم العثور على الطالب');
  const w=window.open('','_blank');if(!w)return aToast('اسمح بفتح النوافذ المنبثقة لعرض ملف الطالب');
  w.opener=null;const title=`ملف ${safe(stName(s))}`;
  w.document.open();w.document.write(`<html dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{margin:0;background:#f5f7fb;color:#10243e;font-family:Tahoma,Arial,sans-serif}.report-loading{min-height:100vh;display:grid;place-content:center;text-align:center;gap:14px}.report-spinner{width:42px;height:42px;margin:auto;border:4px solid #d7e1ef;border-top-color:#0b63ce;border-radius:50%;animation:spin .7s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}</style></head><body><main class="report-loading" role="status" aria-live="polite"><span class="report-spinner"></span><b>جارٍ تجهيز ملف الطالب…</b></main></body></html>`);w.document.close();
  let enriched={...normalizeStudent(s),paymentPeriod:adminWorkspaceContext(),paymentHistoryUnavailable:true,monthlyReportError:true};
  const [paymentResult,reportResult,motivationResult]=await Promise.allSettled([window.MFCloud?.getStudentPaymentHistory?.(code),loadAccurateMonthlyReport(s),window.MFCloud?.getStudentMotivationAdmin?.(code)]);
  if(paymentResult.status==='fulfilled'&&paymentResult.value){const history=paymentResult.value;enriched={...enriched,monthlyPayments:history.summaries||[],paymentTransactions:history.transactions||[],paymentHistoryUnavailable:false};}
  if(reportResult.status==='fulfilled'&&reportResult.value?.student?.studentCode===code)enriched={...enriched,monthlyReport:reportResult.value,monthlyReportError:false};
  if(motivationResult.status==='fulfilled'&&motivationResult.value)enriched={...enriched,motivation:{transactions:motivationResult.value.transactions||[]}};
  if(reportResult.status==='rejected')aToast('تعذر تحميل التقرير الشهري في ملف الطالب.');
  if(w.closed)return;w.document.open();w.document.write(`<html dir="rtl"><head><base href="${safe(location.origin)}/"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="stylesheet" href="assets/site.css"><link rel="stylesheet" href="assets/v60-technominds.css"><link rel="stylesheet" href="assets/v61-design.css"></head><body><main class="section"><div class="container">${studentProfileHTML(enriched,true)}</div></main></body></html>`);w.document.close();
};
window.sendParentMonthlyReport=async function(code,button){code=String(code||'');if(parentReportDeliveryPending.has(code))return aToast('جارٍ تجهيز تقرير هذا الطالب بالفعل');const s=adminData.students.find(x=>stCode(x)===code);if(!s)return aToast('لم يتم العثور على الطالب');const phone=adminWhatsAppPhone(s.parentPhone);if(!phone)return aToast('رقم ولي الأمر غير موجود؛ افتح تعديل الطالب وسجّل رقم ولي الأمر أولًا');if(typeof window.reserveParentWhatsAppWindow!=='function')return aToast('خدمة المشاركة غير متاحة');const reservedWindow=window.reserveParentWhatsAppWindow(phone);if(!reservedWindow.confirmed)return;parentReportDeliveryPending.add(code);if(button){button.disabled=true;button.classList.add('is-loading');}aToast('جاري تجهيز أحدث صورة لتقرير ولي الأمر…');try{const report=await loadAccurateMonthlyReport(s,true);if(report?.student?.studentCode!==code)throw new Error('بيانات التقرير لا تخص الطالب المحدد');if(typeof report.deliveryState?.firstDelivery!=='boolean')throw new Error('تعذر التحقق من سجل إرسال تقارير الطالب');if(typeof window.deliverParentMonthlyReport!=='function')throw new Error('خدمة صورة التقرير غير متاحة');const shared=await window.deliverParentMonthlyReport(report,phone,aToast,{reservedWindow,firstDelivery:report.deliveryState.firstDelivery});if(shared){const requestId=`report-${Date.now()}-${Math.random().toString(36).slice(2)}`;await window.MFCloud?.recordParentReportDeliveryAdmin?.({studentCode:code,monthKey:report.monthKey,deliveryMode:window.parentReportDeliveryMode,requestId});}}catch(error){reservedWindow.popup?.close();aToast(adminActionErrorMessage(error,'تعذر تجهيز أو إرسال صورة التقرير.'));}finally{parentReportDeliveryPending.delete(code);if(button){button.disabled=false;button.classList.remove('is-loading');}}};
window.copyParentMonthlyReport=async function(code){const s=adminData.students.find(x=>stCode(x)===code);if(!s)return aToast('لم يتم العثور على الطالب');try{const report=await loadAccurateMonthlyReport(s),message=typeof parentMonthlyReportText==='function'?parentMonthlyReportText(report):monthlyReportTextForStudent(s);await navigator.clipboard.writeText(message);aToast('تم نسخ التقرير الشهري الدقيق');}catch(error){aToast(adminActionErrorMessage(error,'تعذر تجهيز أو نسخ التقرير.'));}};

window.copyStudentCodes=async function(code){
  const raw=adminData.students.find(x=>stCode(x)===code);if(!raw)return aToast('لم يتم العثور على الطالب');const s=normalizeStudent(raw);
  const text=`اسم الطالب: ${s.name}\nالكود الموحّد للطالب وولي الأمر: ${s.studentCode}`;
  try{await navigator.clipboard.writeText(text);aToast('تم نسخ الكود الموحّد');}catch(e){prompt('انسخ الكود',text);}
};
window.regenerateParentCode=async function(code){
  const s=adminData.students.find(x=>stCode(x)===code);if(!s)return;
  if(!confirm('سيتم إصلاح بوابة ولي الأمر لتستخدم نفس كود الطالب. متابعة؟'))return;
  try{const result=await window.MFCloud?.regenerateParentAccessCode?.(code);if(!result?.parentCode)throw new Error('Unified code unavailable');s.parentCode=s.studentCode;saveData(adminData);aToast('تم إصلاح الكود الموحّد');renderStudents();showIssuedCodes(s,'تم إصلاح كود الدخول الموحّد');}
  catch(error){aToast(adminActionErrorMessage(error,'تعذر إصلاح الكود الموحّد.'));}
};
window.regenerateStudentCode=async function(code){
  const s=adminData.students.find(x=>stCode(x)===code);if(!s)return;
  if(!confirm('سيتم تغيير الكود الموحّد وتحديث سجلات الطالب وبوابة ولي الأمر. متابعة؟'))return;
  const oldCode=stCode(s),newCode=newStudentCode();
  const proposed={...s,studentCode:newCode,code:newCode,id:newCode,parentCode:newCode};
  try{if(!window.MFCloud?.migrateStudentCode)throw new Error('Student migration service unavailable');await window.MFCloud.migrateStudentCode(oldCode,newCode,proposed);adminRosterState.invalidate(oldCode);Object.assign(s,proposed);adminRosterState.upsert(s);(adminData.bookings||[]).forEach(item=>{if(item.studentCode===oldCode)item.studentCode=newCode;});(adminData.examAttempts||[]).forEach(item=>{if(item.studentCode===oldCode)item.studentCode=newCode;});(adminData.grades||[]).forEach(item=>{if(item.studentCode===oldCode)item.studentCode=newCode;});saveData(adminData);aToast('تم تغيير كود الطالب وتحديث جميع السجلات');renderStudents();}
  catch(error){aToast(adminActionErrorMessage(error,'تعذر تغيير الكود؛ ظل الكود القديم كما هو.'));}
};
window.upgradeLegacyAccessCodes=async function(){
  fresh();if(!confirm('سيتم توحيد كود الطالب وولي الأمر لكل الطلاب مع الحفاظ على النتائج والمدفوعات. متابعة؟'))return;
  try{if(!window.MFCloud?.unifyStudentAccessCodes)throw new Error('Unified access service unavailable');const result=await window.MFCloud.unifyStudentAccessCodes();adminData.students.forEach(student=>{const code=stCode(student);student.studentCode=code;student.code=code;student.id=code;student.parentCode=code;});saveData(adminData);aToast(`تم توحيد ${Number(result?.migrated||0)} طالب وفحص ${Number(result?.scanned||adminData.students.length)} سجل`);renderStudents();}
  catch(error){aToast(adminActionErrorMessage(error,'تعذر توحيد الأكواد حاليًا.'));}
};

function pendingBookings(){return (adminData.bookings||[]).filter(b=>['قيد التسجيل','pending'].includes(String(b.status||'قيد التسجيل').trim()));}
function renderBookings(){fresh();const rows=pendingBookings();content(`<div class="section-head"><div><span class="kicker"><span data-icon="calendar"></span> طلبات التسجيل</span><h2 class="section-title">قبول الطلاب الجدد</h2><p class="section-desc">اقبل الطلب مرة واحدة؛ بعدها ينتقل الطالب تلقائيًا لقائمة الطلاب ويختفي من هنا.</p></div><button type="button" class="btn ghost" onclick="exportBookingsCSV()"><span data-icon="database"></span> تصدير CSV</button></div><div class="grid grid-3 booking-admin-summary"><div class="card"><small>طلبات تنتظر القبول</small><b class="big-num">${rows.length}</b></div><div class="card"><label for="bookingSearchAdmin">بحث سريع</label><input id="bookingSearchAdmin" placeholder="الاسم أو الكود أو الهاتف"></div><div class="card"><label for="bookingGradeAdmin">المسار</label><select id="bookingGradeAdmin"><option value="all">كل المسارات</option>${GRADES.map(g=>`<option>${safe(g)}</option>`).join('')}</select></div></div><div class="card" style="margin-top:14px"><div id="bookingRowsAdmin" class="booking-admin-list">${rows.map(bookingCard).join('')||'<div class="empty-state"><h3>لا توجد طلبات جديدة</h3><p>أي حجز جديد من الموقع سيظهر هنا فورًا.</p></div>'}</div></div>`);['bookingSearchAdmin','bookingGradeAdmin'].forEach(id=>document.getElementById(id)?.addEventListener('input',refreshBookingsTable));}

function scheduleCard(g){return `<article class="mobile-row schedule-admin-row"><div><b>${safe(g.name||'مجموعة بدون اسم')}</b><small>${safe(g.grade||'كل المسارات')} · ${safe(g.days||'-')} · ${safe(formatTime12(g.startTime)||'-')} ${g.endTime?`— ${safe(formatTime12(g.endTime))}`:''}</small></div><span class="badge ${g.active===false?'danger':'good'}">${g.active===false?'متوقفة':'متاحة للحجز'}</span><div class="mobile-actions"><button class="small-btn" type="button" ${renderActionAttrs("editSchedule",[String((g.id)??'')])}>تعديل</button><button class="small-btn ${g.active===false?'primary':'danger'}" type="button" ${renderActionAttrs("toggleSchedule",[String((g.id)??'')])}>${g.active===false?'تفعيل':'إيقاف'}</button></div></article>`;}
function renderSchedules(){fresh();content(`<div class="section-head"><div><span class="kicker"><span data-icon="calendar"></span> المواعيد والمجموعات</span><h2 class="section-title">إدارة المواعيد بسهولة</h2><p class="section-desc">كل موعد مرتبط بصف واحد، والمواعيد المفعلة فقط تظهر لطلاب هذا المسار في الحجز.</p></div></div><div class="grid grid-2 schedule-admin-layout"><form id="scheduleForm" class="card grid"><h3 id="scheduleFormTitle">إضافة مجموعة جديدة</h3><input name="id" type="hidden"><div class="field"><label>اسم المجموعة</label><input name="name" required placeholder="مثال: مجموعة السبت والثلاثاء"></div><div class="field"><label>المسار</label><select name="grade" required>${GRADES.map(g=>`<option>${safe(g)}</option>`).join('')}</select></div><div class="field"><label>الأيام</label><input name="days" required placeholder="السبت والثلاثاء"></div><div class="grid grid-2"><div class="field"><label>من</label><input name="startTime" type="time" required></div><div class="field"><label>إلى</label><input name="endTime" type="time" required></div></div><label class="option-card"><input name="active" type="checkbox" checked> متاح للحجز الآن</label><button class="btn primary" type="submit"><span data-icon="calendar"></span> حفظ الموعد</button><button class="btn ghost" type="reset" onclick="resetScheduleForm()">إلغاء التعديل</button></form><div class="card"><h3>المواعيد الحالية</h3><div class="schedule-admin-list">${(adminData.groups||[]).map(scheduleCard).join('')||'<p class="section-desc">لا توجد مواعيد بعد. أضف أول مجموعة من النموذج.</p>'}</div></div></div>`);document.getElementById('scheduleForm').onsubmit=saveSchedule;}
window.resetScheduleForm=function(){const form=document.getElementById('scheduleForm');if(form){form.reset();form.elements.id.value='';form.elements.active.checked=true;}const title=document.getElementById('scheduleFormTitle');if(title)title.textContent='إضافة مجموعة جديدة';};
window.editSchedule=function(id){const g=(adminData.groups||[]).find(x=>String(x.id)===String(id)),form=document.getElementById('scheduleForm');if(!g||!form)return;form.hidden=false;form.closest('details')?.setAttribute('open','');['id','name','grade','days','startTime','endTime','location','capacity','note'].forEach(k=>{if(form.elements[k])form.elements[k].value=g[k]||'';});form.active.checked=g.active!==false;const title=document.getElementById('scheduleFormTitle');if(title)title.textContent='تعديل الموعد';form.scrollIntoView({behavior:'smooth',block:'start'});};
window.toggleSchedule=async function(id){const g=(adminData.groups||[]).find(x=>String(x.id)===String(id));if(!g)return;g.active=g.active===false;persist(g.active?'تم تفعيل الموعد':'تم إيقاف الموعد');try{await window.MFCloud?.saveGroup?.(g);}catch(e){}renderSchedules();};
async function saveSchedule(event){event.preventDefault();const form=event.currentTarget,data=Object.fromEntries(new FormData(form).entries());data.id=data.id||`group-${Date.now()}`;data.active=form.active.checked;const index=(adminData.groups||[]).findIndex(x=>String(x.id)===String(data.id));if(index>=0)data.previousName=adminData.groups[index].name||'';try{const saved=await window.MFCloud?.saveGroup?.(data);if(!saved?.id)throw new Error('Schedule save failed');if(index>=0)adminData.groups[index]={...adminData.groups[index],...saved};else adminData.groups.push(saved);saveData(adminData);aToast('تم حفظ الموعد وتحديث الطلاب والمحتوى المرتبط');renderSchedules();}catch(error){aToast(adminActionErrorMessage(error,'تعذر حفظ الموعد.'));}}
window.refreshBookingsTable=function(){let rows=pendingBookings();const query=(document.getElementById('bookingSearchAdmin')?.value||'').trim().toLowerCase(),grade=document.getElementById('bookingGradeAdmin')?.value||'all';if(query)rows=rows.filter(b=>[b.code,b.name,b.studentName,b.parentPhone,b.studentPhone].some(value=>String(value||'').toLowerCase().includes(query)));if(grade!=='all')rows=rows.filter(b=>adminSameAcademic(b.grade,grade));const box=document.getElementById('bookingRowsAdmin');if(box)box.innerHTML=rows.map(bookingCard).join('')||'<div class="empty-state"><h3>لا توجد نتائج</h3><p>غيّر البحث أو المسار.</p></div>';};
function bookingCard(b){return `<article class="booking-admin-card compact-booking-card" data-booking-code="${safe(b.code||b.id)}"><div class="compact-booking-main"><span class="student-avatar">${safe(String(b.name||b.studentName||'ط').charAt(0))}</span><div><div class="compact-booking-title"><h3>${safe(b.name||b.studentName)}</h3><span class="badge warn">قيد التسجيل</span></div><small>${safe(b.code)} · ${safe(b.grade)} · ${safe(b.group)}</small></div></div><div class="compact-booking-meta"><span><small>الطالب</small><b dir="ltr">${safe(b.studentPhone||'-')}</b></span><span><small>ولي الأمر</small><b dir="ltr">${safe(b.parentPhone||'-')}</b></span><span><small>الشهر</small><b>${safe(b.month||'-')}</b></span></div><div class="compact-booking-actions"><button class="small-btn primary" type="button" ${renderActionAttrs("approveBooking",[String((b.code)??'')])}><span data-icon="user-check"></span> قبول</button><button class="small-btn danger" type="button" ${renderActionAttrs("deleteBooking",[String((b.code)??'')])}><span data-icon="trash"></span> رفض</button></div></article>`;}
window.approveBooking=async function(code){
  code=String(code||'');
  if(bookingActionPending.has(code)||acceptedBookingCodes.has(code))return false;
  const b=adminData.bookings.find(x=>String(x.code||x.id)===code);if(!b)return false;
  bookingActionPending.add(code);
  const card=document.querySelector(`[data-booking-code="${CSS.escape(code)}"]`);
  card?.classList.add('is-processing');
  card?.querySelectorAll('button').forEach(button=>button.disabled=true);
  adminData.bookings=adminData.bookings.filter(item=>String(item.code||item.id)!==code);
  updateAdminBookingBadge();window.refreshAdminAttentionFromBookings?.();
  saveData(adminData);
  requestAnimationFrame(()=>{card?.remove();const count=document.querySelector('.booking-admin-summary .big-num');if(count)count.textContent=String(pendingBookings().length);});
  try{
    const created=await window.MFCloud?.approveBooking?.(code);
    if(!created?.studentCode)throw new Error('تعذر إنشاء كود الطالب');
    created.parentCode=created.parentCode||created.studentCode;
    let student=adminData.students.find(s=>stCode(s)===created.studentCode||String(s.bookingCode||'')===String(code));
    const data={...b,...created,bookingCode:code,studentName:created.studentName||created.name||b.studentName||b.name,name:created.name||created.studentName||b.name,studentPhone:phoneDigits(created.studentPhone||b.studentPhone),parentPhone:phoneDigits(created.parentPhone||b.parentPhone),paid:false,active:true,attendance:student?.attendance||[],grades:student?.grades||[],homeworks:student?.homeworks||[],recitations:student?.recitations||[]};
    if(student)Object.assign(student,data);else{student=data;adminData.students.push(student);}
    acceptedBookingCodes.add(code);
    saveData(adminData);
    aToast(`تم قبول ${student.name||'الطالب'} ونقله إلى قائمة الطلاب`);
    showIssuedCodes(student,'تم قبول الحجز وإصدار الكود الموحّد');
    return true;
  }catch(error){adminData.bookings.unshift(b);updateAdminBookingBadge();window.refreshAdminAttentionFromBookings?.();saveData(adminData);renderBookings();const raw=String(error?.code||'')+' '+String(error?.message||'');const message=/unauthenticated/i.test(raw)?'انتهت جلسة الدخول. سجّل دخول المدرس من جديد.':/permission-denied/i.test(raw)?'حساب المدرس غير مفعّل أو لا يملك صلاحية القبول.':/not-found/i.test(raw)?'الحجز غير موجود أو تم التعامل معه بالفعل.':/internal|unavailable|function.*unavailable/i.test(raw)?'خدمة قبول الحجز غير متاحة حاليًا.':(error?.message?.split(':').pop()?.trim()||'تعذر قبول الحجز.');aToast(message);return false;}
  finally{bookingActionPending.delete(code);}
};
window.deleteBooking=async function(code){if(!confirm('رفض الحجز وإيقاف الأكواد التي صدرت له؟'))return;try{await window.MFCloud?.rejectBooking?.(code);adminData.bookings=adminData.bookings.filter(b=>String(b.code||b.id)!==String(code));updateAdminBookingBadge();window.refreshAdminAttentionFromBookings?.();saveData(adminData);aToast('تم رفض الحجز وإيقاف الأكواد');deferAdminRender(renderBookings);}catch(error){const raw=String(error?.code||'')+' '+String(error?.message||'');const message=/unauthenticated/i.test(raw)?'انتهت جلسة الدخول. سجّل الدخول من جديد.':/permission-denied/i.test(raw)?'الحساب لا يملك صلاحية رفض الحجوزات.':/not-found/i.test(raw)?'الحجز غير موجود أو تم التعامل معه بالفعل.':/internal|unavailable|function.*unavailable/i.test(raw)?'خدمة رفض الحجز غير متاحة حاليًا.':(error?.message?.split(':').pop()?.trim()||'تعذر رفض الحجز.');aToast(message);}};

function attendanceTransferDate(value){if(!value)return '';if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value))return value;const seconds=value?.seconds??value?._seconds;const parsed=value?.toDate?.()||(Number.isFinite(Number(seconds))?new Date(Number(seconds)*1000):new Date(value));return Number.isFinite(parsed.getTime())?new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(parsed):'';}
function attendanceMembershipFor(st,date){
  const joined=attendanceTransferDate(st.acceptedAt||st.activatedAt||st.enrolledAt||st.createdAt);
  if(joined&&date<joined)return {scheduleId:'',group:''};
  let scheduleId=String(st.scheduleId||st.groupId||''),group=st.group||'';
  const code=String(st.studentCode||st.code||st.id||'');
  const history=(adminData.studentTransferRequests||[]).filter(row=>row.status==='approved'&&String(row.studentCode)===code).sort((a,b)=>attendanceTransferDate(b.effectiveAt||b.reviewedAt).localeCompare(attendanceTransferDate(a.effectiveAt||a.reviewedAt)));
  for(const transfer of history){const effective=attendanceTransferDate(transfer.effectiveAt||transfer.reviewedAt);if(effective&&date<effective){scheduleId=String(transfer.currentScheduleId||'');group=transfer.currentGroup||'';}}
  return {scheduleId,group};
}
function attendanceStudents(grade='all',group='all',date=attendanceDate){return (adminData.students||[]).map(normalizeStudent).filter(st=>(grade==='all'||adminSameAcademic(st.grade,grade))&&(group==='all'||adminSameAcademic(attendanceMembershipFor(st,date).group,group)));}
function findAttendance(st,date,sessionId=''){
  const membership=attendanceMembershipFor(st,date),rows=(st.attendance||[]).filter(a=>String(a.date)===date&&(!a.scheduleId||String(a.scheduleId)===membership.scheduleId)&&(!a.group||a.scheduleId||adminSameAcademic(a.group,membership.group)));
  const official=rows.filter(row=>row.method!=='offline_qr_pending'),source=official.length?official:rows;
  if(sessionId)return source.find(row=>String(row.classSessionId||row.sessionId||'')===String(sessionId))||(sessionId===`${membership.scheduleId}_${date}`?source.find(row=>!row.classSessionId&&!row.sessionId):undefined);
  return source.find(row=>row.classSessionId||row.sessionId)||source.find(row=>row.scheduleId)||source[0];
}
// The day roster operates on the default schedule/date session only.
function attendanceNeedsSessionSelection(st,date=attendanceDate){
  const membership=attendanceMembershipFor(st,date),defaultId=`${membership.scheduleId}_${date}`;
  return (st.attendance||[]).some(row=>String(row.date)===date&&(!row.scheduleId||String(row.scheduleId)===membership.scheduleId)&&(row.classSessionId||row.sessionId)&&String(row.classSessionId||row.sessionId)!==defaultId);
}
function classProgressRows(st,type){return type==='recitation'?(st.recitations||[]):(st.homeworks||[]);}
function findClassProgress(st,type,date=attendanceDate){return classProgressRows(st,type).find(row=>String(row.date||'')===String(date)&&(row.completed===true||row.approved===true||String(row.status||'').startsWith('تم')));}
function attendanceRecord(st,status,method){const s=normalizeStudent(st); st.studentCode=s.studentCode; st.code=s.studentCode; st.name=s.name; st.studentName=s.name; return {studentId:s.studentCode,studentCode:s.studentCode,studentName:s.name,grade:s.grade,group:s.group,status,date:attendanceDate,time:status==='present'?timeNow():null,method,scannedBy:currentStaff?.email||currentStaff?.uid||'teacher',createdAt:new Date().toISOString()};}
function attendanceScheduleDays(st,date=attendanceDate){
  const groups=adminData.groups||[];
  const membership=attendanceMembershipFor(st,date),scheduleId=membership.scheduleId.trim();
  let group=null;
  if(scheduleId){
    group=groups.find(item=>String(item?.id||item?.scheduleId||item?.groupId||'').trim()===scheduleId)||null;
  }
  if(!group&&membership.group){
    const groupName=String(membership.group);
    const matching=groups.filter(item=>String(item?.name||item?.group||'')===groupName);
    group=matching.find(item=>!st.grade||!item?.grade||adminSameAcademic(item.grade,st.grade))||matching[0]||null;
  }
  const configured=group?(group.days||group.scheduleDays||''):scheduleId?'':st?.scheduleDays;
  const raw=Array.isArray(configured)?configured.join('،'):String(configured||'');
  const source=raw.toLowerCase();
  const aliases={'الأحد':['الأحد','الاحد','sunday','sun'],'الاثنين':['الاثنين','الإثنين','الاتنين','الإتنين','monday','mon'],'الثلاثاء':['الثلاثاء','الثلاثا','التلات','tuesday','tue'],'الأربعاء':['الأربعاء','الاربعاء','الأربع','wednesday','wed'],'الخميس':['الخميس','thursday','thu'],'الجمعة':['الجمعة','الجمعه','friday','fri'],'السبت':['السبت','saturday','sat']};
  return Object.entries(aliases).filter(([,names])=>names.some(name=>source.includes(name))).map(([day])=>day);
}
function attendanceDayAllowed(st,date=attendanceDate){
  const days=attendanceScheduleDays(st,date),membership=attendanceMembershipFor(st,date);
  if(!membership.scheduleId&&!membership.group&&attendanceTransferDate(st.acceptedAt||st.activatedAt||st.enrolledAt||st.createdAt)>date)return {ok:false,message:'لا يمكن تسجيل الحضور قبل تاريخ انضمام الطالب.',days,day:''};
  if(date<isoDateAdmin()&&!adminAttendanceTransfersLoaded)return {ok:false,message:'انتظر تحميل سجل نقل المجموعات قبل تسجيل حضور تاريخ سابق.',days,day:''};
  const parsed=new Date(`${date}T12:00:00Z`);
  const day=['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'][Number.isFinite(parsed.getTime())?parsed.getUTCDay():-1]||'';
  if(!day)return {ok:false,message:'تاريخ الحصة غير صالح.',days,day:''};
  if(!days.length)return {ok:false,message:'مواعيد المجموعة غير محددة؛ حدد أيام المجموعة أولًا.',days,day};
  if(!days.includes(day))return {ok:false,message:'هذا اليوم خارج مواعيد مجموعة الطالب.',days,day};
  return {ok:true,days,day,...membership};
}
function attendanceSelectedDateLabel(){
  const parsed=new Date(`${attendanceDate}T12:00:00Z`);
  if(!Number.isFinite(parsed.getTime()))return attendanceDate||'-';
  const day=['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'][parsed.getUTCDay()]||'';
  return `${day} · ${attendanceDate}`;
}
function attendanceCanQueueOffline(error){return navigator.onLine===false||/network|offline|unavailable|failed to fetch|deadline-exceeded/i.test(`${error?.code||''} ${error?.message||''}`);}
async function saveAttendanceRecord(st,status,method,attendanceCode=''){
  if(window.__adminOfflineMode&&!offlineCapabilityValid())throw new Error('انتهت صلاحية الحضور المحضّر؛ اتصل بالإنترنت.');
  const record=attendanceRecord(st,status,method);
  const membership=attendanceMembershipFor(st,attendanceDate);record.scheduleId=membership.scheduleId;record.group=membership.group;record.classSessionId=`${membership.scheduleId}_${attendanceDate}`;
  if(method==='qr_scan'){
    const preparation=(await window.OfflineAttendance.getPreparations()).find(p=>p.ownerUid===currentStaff?.uid&&p.date===record.date&&p.scheduleId===attendanceMembershipFor(st,record.date).scheduleId);
    if(preparation){
      const queued=await window.OfflineAttendance.enqueue({...record,ownerUid:currentStaff.uid,preparationId:preparation.preparationId,classSessionId:preparation.sessionId,attendanceCode,scannedAt:new Date().toISOString()});
      await mergeOfflineAttendanceQueue();saveData(adminData);await renderOfflineAttendanceStatus();
      if(navigator.onLine!==false)window.syncOfflineAttendanceNow(true);
      return {...record,id:queued.requestId,syncStatus:queued.status,offlinePending:queued.status!=='synced'};
    }
    if(navigator.onLine===false)throw new Error('الحصة غير مجهزة على هذا الجهاز. يلزم تجهيزها مسبقًا أثناء الاتصال.');
  }
  const saved=method==='qr_scan'?await window.MFCloud.recordAttendanceByQr(attendanceCode,attendanceDate):await window.MFCloud.upsertAttendance(record);
  if(!saved?.id)throw new Error('تعذر تأكيد حفظ الحضور');
  st.attendance=st.attendance||[];const existing=st.attendance.find(row=>row.id&&row.id===saved.id)||findAttendance(st,attendanceDate,saved.classSessionId||record.classSessionId);if(existing)Object.assign(existing,saved);else st.attendance.push(saved);saveData(adminData);return saved;
}
async function registerQrAttendance(code){const scanDate=attendanceDate,scanned=String(code||'').trim().toUpperCase(),now=Date.now();if(!scanned||qrScanBusy||(scanned===qrLastValue&&now-qrLastAt<2500))return;qrScanBusy=true;qrLastValue=scanned;qrLastAt=now;try{if(navigator.onLine!==false&&window.MFCloud?.ready&&!ensureAttendanceCloudDay()){await attendanceCloudPending;if(attendanceCloudDate!==attendanceDate)throw new Error('تعذر تأكيد حضور اليوم من الخادم.');}fresh();const cached=(await window.OfflineAttendance?.getRoster?.().catch(()=>[])||[]).filter(row=>row.ownerUid===currentStaff?.uid);let st=adminData.students.map(normalizeStudent).find(s=>String(s.attendanceCode||'').trim().toUpperCase()===scanned)||cached.find(s=>String(s.attendanceCode).trim().toUpperCase()===scanned);if(st&&!adminData.students.some(s=>stCode(s)===st.studentCode))adminData.students.push(st);if(!st){aToast('رمز الحضور غير صحيح أو غير موجود في قائمة الطلاب المحفوظة.');return;}const original=adminData.students.find(s=>stCode(s)===st.studentCode);const allowed=attendanceDayAllowed(original);if(!allowed.ok){aToast(allowed.message);return;}if(attendanceNeedsSessionSelection(original))return aToast('اختر الحصة من حصة اليوم قبل تسجيل الحضور.');const existing=findAttendance(original,attendanceDate,`${attendanceMembershipFor(original,attendanceDate).scheduleId}_${attendanceDate}`);if(existing?.status==='present'&&existing.syncStatus!=='failed'){aToast(existing.syncStatus==='pending'?'الحضور محفوظ على الهاتف وينتظر المزامنة.':'الطالب مسجل حضور بالفعل اليوم.');return;}const saved=await saveAttendanceRecord(original,'present','qr_scan',scanned);if(navigator.vibrate)navigator.vibrate(120);aToast(saved.offlinePending?`حضور ${st.name}: محفوظ محليًا، ينتظر المزامنة`:`تم تسجيل حضور ${st.name}`);refreshAttendanceStudentCard(st.studentCode,scanDate);await renderOfflineAttendanceStatus();}catch(error){aToast(adminActionErrorMessage(error,'تعذر تسجيل الحضور.'));}finally{qrScanBusy=false;}}
window.quickPresent=function(code){attendanceDate=isoDateAdmin();return window.setAttendanceStatus(code,'present');};
window.markAbsentForMissing=async function(){fresh();const grade=selectedGrade(),group=selectedGroup();if(grade==='all'||group==='all')return aToast('اختر الصف والمجموعة قبل إنهاء الحضور.');const students=attendanceStudents(grade,group);if(!students.length)return aToast('لا يوجد طلاب في هذه المجموعة.');if(students.some(st=>attendanceNeedsSessionSelection(st)))return aToast('اختر الحصة المحددة من حصة اليوم؛ لا يمكن إنهاء حصص متعددة كحالة يوم واحدة.');const allowed=attendanceDayAllowed(students[0]);if(!allowed.ok)return aToast(allowed.message);if(!confirm('تأكيد إنهاء الحضور وتسجيل كل طالب لم يُمسح QR الخاص به غائبًا؟'))return;const scheduleId=allowed.scheduleId;try{if(!window.MFCloud?.bulkMarkAttendance)throw new Error('Bulk attendance service unavailable');const result=await window.MFCloud.bulkMarkAttendance({date:attendanceDate,grade,group,scheduleId});attendanceCloudDate='';attendanceCloudError=null;aToast(result.saved?`تم تسجيل غياب ${result.saved} طالب في عملية واحدة`:'كل الطلاب لديهم حالة مسجلة لهذا اليوم');renderAttendance();}catch(error){attendanceCloudDate='';attendanceCloudError=null;aToast(adminActionErrorMessage(error,'تعذر إكمال الغياب الجماعي. حدّث الحضور لمراجعة السجلات التي حُفظت.'));renderAttendance();}};
function todayAttendanceRows(){
  return attendanceStudents(selectedGrade(),selectedGroup()).flatMap(st=>{
    const membership=attendanceMembershipFor(st,attendanceDate),rows=(st.attendance||[]).filter(row=>row.date===attendanceDate&&(!row.scheduleId||row.scheduleId===membership.scheduleId)&&attendanceDayAllowed(st,row.date).ok);
    const specific=rows.some(row=>row.classSessionId||row.sessionId),seen=new Set();
    return rows.filter(row=>{const session=String(row.classSessionId||row.sessionId||'');if(!session&&specific||seen.has(session)||findAttendance(st,row.date,session)!==row)return false;seen.add(session);return true;}).map(row=>({...row,studentName:st.name,studentCode:st.studentCode,grade:st.grade,group:membership.group}));
  });
}
function attendanceRosterHTML(rows=attendanceStudents(selectedGrade(),selectedGroup())){
  return `<div class="attendance-roster">${rows.map(st=>{
    const record=findAttendance(st,attendanceDate,`${attendanceMembershipFor(st,attendanceDate).scheduleId}_${attendanceDate}`),multiple=attendanceNeedsSessionSelection(st),status=multiple?'multiple_sessions':record?.status||'',recited=!!findClassProgress(st,'recitation'),homework=!!findClassProgress(st,'homework'),allowed=attendanceDayAllowed(st);
    const scheduleHint=allowed.ok?`جلسة المجموعة الافتراضية · مواعيد المجموعة: ${allowed.days.join(' و')}`:allowed.message;
    return `<article class="attendance-student ${status||'pending'}" data-attendance-student="${safe(st.studentCode)}">
      <span class="student-avatar">${safe(String(st.name||'ط').trim().charAt(0))}</span>
      <div><b>${safe(st.name)}</b><small>${safe(st.studentCode)} · ${safe(st.group||'-')}</small><small>${recited?'✓ سمّع':'لم يسمّع'} · ${homework?'✓ عمل الواجب':'لم يعمل الواجب'}</small><small class="${allowed.ok?'':'attendance-schedule-warning'}">${safe(scheduleHint)}</small></div>
      <span class="badge ${status?badgeStatus(status):'warn'}">${multiple?'حصة محددة · راجع حصة اليوم':status==='present'?(record?.syncStatus==='failed'?'فشلت المزامنة':record?.syncStatus==='syncing'?'جارٍ المزامنة':record?.syncStatus==='pending'?'حاضر · ينتظر الرفع':'حاضر'):status==='absent'?'غائب':'لم يسجل'}</span>
      <div class="attendance-row-actions class-progress-actions">
        <button type="button" class="small-btn primary" ${allowed.ok&&!multiple?'':`disabled title="${safe(scheduleHint)}"`} ${renderActionAttrs("setAttendanceStatus",[String((st.studentCode)??''),"present"])}>حاضر</button>
        <button type="button" class="small-btn danger" ${allowed.ok&&!multiple?'':`disabled title="${safe(scheduleHint)}"`} ${renderActionAttrs("setAttendanceStatus",[String((st.studentCode)??''),"absent"])}>غائب</button>
        <button type="button" class="small-btn ${recited?'primary':'ghost'}" ${renderActionAttrs("toggleClassProgress",[String((st.studentCode)??''),"recitation"])}>${recited?'تم التطبيق العملي ✓':'تطبيق عملي'}</button>
        <button type="button" class="small-btn ${homework?'primary':'ghost'}" ${renderActionAttrs("toggleClassProgress",[String((st.studentCode)??''),"homework"])}>${homework?'تم الواجب ✓':'عمل الواجب'}</button>
      </div>
    </article>`;
  }).join('')||'<p class="section-desc">لا يوجد طلاب مطابقون للاختيار.</p>'}</div>`;
}
// Refresh only the affected card and summaries after a confirmed change.
// Keep the surrounding roster, open history and keyboard focus in place.
function refreshAttendanceStudentCard(code,date){
  if(currentSection!=='attendance'||attendanceDate!==date)return;
  const student=adminData.students.find(item=>String(stCode(item))===String(code));
  const card=[...document.querySelectorAll('[data-attendance-student]')].find(el=>el.dataset.attendanceStudent===String(code));
  if(!student||!card)return;
  const template=document.createElement('template');
  template.innerHTML=attendanceRosterHTML([student]);
  const replacement=template.content.firstElementChild;
  if(!replacement)return;
  const buttons=[...card.querySelectorAll('button')],focusIndex=buttons.indexOf(document.activeElement);
  card.replaceWith(replacement);
  if(focusIndex>=0)replacement.querySelectorAll('button')[focusIndex]?.focus({preventScroll:true});
  const summary=document.querySelector('[data-attendance-summary]');
  if(summary)summary.innerHTML=attendanceReportHTML();
  const history=document.querySelector('.attendance-history');
  if(history?.open){
    const body=history.querySelector('[data-attendance-history]');
    if(body&&!body.contains(document.activeElement))body.innerHTML=attendanceLogHTML();
  }
}
const attendanceActionsPending=new Set();
window.setAttendanceStatus=async function(code,status){
  const st=adminData.students.find(item=>String(stCode(item))===String(code));
  if(!st)return aToast('الطالب غير موجود');
  if(attendanceNeedsSessionSelection(st))return aToast('اختر الحصة من حصة اليوم قبل تسجيل الحضور.');
  const allowed=attendanceDayAllowed(st);
  if(!allowed.ok)return aToast(allowed.message);
  const date=attendanceDate,key=JSON.stringify([code,date]);
  if(attendanceActionsPending.has(key))return;
  attendanceActionsPending.add(key);
  const card=[...document.querySelectorAll('[data-attendance-student]')].find(el=>el.dataset.attendanceStudent===String(code));
  card?.setAttribute('aria-busy','true');
  try{
    await saveAttendanceRecord(st,status,'manual_button');
    refreshAttendanceStudentCard(code,date);
    aToast(status==='present'?'تم تسجيل الحضور':'تم تسجيل الغياب');
  }catch(error){
    aToast(adminActionErrorMessage(error,'تعذر حفظ حالة الحضور.'));
  }finally{
    attendanceActionsPending.delete(key);
    card?.removeAttribute('aria-busy');
  }
};
window.toggleClassProgress=async function(code,type){
  const student=adminData.students.find(item=>String(stCode(item))===String(code));if(!student)return aToast('الطالب غير موجود');
  const date=attendanceDate,actionKey=`${code}:${type}:${date}`;
  if(classProgressActionPending.has(actionKey))return;
  const existing=findClassProgress(student,type),completed=!existing,key=type==='recitation'?'recitations':'homeworks';
  student[key]=student[key]||[];
  const before=student[key].slice();
  const record={id:`${code}_${attendanceDate}_class`,studentCode:code,studentName:stName(student),grade:student.grade||'',group:student.group||'',academicYear:student.academicYear||'',term:student.term||'',type,date:attendanceDate,time:timeNow(),completed,approved:completed,method:'teacher_class_check',status:completed?(type==='recitation'?'تم التطبيق العملي':'تم عمل الواجب'):''};
  student[key]=student[key].filter(row=>!(String(row.date||'')===String(attendanceDate)&&(row.type===type||row.method==='teacher_class_check')));
  if(completed)student[key].push(record);
  classProgressActionPending.add(actionKey);
  saveData(adminData);
  refreshAttendanceStudentCard(code,date);
  try{
    const result=await window.MFCloud?.recordClassProgress?.(record);
    if(!result)throw new Error('تعذر الحفظ');
    student[key]=student[key].filter(row=>!(String(row.date||'')===String(attendanceDate)&&(row.type===type||row.method==='teacher_class_check')));
    if(completed)student[key].push({...result,completed:true,approved:true});
    saveData(adminData);
    aToast(completed?(type==='recitation'?`تم تسجيل تطبيق عملي ${stName(student)}`:`تم تسجيل واجب ${stName(student)}`):(type==='recitation'?'تم إلغاء علامة التطبيق العملي':'تم إلغاء علامة الواجب'));
  }catch(error){
    student[key]=before;saveData(adminData);refreshAttendanceStudentCard(code,date);
    aToast(adminActionErrorMessage(error,'تعذر حفظ متابعة الحصة.'));
  }finally{classProgressActionPending.delete(actionKey);}
};
const attendanceCorrectionsPending = new Set();
function attendanceStatusLabel(status) {
  return { present: 'حاضر', absent: 'غائب', late: 'متأخر', excused: 'بعذر', حاضر: 'حاضر', غائب: 'غائب', متأخر: 'متأخر', بعذر: 'بعذر' }[status] || 'غير محدد';
}
function attendanceCorrectionButton(row) {
  if (!row.id || row.offlinePending || row.method === 'offline_qr_pending' || !['present', 'absent', 'حاضر', 'غائب'].includes(row.status)) return '';
  return `<button type="button" class="small-btn ghost" ${renderActionAttrs("correctAttendanceRecord", [row.id, row.date])}>تصحيح الحضور</button>`;
}
window.correctAttendanceRecord = async function(recordId, date) {
  if (navigator.onLine === false || !window.MFCloud?.ready) return aToast('اتصل بالإنترنت لتصحيح الحضور.');
  if (date !== attendanceDate || attendanceCorrectionsPending.has(recordId)) return;
  const row = todayAttendanceRows().find(item => item.id === recordId);
  if (!row || !attendanceCorrectionButton(row)) return aToast('السجل غير متاح للتصحيح.');
  const status = attendanceStatusLabel(row.status) === 'حاضر' ? 'absent' : 'present';
  const session = row.classSessionId || row.sessionId;
  const details = [row.studentName, date, row.group, session].filter(Boolean).join(" · ");
  if (!window.confirm(`${details}
تغيير الحالة من «${attendanceStatusLabel(row.status)}» إلى «${attendanceStatusLabel(status)}»؟`)) return;
  attendanceCorrectionsPending.add(recordId);
  try {
    const saved = await window.MFCloud.correctAttendance({ recordId, date, expectedStatus: row.status, status });
    if (saved?.id !== recordId || saved.status !== status) throw new Error('تعذر تأكيد حفظ التصحيح.');
    const student = (adminData.students || []).find(item => stCode(item) === row.studentCode);
    const snapshots = [student?.attendance, attendanceCloudSnapshots.get(date)?.attendance];
    for (const records of snapshots) {
      const record = records?.find(item => item.id === recordId);
      if (record) record.status = status;
    }
    saveData(adminData);
    aToast('تم تصحيح حالة الحضور.');
    if (currentSection === 'attendance' && attendanceDate === date) {
      renderAttendance();
      const history = document.querySelector('.attendance-history');
      if (history) history.open = true;
    }
  } catch (error) {
    aToast(adminActionErrorMessage(error, 'تعذر تصحيح حالة الحضور.'));
    if (String(error?.code || '').endsWith('failed-precondition') && currentSection === 'attendance' && attendanceDate === date) {
      attendanceCloudDate = '';
      renderAttendance();
    }
  } finally {
    attendanceCorrectionsPending.delete(recordId);
  }
};
function attendanceLogHTML() {
  const rows = todayAttendanceRows();
  const badge = row => `<span class="badge ${badgeStatus(row.status)}">${attendanceStatusLabel(row.status)}</span>`;
  const mobileRows = rows.map(row => `<div class="mobile-row"><b>${safe(row.studentName)}</b>${badge(row)}<small>${safe(row.studentCode)} · ${safe(formatTime12(row.time) || "-")} · ${safe(row.group || "-")}</small>${attendanceCorrectionButton(row)}</div>`).join("");
  const desktopRows = rows.map(row => `<tr><td>${safe(row.studentName)}</td><td>${safe(row.studentCode)}</td><td>${badge(row)}</td><td>${safe(formatTime12(row.time) || "-")}</td><td>${safe(row.method || "-")}</td><td>${attendanceCorrectionButton(row)}</td></tr>`).join("");
  return `<div class="mobile-card-table">${mobileRows || "<p class=section-desc>لا توجد سجلات لهذا التاريخ.</p>"}</div><div class="table-wrap admin-table-desktop"><table><thead><tr><th>الطالب</th><th>الكود</th><th>الحالة</th><th>الوقت</th><th>الطريقة</th><th>إجراءات</th></tr></thead><tbody>${desktopRows || "<tr><td colspan=6>لا توجد سجلات لهذا التاريخ</td></tr>"}</tbody></table></div>`;
}
function attendanceReportHTML(){const rows=todayAttendanceRows(); const present=rows.filter(r=>r.status==='present').length, absent=rows.filter(r=>r.status==='absent').length; return `<div class="metric-grid"><div class="metric"><b>${rows.length}</b><small>إجمالي مسجل</small></div><div class="metric"><b>${present}</b><small>حاضر</small></div><div class="metric"><b>${absent}</b><small>غائب</small></div><div class="metric"><b>${rows.length?Math.round(present/rows.length*100)+'%':'—'}</b><small>نسبة الحضور المسجل</small></div></div>`;}
window.manualAttendancePrompt=function(){const code=prompt('اكتب كود الطالب الموجود في QR'); if(code) registerQrAttendance(code.trim());};
window.openQrScanner=async function(){const selected=selectedGroup()==='all'?null:attendanceStudents(selectedGrade(),selectedGroup())[0];if(selected){const allowed=attendanceDayAllowed(selected);if(!allowed.ok)return aToast(allowed.message);}document.getElementById('qrScannerModal').hidden=false;const reader=document.getElementById('adminQrReader');if(!reader)return;if(navigator.onLine===false){const state=await window.OfflineAttendance?.counts?.().catch(()=>({roster:0}));if(!state?.roster){reader.innerHTML='<p class="section-desc">لا توجد قائمة طلاب محفوظة على الهاتف. اتصل بالإنترنت واختر المجموعة ثم اضغط تجهيز الحصة أوفلاين.</p>';return;}}if(!window.isSecureContext&&!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)){reader.innerHTML='<p class="section-desc">الكاميرا تحتاج فتح الموقع من رابط HTTPS الآمن.</p>';return;}reader.innerHTML='<p class="section-desc">جاري تجهيز الكاميرا…</p>';try{await ensureQrScannerLibrary();reader.innerHTML='';if(typeof window.Html5Qrcode==='function'){qrScanner=new window.Html5Qrcode('adminQrReader');await window.startCompatibleQrCamera(qrScanner,decoded=>{registerQrAttendance(decoded);},250);}else if(navigator.mediaDevices?.getUserMedia&&'BarcodeDetector'in window){reader.innerHTML='<video id="adminQrVideo" autoplay playsinline></video>';const video=document.getElementById('adminQrVideo');const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});video.srcObject=stream;video.muted=true;await video.play();const detector=new window.BarcodeDetector({formats:['qr_code']});const loop=async()=>{if(document.getElementById('qrScannerModal').hidden)return;const codes=await detector.detect(video).catch(()=>[]);if(codes.length)await registerQrAttendance(codes[0].rawValue);setTimeout(loop,350);};loop();}else{reader.innerHTML='<p class="section-desc">قارئ QR غير محفوظ على الهاتف. اتصل بالإنترنت وافتح لوحة الإدارة مرة واحدة، ويمكنك الآن استخدام إدخال الكود اليدوي.</p>';}}catch(error){const video=document.getElementById('adminQrVideo');if(video?.srcObject){video.srcObject.getTracks().forEach(track=>track.stop());video.srcObject=null;}console.warn('Admin QR scanner failed to start.',error);reader.innerHTML=`<p class="section-desc">${safe(window.cameraStartMessage?.(error)||'تعذر فتح الكاميرا.')}</p><button class="btn ghost small" type="button" onclick="openQrScanner()">إعادة المحاولة</button>`;}};
window.closeQrScanner=async function(){try{if(qrScanner){await qrScanner.stop(); qrScanner.clear(); qrScanner=null;}}catch(e){} const v=document.getElementById('adminQrVideo'); if(v?.srcObject) v.srcObject.getTracks().forEach(t=>t.stop()); const m=document.getElementById('qrScannerModal'); if(m)m.hidden=true;renderAttendance();};

function renderPayments(){fresh(); content(`<div class="section-head"><div><span class="kicker"><span data-icon="database"></span> حالة الدفع</span><h2 class="section-title">حالة الدفع</h2></div></div><div class="grid">${GRADES.map(g=>{const rows=adminData.students.filter(s=>adminSameAcademic(s.grade,g)).map(normalizeStudent); return `<div class="card"><h3>${safe(g)}</h3>${rows.map(s=>`<div class="mobile-row"><b>${safe(s.name)}</b><span class="badge ${badgeStatus(s.paid)}">${s.paid?'تم الدفع':'لم يتم الدفع'}</span><small>${safe(s.studentCode)} · ${safe(s.month||'-')}</small><div class="mobile-actions"><button type="button" class="small-btn primary" ${renderActionAttrs("setPaid",[String((s.studentCode)??''),true])}>تم الدفع</button><button type="button" class="small-btn danger" ${renderActionAttrs("setPaid",[String((s.studentCode)??''),false])}>لم يتم الدفع</button></div></div>`).join('')||'<p class="section-desc">لا يوجد طلاب.</p>'}</div>`;}).join('')}</div>`);}
window.setPaid=function(code,val){const s=adminData.students.find(x=>stCode(x)===code); if(!s)return; s.paid=val; s.paymentDate=val?isoDateAdmin():''; persist(val?'تم تسجيل الدفع':'تم تسجيل عدم الدفع'); renderPayments();};

function renderMaterials(){fresh();const materialRows=adminData.materials.filter(m=>m.resourceType!=='class-link'&&m.materialType!=='class-link'&&!m.linkUrl);content(`<div class="section-head"><div><span class="kicker"><span data-icon="book-open"></span> المحتوى</span><h2 class="section-title">التدريبات والتحديات البرمجية</h2></div></div><div class="grid grid-2"><form id="materialForm" class="card grid"><h3>إضافة محاضرة / ملف</h3><input name="title" placeholder="العنوان" required><select name="grade"><option>كل المسارات</option>${GRADES.map(g=>`<option>${safe(g)}</option>`).join('')}</select><textarea name="desc" placeholder="وصف مختصر"></textarea><input type="file" name="file" accept="image/*,application/pdf"><button class="btn primary" type="submit"><span data-icon="upload"></span> إضافة</button></form><form id="questionForm" class="card grid"><h3>إضافة سؤال</h3><input name="title" placeholder="عنوان السؤال" required><select name="grade"><option>كل المسارات</option>${GRADES.map(g=>`<option>${safe(g)}</option>`).join('')}</select><textarea name="content" placeholder="نص السؤال"></textarea><textarea name="answer" placeholder="الإجابة النموذجية"></textarea><button class="btn primary" type="submit"><span data-icon="help-circle"></span> إضافة سؤال</button></form></div><div class="grid grid-2" style="margin-top:18px"><div class="card"><h3>التدريبات</h3>${materialRows.map(m=>`<div class="mobile-row"><b>${safe(m.title)}</b><small>${safe(m.grade||'')}</small><button type="button" class="small-btn danger" ${renderActionAttrs("deleteItem",["materials",String((m.id)??'')])}>حذف</button></div>`).join('')||'<p class="section-desc">لا توجد تدريبات.</p>'}</div><div class="card"><h3>الأسئلة</h3>${adminData.questions.map(q=>`<div class="mobile-row"><b>${safe(q.title)}</b><small>${safe(q.grade||'')}</small><button type="button" class="small-btn danger" ${renderActionAttrs("deleteItem",["questions",String((q.id)??'')])}>حذف</button></div>`).join('')||'<p class="section-desc">لا توجد أسئلة.</p>'}</div></div>`); document.getElementById('materialForm').onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('[type="submit"]'),f=form.file.files[0],m=Object.fromEntries(new FormData(form).entries());m.id='mat-'+Date.now();button.disabled=true;button.classList.add('is-loading');try{if(f){if(!window.MFCloud?.uploadAttachment)throw new Error('Upload service unavailable');const up=await window.MFCloud.uploadAttachment(f,'teacher-uploads');m.fileUrl=up.url;m.fileName=up.fileName;}adminData.materials.push(m);await saveAdminDataNow();aToast('تمت إضافة المحتوى');renderMaterials();}catch(error){adminData.materials=adminData.materials.filter(item=>item.id!==m.id);aToast(adminActionErrorMessage(error,'تعذر رفع وحفظ المحتوى.'));}finally{button.disabled=false;button.classList.remove('is-loading');}}; document.getElementById('questionForm').onsubmit=async e=>{e.preventDefault();const form=e.target,button=form.querySelector('[type="submit"]'),q=Object.fromEntries(new FormData(form).entries());q.id='q-'+Date.now();button.disabled=true;try{adminData.questions.push(q);await saveAdminDataNow();aToast('تم إضافة السؤال');renderMaterials();}catch(error){adminData.questions=adminData.questions.filter(item=>item.id!==q.id);aToast(adminActionErrorMessage(error,'تعذر حفظ السؤال.'));}finally{button.disabled=false;}};}

function normalizeDriveUrl(value){try{const url=new URL(String(value||'').trim()),host=url.hostname.toLowerCase();if(url.protocol!=='https:'||!['drive.google.com','docs.google.com'].includes(host))return '';return url.href;}catch(_){return '';}}
window.deleteItem=async function(collection,id){const archived=['assignments','exams','materials'].includes(collection);if(!confirm(archived?'أرشفة العنصر مع الاحتفاظ بسجلات الطلاب؟':'حذف العنصر؟'))return;const before=(adminData[collection]||[]).slice(),button=document.activeElement instanceof HTMLButtonElement?document.activeElement:null,oldText=button?.textContent||'';if(button){button.disabled=true;button.setAttribute('aria-busy','true');button.classList.add('is-loading');button.textContent=archived?'جارٍ الأرشفة…':'جارٍ الحذف…';}try{await cloudDelete(collection,id);adminData[collection]=before.filter(item=>String(item.id)!==String(id));saveData(adminData);button?.closest('.admin-content-row,.admin-exam-card,.review-admin-item,.mobile-row,.card')?.remove();aToast(archived?'تمت الأرشفة مع حفظ السجل التاريخي':'تم الحذف');setTimeout(()=>{if(currentSection)goAdminSection(currentSection);},80);}catch(error){adminData[collection]=before;aToast(adminActionErrorMessage(error,archived?'تعذرت أرشفة العنصر.':'تعذر حذف العنصر، ولم يتم حذفه من القائمة.'));if(button){button.disabled=false;button.removeAttribute('aria-busy');button.classList.remove('is-loading');button.textContent=oldText;}}};

function adminAcademicValue(value){return typeof canonicalAcademicKey==='function'?canonicalAcademicKey(value):normalizeText(String(value||'').replace(/[إأآٱ]/g,'ا').replace(/ى/g,'ي'));}
function adminSameAcademic(left,right){const a=adminAcademicValue(left),b=adminAcademicValue(right);return Boolean(a&&b&&a===b);}
function adminCatalog(field,rows=[]){return [...new Set([...(adminData.groups||[]).map(item=>item[field]),...(adminData.students||[]).map(item=>item[field]),...rows.map(item=>item[field])].filter(Boolean))].sort((a,b)=>String(a).localeCompare(String(b),'ar'));}

let warningLeaderboardRows=[],warningLoadState='loading';
function absenceStreak(student){
  const row=warningLeaderboardRows.find(item=>String(item.studentCode)===String(student?.studentCode));
  const count=Number(row?.maxAbsenceStreak||0),dates=Array.isArray(row?.activeAbsenceDates)?row.activeAbsenceDates:[];
  return count>=2?{count,dates,latestDate:dates.at(-1)||''}:null;
}
function warningRows(){
  const known=new Map((adminData.students||[]).map(row=>[stCode(row),normalizeStudent(row)]));
  return warningLeaderboardRows.filter(row=>Number(row.maxAbsenceStreak)>=2).map(row=>{
    const student=known.get(String(row.studentCode))||normalizeStudent({studentCode:row.studentCode,name:row.studentName,grade:row.grade,group:row.group});
    return {student,warning:absenceStreak(student)};
  }).filter(item=>item.warning).sort((a,b)=>b.warning.count-a.warning.count);
}
async function loadWarningLeaderboardRows(){
  warningLoadState='loading';warningLeaderboardRows=[];applyWarningFilters();
  const context=adminWorkspaceContext();
  try{
    const rows=await window.MFCloud.getMotivationLeaderboardAdmin({academicYear:context.academicYear,month:context.month,alertsOnly:true});
    if(currentSection!=='warnings'||context.academicYear!==adminWorkspaceContext().academicYear||context.month!==adminWorkspaceContext().month)return;
    warningLeaderboardRows=rows||[];warningLoadState='ready';applyWarningFilters();
  }catch(error){warningLoadState='error';const box=document.getElementById('warningList');if(box)box.textContent=adminActionErrorMessage(error,'تعذر تحميل تحذيرات الغياب.');}
}
function absenceWhatsAppText(student,warning){return `السلام عليكم، بننبه حضرتك إن الطالب ${student.name||''} غاب ${warning.count===2?'حصتين متتاليتين':`${warning.count} حصص متتالية`} (${warning.dates.slice().reverse().join('، ')}). برجاء متابعة سبب الغياب والتواصل مع إدارة Techno Minds. شكرًا لحضرتك.`;}
window.sendAbsenceWarningWhatsApp=function(code){const entry=warningRows().find(item=>String(item.student.studentCode)===String(code)),student=entry?.student,warning=entry?.warning,phone=adminWhatsAppPhone(student?.parentPhone);if(!student||!warning)return aToast('لا يوجد تحذير غياب صالح');if(!phone)return aToast('رقم ولي الأمر غير مسجل');window.open(whatsappLink(phone,absenceWhatsAppText(student,warning)),'_blank','noopener');};
function applyWarningFilters(){
  if(warningLoadState!=='ready'){const box=document.getElementById('warningList');if(box)box.textContent=warningLoadState==='error'?'تعذر تحميل تحذيرات الغياب.':'جارٍ تحميل تحذيرات الغياب من الحصص الفعلية…';return;}
  const query=normalizeText(document.getElementById('warningSearch')?.value||''),grade=document.getElementById('warningGrade')?.value||'all',group=document.getElementById('warningGroup')?.value||'all',minimum=Number(document.getElementById('warningCount')?.value||2),phone=document.getElementById('warningPhone')?.value||'all';
  const rows=warningRows().filter(({student,warning})=>(!query||normalizeText(`${student.name} ${student.studentCode} ${student.studentPhone} ${student.parentPhone}`).includes(query))&&(grade==='all'||adminSameAcademic(student.grade,grade))&&(group==='all'||adminSameAcademic(student.group,group))&&warning.count>=minimum&&(phone==='all'||(phone==='with'&&student.parentPhone)||(phone==='without'&&!student.parentPhone)));
  const box=document.getElementById('warningList');if(box)box.innerHTML=rows.map(({student,warning})=>`<article class="card academic-warning-card"><div class="academic-card-head"><div><h3>${safe(student.name)}</h3><small>${safe(student.studentCode)}</small></div><span class="badge danger">${warning.count} غياب متتالي</span></div><div class="academic-meta-grid"><span><small>المسار</small><b>${safe(student.grade||'-')}</b></span><span><small>المجموعة</small><b>${safe(student.group||'-')}</b></span><span><small>عدد الغياب</small><b>${warning.count}</b></span><span><small>ولي الأمر</small><b dir="ltr">${safe(student.parentPhone||'غير مسجل')}</b></span></div><p>الحصص: ${safe(warning.dates.slice().reverse().join('، '))}</p><button type="button" class="btn whatsapp-report-btn" ${student.parentPhone?'':'disabled'} ${renderActionAttrs("sendAbsenceWarningWhatsApp",[String((student.studentCode)??'')])}>رسالة واتساب لولي الأمر</button></article>`).join('')||'<div class="card empty-state"><h3>لا توجد نتائج</h3><p>سيظهر الطالب تلقائيًا عند غياب حصتين متتاليتين أو أكثر.</p></div>';
  const count=document.getElementById('warningResultCount');if(count)count.textContent=`${rows.length} طالب`;
  hydrateIcons();
}
function renderWarnings(){
  fresh();const grades=adminCatalog('grade'),groups=groupOptions();
  content(`<div class="section-head"><div><span class="kicker"><span data-icon="alert-triangle"></span> تحذيرات الغياب</span><h2 class="section-title">الغياب المتكرر</h2><p class="section-desc">تتحدث تلقائيًا من Firebase عند غياب الطالب حصتين متتاليتين أو أكثر.</p></div><div><span id="warningResultCount" class="badge warn"></span> <button type="button" class="small-btn" onclick="loadWarningLeaderboardRows()">تحديث التحذيرات</button></div></div><div class="card academic-filter-grid"><label><span>بحث عن الطالب</span><input id="warningSearch" type="search" placeholder="الاسم أو الكود أو رقم الهاتف"></label><label><span>المسار</span><select id="warningGrade"><option value="all">كل المسارات</option>${grades.map(value=>`<option>${safe(value)}</option>`).join('')}</select></label><label><span>المجموعة</span><select id="warningGroup"><option value="all">كل المجموعات</option>${groups.map(value=>`<option>${safe(value)}</option>`).join('')}</select></label><label><span>عدد الغياب</span><select id="warningCount"><option value="2">حصتان أو أكثر</option><option value="3">3 حصص أو أكثر</option><option value="4">4 حصص أو أكثر</option></select></label><label><span>رقم ولي الأمر</span><select id="warningPhone"><option value="all">الكل</option><option value="with">يوجد رقم</option><option value="without">بدون رقم</option></select></label></div><div id="warningList" class="academic-card-list"></div>`);
  ['warningSearch','warningGrade','warningGroup','warningCount','warningPhone'].forEach(id=>document.getElementById(id)?.addEventListener(id==='warningSearch'?'input':'change',applyWarningFilters));loadWarningLeaderboardRows();
}

function requestRows(){return [...(adminData.studentTransferRequests||[])].sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending')||String(b.createdAt||'').localeCompare(String(a.createdAt||'')));}
function applyRequestFilters(){
  const query=normalizeText(document.getElementById('requestSearch')?.value||''),grade=document.getElementById('requestGrade')?.value||'all',group=document.getElementById('requestGroup')?.value||'all',status=document.getElementById('requestStatus')?.value||'all';
  let visible=0;document.querySelectorAll('#requestList [data-request]').forEach(card=>{const show=(!query||card.dataset.search.includes(query))&&(grade==='all'||adminSameAcademic(card.dataset.grade,grade))&&(group==='all'||adminSameAcademic(card.dataset.currentGroup,group)||adminSameAcademic(card.dataset.targetGroup,group))&&(status==='all'||card.dataset.status===status);card.hidden=!show;if(show)visible+=1;});const count=document.getElementById('requestResultCount');if(count)count.textContent=`${visible} طلب`;
}
function renderStudentRequests(){
  fresh();const rows=requestRows(),grades=adminCatalog('grade',rows),groups=[...new Set([...groupOptions(),...rows.flatMap(item=>[item.currentGroup,item.targetGroup])].filter(Boolean))];
  content(`<div class="section-head"><div><span class="kicker"><span data-icon="user-check"></span> طلبات الطلاب</span><h2 class="section-title">طلبات نقل المجموعات</h2><p class="section-desc">الموافقة تحدث مجموعة الطالب وميعاده في بوابة الطالب وولي الأمر.</p></div><span id="requestResultCount" class="badge warn"></span></div><div class="card academic-filter-grid"><label><span>بحث</span><input id="requestSearch" type="search" placeholder="الاسم أو الكود أو رقم الهاتف"></label><label><span>المسار</span><select id="requestGrade"><option value="all">كل المسارات</option>${grades.map(value=>`<option>${safe(value)}</option>`).join('')}</select></label><label><span>المجموعة</span><select id="requestGroup"><option value="all">كل المجموعات</option>${groups.map(value=>`<option>${safe(value)}</option>`).join('')}</select></label><label><span>الحالة</span><select id="requestStatus"><option value="all">كل الحالات</option><option value="pending">قيد المراجعة</option><option value="approved">تمت الموافقة</option><option value="rejected">مرفوض</option></select></label></div><div id="requestList" class="academic-card-list">${rows.map(item=>{const student=(adminData.students||[]).map(normalizeStudent).find(row=>row.studentCode===item.studentCode)||{},search=normalizeText(`${item.studentName} ${item.studentCode} ${item.studentPhone||student.studentPhone||''} ${item.parentPhone||student.parentPhone||''}`);return `<article class="card transfer-request-card" data-request data-search="${safe(search)}" data-grade="${safe(item.grade||student.grade||'')}" data-current-group="${safe(item.currentGroup||'')}" data-target-group="${safe(item.targetGroup||'')}" data-status="${safe(item.status||'pending')}"><div class="academic-card-head"><div><h3>${safe(item.studentName||student.name||'طالب')}</h3><small>${safe(item.studentCode||'')}</small></div><span class="badge ${item.status==='approved'?'good':item.status==='rejected'?'danger':'warn'}">${item.status==='approved'?'تمت الموافقة':item.status==='rejected'?'مرفوض':'قيد المراجعة'}</span></div><div class="academic-meta-grid"><span><small>المسار</small><b>${safe(item.grade||student.grade||'-')}</b></span><span><small>هاتف الطالب</small><b dir="ltr">${safe(item.studentPhone||student.studentPhone||'غير مسجل')}</b></span><span><small>ولي الأمر</small><b dir="ltr">${safe(item.parentPhone||student.parentPhone||'غير مسجل')}</b></span></div><div class="transfer-route"><b>${safe(item.currentGroup||'-')}</b><span>←</span><b>${safe(item.targetGroup||'-')}</b></div><p>${safe(item.reason||'بدون سبب')}</p>${item.status==='pending'?`<div class="academic-actions"><button type="button" class="btn primary" ${renderActionAttrs("reviewStudentTransferRequestAdmin",[String((item.id)??''),"approve"])}>موافقة ونقل</button><button type="button" class="btn danger" ${renderActionAttrs("reviewStudentTransferRequestAdmin",[String((item.id)??''),"reject"])}>رفض</button></div>`:''}</article>`;}).join('')||'<div class="card empty-state"><h3>لا توجد طلبات نقل</h3></div>'}</div>`);
  ['requestSearch','requestGrade','requestGroup','requestStatus'].forEach(id=>document.getElementById(id)?.addEventListener(id==='requestSearch'?'input':'change',applyRequestFilters));applyRequestFilters();
}
window.reviewStudentTransferRequestAdmin=async function(requestId,action){const item=(adminData.studentTransferRequests||[]).find(row=>String(row.id)===String(requestId));if(!item)return aToast('الطلب غير موجود');const approve=action==='approve';if(!confirm(approve?'الموافقة ونقل الطالب للمجموعة الجديدة؟':'رفض طلب النقل؟'))return;const teacherNote=prompt('ملاحظة للطالب — اختيارية','');if(teacherNote===null)return;try{const result=await window.MFCloud.reviewStudentTransferRequest({requestId,action,teacherNote});Object.assign(item,result,{status:approve?'approved':'rejected',teacherNote});if(approve){const student=(adminData.students||[]).find(row=>String(stCode(row))===String(item.studentCode)),group=(adminData.groups||[]).find(row=>String(row.id)===String(item.targetScheduleId));if(student&&group)Object.assign(student,{group:group.name,groupId:group.id,scheduleId:group.id,scheduleDays:group.days||'',scheduleStartTime:group.startTime||'',scheduleEndTime:group.endTime||''});}saveData(adminData);aToast(approve?'تم نقل الطالب':'تم رفض الطلب');renderStudentRequests();}catch(error){aToast(adminActionErrorMessage(error,'تعذر مراجعة طلب النقل.'));}};

function assignmentAdminState(item){const at=assignmentPublishMillis(item.publishAt);if(item.active===false)return ['مسودة','warn'];if(at>Date.now())return ['مجدول','warn'];return ['منشور','good'];}
function renderAssignments(){
  fresh();content(`<div class="section-head"><div><span class="kicker"><span data-icon="file-text"></span> الواجبات</span><h2 class="section-title">جدولة واجبات السنة</h2><p class="section-desc">جهز الواجب الآن وحدد وقت ظهوره للطلاب حسب المسار والمجموعة.</p></div></div><form id="scheduledAssignmentForm" class="card assignment-grid"><label><span>عنوان الواجب</span><input name="title" required></label><label><span>النوع</span><select name="type"><option value="text">كتابي</option><option value="code">كود</option><option value="mcq">اختياري</option><option value="file">ملف</option></select></label><label><span>المسار</span><select name="grade"><option>كل المسارات</option>${GRADES.map(value=>`<option>${safe(value)}</option>`).join('')}</select></label><label><span>المجموعة</span><select name="group"><option>كل المجموعات</option>${groupOptions().map(value=>`<option>${safe(value)}</option>`).join('')}</select></label><label><span>الترم</span><select name="term"><option>كل الترمات</option><option>الترم الأول</option><option>الترم الثاني</option></select></label><label><span>موعد الظهور</span><input name="publishAt" type="datetime-local"></label><label><span>آخر موعد للتسليم</span><input name="dueDate" type="date"></label><label class="full-span"><span>شرح المطلوب</span><textarea name="description" rows="4"></textarea></label><label class="full-span"><span>ملف اختياري</span><input name="file" type="file" accept="application/pdf,image/*,.txt,.zip"></label><label class="full-span option-card"><input name="active" type="checkbox" checked> تفعيل الواجب في موعده</label><button class="btn primary full-span" type="submit">حفظ وجدولة الواجب</button></form><div class="academic-card-list">${(adminData.assignments||[]).slice().sort((a,b)=>assignmentPublishMillis(a.publishAt)-assignmentPublishMillis(b.publishAt)).map(item=>{const state=assignmentAdminState(item);return `<article class="card assignment-scheduled-card"><div><span class="badge ${state[1]}">${state[0]}</span><h3>${safe(item.title)}</h3><small>${safe(item.grade||'كل المسارات')} · ${safe(item.group||'كل المجموعات')}</small><p>${item.publishAt?`موعد الظهور: ${safe(new Date(item.publishAt).toLocaleString('ar-EG'))}`:'يظهر فورًا'}${item.dueDate?` · آخر تسليم ${safe(item.dueDate)}`:''}</p></div><button type="button" class="small-btn danger" ${renderActionAttrs("deleteItem",["assignments",String((item.id)??'')])}>حذف</button></article>`;}).join('')||'<div class="card empty-state"><h3>لا توجد واجبات بعد</h3></div>'}</div>`);
  document.getElementById('scheduledAssignmentForm').onsubmit=async event=>{event.preventDefault();const form=event.currentTarget,values=Object.fromEntries(new FormData(form).entries()),file=form.file.files[0],button=form.querySelector('button');delete values.file;values.id=`as-${Date.now()}`;values.active=form.active.checked;values.publishAt=values.publishAt?new Date(values.publishAt).toISOString():new Date().toISOString();values.createdAt=new Date().toISOString();values.academicYear=adminData.settings?.academicYear||'';if(values.dueDate&&values.dueDate<values.publishAt.slice(0,10))return aToast('آخر موعد يجب أن يكون بعد موعد الظهور');button.disabled=true;try{if(file){const uploaded=await window.MFCloud.uploadAttachment(file,'teacher-uploads');values.fileUrl=uploaded.url;values.fileName=file.name;values.fileType=file.type;}adminData.assignments.push(values);await saveAdminDataNow();aToast(assignmentPublishMillis(values.publishAt)>Date.now()?'تم حفظ وجدولة الواجب':'تم نشر الواجب');renderAssignments();}catch(error){adminData.assignments=adminData.assignments.filter(row=>row.id!==values.id);aToast(adminActionErrorMessage(error,'تعذر حفظ الواجب.'));}finally{button.disabled=false;}};
}


function scoreIsReady(row){return row && row.score !== null && row.score !== undefined && row.score !== '' && !isNaN(Number(row.score));}
function scoreText(row){
  if(!scoreIsReady(row)) return 'بانتظار التصحيح';
  const score = Number(row.score);
  const max = row.maxScore || row.totalScore || row.fullMark || 100;
  if(max && !isNaN(Number(max)) && Number(max) !== 100) return `${score} من ${Number(max)}`;
  return `${score}%`;
}
function gradeRowDateValue(row){return row.submittedAt || row.date || row.createdAt || row.updatedAt || '';}
function studentForGradeRow(row){const code=String(row?.studentCode||row?.code||''); return (adminData.students||[]).map(normalizeStudent).find(s=>normalizeText(s.studentCode)===normalizeText(code));}
function examGradeRows(){
  const rows = [];
  (adminData.examAttempts||[]).forEach((a,i)=>{
    const code = a.studentCode || a.code || '';
    rows.push({...a,rowKind:'attempt',rowId:String(a.id||`attempt-${code}-${a.examId||a.examTitle||i}-${i}`),studentCode:code,studentName:a.studentName||'',examTitle:a.examTitle||a.exam||'امتحان',date:gradeRowDateValue(a)});
  });
  (adminData.grades||[]).forEach((g,i)=>{
    const code = g.studentCode || g.code || '';
    rows.push({...g,rowKind:'grade',rowId:String(g.id||`grade-${code}-${g.exam||g.examTitle||i}-${i}`),studentCode:code,studentName:g.studentName||g.name||'',examTitle:g.examTitle||g.exam||'امتحان',date:gradeRowDateValue(g)});
  });
  (adminData.students||[]).map(normalizeStudent).forEach(st=>{
    (st.grades||[]).forEach((g,i)=>{
      rows.push({...g,rowKind:'student-grade',rowId:String(g.id||`${st.studentCode}-student-grade-${i}`),studentCode:st.studentCode,studentName:st.name,examTitle:g.examTitle||g.exam||'امتحان',date:gradeRowDateValue(g)});
    });
  });
  const seen = new Set();
  return rows.filter(r=>{
    const key = `${r.rowKind}|${r.rowId}|${r.studentCode}|${r.examTitle}|${r.score}|${r.date}`;
    if(seen.has(key)) return false;
    seen.add(key);
    return r.studentCode || r.studentName || r.examTitle;
  }).sort((a,b)=>String(gradeRowDateValue(b)).localeCompare(String(gradeRowDateValue(a))));
}
function examGradeWhatsappText(row, st){
  const s = st || studentForGradeRow(row) || {};
  return `السلام عليكم ورحمة الله وبركاته

تقرير درجة الطالب

الطالب: ${row.studentName || s.name || '-'}
كود الطالب: ${row.studentCode || s.studentCode || '-'}
المسار: ${s.grade || row.grade || '-'}
المجموعة: ${s.group || row.group || '-'}

الامتحان: ${row.examTitle || row.exam || 'امتحان'}
الدرجة: ${scoreText(row)}
تاريخ التسليم: ${row.submittedAt || row.date || '-'}

م. عمرو خالد`;
}
function examGradeRowHTML(row){
  const st = studentForGradeRow(row) || {};
  const parentPhone = st.parentPhone || row.parentPhone || '';
  const canSend = !!parentPhone && scoreIsReady(row);
  const badge = scoreIsReady(row) ? 'good' : 'warn';
  return `<div class="mobile-row exam-grade-row-v39"><div><b>${safe(row.studentName || st.name || '-')} — ${safe(row.examTitle || row.exam || 'امتحان')}</b><small>${safe(row.studentCode || st.studentCode || '-')} · ${safe(row.submittedAt || row.date || '-')}</small></div><span class="badge ${badge}">${safe(scoreText(row))}</span><div class="mobile-actions exam-grade-actions-v39"><button type="button" class="small-btn whatsapp-report-btn" ${canSend?'':'disabled'} ${renderActionAttrs("sendExamGradeToParent",[String((row.rowId)??'')])}>واتساب ولي الأمر</button></div></div>`;
}
window.sendExamGradeToParent=function(rowId){
  const rows = window.__adminExamGradeRows || examGradeRows();
  const row = rows.find(r=>String(r.rowId)===String(rowId));
  if(!row) return aToast('لم يتم العثور على درجة الامتحان');
  if(!scoreIsReady(row)) return aToast('الدرجة لم يتم تصحيحها بعد');
  const st = studentForGradeRow(row);
  const phone = adminWhatsAppPhone(st?.parentPhone || row.parentPhone || '');
  if(!phone) return aToast('رقم ولي الأمر غير موجود لهذا الطالب');
  window.open(whatsappLink(phone, examGradeWhatsappText(row, st)), '_blank');
};

function examHelpSample(){return `<div class="exam-help-v40"><h3>طريقة كتابة الأسئلة الصحيحة</h3><p>للاختياري لازم تكتب الاختيارات وسطر <b>الإجابة:</b> عشان الموقع يصحح تلقائيًا. للمقالي اكتب السؤال فقط بدون اختيارات وسيظهر كاملًا للمدرس للتصحيح.</p><pre>ما ناتج print(2 + 3)؟
أ) 5
ب) 23
ج) 6
د) Error
الإجابة: أ

اشرح الفرق بين المتغير والقيمة في Python.</pre></div>`;}
function examAttemptBadge(a){if(window.TMResults.isExamGradePending(a))return '<span class="badge warn">بانتظار التصحيح</span>'; if(a.status==='corrected'||a.reviewedAt||a.approved)return '<span class="badge good">تم التصحيح</span>'; return '<span class="badge good">مصحح تلقائيًا</span>';}
function examAttemptScoreText(a){const max=Number(a.maxScore||100);return !window.TMResults.isExamGradePending(a)?`${a.score} من ${max}`:(a.autoScore!==null&&a.autoScore!==undefined?`تلقائي ${a.autoScore} من ${max} · ينتظر النهائي`:'بانتظار التصحيح');}
function examAttemptCorrectionLabel(a){if(window.TMResults.isExamGradePending(a))return 'تصحيح الآن';if(a.status==='corrected'||a.reviewedAt||a.approved)return 'مراجعة وتعديل التصحيح';return 'تعديل التصحيح التلقائي';}
function examAttemptCorrectionNote(a){if(window.TMResults.isExamGradePending(a))return 'هذه المحاولة تنتظر التصحيح. راجع كل إجابة ثم احفظ الدرجة النهائية.';if(a.status==='corrected')return 'سبق حفظ تصحيح هذه المحاولة، ويمكنك تعديل الدرجات مرة أخرى حتى بعد انتهاء الامتحان.';return 'هذه المحاولة صُححت تلقائيًا، ويمكنك تعديل درجة أي سؤال حتى بعد انتهاء الامتحان.';}
function examAttemptRowHTML(a){const label=examAttemptCorrectionLabel(a);return `<div class="mobile-row exam-review-row-v40" data-exam-attempt-id="${safe(a.id)}"><div><b>${safe(a.studentName||'-')} — ${safe(a.examTitle||'امتحان')}</b><small>${safe(a.studentCode||'-')} · ${safe(a.submittedAt||'-')}</small></div>${examAttemptBadge(a)}<span class="badge ${a.score!==null&&a.score!==undefined?'good':'warn'}">${safe(examAttemptScoreText(a))}</span><div class="mobile-actions"><button class="small-btn primary" type="button" ${renderActionAttrs("correctAttempt",[String((a.id)??'')])} title="${safe(label)}">${safe(label)}</button></div></div>`;}
function correctionModalKeydown(event) {
  if (event.key==='Escape') {
    event.preventDefault();
    window.closeCorrectionModal();
    return;
  }
  if (event.key !== 'Tab') return;
  const modal = document.querySelector('.correction-modal-v40');
  if (!modal) return;
  const controls = [...modal.querySelectorAll('button,input,select,textarea,a[href],[tabindex]')]
    .filter(control => control.tabIndex >= 0 && !control.matches(':disabled') && control.getClientRects().length);
  const active = document.activeElement;
  const edge = event.shiftKey ? controls[0] : controls.at(-1);
  if (controls.includes(active) && active !== edge) return;
  event.preventDefault();
  const destination = event.shiftKey ? controls.at(-1) : controls[0];
  (destination || modal).focus();
}
window.correctAttempt=function(id){
  const a=adminData.examAttempts.find(x=>String(x.id)===String(id));if(!a)return;
  window.closeCorrectionModal(false);correctionReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
  const answers=Array.isArray(a.answers)?a.answers:[];
  const max=Number(a.maxScore||answers.reduce((sum,answer)=>sum+Number(answer.mark||1),0)||100);
  const titleId=`correctionTitle-${String(a.id||'attempt').replace(/[^a-zA-Z0-9_-]/g,'')}`;
  const html=`<div class="correction-modal-v40" role="dialog" aria-modal="true" aria-labelledby="${safe(titleId)}" data-correction-attempt="${safe(a.id)}"><div class="correction-card-v40 card"><div class="profile-top correction-head-v683"><div><span class="kicker">مراجعة درجة الامتحان</span><h2 id="${safe(titleId)}">${safe(a.studentName||'-')}</h2><p class="section-desc">${safe(a.examTitle||'امتحان')} · الدرجة من ${safe(max)}</p><p class="correction-mode-note-v683">${safe(examAttemptCorrectionNote(a))}</p></div><button type="button" class="small-btn danger" data-correction-close onclick="closeCorrectionModal()" aria-label="إغلاق شاشة التصحيح">إغلاق</button></div><div class="correction-list-v40" tabindex="0" aria-label="إجابات الطالب القابلة للتمرير">${answers.map((ans,i)=>`<div class="correction-question-v40"><h3>${i+1}. ${safe(ans.question||'سؤال')} <small>(${safe(ans.mark||1)} درجة)</small></h3><div class="correction-answer-grid-v40"><div><span>إجابة الطالب</span><p>${safe(ans.answer||'-')}</p></div><div><span>الإجابة الصحيحة / النموذجية</span><p>${safe(ans.correctAnswer||ans.modelAnswer||'يصَححها المدرس')}</p></div></div><label>الدرجة المستحقة<input type="number" inputmode="decimal" data-awarded-index="${i}" min="0" max="${safe(ans.mark||1)}" step="0.25" value="${safe(ans.awardedMark??(ans.correct?ans.mark||1:0))}" oninput="recalculateCorrectionScore()" aria-label="درجة السؤال ${i+1} من ${safe(ans.mark||1)}"></label></div>`).join('')||'<p class="section-desc">لا توجد إجابات محفوظة.</p>'}</div><div class="correction-final-v40"><label>الدرجة النهائية من ${safe(max)}<input id="manualFinalScore" type="number" min="0" max="${safe(max)}" step="0.25" value="${safe(a.score??a.autoScore??0)}" readonly></label><label class="correction-reason-v683">ملاحظة التعديل (اختياري)<textarea id="correctionReason" rows="2" maxlength="800" placeholder="مثال: قبول إجابة بديلة صحيحة"></textarea></label><button type="button" class="btn primary" ${renderActionAttrs("saveAttemptCorrection",[String((a.id)??'')])}>حفظ الدرجة المعدلة</button></div></div></div>`;
  document.body.insertAdjacentHTML('beforeend',html);document.body.classList.add('correction-open');document.addEventListener('keydown',correctionModalKeydown);recalculateCorrectionScore();
  const modal = document.body.lastElementChild;
  modal.tabIndex = -1;
  correctionInertSiblings = [...document.body.children].filter(node =>
    node !== modal && !node.matches('script,template,#toast,[inert]')
  );
  modal.querySelector('[data-correction-close]')?.focus({preventScroll:true});
  correctionInertSiblings.forEach(node => node.setAttribute('inert', ''));
  requestAnimationFrame(()=>modal.querySelector('.correction-list-v40')?.scrollTo?.({top:0}));
};
window.closeCorrectionModal=function(restoreFocus=true){
  document.removeEventListener('keydown',correctionModalKeydown);
  document.querySelector('.correction-modal-v40')?.remove();
  document.body.classList.remove('correction-open');
  correctionInertSiblings.forEach(node => node.removeAttribute('inert'));
  correctionInertSiblings = [];
  if(restoreFocus!==false&&correctionReturnFocus?.isConnected)correctionReturnFocus.focus({preventScroll:true});
  if(restoreFocus!==false)correctionReturnFocus=null;
};
window.recalculateCorrectionScore=function(){const fields=[...document.querySelectorAll('.correction-modal-v40 [data-awarded-index]')];const score=fields.reduce((sum,input)=>sum+Math.max(0,Math.min(Number(input.max),Number(input.value)||0)),0);const target=document.getElementById('manualFinalScore');if(target)target.value=score;};
window.saveAttemptCorrection=async function(id){
  const attempt=adminData.examAttempts.find(item=>String(item.id)===String(id));if(!attempt)return;
  const fields=[...document.querySelectorAll('.correction-modal-v40 [data-awarded-index]')];
  if(!fields.length)return aToast('لا توجد إجابات قابلة للتصحيح في هذه المحاولة');
  const awarded={};fields.forEach(input=>{const index=Number(input.dataset.awardedIndex),mark=Number(attempt.answers?.[index]?.mark||1);awarded[String(index)]=Math.max(0,Math.min(mark,Number(input.value)||0));});
  const reason=document.getElementById('correctionReason')?.value?.trim()||examAttemptCorrectionNote(attempt);
  const button=document.querySelector('.correction-final-v40 .btn.primary'),buttonLabel=button?.textContent||'';if(button){button.disabled=true;button.classList.add('is-loading');button.setAttribute('aria-busy','true');button.textContent='جارٍ حفظ الدرجة…';}
  try{
    if(!window.MFCloud?.reviewExamAttempt)throw new Error('Secure exam correction service unavailable');
    const result=await window.MFCloud.reviewExamAttempt({attemptId:String(id),awarded,reason});
    const updated=result?.attempt||{};Object.assign(attempt,{...updated,answers:(attempt.answers||[]).map((answer,index)=>({...answer,awardedMark:awarded[String(index)],correct:awarded[String(index)]===Number(answer.mark||1),adminReviewed:true})),needsManualReview:false,status:'corrected'});
    saveData(adminData);aToast('تم حفظ الدرجة المعدلة وتحديث نتيجة الطالب والتحفيز الشهري');closeCorrectionModal();[...document.querySelectorAll('[data-exam-attempt-id]')].filter(row=>row.dataset.examAttemptId===String(id)).forEach(row=>{if(row.closest('[data-pending-exam-corrections]')){row.remove();return;}const shell=document.createElement('div');shell.innerHTML=examAttemptRowHTML(attempt);if(shell.firstElementChild)row.replaceWith(shell.firstElementChild);});const pendingSection=document.querySelector('[data-pending-exam-corrections]'),pendingBody=pendingSection?.querySelector('.admin-detail-body'),pendingCount=pendingBody?.querySelectorAll('[data-exam-attempt-id]').length||0;if(pendingSection){const badge=pendingSection.querySelector('summary .badge');if(badge)badge.textContent=String(pendingCount);if(!pendingCount&&pendingBody)pendingBody.innerHTML=empty('لا توجد محاولات معلقة لهذا الامتحان.');}
  }catch(error){aToast(adminActionErrorMessage(error,'تعذر حفظ التصحيح.'));}
  finally{if(button?.isConnected){button.disabled=false;button.classList.remove('is-loading');button.removeAttribute('aria-busy');button.textContent=buttonLabel;}}
};

function renderReviewsAdmin(){fresh(); content(`<div class="section-head"><div><span class="kicker"><span data-icon="star"></span> التقييمات</span><h2 class="section-title">مراجعة تقييمات الطلاب</h2></div></div><div class="grid grid-2">${adminData.reviews.map(r=>`<div class="card"><div class="review-stars">${'★'.repeat(Number(r.rating||5))}</div><h3>${safe(r.name)}</h3><p>${safe(r.text||'')}</p><span class="badge ${r.approved!==false?'good':'warn'}">${r.approved!==false?'منشور':'بانتظار الموافقة'}</span><div class="mobile-actions"><button type="button" class="small-btn primary" ${renderActionAttrs("approveReview",[String((r.id)??'')])}>نشر</button><button type="button" class="small-btn danger" ${renderActionAttrs("deleteItem",["reviews",String((r.id)??'')])}>حذف</button></div></div>`).join('')||'<p class="section-desc">لا توجد تقييمات.</p>'}</div>`);}
window.approveReview=function(id){const r=adminData.reviews.find(x=>x.id===id); if(!r)return; r.approved=true; persist('تم نشر التقييم'); renderReviewsAdmin();};


function backupPayload(){fresh();return {schemaVersion:2,exportedAt:new Date().toISOString(),project:'eng-amr-khaled-academy',data:adminData};}
function downloadJson(filename,payload){const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
window.exportFullBackup=function(){const stamp=new Date().toISOString().replace(/[:.]/g,'-');downloadJson(`mf-platform-backup-${stamp}.json`,backupPayload());aToast('تم تنزيل النسخة الاحتياطية');};
function validateBackupData(value){if(!value||typeof value!=='object'||Array.isArray(value)||(value.project!==undefined&&value.project!=='eng-amr-khaled-academy'))throw new Error('ملف نسخة احتياطية كاملة غير صالح');const data=Object.prototype.hasOwnProperty.call(value,'data')?value.data:value;if(!data||typeof data!=='object'||Array.isArray(data)||!['students','bookings','groups','materials','questions','exams','assignments'].every(key=>Array.isArray(data[key])))throw new Error('ملف نسخة احتياطية كاملة غير صالح');if(!data||typeof data!=='object')throw new Error('ملف غير صالح');for(const key of ['students','bookings','materials','questions','exams','examAttempts','reviews','groups','assignments'])if(data[key]!==undefined&&!Array.isArray(data[key]))throw new Error(`القسم ${key} غير صالح`);return mergeData(data);}
window.importFullBackup=async function(input){const file=input?.files?.[0];if(!file)return;const before=adminData;try{const parsed=JSON.parse(await file.text()),restored=validateBackupData(parsed);if(!confirm(`استعادة نسخة تحتوي على ${restored.students.length} طالب و${restored.exams.length} امتحان؟ سيتم استبدال البيانات الحالية.`))return;downloadJson(`mf-platform-before-restore-${Date.now()}.json`,backupPayload());if(!window.MFCloud?.saveSiteData)throw new Error('Restore service unavailable');await window.MFCloud.saveSiteData(restored,{full:true});adminData=restored;saveData(adminData);aToast('تمت استعادة النسخة الاحتياطية');renderBackup();}catch(error){adminData=before;saveData(adminData);aToast(adminActionErrorMessage(error,'تعذر استعادة النسخة؛ لم تتغير البيانات الحالية.'));}finally{if(input)input.value='';}};
window.refreshActivityLog=async function(){renderBackup(true);};
async function renderBackup(loading=false){
  fresh();
  content(`<div class="section-head"><div><span class="kicker"><span data-icon="database"></span> النسخ الاحتياطي</span><h2 class="section-title">حماية بيانات المنصة</h2><p class="section-desc">نزّل نسخة كاملة قبل أي تعديل كبير أو ترقية للأكواد.</p></div></div><div class="grid grid-2"><div class="card backup-action-card"><h3>تصدير نسخة كاملة</h3><p>تشمل الطلاب والحجوزات والحضور والدرجات والاختبارات والمحتوى والإعدادات.</p><button type="button" class="btn primary" onclick="exportFullBackup()"><span data-icon="database"></span> تنزيل النسخة الاحتياطية</button></div><div class="card backup-action-card"><h3>استعادة نسخة</h3><p>سيتم تنزيل نسخة تلقائية من الوضع الحالي قبل الاستعادة.</p><label class="btn ghost file-button">اختيار ملف النسخة<input type="file" accept="application/json,.json" onchange="importFullBackup(this)" hidden></label></div></div><div class="card" style="margin-top:18px"><div class="section-head mini"><div><h3>سجل العمليات</h3><p class="section-desc">آخر التعديلات التي نفذها فريق الإدارة.</p></div><button type="button" class="small-btn" onclick="refreshActivityLog()">تحديث</button></div><div id="activityLogBox">${loading?'<div class="skeleton" style="height:140px"></div>':'جاري التحميل...'}</div></div>`);
  try{const rows=await window.MFCloud?.getActivityLog?.(50)||[];const box=document.getElementById('activityLogBox');if(box)box.innerHTML=rows.length?rows.map(row=>`<div class="mobile-row"><b>${safe(row.action||'عملية')}</b><small>${safe(row.actorEmail||row.actorRole||'')} · ${safe(row.createdAt?.toDate?row.createdAt.toDate().toLocaleString('ar-EG'):'')}</small></div>`).join(''):'<p class="section-desc">لا توجد عمليات مسجلة بعد.</p>';}catch(e){const box=document.getElementById('activityLogBox');if(box)box.innerHTML='<p class="section-desc">تعذر تحميل السجل.</p>';}
}

function renderSettings(){fresh(); content(`<div class="section-head"><div><span class="kicker"><span data-icon="sparkles"></span> الإعدادات</span><h2 class="section-title">إعدادات الموقع والرابط</h2></div></div><div class="card"><form id="settingsForm" class="grid"><input name="siteUrl" value="${safe(adminData.settings.siteUrl||DEFAULT_SITE_URL||'')}" placeholder="رابط الموقع الأساسي"><input name="teacherPhone" value="${safe(adminData.settings.teacherPhone||TEACHER_WHATSAPP||'')}" placeholder="رقم واتساب المدرس"><textarea name="homeNotice" placeholder="رسالة تنبيه للطلاب">${safe(adminData.settings.homeNotice||'')}</textarea><button class="btn primary" type="submit"><span data-icon="sparkles"></span> حفظ الإعدادات</button></form></div><div class="grid grid-2" style="margin-top:18px"><div class="seo-card"><h3>الظهور في البحث</h3><p>صفحة المدرس خاصة ولا تظهر في نتائج البحث أو داخل الموقع العام.</p></div><div class="seo-card"><h3>حماية المنصة</h3><p>صلاحيات الدخول والحفظ مفعّلة لحماية بيانات الطلاب وفريق العمل.</p></div></div>`); document.getElementById('settingsForm').onsubmit=e=>{e.preventDefault(); adminData.settings={...adminData.settings,...Object.fromEntries(new FormData(e.target).entries())}; persist('تم حفظ الإعدادات');};}

function ensureAttendanceCloudDay(){
  if(navigator.onLine===false||!window.MFCloud?.ready)return true;
  if(attendanceCloudDate===attendanceDate)return true;
  const date=attendanceDate,token=adminRecordsLoadToken;
  if(currentSection==='attendance')content(`<div class="card" role="status" aria-live="polite"><b>${attendanceCloudError?'تعذر قراءة حضور الحصة من الخادم.':'جاري تحميل حضور الحصة من الخادم…'}</b><p>لن تظهر حالات الطلاب قبل اكتمال القراءة.</p>${attendanceCloudError?'<button type="button" class="btn primary" onclick="attendanceCloudError=null;renderAttendance()">إعادة المحاولة</button>':''}</div>`);
  if(attendanceCloudPending||attendanceCloudError)return false;
  attendanceCloudPending=window.MFCloud.getAttendanceForDate(date,'all','all',{workspace:true,transfersLoaded:adminAttendanceTransfersLoaded}).then(async records=>{
    if(token!==adminRecordsLoadToken)return;
    for(const student of adminData.students||[]){const code=stCode(student);
      for(const key of ['attendance','recitations','homeworks'])student[key]=(student[key]||[]).filter(row=>!(row.date===date&&(key!=='homeworks'||row.method==='teacher_class_check'))).concat((records[key]||[]).filter(row=>String(row.studentCode||row.studentId||'').toUpperCase()===code));
    }
    if(records.studentTransferRequests){adminData.studentTransferRequests=records.studentTransferRequests;adminAttendanceTransfersLoaded=true;}
    attendanceCloudSnapshots.set(date,records);attendanceCloudDate=date;saveData(adminData);
    await mergeOfflineAttendanceQueue();
  }).catch(error=>{if(token===adminRecordsLoadToken){attendanceCloudError=error;console.warn('attendance-day-load',error);}}).finally(()=>{
    if(token!==adminRecordsLoadToken)return;attendanceCloudPending=null;if(currentSection==='attendance')renderAttendance();
  });
  return false;
}
function renderAttendance(){
  if(window.__adminOfflineMode&&!offlineCapabilityValid()){const box=document.getElementById('adminContent');if(box)box.textContent='انتهت صلاحية الحضور المحضّر؛ اتصل بالإنترنت.';return;}
  fresh();
  if(!ensureAttendanceCloudDay())return;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(attendanceDate||'')))attendanceDate=isoDateAdmin();
  const gOpts=['all',...GRADES],grpOpts=['all',...new Set([...groupOptions(),...(adminData.studentTransferRequests||[]).filter(row=>row.status==='approved').map(row=>row.currentGroup).filter(Boolean)])];
  const today=isoDateAdmin(),isToday=attendanceDate===today;
  const selectedStudent=selectedGroup()==='all'?null:attendanceStudents(selectedGrade(),selectedGroup())[0];
  const invalidDay=selectedStudent&&!attendanceDayAllowed(selectedStudent).ok;
  content(`<div class="section-head compact-admin-head"><div><span class="kicker"><span data-icon="qr"></span> متابعة الحصة</span><h2 class="section-title">الحضور والتطبيق العملي والواجب</h2><p class="section-desc">سجّل حضور الطالب، ثم علّم على التطبيق العملي والواجب؛ كل علامة تُضاف لملفه وتدخل في ترتيب الانتظام.</p></div></div>
  <div class="card attendance-control-card">
    <div class="attendance-filters">
      <select id="attendanceGrade">${gOpts.map(g=>`<option value="${safe(g)}">${g==='all'?'كل المسارات':safe(g)}</option>`).join('')}</select>
      <select id="attendanceGroup">${grpOpts.map(g=>`<option value="${safe(g)}">${g==='all'?'كل المجموعات':safe(g)}</option>`).join('')}</select>
      <label class="attendance-date-field"><span>تاريخ الحصة</span><input id="attendanceDate" type="date" value="${safe(attendanceDate)}" max="${safe(today)}"></label>
    </div>
    <p class="section-desc attendance-date-summary"><b>الحصة المحددة:</b> ${safe(attendanceSelectedDateLabel())}${isToday?' · اليوم بتوقيت القاهرة':' · تاريخ سابق'}</p>
    <div class="attendance-actions">
      <button type="button" class="btn primary qr-open-btn" ${invalidDay?'disabled':''} onclick="openQrScanner()"><span data-icon="qr"></span> مسح QR</button>
      <button type="button" class="btn ghost" ${invalidDay?'disabled':''} onclick="manualAttendancePrompt()"><span data-icon="user-check"></span> إدخال الكود</button>
      <button type="button" class="btn ghost" ${invalidDay?'disabled':''} onclick="markAbsentForMissing()"><span data-icon="calendar"></span> إنهاء الحضور وتسجيل الباقي غياب</button>
      ${isToday?'':`<button class="btn ghost" type="button" onclick="attendanceDate=isoDateAdmin();renderAttendance();"><span data-icon="calendar"></span> العودة لليوم</button>`}
    </div>
    <div id="offlineAttendanceStatus" class="offline-attendance-status" aria-live="polite"><div><b>جاري فحص حالة الاتصال…</b><small>يمكن مسح QR دون إنترنت بعد تنزيل قائمة الطلاب.</small></div></div>
  </div>
  <div class="attendance-summary-card card"><div data-attendance-summary>${attendanceReportHTML()}</div><p class="section-desc">الحالات محسوبة لكل حصة؛ إدارة الحصص المتعددة من «حصة اليوم».</p></div>
  <div class="card attendance-roster-card"><div class="profile-top"><div><h3>طلاب المجموعة</h3><p class="section-desc">الأزرار المعلّمة بعلامة ✓ محفوظة في ملف الطالب لنفس تاريخ الحصة. أزرار الحضور تتوقف تلقائيًا إذا كان التاريخ خارج موعد المجموعة.</p></div></div>${attendanceRosterHTML()}</div>
  <details class="card attendance-history"><summary>عرض سجل اليوم بالتفصيل</summary><div data-attendance-history>${attendanceLogHTML()}</div></details>
  <div id="qrScannerModal" class="qr-modal" hidden><div class="card qr-modal-card"><div class="profile-top"><h3>ماسح QR الطالب</h3><button type="button" class="small-btn danger" onclick="closeQrScanner()">إغلاق</button></div><div id="adminQrReader"></div><p class="section-desc">وجّه كاميرا الموبايل على QR الطالب. ستشعر باهتزاز عند نجاح التسجيل.</p><form id="offlineQrManualForm" class="offline-qr-manual"><input name="code" autocomplete="off" placeholder="أو اكتب كود الطالب يدويًا"><button class="btn ghost" type="submit">تسجيل الكود</button></form></div></div>`);
  const gd=document.getElementById('attendanceGrade'),gr=document.getElementById('attendanceGroup'),date=document.getElementById('attendanceDate');
  if(gd)gd.value=sessionStorage.getItem('attGrade')||'all';
  if(gr)gr.value=sessionStorage.getItem('attGroup')||'all';
  if(date)date.onchange=()=>{attendanceDate=date.value||isoDateAdmin();renderAttendance();};
  const manualQr=document.getElementById('offlineQrManualForm');if(manualQr)manualQr.onsubmit=event=>{event.preventDefault();const code=new FormData(manualQr).get('code');registerQrAttendance(code);manualQr.reset();};
  if(gd)gd.onchange=()=>{sessionStorage.setItem('attGrade',gd.value);renderAttendance();};
  if(gr)gr.onchange=()=>{sessionStorage.setItem('attGroup',gr.value);renderAttendance();};
  renderOfflineAttendanceStatus();hydrateIcons();
}
function examBuilderCard(index){return `<article class="exam-builder-question" data-exam-question><div class="exam-question-head"><b>السؤال <span data-question-number>${index+1}</span></b><button class="small-btn danger" type="button" onclick="removeExamQuestion(this)">حذف</button></div><div class="exam-meta-grid"><div class="field"><label>نوع السؤال</label><select data-question-type onchange="updateExamQuestionType(this)"><option value="mcq">اختياري</option><option value="truefalse">صح أو غلط</option><option value="fill">أكمل</option><option value="essay">مقالي</option><option value="code">كتابة كود</option></select></div><div class="field"><label>درجة السؤال</label><input data-question-mark type="number" min="0.25" step="0.25" value="1" required oninput="updateExamTotal()"></div></div><div class="field"><label>نص السؤال</label><textarea data-question-text rows="2" required placeholder="اكتب السؤال هنا"></textarea></div><div data-auto-answer><div class="exam-options-grid">${['أ','ب','ج','د'].map((label,i)=>`<label><span>${label}</span><input data-question-option="${i}" required placeholder="الإجابة ${label}"></label>`).join('')}</div><div class="field correct-answer-field"><label>الإجابة الصحيحة</label><select data-correct-answer required><option value="">اختار الإجابة الصحيحة</option>${['أ','ب','ج','د'].map(label=>`<option value="${label}">${label}</option>`).join('')}</select></div></div><div class="field" data-model-answer hidden><label>إجابة نموذجية اختيارية للمدرس</label><textarea data-question-model rows="2"></textarea></div><button class="btn ghost add-question-under" type="button" onclick="addExamQuestionAfter(this)">+ إضافة سؤال تحت ده</button></article>`;}
function renumberExamQuestions(){document.querySelectorAll('[data-exam-question]').forEach((card,index)=>{const number=card.querySelector('[data-question-number]');if(number)number.textContent=index+1;});window.TMAssessmentEditorGuard?.changed(document.getElementById('examFormV6061'));}
window.addExamQuestion=function(){const list=document.getElementById('examQuestionsBuilder');if(!list)return;list.insertAdjacentHTML('beforeend',examBuilderCard(list.children.length));renumberExamQuestions();list.lastElementChild?.scrollIntoView({behavior:'smooth',block:'center'});};
window.addExamQuestionAfter=function(button){const card=button.closest('[data-exam-question]');card?.insertAdjacentHTML('afterend',examBuilderCard(0));renumberExamQuestions();card?.nextElementSibling?.scrollIntoView({behavior:'smooth',block:'center'});};
window.updateExamQuestionType=function(select){const card=select.closest('[data-exam-question]'),type=select.value,auto=card.querySelector('[data-auto-answer]'),model=card.querySelector('[data-model-answer]'),inputs=[...card.querySelectorAll('[data-question-option]')],answer=card.querySelector('[data-correct-answer]');auto.hidden=type==='essay'||type==='code'||type==='fill';const modelInput=card.querySelector('[data-question-model]');modelInput.required=type==='fill';modelInput.maxLength=2000;model.querySelector('label').textContent=type==='fill'?'الإجابات المقبولة (كل بديل في سطر أو افصل بـ |) — فراغ واحد لكل سؤال':'إجابة نموذجية اختيارية للمدرس';model.hidden=!auto.hidden;inputs.forEach((input,index)=>{const hidden=type==='truefalse'&&index>1;input.closest('label').hidden=hidden;input.required=!auto.hidden&&!hidden;if(type==='truefalse')input.value=index===0?'صح':index===1?'غلط':'';});answer.required=!auto.hidden;if(type==='truefalse'){answer.innerHTML='<option value="">حدد الإجابة</option><option value="أ">صح</option><option value="ب">غلط</option>';}else answer.innerHTML='<option value="">اختار الإجابة الصحيحة</option>'+['أ','ب','ج','د'].map(label=>`<option value="${label}">${label}</option>`).join('');};
window.updateExamTotal=function(){const total=[...document.querySelectorAll('[data-question-mark]')].reduce((sum,input)=>sum+(Number(input.value)||0),0),output=document.getElementById('examCalculatedTotal');if(output)output.textContent=total;return total;};
window.removeExamQuestion=function(button){const list=document.getElementById('examQuestionsBuilder');if(!list)return;if(list.children.length===1)return aToast('لازم الامتحان يحتوي على سؤال واحد على الأقل');button.closest('[data-exam-question]')?.remove();renumberExamQuestions();};
function serializeExamQuestions(){const cards=[...document.querySelectorAll('[data-exam-question]')];return cards.map(card=>{const question=card.querySelector('[data-question-text]')?.value.trim(),type=card.querySelector('[data-question-type]')?.value||'mcq',mark=Number(card.querySelector('[data-question-mark]')?.value||1),options=[...card.querySelectorAll('[data-question-option]')].filter(input=>!input.closest('label').hidden).map(input=>input.value.trim()),answer=card.querySelector('[data-correct-answer]')?.value,model=card.querySelector('[data-question-model]')?.value.trim();if(!question||!mark||type==='fill'&&(!model||model.length>2000||!model.split(/[\n|]+/).some(value=>value.trim())))return null;if(type==='mcq'||type==='truefalse'){if(options.length<2||options.some(value=>!value)||!answer)return null;return `${question}\nالنوع: ${type}\nالدرجة: ${mark}\n${options.map((value,i)=>`${['أ','ب','ج','د'][i]}) ${value}`).join('\n')}\nالإجابة: ${answer}`;}return `${question}\nالنوع: ${type}\nالدرجة: ${mark}${model?`\nالنموذج: ${type==='fill'?model.split(/[\n|]+/).map(value=>value.trim()).filter(Boolean).join(' | '):model}`:''}`;}).filter(Boolean).join('\n\n');}
const paperExamState={open:false,examId:'',exam:null,saving:false};
function paperExamAudience(form){
  const grade=form.elements.grade.value,group=form.elements.group.value,academicYear=form.elements.academicYear.value,term=form.elements.term.value;
  return (adminData.students||[]).map(normalizeStudent).filter(st=>st.active!==false&&(!grade||grade==='كل المسارات'||adminSameAcademic(st.grade,grade))&&(group==='كل المجموعات'||st.group===group)&&(!st.academicYear||st.academicYear===academicYear)&&(!st.term||st.term===term));
}
function paperExamFields(form){const group=form.elements.group.value,found=(adminData.groups||[]).find(row=>row.name===group);return {examId:paperExamState.examId||undefined,title:form.elements.title.value.trim(),examDate:form.elements.examDate.value,totalScore:Number(form.elements.totalScore.value),grade:form.elements.grade.value,group,scheduleId:group==='كل المجموعات'?'':String(found?.id||''),academicYear:form.elements.academicYear.value,term:form.elements.term.value,required:form.elements.required.checked};}
function paperExamRowContext(form){return JSON.stringify(['grade','group','academicYear','term','totalScore'].map(name=>form.elements[name]?.value||''));}
 function paperExamStudentRows(){
  const form=document.getElementById('paperExamForm'),box=document.getElementById('paperExamStudents');if(!form||!box)return;
  box.dataset.rowContext=paperExamRowContext(form);
  if(!paperExamState.examId){box.innerHTML='';return;}
  const max=Number(form.elements.totalScore.value),rows=paperExamAudience(form);
  box.innerHTML=`<h3>طلاب الامتحان الورقي (${rows.length})</h3><div class="table-wrap"><table><thead><tr><th>الطالب</th><th>الكود</th><th>الدرجة / ${safe(max)}</th><th>غائب</th><th>ملاحظة</th></tr></thead><tbody>${rows.map(st=>{const code=stCode(st),saved=(adminData.examAttempts||[]).find(a=>a.examId===paperExamState.examId&&stCode(a)===code);return `<tr data-paper-student="${safe(code)}"><td>${safe(st.name)}</td><td>${safe(code)}</td><td><input data-paper-score type="number" min="0" max="${safe(max)}" step="any" value="${saved?.score??''}" ${saved?.status==='absent'?'disabled':''} aria-label="درجة ${safe(st.name)}"></td><td><input data-paper-absent type="checkbox" ${saved?.status==='absent'?'checked':''} aria-label="غائب ${safe(st.name)}"></td><td><input data-paper-note maxlength="500" value="${safe(saved?.note||'')}" aria-label="ملاحظة ${safe(st.name)}"></td></tr>`;}).join('')}</tbody></table></div><button type="button" id="savePaperExamGrades" class="btn primary" ${rows.length?'':'disabled'}>حفظ درجات الامتحان الورقي</button>`;
  box.querySelectorAll('[data-paper-absent]').forEach(checkbox=>checkbox.onchange=()=>{const field=checkbox.closest('tr').querySelector('[data-paper-score]');field.disabled=checkbox.checked;if(checkbox.checked)field.value='';});
  document.getElementById('savePaperExamGrades')?.addEventListener('click',async()=>{
    if(paperExamState.saving)return;const selected=[...box.querySelectorAll('tr[data-paper-student]')].map(row=>({studentCode:row.dataset.paperStudent,score:row.querySelector('[data-paper-score]').value,status:row.querySelector('[data-paper-absent]').checked?'absent':'corrected',note:row.querySelector('[data-paper-note]').value}));
    if(selected.some(row=>row.status==='corrected'&&(row.score===''||!Number.isFinite(Number(row.score))||Number(row.score)<0||Number(row.score)>max)))return aToast('سجّل درجة صحيحة أو حدّد غائبًا لكل طالب.');
    const root=form.closest('.paper-exam-panel-v7002'),guard=window.TMAssessmentEditorGuard,submitted=guard?.capture(root);
    if(box.dataset.rowContext!==paperExamRowContext(form))return aToast('احفظ بيانات الامتحان أولًا لتحديث قائمة الطلاب.');
    paperExamState.saving=true;guard?.pending(root,true);const button=document.getElementById('savePaperExamGrades');button.disabled=true;
    try{const result=await window.MFCloud.savePaperExamGradesAdmin({...paperExamFields(form),results:selected});guard?.commit(root,submitted);aToast(`تم حفظ ${result.saved} نتيجة في السجلات الرسمية.`);}catch(error){aToast(adminActionErrorMessage(error,'تعذر حفظ درجات الامتحان الورقي.'));}finally{guard?.pending(root,false);paperExamState.saving=false;button.disabled=false;}
  });
}
function renderPaperExamPanel(showLauncher=true){
  if(!paperExamState.open)return showLauncher?`<button type="button" class="btn ghost" onclick="openPaperExamGrades()">إضافة امتحان ورقي</button>`:'';
  const ex=paperExamState.exam||{},ctx=adminWorkspaceContext(),groups=['كل المجموعات',...groupOptions()];
  return `<section class="card paper-exam-panel-v7002"><h3>${paperExamState.examId?'درجات الامتحان الورقي':'إنشاء امتحان ورقي'}</h3><form id="paperExamForm"><div class="exam-meta-grid"><label class="field">اسم الامتحان<input name="title" required maxlength="200" value="${safe(ex.title||'')}"></label><label class="field">تاريخ الامتحان<input name="examDate" type="date" required value="${safe(ex.examDate||'')}"></label><label class="field">الدرجة النهائية<input name="totalScore" type="number" required min="1" max="10000" step="any" value="${safe(ex.totalScore||20)}"></label><label class="field">المسار<select name="grade">${['كل المسارات',...GRADES].map(value=>`<option ${value===(ex.grade||'كل المسارات')?'selected':''}>${safe(value)}</option>`).join('')}</select></label><label class="field">المجموعة<select name="group">${groups.map(value=>`<option ${value===(ex.group||'كل المجموعات')?'selected':''}>${safe(value)}</option>`).join('')}</select></label><label class="field">العام الدراسي<input name="academicYear" required pattern="20[0-9]{2}/20[0-9]{2}" value="${safe(ex.academicYear||ctx.academicYear)}"></label><label class="field">الترم<select name="term"><option ${String(ex.term||ctx.term)==='الترم الأول'?'selected':''}>الترم الأول</option><option ${ex.term==='الترم الثاني'?'selected':''}>الترم الثاني</option></select></label><label class="field"><input name="required" type="checkbox" ${ex.required!==false?'checked':''}> مطلوب (ألغِ الاختيار للنشاط فقط)</label></div><button type="submit" class="btn primary">${paperExamState.examId?'تحديث بيانات الامتحان':'إنشاء وتحديد الطلاب'}</button></form><div id="paperExamStudents"></div></section>`;
}
window.closePaperExamEditor=function(){paperExamState.open=false;paperExamState.examId='';paperExamState.exam=null;document.querySelector('.paper-exam-panel-v7002')?.remove();};
window.renderPaperExamPanel=renderPaperExamPanel;
window.bindPaperExamPanel=bindPaperExamPanel;
window.openPaperExamGrades=function(id=''){if(!requestAdminEditorLeave())return;paperExamState.open=true;paperExamState.examId=id;paperExamState.exam=id?(adminData.exams||[]).find(row=>row.id===id&&row.assessmentMode==='paper')||null:null;(window.renderExams||renderExams)();};
function bindPaperExamPanel(){
  const form=document.getElementById('paperExamForm');if(!form)return;
  const root=form.closest?.('.paper-exam-panel-v7002'),guard=window.TMAssessmentEditorGuard;
  if(!root)return;
  paperExamStudentRows();guard?.begin(root,'paper');
  root.addEventListener('input',()=>guard?.changed(root));root.addEventListener('change',()=>guard?.changed(root));
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(paperExamState.saving)return;
    const box=document.getElementById('paperExamStudents'),submitted=guard?.capture(form),wasNew=!paperExamState.examId;
    const refresh=wasNew||box.dataset.rowContext!==paperExamRowContext(form);
    if(!wasNew&&refresh&&guard?.tailDirty(root,form)&&!window.confirm('تغيير بيانات الطلاب هيمسح الدرجات غير المحفوظة. تكمّل؟'))return;
    paperExamState.saving=true;guard?.pending(root,true);const button=form.querySelector('button[type=submit]');button.disabled=true;
    try{
      const fields=paperExamFields(form),result=await window.MFCloud.savePaperExamGradesAdmin({...fields,results:[]});
      paperExamState.examId=result.examId;paperExamState.exam=fields;
      if(refresh)paperExamStudentRows();if(wasNew)button.textContent='تحديث بيانات الامتحان';
      guard?.commitPart(root,form,submitted,refresh);
      aToast(wasNew?'تم إنشاء الامتحان الورقي؛ سجّل الدرجات أو الغياب أدناه.':'تم تحديث بيانات الامتحان الورقي.');
    }catch(error){aToast(adminActionErrorMessage(error,'تعذر إنشاء الامتحان الورقي.'));}
    finally{guard?.pending(root,false);paperExamState.saving=false;button.disabled=false;}
  });
}
function renderExams(){fresh();const attempts=(adminData.examAttempts||[]).slice().reverse(),pending=attempts.filter(a=>window.TMResults.isExamGradePending(a)),gradeRows=examGradeRows();window.__adminExamGradeRows=gradeRows;content(`<div class="section-head compact-admin-head"><div><span class="kicker"><span data-icon="clipboard"></span> الاختبارات</span><h2 class="section-title">إنشاء امتحان</h2><p class="section-desc">اكتب السؤال وأربع إجابات، ثم اختار الإجابة الصحيحة للتصحيح التلقائي.</p></div></div>${renderPaperExamPanel(true)}<div class="exam-admin-layout"><form id="examForm" class="card exam-builder-form"><div class="exam-meta-grid"><div class="field"><label>اسم الامتحان</label><input name="title" required placeholder="مثال: امتحان الوحدة الأولى"></div><div class="field"><label>المسار</label><select name="grade"><option>كل المسارات</option>${GRADES.map(g=>`<option>${safe(g)}</option>`).join('')}</select></div><div class="field"><label>المدة بالدقائق</label><input name="duration" type="number" min="1" value="20"></div></div><div class="exam-message-grid"><div class="field"><label>تعليمات للطلاب</label><textarea name="instructions" rows="2" maxlength="2000" placeholder="مثال: اقرأ كل سؤال جيدًا"></textarea></div><div class="field exam-encouragement-field"><label>رسالة تشجيع تظهر للطالب</label><textarea name="encouragement" rows="2" maxlength="300" placeholder="مثال: حل يا بطل، ركّز وأنا مستني تفرّحني"></textarea></div></div><label class="exam-pdf-upload"><span><b>ملف PDF اختياري</b><small>يمكن إرفاق ملف مع الأسئلة بحجم أقصى 15MB.</small></span><input name="pdfFile" type="file" accept="application/pdf,.pdf"></label><textarea name="text" hidden></textarea><div class="exam-builder-title"><div><h3>الأسئلة</h3><small>كل سؤال له أربع اختيارات وإجابة صحيحة.</small></div><button class="btn ghost" type="button" onclick="addExamQuestion()">+ إضافة سؤال</button></div><div id="examQuestionsBuilder" class="exam-questions-builder">${examBuilderCard(0)}</div><label class="option-card"><input type="checkbox" name="allowRetake" value="true"> السماح للطالب بإعادة الامتحان</label><label class="option-card"><input type="checkbox" name="revealCorrectAnswersAfterGrading" value="true" checked> إظهار نموذج الإجابة للطالب بعد التصحيح فقط</label><button class="btn primary full-width" type="submit"><span data-icon="clipboard"></span> حفظ ونشر الامتحان</button></form><aside class="card compact-exam-list"><h3>الاختبارات الحالية</h3>${adminData.exams.map(e=>`<div class="mobile-row"><div><b>${safe(e.title)}</b><small>${safe(e.grade)} · ${e.assessmentMode==='paper'?'ورقي':`${safe(e.duration)} دقيقة · ${safe(e.questionCount||0)} سؤال`}</small></div>${e.assessmentMode==='paper'?`<button type="button" class="small-btn" ${renderActionAttrs("openPaperExamGrades",[String((e.id)??'')])}>الدرجات</button>`:''}${e.pdfUrl?`<a class="small-btn" href="${safe(httpsFileUrl(e.pdfUrl))}" target="_blank">PDF</a>`:''}<button type="button" class="small-btn danger" ${renderActionAttrs("deleteItem",["exams",String((e.id)??'')])}>حذف</button></div>`).join('')||'<p class="section-desc">لا توجد اختبارات بعد.</p>'}</aside></div><details class="card admin-collapsible" ${pending.length?'open':''}><summary>محاولات تحتاج تصحيح <span class="badge warn">${pending.length}</span></summary>${pending.map(examAttemptRowHTML).join('')||'<p class="section-desc">لا توجد محاولات معلقة.</p>'}</details><details class="card admin-collapsible"><summary>كل المحاولات والنتائج <span class="badge">${attempts.length}</span></summary>${attempts.map(examAttemptRowHTML).join('')||'<p class="section-desc">لا توجد محاولات.</p>'}</details><details class="card admin-collapsible"><summary>درجات الطلاب وإرسال واتساب</summary>${gradeRows.map(examGradeRowHTML).join('')||'<p class="section-desc">لا توجد درجات بعد.</p>'}</details>`);const form=document.getElementById('examForm');form.addEventListener('submit',event=>{const text=serializeExamQuestions(),count=document.querySelectorAll('[data-exam-question]').length;if(!text||text.split('\n\n').length!==count){event.preventDefault();event.stopImmediatePropagation();return aToast('كمّل السؤال والاختيارات وحدد الإجابة الصحيحة لكل سؤال');}form.elements.text.value=text;},true);bindPaperExamPanel();hydrateIcons();}
function bindAdminGradeGroupPicker(){
  const form=document.getElementById('addStudentForm'),grade=form?.elements?.grade,group=form?.elements?.group;
  if(!form||!grade||!group)return;
  const refresh=()=>{
    const rows=(adminData.groups||[]).filter(item=>item&&item.active!==false&&adminSameAcademic(item.grade,grade.value));
    group.innerHTML=rows.length?'<option value="">اختر موعد المسار</option>'+rows.map(item=>`<option value="${safe(item.name||'')}" data-schedule-id="${safe(item.id||item.scheduleId||'')}">${safe(scheduleOptionLabel(item))}</option>`).join(''):'<option value="">لا توجد مواعيد لهذا المسار</option>';
    group.required=true;group.disabled=!rows.length;
  };
  grade.addEventListener('change',refresh);refresh();
}
let motivationRankingEpoch=0;
const motivationCongratulations=new Map();
function parseMotivationPoints(value){
  if(typeof value!=='string')return null;
  const normalized=toEnglishDigits(value).replace(/\u2212/g,'-');
  if(!/^-?[0-9]+$/.test(normalized))return null;
  const points=Number(normalized);
  return Number.isSafeInteger(points)&&points!==0&&Math.abs(points)<=1000?points:null;
}
function motivationRankCard(row){
  const metric=(label,value)=>`<span><small>${label}</small><b>${Number.isFinite(value)?safe(value)+'%':'—'}</b></span>`;
  return `<article class="motivation-rank-card">
    <div class="motivation-rank-head"><span class="leaderboard-rank">${safe(row.rank)}</span>
      <div><b>${safe(row.studentName)}</b><small>${safe(row.grade)} · ${safe(row.group||'بدون مجموعة')} · ${safe(row.level||'')}</small></div>
      <strong>${row.level==='بيانات غير كافية'?'—':safe(row.score)+'%'}</strong></div>
    <details class="motivation-breakdown"><summary>تفاصيل التقييم</summary>
      <div class="motivation-metrics">${metric('الحضور',row.attendancePct)}${metric('الامتحانات',row.gradePct)}${metric('تسليم الواجب',row.homeworkPct)}${metric('درجة الواجب',row.homeworkGradePct)}${metric('العملي',row.recitationPct)}</div>
      <small>بونص ${safe(row.motivationBonus||0)} · خصومات ${safe(row.penaltyTotal||0)}</small>
      <div class="motivation-achievements">${(row.achievements||[]).map(item=>`<span class="badge good">${safe(item)}</span>`).join('')}</div>
    </details>
    <div class="motivation-rank-actions"><button class="small-btn ghost" type="button" ${renderActionAttrs("editStudent",[String(row.studentCode)])}>السجل</button>
    ${Number(row.rank)<=3&&row.level!=='بيانات غير كافية'?`<button class="small-btn primary" type="button" data-motivation-congratulate="${safe(row.studentCode)}">تهنئة واتساب</button>`:''}</div>
  </article>`;
}
let motivationRankingSearchTimer;
async function loadMotivationRankingPage(append=false){
  const box=document.getElementById('motivationAdminRanking');if(!box)return;
  const epoch=++motivationRankingEpoch,context=adminWorkspaceContext(),grade=document.getElementById('motivationAdminGrade')?.value||GRADES[0];
  const search=document.getElementById('motivationRankSearch')?.value||'',list=document.getElementById('motivationRankList'),summary=document.getElementById('motivationRankSummary'),more=document.getElementById('motivationRankMore'),status=document.getElementById('motivationRankStatus');
  if(!list||!summary||!more||!status)return;
  const offset=append?Number(more.dataset.offset):0;
  if(append&&!offset)return;
  if(!append){motivationCongratulations.clear();list.innerHTML='';summary.innerHTML='';}
  document.getElementById('motivationRankRetry').hidden=true;more.hidden=true;status.textContent='جارٍ تحميل الترتيب…';
  try{
    const result=await window.MFCloud.getMotivationLeaderboardAdmin({academicYear:context.academicYear,month:context.month,grade,view:'page',search,offset,limit:25,revision:append?more.dataset.revision:''});
    if(epoch!==motivationRankingEpoch||!box.isConnected)return;
    const rows=Array.isArray(result)?result:result.rows;
    const totals=Array.isArray(result)?{total:rows.length,improved:rows.filter(r=>Number(r.scoreDelta)>0).length,followUp:rows.filter(r=>r.level!=='بيانات غير كافية'&&r.score<60).length,average:null}:result.summary;
    for(const row of rows)if(Number(row.rank)<=3&&row.level!=='بيانات غير كافية')motivationCongratulations.set(String(row.studentCode),{...row,academicYear:context.academicYear,month:context.month,grade});
    summary.innerHTML=[['طلاب نشطون',totals.total],['تحسنوا',totals.improved],['يحتاجون متابعة',totals.followUp],['متوسط التقييم',totals.average===null?'—':totals.average+'%']].map(([label,value])=>`<article><small>${label}</small><b>${safe(value)}</b></article>`).join('');
    list.insertAdjacentHTML('beforeend',rows.map(motivationRankCard).join(''));
    status.textContent=rows.length?'':search?'مفيش نتائج مطابقة للبحث.':'لا يوجد ترتيب للفترة المختارة.';
    more.dataset.revision=Array.isArray(result)?'':result.revision;more.dataset.offset=Array.isArray(result)?'':String(result.nextOffset??'');more.hidden=!more.dataset.offset;
  }catch(error){if(epoch!==motivationRankingEpoch||!box.isConnected)return;
    if(append&&String(error?.code||'').includes('failed-precondition')){refreshMotivationAdminRanking();return;}
    status.textContent=adminActionErrorMessage(error,'تعذر تحميل الترتيب.');more.dataset.offset=String(offset);more.hidden=!append;
    document.getElementById('motivationRankRetry').hidden=false;
  }
}
function refreshMotivationAdminRanking(){return loadMotivationRankingPage(false);}
function openMotivationCongratulations(code){
  const row=motivationCongratulations.get(String(code)),context=adminWorkspaceContext(),grade=document.getElementById('motivationAdminGrade')?.value;
  if(!row||row.academicYear!==context.academicYear||row.month!==context.month||row.grade!==grade)return aToast('الترتيب اتغير؛ حدّث ترتيب الشهر أولًا.');
  const student=adminData.students.find(item=>String(stCode(item))===String(code));
  const phone=adminWhatsAppPhone(student?.studentPhone||student?.phone||'');
  if(!/^[1-9][0-9]{9,14}$/.test(phone))return aToast('رقم واتساب الطالب غير متاح أو غير صحيح. عدّله من ملف الطالب.');
  const message=`مبروك يا ${row.studentName||student?.name||'بطل'} 🎉
حصلت على المركز ${row.rank} في التحفيز الشهري داخل صف ${row.grade} عن ${row.month} ${row.academicYear}، بتقييم ${row.score}%.
فخورين باجتهادك، وكمل تقدمك مع TECHNO MINDS — م. عمرو خالد.`;
  if(!confirm(`فتح واتساب لتهنئة ${row.studentName||'الطالب'} بالمركز ${row.rank}؟ الرسالة لن تُرسل إلا لما تضغط إرسال داخل واتساب.`))return;
  const opened=window.open('https://wa.me/'+phone+'?text='+encodeURIComponent(message),'_blank','noopener,noreferrer');
  aToast('تم طلب فتح واتساب؛ راجع الرسالة واضغط إرسال بنفسك.');
}
function renderMotivationAdmin(){
  const context=adminWorkspaceContext(),students=(adminData.students||[]).filter(student=>student.active!==false).map(normalizeStudent).sort((a,b)=>a.name.localeCompare(b.name,'ar'));
  content(`<div class="section-head"><div><span class="kicker"><span data-icon="star"></span> التحفيز الشهري</span><h2 class="section-title">التحفيز والترتيب العادل</h2><p class="section-desc">تقييم شهري من الامتحانات والحضور والواجبات والتطبيق العملي، مع إنجازات وتحسن وخصومات واضحة.</p></div><button type="button" id="freezeMotivationMonth" class="btn ghost">تثبيت وأرشفة الشهر</button></div><div class="motivation-admin-layout"><details class="card motivation-points"><summary>إضافة أو خصم نقاط</summary><form id="motivationQuickForm" class="card grid"><div class="grid grid-2"><label class="field"><span>الطالب</span><select name="studentCode" required><option value="">اختر الطالب</option>${students.map(student=>`<option value="${safe(student.studentCode)}">${safe(student.name)} — ${safe(student.grade)}</option>`).join('')}</select></label><label class="field"><span>النقاط أو البونص</span><input name="points" type="text" inputmode="text" data-signed-integer required placeholder="مثال: 5"></label></div><label class="field"><span>السبب</span><select name="reason" required><option value="">اختر السبب</option><option>مشاركة داخل الحصة</option><option>حضور منتظم</option><option>تفوق في الامتحان</option><option>حل الواجب</option><option>التطبيق العملي</option><option>الالتزام والسلوك</option><option>مساعدة الزملاء</option><option>بونص إضافي</option></select></label><label class="field"><span>ملاحظة اختيارية</span><textarea name="notes" maxlength="800" rows="3"></textarea></label><div class="form-state" id="motivationQuickState" aria-live="polite"></div><button class="btn primary" type="submit"><span data-icon="star"></span> إضافة النقاط وتحديث الترتيب</button><small>فترة العمل: ${safe(context.academicYear)} · ${safe(context.month)}. استخدم رقمًا سالبًا للخصم.</small></form></details><section class="card motivation-ranking-panel"><div class="student-panel-title"><div><span class="kicker">الترتيب المباشر</span><h3>طلاب الشهر المتميزون</h3></div><select id="motivationAdminGrade">${GRADES.map(grade=>`<option>${safe(grade)}</option>`).join('')}</select></div><div id="motivationAdminRanking" class="motivation-admin-ranking">
    <label class="field"><span>بحث بالاسم أو الكود أو المجموعة</span><input id="motivationRankSearch" type="search" autocomplete="off" placeholder="ابحث عن طالب"></label>
    <div id="motivationRankSummary" class="motivation-dashboard-grid"></div><div id="motivationRankList" class="motivation-rank-list"></div>
    <p id="motivationRankStatus" role="status" aria-live="polite"></p><button id="motivationRankRetry" class="btn ghost" type="button" hidden>إعادة المحاولة</button><button id="motivationRankMore" class="btn ghost" type="button" hidden>عرض المزيد</button></div></section></div><details class="card motivation-settings"><summary>إعدادات التقييم والخصومات</summary><form id="motivationConfigForm"><div class="student-panel-title"><div><span class="kicker">معادلة التقييم</span><h3>الأوزان والخصومات</h3></div><button class="btn primary" type="submit">حفظ المعادلة</button></div><div class="motivation-config-grid" id="motivationConfigFields"></div><div class="form-state" id="motivationConfigState"></div></form></details>`);
  const form=document.getElementById('motivationQuickForm'),state=document.getElementById('motivationQuickState');
  form.onsubmit=async event=>{event.preventDefault();const values=Object.fromEntries(new FormData(form).entries()),points=parseMotivationPoints(values.points),button=form.querySelector('[type="submit"]');if(points===null){state.className='form-state error';state.textContent='اكتب عدد نقاط صحيحًا لا يساوي صفرًا.';return;}const fingerprint=JSON.stringify([values.studentCode,context.academicYear,context.month,points,values.reason,values.notes]);if(form.dataset.motivationFingerprint!==fingerprint){form.dataset.motivationFingerprint=fingerprint;form.dataset.motivationRequestId=`motivation-${Date.now()}-${Math.random().toString(36).slice(2)}`;}button.disabled=true;button.classList.add('is-loading');state.className='form-state loading';state.textContent='جارٍ تسجيل النقاط وتحديث الترتيب…';try{await window.MFCloud.addStudentMotivationPoints({studentCode:values.studentCode,academicYear:context.academicYear,month:context.month,points,reason:values.reason,notes:values.notes,requestId:form.dataset.motivationRequestId});delete form.dataset.motivationRequestId;delete form.dataset.motivationFingerprint;state.className='form-state success';state.textContent='تم تسجيل النقاط وتحديث ترتيب المنصة.';form.elements.points.value='';form.elements.notes.value='';await refreshMotivationAdminRanking();}catch(error){state.className='form-state error';state.textContent=adminActionErrorMessage(error,'تعذر تسجيل النقاط.');}finally{button.disabled=false;button.classList.remove('is-loading');}};
  const configForm=document.getElementById('motivationConfigForm'),configBox=document.getElementById('motivationConfigFields'),configState=document.getElementById('motivationConfigState'),configLabels={exams:'الامتحانات',attendance:'الحضور',homeworkCompletion:'تسليم الواجب',homeworkGrade:'درجة الواجب',practical:'التطبيق العملي',teacherBonus:'حد بونص المستر',absence:'خصم الغياب',consecutiveAbsence:'خصم غياب حصتين',missedExam:'خصم غياب الامتحان',missingHomework:'خصم الواجب الناقص',lateHomework:'خصم الواجب المتأخر'};
  window.MFCloud.getMotivationSettingsAdmin().then(config=>{configBox.innerHTML=['weights','penalties'].flatMap(section=>Object.entries(config[section]||{}).map(([key,value])=>`<label class="field"><span>${safe(configLabels[key]||key)}</span><input type="number" min="0" max="100" step="1" name="${section}.${key}" value="${safe(value)}"></label>`)).join('');}).catch(error=>{configState.textContent=adminActionErrorMessage(error,'تعذر تحميل المعادلة.');});
  configForm.onsubmit=async event=>{event.preventDefault();const values=Object.fromEntries(new FormData(configForm).entries()),payload={weights:{},penalties:{}};Object.entries(values).forEach(([key,value])=>{const [section,name]=key.split('.');payload[section][name]=Number(value);});configState.textContent='جارٍ الحفظ…';try{await window.MFCloud.saveMotivationSettingsAdmin(payload);configState.className='form-state success';configState.textContent='تم حفظ المعادلة وتحديث الترتيب.';await refreshMotivationAdminRanking();}catch(error){configState.className='form-state error';configState.textContent=adminActionErrorMessage(error,'تعذر حفظ المعادلة.');}};
  document.getElementById('freezeMotivationMonth').onclick=async event=>{event.currentTarget.disabled=true;try{await window.MFCloud.freezeLeaderboardMonthAdmin({academicYear:context.academicYear,month:context.month});aToast('تم تثبيت وأرشفة ترتيب الشهر.');}catch(error){aToast(adminActionErrorMessage(error,'تعذر أرشفة الشهر.'));}finally{event.currentTarget.disabled=false;}};
  const ranking=document.getElementById('motivationAdminRanking');
  ranking.onclick=event=>{const button=event.target.closest('[data-motivation-congratulate]');if(button)openMotivationCongratulations(button.dataset.motivationCongratulate);};
  document.getElementById('motivationRankSearch').oninput=()=>{clearTimeout(motivationRankingSearchTimer);++motivationRankingEpoch;motivationRankingSearchTimer=setTimeout(()=>refreshMotivationAdminRanking(),300);};
  document.getElementById('motivationRankMore').onclick=()=>loadMotivationRankingPage(true);
  document.getElementById('motivationRankRetry').onclick=()=>refreshMotivationAdminRanking();
  document.getElementById('motivationAdminGrade').onchange=()=>{clearTimeout(motivationRankingSearchTimer);refreshMotivationAdminRanking();};refreshMotivationAdminRanking();hydrateIcons();
}
const adminSectionAssetRequests=new Map();
function renderSection(){
  if(window.TMAssessmentEditorGuard?.active())return;
  if(window.__tmAdminHydrating){content('<div class="card" role="status"><b>جارٍ تحميل بيانات مساحة العمل…</b><p class="section-desc">القائمة والأوامر متاحة، وسيظهر القسم عند اكتمال البيانات.</p></div>');return;}
  if(window.__tmLoadAdminSectionAssets&&!window.__tmAdminSectionAssetsReady(currentSection)){
    const section=currentSection;content('<div class="card" role="status" data-admin-assets-loading>جارٍ تجهيز أدوات هذا القسم…</div>');
    if(!adminSectionAssetRequests.has(section)){
      const request=window.__tmLoadAdminSectionAssets(section).then(()=>{adminSectionAssetRequests.delete(section);if(currentSection===section)renderSection();}).catch(()=>{adminSectionAssetRequests.delete(section);if(currentSection===section)content('<div class="card" role="alert">تعذر تحميل أدوات القسم. أعد فتحه للمحاولة.</div>');});
      adminSectionAssetRequests.set(section,request);
    }
    return;
  }
  // Warm the existing QR asset only inside attendance workflows; keep offline support.
  if(['attendance','classroom'].includes(currentSection)&&navigator.onLine!==false&&!window.__adminQrOfflinePrepared){
    window.__adminQrOfflinePrepared=true;
    setTimeout(()=>window.MFAssets?.loadQrScanner?.().catch(()=>{window.__adminQrOfflinePrepared=false;}),2000);
  }
  if(window.__adminOfflineMode){if(!offlineCapabilityValid()){renderOfflineAdmin();return;}currentSection='attendance';renderAttendance();return;}
  const sectionCollections={materials:['materials'],theoryLectures:['materials'],questions:['questions'],exams:['exams','questions'],reviews:['reviews'],assignments:['assignments'],backup:['materials','questions','exams','reviews','assignments']};
  const recordSections=['students','exams','assignments','warnings','backup'];
  if(window.MFCloud?.ready&&navigator.onLine!==false){
    const missing=(sectionCollections[currentSection]||[]).filter(key=>!adminContentLoadedCollections.has(key));
    if(missing.length){
      adminContentReady=false;content('<div class="card" role="status" data-admin-content-loading>جاري تحميل محتوى القسم…</div>');
      const section=currentSection;
      if(!adminContentWaiters.has(section)){
        const ticket=adminContentRequests.ticket();
        const pending=adminContentRequests.loadMany(missing,keys=>window.MFCloud.loadStaffContent({collections:keys}).then(data=>{
          if(!adminContentRequests.isCurrent(ticket))return {};
          const key=keys[0];
          adminData[key]=data[key]||[];adminContentLoadedCollections.add(key);
          saveData(adminData);return data;
        })).then(()=>{
          if(!adminContentRequests.isCurrent(ticket))return;
          adminContentReady=true;
          if(currentSection===section&&document.querySelector('[data-admin-content-loading]'))renderSection();
        }).catch(error=>{
          if(!adminContentRequests.isCurrent(ticket))return;
          console.warn('admin-content-load',error);
          if(currentSection===section&&document.querySelector('[data-admin-content-loading]'))content('<div class="card">تعذر تحميل المحتوى. أعد فتح القسم للمحاولة.</div>');
        }).finally(()=>{if(adminContentWaiters.get(section)===pending)adminContentWaiters.delete(section);});
        adminContentWaiters.set(section,pending);adminContentPromise=pending;
      }
      return;
    }
  } 
  if(window.MFCloud?.ready&&navigator.onLine!==false){
    if(recordSections.includes(currentSection)&&!adminRecordsReady){
      if(currentSection!=='students')content('<div class="card" role="status" data-admin-records-loading>جاري تحميل سجلات الطلاب…</div>');
      if(!adminRecordsPromise)adminRecordsPromise=hydrateAdminRecords(adminRecordsLoadToken).finally(()=>{adminRecordsPromise=null;if(currentSection==='students'&&adminRecordsReady&&adminCanRefreshLiveSection()){renderSection();return;}if(!document.querySelector('[data-admin-records-loading]'))return;if(adminRecordsReady)renderSection();else content('<div class="card">تعذر تحميل السجلات. أعد فتح القسم للمحاولة.</div>');});
      if(currentSection!=='students')return;
    }
  }
  ({overview:renderOverview,classroom:()=>window.renderClassroom?.(),operations:()=>window.renderClassroom?.(),students:renderStudents,motivation:renderMotivationAdmin,bookings:renderBookings,schedules:renderSchedules,attendance:renderAttendance,warnings:renderWarnings,studentRequests:renderStudentRequests,assignments:renderAssignments,payments:renderPayments,exams:renderExams,questionBanks:()=>window.renderQuestionBanksAdmin?.(),materials:renderMaterials,theoryLectures:()=>window.renderTheoryLectures?.(),curriculum:()=>window.renderCurriculumAdmin?.(),reviews:renderReviewsAdmin,backup:renderBackup,settings:renderSettings}[currentSection]||renderOverview)();window.TMAccountAdmin?.mount(currentSection);if(currentSection==='students')bindAdminGradeGroupPicker();
  if(!adminSectionNavigationPending&&adminSectionAction?.section===currentSection){
    const action=adminSectionAction;
    queueMicrotask(()=>{
      if(adminSectionAction!==action||currentSection!==action.section)return;
      adminSectionAction=null;
      action.run();
    });
  }
}
function exportCSV(name, rows){const csv=rows.map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\n'); const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv'})); a.download=name; a.click();}
window.exportBookingsCSV=function(){exportCSV('bookings.csv',[['code','name','grade','month','group','parentPhone','status'],...adminData.bookings.map(b=>[b.code,b.name,b.grade,b.month,b.group,b.parentPhone,b.status])]);};

function initAdmin(){const resolveRoute=()=>adminRouteRegistry.resolve(location.href);currentSection=resolveRoute();if(!window.__tmAdminHistoryBound){adminRouteHistory.start();const restore=()=>adminRouteHistory.restore();window.addEventListener('popstate',restore);window.addEventListener('hashchange',restore);window.__tmAdminHistoryBound=true;}setupTheme();hydrateIcons();tryOfflineStaffWorkspace();if(!window.__offlineAttendanceEventsBound){window.addEventListener('online',()=>{if(window.__adminOfflineMode){location.reload();return;}attendanceCloudDate='';attendanceCloudError=null;if(currentSection==='attendance')renderAttendance();syncOfflineAttendanceNow();window.refreshAdminAttentionAlerts?.(true);});window.addEventListener('offline',()=>{tryOfflineStaffWorkspace();});navigator.serviceWorker?.addEventListener?.('message',event=>{if(event.data?.type==='SYNC_OFFLINE_ATTENDANCE')syncOfflineAttendanceNow(true);});window.__offlineAttendanceEventsBound=true;}}
window.__tmAdminBootstrapStart=async function(profile,preparedShell){if(window.__tmAdminBundleState&&window.__tmAdminBundleState!=='ready')throw new Error('ملفات الإدارة غير مكتملة؛ حدّث الصفحة.');adminRosterState.session(profile.uid);currentStaff=profile;clearInterval(window.__tmRosterCheckTimer);window.__tmRosterCheckTimer=setInterval(()=>verifyRetainedStudents(),60000);window.__adminOfflineMode=false;window.__adminOfflineCapability=null;if(window.MFCloud?.auth?.currentUser?.uid!==profile.uid)throw new Error('انتهت جلسة الإدارة قبل فتح اللوحة.');
  window.__tmAdminHydrating=true;performance.mark?.('tm-admin-authenticated');
  try{await reloadFromCloud(preparedShell);performance.mark?.('tm-admin-critical-data-ready');if(window.MFCloud?.auth?.currentUser?.uid!==profile.uid)throw new Error('انتهت جلسة الإدارة قبل فتح اللوحة.');}
  catch(error){if(document.getElementById('adminContent'))document.getElementById('adminContent').textContent='تعذر تحميل بيانات الإدارة. حدّث الصفحة وحاول مرة أخرى.';throw error;}
  finally{window.__tmAdminHydrating=false;}
  // Render the shell and its first section once, with authoritative data already available.
  window.__tmAdminBootstrapRendering=true;
  try{renderAdmin();performance.mark?.('tm-admin-workspace-rendered');}finally{window.__tmAdminBootstrapRendering=false;}
  // Give the browser a paint before running listeners and offline maintenance.
  requestAnimationFrame(()=>setTimeout(()=>{
    if(window.MFCloud?.auth?.currentUser?.uid!==profile.uid||currentStaff?.uid!==profile.uid)return;
    startBookingNotifications();startAdminLiveData();scheduleInitialAdminAttention(profile.uid);
    if(navigator.onLine!==false&&window.OfflineAttendance&&window.MFCloud?.syncOfflineAttendance)syncOfflineAttendanceNow(true);
    else mergeOfflineAttendanceQueue().then(()=>renderOfflineAttendanceStatus()).catch(()=>renderOfflineAttendanceStatus());
  },0));
};
document.addEventListener('DOMContentLoaded',initAdmin);
