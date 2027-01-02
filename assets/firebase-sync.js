(function(){
  'use strict';

  const cfg=window.MF_FIREBASE_CONFIG||{};
  const FRONTEND_VERSION='70.0.11';
  const API_SCHEMA_VERSION='portal-v64.0.0';
  if(!cfg.enabled||typeof firebase==='undefined'){
    window.MFCloud={ready:false,error:'Firebase غير مفعل'};
    return;
  }

  const cleanDocId=value=>String(value||'').trim().replace(/[\\/#?\[\]]/g,'-');
  const normalizeDigits=value=>String(value||'').replace(/[٠-٩]/g,digit=>String(digit.charCodeAt(0)-1632)).replace(/[۰-۹]/g,digit=>String(digit.charCodeAt(0)-1776));
  const digits=value=>normalizeDigits(value).replace(/\D/g,'');
  const normalizeCode=value=>normalizeDigits(value).trim().toUpperCase().replace(/\s+/g,'');
  const canonicalGrade=value=>typeof globalThis.canonicalAcademicLabel==='function'?globalThis.canonicalAcademicLabel(value):String(value||'').trim();
  const serverTime=()=>firebase.firestore.FieldValue.serverTimestamp();
  const nowIso=()=>new Date().toISOString();

  try{
    const localMode=cfg.emulators?.projectId==='demo-technominds';
    if(localMode&&!['localhost','127.0.0.1','[::1]'].includes(location.hostname))throw new Error('Local emulators require loopback.');
    const app=firebase.apps&&firebase.apps.length?firebase.app():firebase.initializeApp(cfg);
    const auth=firebase.auth();
    const db=firebase.firestore();
    let storageInstance=typeof firebase.storage==='function'?firebase.storage():null;
    const storageService=()=>{
      if(!storageInstance){if(typeof firebase.storage!=='function')throw new Error('خدمة رفع الملفات غير محملة');storageInstance=firebase.storage();if(localMode)storageInstance.useEmulator('127.0.0.1',cfg.emulators.storage);} 
      return storageInstance;
    };
    const functions=typeof app.functions==='function'?app.functions(cfg.functionsRegion||'europe-west1'):null;
    if(localMode){
      auth.useEmulator('http://127.0.0.1:'+cfg.emulators.auth,{disableWarnings:true});
      db.useEmulator('127.0.0.1',cfg.emulators.firestore);
      functions?.useEmulator('127.0.0.1',cfg.emulators.functions);
      storageInstance?.useEmulator('127.0.0.1',cfg.emulators.storage);
    }
    const legacySiteDoc=db.collection('settings').doc('siteData');
    const platformSettingsDoc=db.collection('settings').doc('platform');

    // Local diagnostics only: bounded, no payloads, tokens, messages or uploads.
    const requestTimingSamples=[];
    const measureRequest=async(operation,run)=>{
      const started=performance.now();let status='error';
      try{const result=await run();status='ok';return result;}
      finally{requestTimingSamples.push({operation,status,durationMs:Math.round(Math.max(0,performance.now()-started)*100)/100});if(requestTimingSamples.length>100)requestTimingSamples.shift();}
    };
    const callable=name=>{
      if(!functions)return null;
      const fn=functions.httpsCallable(name);
      return payload=>measureRequest(name,async()=>{
        const result=await fn(payload||{});
        return result&&Object.prototype.hasOwnProperty.call(result,'data')?result.data:result;
      });
    };

    // Use the same backend path on localhost and Vercel. Direct callables are
    // primary; the Vercel proxy remains a fallback for transient failures.
    const localHosts=new Set(['localhost','127.0.0.1','0.0.0.0']);
    const publicApiOrigin=''; // Local mode never falls back to production.
    const preferDirectCallable=/\.vercel\.app$/i.test(String(globalThis.location?.hostname||''))||localHosts.has(globalThis.location?.hostname);
    const apiError=(payload,status)=>{
      const details=payload?.error||{};
      const error=new Error(details.message||`HTTP ${status}`);
      error.code=`functions/${String(details.status||status||'internal').toLowerCase().replace(/_/g,'-')}`;
      error.httpStatus=status;
      return error;
    };
    const sameOriginCallable=async(path,payload,timeoutMs=35000)=>{
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),timeoutMs);
      try{
        const response=await fetch(`${publicApiOrigin}${path}`,{
          method:'POST',
          headers:{'Content-Type':'application/json','Accept':'application/json'},
          body:JSON.stringify({data:payload||{}}),
          signal:controller.signal,
          cache:'no-store',
          credentials:'omit'
        });
        const data=await response.json().catch(()=>({}));
        if(!response.ok||data.error)throw apiError(data,response.status);
        if(data.result===undefined&&data.data===undefined)throw apiError({error:{message:'Invalid callable response',status:'INTERNAL'}},response.status);
        return data.result??data.data;
      }catch(error){
        if(error?.name==='AbortError'){
          const timeoutError=new Error('Request timeout');
          timeoutError.code='request-timeout';
          throw timeoutError;
        }
        throw error;
      }finally{clearTimeout(timer);}
    };

    const transientFirebaseError=error=>/unavailable|internal|network|deadline-exceeded|fetch|timeout/i.test(`${error?.code||''} ${error?.message||''}`);
    const missingProxyRoute=error=>/^functions\/(?:401|403|404|405)$/.test(String(error?.code||''));
    const retryTransient=async(operation,retries=1)=>{
      let lastError;
      for(let attempt=0;attempt<=retries;attempt+=1){
        try{return await operation();}
        catch(error){lastError=error;if(attempt>=retries||!transientFirebaseError(error))throw error;await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));}
      }
      throw lastError;
    };
    const withDeadline=async(operation,timeoutMs)=>{
      let timer;
      try{
        return await Promise.race([
          operation(),
          new Promise((_,reject)=>{timer=setTimeout(()=>{const error=new Error('Request timeout');error.code='request-timeout';reject(error);},timeoutMs);})
        ]);
      }finally{clearTimeout(timer);}
    };
    const proxyFirstCallable=async(path,payload,directCall,timeoutMs=12000,directRetries=0)=>{
      try{return await sameOriginCallable(path,payload,timeoutMs);}
      catch(proxyError){
        if(!missingProxyRoute(proxyError)&&!transientFirebaseError(proxyError))throw proxyError;
        if(!directCall)throw proxyError;
        try{return await retryTransient(()=>directCall(payload),directRetries);}
        catch(callableError){callableError.proxyError=proxyError;throw callableError;}
      }
    };
    const directFirstCallable=async(path,payload,directCall,timeoutMs=8000,directRetries=0)=>{
      if(!directCall)return sameOriginCallable(path,payload,timeoutMs);
      try{return await withDeadline(()=>retryTransient(()=>directCall(payload),directRetries),timeoutMs);}
      catch(callableError){
        if(!transientFirebaseError(callableError))throw callableError;
        try{return await sameOriginCallable(path,payload,timeoutMs);}
        catch(proxyError){proxyError.callableError=callableError;throw proxyError;}
      }
    };
    const publicCallable=(path,payload,directCall,timeoutMs=8000,directRetries=0)=>measureRequest(path,()=>localMode ? directCall(payload) : preferDirectCallable
      ? directFirstCallable(path,payload,directCall,timeoutMs,directRetries)
      : proxyFirstCallable(path,payload,directCall,timeoutMs,directRetries));

    const requireCompatibleBackend=result=>{
      // Release numbers describe deployments, while apiSchemaVersion describes
      // the callable response contract. Requiring identical release numbers
      // locked every portal during normal staggered Hosting/Functions deploys.
      if(!result||result.apiSchemaVersion!==API_SCHEMA_VERSION){
        const error=new Error('إصدار خدمة المنصة غير متوافق. يرجى نشر Firebase Functions قبل الواجهة.');
        error.code='BACKEND_VERSION_MISMATCH';
        throw error;
      }
      return result;
    };

    const calls={
      getPortalStudent:callable('getPortalStudent'),
      getPublicBookingSchedules:callable('getPublicBookingSchedules'),
      getStudentResources:callable('getStudentResources'),
      getPublicLeaderboard:callable('getPublicLeaderboard'),
      getStudentLeaderboardPosition:callable('getStudentLeaderboardPosition'),
      createBooking:callable('createBooking'),
      approveBooking:callable('approveBooking'),
      rejectBooking:callable('rejectBooking'),
      registerTeacherPushToken:callable('registerTeacherPushToken'),
      unregisterTeacherPushToken:callable('unregisterTeacherPushToken'),
      createPaymentTransaction:callable('createPaymentTransaction'),
      saveCoursePricesAdmin:callable('saveCoursePricesAdmin'),
      getPaymentDashboard:callable('getPaymentDashboard'),
      getPaymentHistory:callable('getPaymentHistory'),
      editPaymentTransaction:callable('editPaymentTransaction'),
      cancelPaymentTransaction:callable('cancelPaymentTransaction'),
      addStudentMotivationPoints:callable('addStudentMotivationPoints'),
      getStudentMotivationAdmin:callable('getStudentMotivationAdmin'),
      reverseStudentMotivationTransaction:callable('reverseStudentMotivationTransaction'),
      getMotivationLeaderboardAdmin:callable('getMotivationLeaderboardAdmin'),
      getMotivationSettingsAdmin:callable('getMotivationSettingsAdmin'),
      saveMotivationSettingsAdmin:callable('saveMotivationSettingsAdmin'),
      freezeLeaderboardMonthAdmin:callable('freezeLeaderboardMonthAdmin'),
      searchStudentsAdmin:callable('searchStudentsAdmin'),
      getStudentAdminProfile:callable('getStudentAdminProfile'),
      getStudentMonthlyReportAdmin:callable('getStudentMonthlyReportAdmin'),
      getParentMonthlyReport:callable('getParentMonthlyReport'),
      recordParentReportDeliveryAdmin:callable('recordParentReportDeliveryAdmin'),
      saveStudentPrivateNote:callable('saveStudentPrivateNote'),
      getAdminOperationsDashboard:callable('getAdminOperationsDashboard'),
      getAdminStudentMetricsBatch:callable('getAdminStudentMetricsBatch'),
      finalizeExamAbsencesAdmin:callable('finalizeExamAbsencesAdmin'),
      upsertClassSession:callable('upsertClassSession'),
      getClassSessionWorkspace:callable('getClassSessionWorkspace'),
      migrateLegacyPayments:callable('migrateLegacyPayments'),
      getBookingStatus:callable('getBookingStatus'),
      createReview:callable('createReview'),
      recordClassProgress:callable('recordClassProgress'),
      getExamDashboard:callable('getExamDashboard'),
      startExam:callable('startExam'),
      saveExamProgress:callable('saveExamProgress'),
      submitExam:callable('submitExam'),
      reviewExamAttempt:callable('reviewExamAttempt'),
      savePaperExamGradesAdmin:callable('savePaperExamGradesAdmin'),
      reportClientError:callable('reportClientError'),
      createStudentAccess:callable('createStudentAccess'),
      regenerateParentAccessCode:callable('regenerateParentAccessCode'),
      unifyStudentAccessCodes:callable('unifyStudentAccessCodes'),
      migrateStudentCodeSafely:callable('migrateStudentCodeSafely'),
      prepareHomeworkUpload:callable('prepareHomeworkUpload'),
      abandonAssignmentHomeworkUpload:callable('abandonAssignmentHomeworkUpload'),
      registerHomeworkSubmission:callable('registerHomeworkSubmission'),
      getAssignmentHomeworkFile:callable('getAssignmentHomeworkFile'),
      submitAssignmentAnswer:callable('submitAssignmentAnswer'),
      reviewHomeworkSubmission:callable('reviewHomeworkSubmission'),
      grantHomeworkRetake:callable('grantHomeworkRetake'),
      recordAttendance:callable('recordAttendance'),
      correctAttendance:callable('correctAttendance'),
      syncOfflineAttendance:callable('syncOfflineAttendance'),
      prepareOfflineAttendance:callable('prepareOfflineAttendance'),
      bulkMarkAttendance:callable('bulkMarkAttendance'),
      upsertVersionedContent:callable('upsertVersionedContent'),
      getHomeworkAdminWorkspace:callable('getHomeworkAdminWorkspace'),
      remindMissingHomeworkAdmin:callable('remindMissingHomeworkAdmin'),
      archiveContentItem:callable('archiveContentItem'),
      getAdminCollectionPage:callable('getAdminCollectionPage'),
      migratePlatformV63:callable('migratePlatformV63'),
      createBackupNow:callable('createBackupNow'),
      listAutomaticBackups:callable('listAutomaticBackups'),
      getBackupDownloadUrl:callable('getBackupDownloadUrl'),
      restoreAutomaticBackup:callable('restoreAutomaticBackup'),
      previewAutomaticBackup:callable('previewAutomaticBackup'),
      deleteStudentSafely:callable('deleteStudentSafely'),
      activateOwnerAccount:callable('activateOwnerAccount'),
      getPlatformHealth:callable('getPlatformHealth'),
      getCodeLanguages:callable('getCodeLanguages'),
      submitCodeExecution:callable('submitCodeExecution'),
      getCodeExecutionResult:callable('getCodeExecutionResult')
      ,createStudentTransferRequest:callable('createStudentTransferRequest')
      ,reviewStudentTransferRequest:callable('reviewStudentTransferRequest')
      ,logStaffActivity:callable('logStaffActivity')
      ,upsertCurriculumEntity:callable('upsertCurriculumEntity')
      ,listCurriculumAdmin:callable('listCurriculumAdmin')
      ,deleteCurriculumEntity:callable('deleteCurriculumEntity')
      ,createMonthlyExamPlan:callable('createMonthlyExamPlan')
      ,getStudentCurriculum:callable('getStudentCurriculum')
      ,setLessonSummaryImage:callable('setLessonSummaryImage')
      ,getLessonSummaryImage:callable('getLessonSummaryImage')
      ,getLectureContent:callable('getLectureContent')
      ,recordLectureProgress:callable('recordLectureProgress')
      ,getTheoryLectureAnalytics:callable('getTheoryLectureAnalytics')
      ,getCurriculumFileUrl:callable('getCurriculumFileUrl')
      ,migrateCurriculumV61:callable('migrateCurriculumV61')
      ,upsertGroupSchedule:callable('upsertGroupSchedule')
      ,manageLearningTrackAdmin:callable('manageLearningTrackAdmin')
      ,publishAccountNotificationAdmin:callable('publishAccountNotificationAdmin')
      ,listAccountNotificationsAdmin:callable('listAccountNotificationsAdmin')
      ,getStudentAccountNotifications:callable('getStudentAccountNotifications')
      ,setStudentAccountNotificationRead:callable('setStudentAccountNotificationRead')
      ,registerStudentPushToken:callable('registerStudentPushToken')
      ,unregisterStudentPushToken:callable('unregisterStudentPushToken')
    };

    const portalSessionKey=(code,mode='student')=>`tm-portal-session-v64:${mode}:${normalizeCode(code)}`;
    async function fetchPortalStudent(payload){
      // Functional errors such as an invalid code are returned directly;
      // only a missing/broken proxy route falls back to the Firebase SDK.
      return publicCallable('/api/portal/student',payload,calls.getPortalStudent,6500,0);
    }
    const portalSessionEpochs=new Map();
    const portalEpoch=(code,mode)=>portalSessionEpochs.get(portalSessionKey(code,mode))||0;
    function invalidatePortalSession(code,mode='student'){const key=portalSessionKey(code,mode);portalSessionEpochs.set(key,portalEpoch(code,mode)+1);try{sessionStorage.removeItem(key);}catch(_){}}
    function readPortalSession(code,mode='student'){
      try{
        const value=JSON.parse(sessionStorage.getItem(portalSessionKey(code,mode))||'null');
        if(value?.token&&Number(value.expiresAt)>Date.now()+15000)return value;
      }catch(_){ }
      return null;
    }
    function savePortalSession(code,mode,result){
      if(!result?.portalSessionToken)return null;
      const value={token:result.portalSessionToken,expiresAt:Number(result.portalSessionExpiresAt||0)};
      try{sessionStorage.setItem(portalSessionKey(code,mode),JSON.stringify(value));}catch(_){ }
      return value;
    }
    async function ensurePortalSession(code,mode='student'){
      const normalized=normalizeCode(code),epoch=portalEpoch(normalized,mode),existing=readPortalSession(normalized,mode);
      if(existing)return existing;
      if(!calls.getPortalStudent)throw new Error('Secure portal session service unavailable');
      const profile=requireCompatibleBackend(await fetchPortalStudent({code:normalized,mode}));
      if(epoch!==portalEpoch(normalized,mode))throw Object.assign(new Error('Portal session superseded'),{code:'portal-request-stale'});
      const current=readPortalSession(normalized,mode);
      if(current)return current;
      const saved=savePortalSession(normalized,mode,profile);
      if(!saved)throw new Error('Portal session was not issued');
      return {...saved,profile};
    }
    async function portalPayload(code,payload={},mode='student'){
      const session=await ensurePortalSession(code,mode);
      return {...payload,portalSessionToken:session.token};
    }

    let firebaseMessagingPromise=null;
    async function loadFirebaseMessaging(){
      if(typeof firebase.messaging==='function')return true;
      if(firebaseMessagingPromise)return firebaseMessagingPromise;
      firebaseMessagingPromise=new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.async=true;
        script.src='https://www.gstatic.com/firebasejs/10.12.5/firebase-messaging-compat.js';
        script.onload=()=>typeof firebase.messaging==='function'?resolve(true):reject(new Error('MESSAGING_UNAVAILABLE'));
        script.onerror=()=>reject(new Error('MESSAGING_LOAD_FAILED'));
        document.head.appendChild(script);
      }).catch(error=>{firebaseMessagingPromise=null;throw error;});
      return firebaseMessagingPromise;
    }

    function randomCode(prefix){
      const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const bytes=new Uint8Array(8);
      if(self.crypto?.getRandomValues)self.crypto.getRandomValues(bytes);
      else for(let i=0;i<bytes.length;i+=1)bytes[i]=Math.floor(Math.random()*256);
      let body='';for(const byte of bytes)body+=alphabet[byte%alphabet.length];
      return `${prefix}-${body.slice(0,4)}-${body.slice(4,8)}`;
    }

    function randomNumericAccessCode(){
      const bytes=new Uint32Array(8);
      if(self.crypto?.getRandomValues)self.crypto.getRandomValues(bytes);
      else for(let i=0;i<bytes.length;i+=1)bytes[i]=Math.floor(Math.random()*0xffffffff);
      return String((bytes[0]%9)+1)+[...bytes.slice(1)].map(byte=>String(byte%10)).join('');
    }

    function normalizedStudent(raw){
      const s=raw||{};
      const code=normalizeCode(s.studentCode||s.code||s.id||'');
      return {
        ...s,id:code,code,studentCode:code,parentCode:code,
        name:s.studentName||s.name||'',studentName:s.studentName||s.name||'',
        studentPhone:digits(s.studentPhone),parentPhone:digits(s.parentPhone),grade:canonicalGrade(s.grade),month:s.month||'',group:s.group||'',
        academicYear:s.academicYear||'',term:s.term||'',paid:s.paid===true,paymentDate:s.paymentDate||'',paymentAmount:Number(s.paymentAmount||0),paymentCourse:s.paymentCourse||'',notes:s.notes||'',active:s.active!==false,
        attendance:Array.isArray(s.attendance)?s.attendance:[],grades:Array.isArray(s.grades)?s.grades:[],gradeRecordsLoaded:false,
        homeworks:Array.isArray(s.homeworks)?s.homeworks:[],recitations:Array.isArray(s.recitations)?s.recitations:[]
      };
    }

    const syncFingerprints=new Map();
    function stableJSON(value){
      const normalize=item=>Array.isArray(item)?item.map(normalize):(item&&typeof item==='object'?Object.keys(item).sort().reduce((out,key)=>{if(!['updatedAt','createdAt'].includes(key))out[key]=normalize(item[key]);return out;},{}):item);
      try{return JSON.stringify(normalize(value));}catch(_){return String(Date.now());}
    }
    function changed(key,value){const next=stableJSON(value);if(syncFingerprints.get(key)===next)return false;syncFingerprints.set(key,next);return true;}
    function seedFingerprint(collection,id,value){syncFingerprints.set(`${collection}/${id}`,stableJSON(value));}

    function studentProfile(student){
      const s=normalizedStudent(student);
      return {
        studentCode:s.studentCode,code:s.studentCode,parentCode:s.parentCode,name:s.name,studentName:s.studentName,
        studentPhone:s.studentPhone,parentPhone:s.parentPhone,grade:s.grade,month:s.month,group:s.group,
        groupId:String(s.groupId||s.scheduleId||''),scheduleId:String(s.scheduleId||s.groupId||''),
        scheduleDays:Array.isArray(s.scheduleDays)?s.scheduleDays.join('، '):String(s.scheduleDays||''),scheduleStartTime:s.scheduleStartTime||'',scheduleEndTime:s.scheduleEndTime||'',
        groupAssignmentPending:s.groupAssignmentPending===true,
        academicYear:s.academicYear,term:s.term,paid:s.paid,paymentDate:s.paymentDate,paymentAmount:s.paymentAmount,paymentCourse:s.paymentCourse,notes:s.notes,active:s.active
      };
    }

    function academicScopeKey(value){
      return normalizeDigits(value).normalize('NFKC').replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g,'').replace(/\u0640/g,'').replace(/[إأآٱ]/g,'ا').replace(/ى/g,'ي').trim().toLocaleLowerCase('ar').replace(/\s+/g,' ');
    }
    function contentAudienceKeys(item={}){
      const grade=academicScopeKey(canonicalGrade(item.grade));
      const scheduleId=String(item.scheduleId||item.groupId||'').trim();
      const group=academicScopeKey(item.group);
      const allGrades=!grade||['كل الصفوف','كل المسارات','all'].some(value=>academicScopeKey(value)===grade);
      const allGroups=!group||['كل المجموعات','all'].some(value=>academicScopeKey(value)===group);
      if(allGrades)return ['all'];
      if(scheduleId)return [`schedule:${scheduleId}`];
      if(!allGroups&&group)return [`group:${group}`];
      return [`grade:${academicScopeKey(canonicalGrade(item.grade))}`];
    }

    async function saveContentDocument(collection,item,examRecovery=null){
      const allowed=new Set(['materials','questions','exams','reviews','assignments']);
      if(!allowed.has(String(collection||'')))throw new Error('Invalid content collection');
      const id=cleanDocId(item?.id||'');if(!id)throw new Error('Invalid content item');
      const profile=await getCurrentStaffProfile();
      if(!profile?.allowed||profile.role!=='admin')throw new Error('Not authorized');
      const scheduleId=String(item.scheduleId||item.groupId||'').trim();
      const payload={...item,id,grade:item.grade?canonicalGrade(item.grade):'',groupId:scheduleId,scheduleId,updatedAt:serverTime()};
      if(collection!=='reviews')payload.audienceKeys=contentAudienceKeys(payload);
      if(['assignments','exams','materials'].includes(collection)){
        if(!calls.upsertVersionedContent)throw new Error('Versioned content service unavailable');
        const saved=await calls.upsertVersionedContent({collection,item:payload,...(examRecovery?{examRecoveryOnly:true,reopenExpiredStudentCodes:examRecovery}: {})});
        seedFingerprint(collection,id,saved);
        return saved;
      }
      await db.collection(collection).doc(id).set(payload,{merge:true});
      seedFingerprint(collection,id,payload);
      return {...payload,updatedAt:nowIso()};
    }

    function portalProfile(student){
      const s=studentProfile(student);
      return {...s,updatedAt:serverTime()};
    }

    function publicBookingStatusPayload(payload){
      return {
        code:payload.code,name:payload.name,grade:canonicalGrade(payload.grade),month:payload.month,group:payload.group,
        academicYear:payload.academicYear||'',term:payload.term||'',status:payload.status,
        studentCode:String(payload.studentCode||''),parentCode:String(payload.parentCode||''),updatedAt:serverTime()
      };
    }

    let storageSdkPromise=null;
    async function ensureStorageSDK(){
      if(typeof firebase.storage==='function')return;
      if(!storageSdkPromise)storageSdkPromise=new Promise((resolve,reject)=>{
        const script=document.createElement('script');script.src=localMode?'/__local/sdk/firebase-storage-compat.js':'https://www.gstatic.com/firebasejs/10.12.5/firebase-storage-compat.js';script.async=true;
        script.onload=()=>typeof firebase.storage==='function'?resolve():reject(new Error('خدمة رفع الملفات غير متاحة.'));
        script.onerror=()=>{script.remove();reject(new Error('تعذر تحميل خدمة رفع الملفات.'));};document.head.append(script);
      }).catch(error=>{storageSdkPromise=null;throw error;});
      return storageSdkPromise;
    }
    async function upload(file,folder,fixedName='',skipDownloadUrl=false,onProgress=null,signal=null){
      const checkCancelled=()=>{if(signal?.aborted){const error=new Error('تم إلغاء رفع الملف.');error.code='storage/canceled';throw error;}};
      checkCancelled();await ensureStorageSDK();checkCancelled();
      if(!file)throw new Error('No file selected');
      const safeName=String(fixedName||`${Date.now()}-${file.name}`).replace(/[\\/#?\[\]]/g,'-');
      const path=`${folder||'public/uploads'}/${safeName}`;
      const ref=storageService().ref(path);
      const task=ref.put(file,{contentType:file.type||'application/octet-stream'});
      const unsubscribe=typeof onProgress==='function'?task.on('state_changed',snapshot=>onProgress({transferred:snapshot.bytesTransferred,total:snapshot.totalBytes,percent:snapshot.totalBytes?Math.round(snapshot.bytesTransferred*100/snapshot.totalBytes):0})):null;
      const cancel=()=>task.cancel();signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
      try{await task;checkCancelled();return {url:skipDownloadUrl?'':await ref.getDownloadURL(),path,fileName:file.name,size:file.size,contentType:file.type};}
      finally{unsubscribe?.();signal?.removeEventListener('abort',cancel);}
    }

    let staffProfileInFlight=null;
    const verifiedStaffProfiles=new WeakMap();
    async function getCurrentStaffProfile(){
      const user=auth.currentUser;if(!user)return Promise.resolve(null);
      // Share only an in-flight check for this Auth user. Never cache permissions
      // across later checks or across sign-out and sign-in.
      if(staffProfileInFlight?.user===user)return staffProfileInFlight.promise;
      const entry={user,promise:null};
      entry.promise=(async()=>{
      // The auth observer already receives refreshed tokens. Forcing another
      // refresh on every profile check creates a second Identity Toolkit
      // request and can return a transient HTTP 400 while a valid admin is
      // opening a local workspace panel. Use the current verified token here;
      // Firebase will refresh it automatically when required.
      const [token,userDoc]=await Promise.all([
        user.getIdTokenResult(false),
        db.collection('users').doc(user.uid).get()
      ]);
      if(auth.currentUser!==user)return null;
      const profile=userDoc.exists?userDoc.data():{};
      const role=profile.role||'';
      const allowed=userDoc.exists&&role==='admin'&&profile.active!==false&&token.claims.admin===true&&token.claims.email_verified===true;
      // Keep the verified Auth result authoritative. A legacy `allowed` field
      // in Firestore must never override the claim/profile checks above.
      const result={...profile,uid:user.uid,email:user.email,role,allowed};
      if(allowed)verifiedStaffProfiles.set(result,{user,at:Date.now()});
      return result;
      })().finally(()=>{if(staffProfileInFlight===entry)staffProfileInFlight=null;});
      staffProfileInFlight=entry;
      return entry.promise;
    }

    function pushStudentOps(ops,student,includeRecords=false){
      const s=normalizedStudent(student);if(!s.studentCode)return;
      const id=cleanDocId(s.studentCode);const profile=studentProfile(s);
      if(changed(`students/${id}`,profile))ops.push(batch=>batch.set(db.collection('students').doc(id),{...profile,updatedAt:serverTime()},{merge:true}));
      const portal=studentProfile(s);
      if(changed(`student_portal/${id}`,portal))ops.push(batch=>batch.set(db.collection('student_portal').doc(id),{...portal,updatedAt:serverTime()},{merge:true}));
      if(s.studentCode&&changed(`parent_portal/${id}`,portal))ops.push(batch=>batch.set(db.collection('parent_portal').doc(id),{...portal,parentCode:s.studentCode,updatedAt:serverTime()},{merge:true}));
      const payment={studentId:id,studentCode:s.studentCode,studentName:s.studentName,grade:s.grade,group:s.group,academicYear:s.academicYear,term:s.term,paid:s.paid,paymentDate:s.paymentDate||'',paymentAmount:s.paymentAmount,paymentCourse:s.paymentCourse||s.grade};
      if(changed(`payments/${id}`,payment))ops.push(batch=>batch.set(db.collection('payments').doc(id),{...payment,updatedAt:serverTime()},{merge:true}));

      if(includeRecords){
        s.attendance.forEach(record=>{
          const rid=cleanDocId(record.id||`${s.studentCode}_${record.date||Date.now()}`);const body={...record,id:rid,studentId:s.studentCode,studentCode:s.studentCode,studentName:s.name,grade:s.grade,group:s.group,academicYear:record.academicYear||s.academicYear,term:record.term||s.term};
          if(changed(`attendance/${rid}`,body))ops.push(batch=>batch.set(db.collection('attendance').doc(rid),{...body,updatedAt:serverTime()},{merge:true}));
        });
        s.grades.forEach(record=>{
          const rid=cleanDocId(record.id||`${s.studentCode}_${record.examId||record.exam||'exam'}_${record.date||record.submittedAt||Date.now()}`);const body={...record,id:rid,studentCode:s.studentCode,studentName:s.name,academicYear:record.academicYear||s.academicYear,term:record.term||s.term};
          if(changed(`grades/${rid}`,body))ops.push(batch=>batch.set(db.collection('grades').doc(rid),{...body,updatedAt:serverTime()},{merge:true}));
        });
        s.recitations.forEach(record=>{
          const rid=cleanDocId(record.id||`${s.studentCode}_${record.date||Date.now()}`);const body={...record,id:rid,studentCode:s.studentCode,studentName:s.name,academicYear:record.academicYear||s.academicYear,term:record.term||s.term};
          if(changed(`recitations/${rid}`,body))ops.push(batch=>batch.set(db.collection('recitations').doc(rid),{...body,updatedAt:serverTime()},{merge:true}));
        });
      }
    }

    async function commitOperations(operations,chunkSize=380){
      const queue=operations.slice();
      try{
        while(queue.length){const batch=db.batch();queue.splice(0,chunkSize).forEach(write=>write(batch));await batch.commit();}
      }catch(error){
        // changed() updates the local fingerprints optimistically. Clear them
        // after any failed commit so the next retry cannot silently skip data.
        syncFingerprints.clear();
        throw error;
      }
    }

    function generalSettingsForWrite(settings){const value={...(settings||{})};delete value.learningTracks;delete value.learningTracksVersion;delete value.siteMedia;delete value.coursePrices;delete value.coursePriceModes;return value;}
    async function syncPayloadToCollections(payload,options={}){
      const data=payload||{};const ops=[];
      (data.students||[]).forEach(st=>pushStudentOps(ops,st,options.full===true));
      (data.bookings||[]).forEach(item=>{
        const id=cleanDocId(item.code||item.id||`${Date.now()}`);const full={...item,id:item.id||id,code:item.code||id,updatedAt:serverTime()};
        if(changed(`bookings/${id}`,full)){ops.push(batch=>batch.set(db.collection('bookings').doc(id),full,{merge:true}));ops.push(batch=>batch.set(db.collection('booking_status').doc(id),publicBookingStatusPayload(full),{merge:true}));}
      });
      const mappings=[['materials','title'],['questions','title'],['exams','title'],['reviews','name'],['groups','name'],['assignments','title']];
      mappings.forEach(([collection,fallback])=>(data[collection]||[]).forEach(item=>{
        const id=cleanDocId(item.id||item[fallback]||`${Date.now()}-${Math.random().toString(36).slice(2,8)}`);
        const body={...item,id,updatedAt:serverTime()};if('grade'in body)body.grade=canonicalGrade(body.grade);if(collection==='reviews')body.approved=item.approved===true;else if(['materials','questions','exams','assignments'].includes(collection))body.audienceKeys=contentAudienceKeys(body);
        if(changed(`${collection}/${id}`,body))ops.push(batch=>batch.set(db.collection(collection).doc(id),body,{merge:true}));
      }));
      if(options.full===true)(data.grades||[]).forEach(item=>{
        const id=cleanDocId(item.id||`${item.studentCode||'student'}_${item.examId||item.exam||'exam'}_${item.date||Date.now()}`);
        ops.push(batch=>batch.set(db.collection('grades').doc(id),{...item,id,updatedAt:serverTime()},{merge:true}));
      });
      if(options.full===true)(data.examAttempts||[]).forEach(item=>{
        const id=cleanDocId(item.id||`${item.examId||'exam'}_${item.studentCode||'student'}_${Date.now()}`);
        const studentCode=normalizeCode(item.studentCode||'');
        ops.push(batch=>batch.set(db.collection('exam_attempts').doc(id),{...item,id,studentCode,updatedAt:serverTime()},{merge:true}));
        if(studentCode){
          const parent=db.collection('student_attempts').doc(cleanDocId(studentCode));
          const summary={id,studentCode,examId:item.examId||'',examTitle:item.examTitle||item.exam||'امتحان',submittedAt:item.submittedAt||item.date||'',score:item.score??null,autoScore:item.autoScore??null,needsManualReview:item.needsManualReview===true,status:item.status||'',academicYear:item.academicYear||'',term:item.term||''};
          ops.push(batch=>batch.set(parent,{studentCode,lastAttempt:summary,updatedAt:serverTime()},{merge:true}));
          ops.push(batch=>batch.set(parent.collection('attempts').doc(id),summary,{merge:true}));
        }
      });
      const settings={...generalSettingsForWrite(data.settings),schemaVersion:54};if(changed('settings/platform',settings))ops.push(batch=>batch.set(platformSettingsDoc,{...settings,updatedAt:serverTime()},{merge:true}));
      await commitOperations(ops);
      if(options.full===true)await markLeaderboardDirty('full-sync');
    }

    async function getDocs(collection,limit,orderField='',direction='desc'){
      let ref=db.collection(collection);
      if(orderField)ref=ref.orderBy(orderField,direction);
      if(limit)ref=ref.limit(limit);
      const snap=await ref.get();return snap.docs.map(doc=>({id:doc.id,...doc.data()}));
    }
    async function getSettings(){const snap=await platformSettingsDoc.get().catch(()=>null);return snap?.exists?snap.data():{};}
    async function getApprovedReviews(){const snap=await db.collection('reviews').where('approved','==',true).limit(100).get();return snap.docs.map(doc=>({id:doc.id,...doc.data()}));}
    async function getApprovedReviewsPage(cursor=null){
      const pageSize=12;
      let query=db.collection('reviews').where('approved','==',true).orderBy(firebase.firestore.FieldPath.documentId()).limit(pageSize+1);
      if(cursor)query=query.startAfter(cursor);
      const snapshot=await query.get({source:'server'});
      const page=snapshot.docs.slice(0,pageSize);
      const rows=page.map(doc=>{
        const {name,role,rating,text}=doc.data();
        return {id:doc.id,name,role,rating,text,approved:true};
      });
      return {rows,nextCursor:snapshot.docs.length>pageSize?page.at(-1).id:null};
    }

    async function loadPublicCollections(){
      const page=(globalThis.location?.pathname?.split('/').pop()||'index.html').toLowerCase();
      const home=page===''||page==='index.html';
      // Mobile visitors should not download every public collection on every
      // page. The booking page needs schedules and reviews; resource pages
      // fetch their own content; portals use secure callable responses.
      const [materials,questions,reviews,groups,assignments,settings]=await Promise.all([
        [],[],
        home?getApprovedReviews().catch(()=>[]):[],home&&calls.getPublicBookingSchedules?calls.getPublicBookingSchedules({}).then(response=>response.schedules).catch(()=>[]):[],
        [],getSettings().catch(()=>({}))
      ]);
      return {students:[],bookings:[],materials,questions,exams:[],reviews,groups,assignments,examAttempts:[],grades:[],settings};
    }

    async function loadStaffCoreCollections(options={}){
      const deferred=new Set(['materials','questions','exams','reviews','assignments']);
      const requested=Array.isArray(options.collections)?new Set(options.collections.filter(name=>deferred.has(name))):null;
      const coreDocs=(name,limit,order)=>((options.shell===true&&deferred.has(name))||(options.deferredOnly===true&&(!deferred.has(name)||requested&&!requested.has(name))))?Promise.resolve([]):getDocs(name,limit,order).catch(()=>getDocs(name,limit));
      const [students,bookings,materials,questions,exams,reviews,groups,assignments,payments,settings]=await Promise.all([
        coreDocs('students',200,'updatedAt'),coreDocs('bookings',100,'createdAt'),coreDocs('materials',150,'updatedAt'),coreDocs('questions',150,'updatedAt'),
        coreDocs('exams',150,'updatedAt'),coreDocs('reviews',100,'createdAt'),coreDocs('groups',200,'updatedAt'),coreDocs('assignments',150,'updatedAt'),
        coreDocs('payments',300,'updatedAt'),options.deferredOnly===true?Promise.resolve({}):getSettings()
      ]);
      const isEnrolled=globalThis.TMAdminRoster?.enrolled||((row)=>row.active!==false&&!/قيد التسجيل|انتظار|لم يتم قبول|pending|رفض|rejected/i.test(String(row.approvalStatus||row.status||'')));
      const normalized=students.map(normalizedStudent).filter(isEnrolled);const map=new Map(normalized.map(st=>[st.studentCode,st]));
      payments.forEach(row=>{const st=map.get(normalizeCode(row.studentCode||row.studentId||''));if(st){st.paid=row.paid===true;st.paymentDate=row.paymentDate||st.paymentDate;st.paymentAmount=Number(row.paymentAmount??st.paymentAmount??0);st.paymentCourse=row.paymentCourse||st.paymentCourse||st.grade;}});
      normalized.forEach(st=>{
        const id=cleanDocId(st.studentCode);seedFingerprint('students',id,studentProfile(st));seedFingerprint('student_portal',id,studentProfile(st));
        if(st.parentCode)seedFingerprint('parent_portal',cleanDocId(st.parentCode),studentProfile(st));
      });
      bookings.forEach(item=>seedFingerprint('bookings',cleanDocId(item.code||item.id),item));
      payments.forEach(item=>seedFingerprint('payments',cleanDocId(item.studentCode||item.studentId||item.id),item));
      [['materials',materials],['questions',questions],['exams',exams],['reviews',reviews],['groups',groups],['assignments',assignments]].forEach(([collection,rows])=>rows.forEach(item=>seedFingerprint(collection,cleanDocId(item.id),item)));
      if(options.deferredOnly!==true)seedFingerprint('settings','platform',settings);
      return {students:normalized,bookings,materials,questions,exams,reviews,groups,assignments,examAttempts:[],grades:[],settings};
    }

    async function loadStaffRecordCollections(studentCodes=[]){
      const readPage=async({collection,field,codes,cursor,pageSize})=>{
        let query=db.collection(collection).where(field,'in',codes).orderBy(firebase.firestore.FieldPath.documentId()).limit(pageSize);
        if(cursor)query=query.startAfter(cursor);
        const snap=await query.get();
        return {rows:snap.docs.map(doc=>({...doc.data(),id:doc.id})),nextCursor:snap.size===pageSize?snap.docs.at(-1).id:null};
      };
      const [academic,activity,studentTransferRequests]=await Promise.all([
        window.TMGradeRecords.load(studentCodes,readPage),
        window.TMGradeRecords.loadActivity(studentCodes,readPage),
        getDocs('student_transfer_requests',501,'createdAt').catch(()=>getDocs('student_transfer_requests',501)).then(rows=>{if(rows.length>500)throw new Error('سجل النقل أكبر من حد التحميل الآمن للحضور التاريخي.');return rows;})
      ]);
      const {attendance,recitations}=activity;
      const {attempts,grades,homeworks}=academic;
      attendance.forEach(item=>seedFingerprint('attendance',cleanDocId(item.id),item));
      grades.forEach(item=>seedFingerprint('grades',cleanDocId(item.id),item));
      recitations.forEach(item=>seedFingerprint('recitations',cleanDocId(item.id),item));
      return {attempts,grades,attendance,recitations,homeworks,studentTransferRequests};
    }

    function mergeStaffRecords(core,records){
      const normalized=(core.students||[]).map(normalizedStudent);const map=new Map(normalized.map(st=>[st.studentCode,st]));
      const ensure=code=>map.get(normalizeCode(code||''));
      records.attendance.forEach(row=>{const st=ensure(row.studentCode||row.studentId);if(st)st.attendance.push(row);});
      records.grades.forEach(row=>{const st=ensure(row.studentCode||row.code);if(st)st.grades.push(row);});
      records.recitations.forEach(row=>{const st=ensure(row.studentCode);if(st)st.recitations.push(row);});
      records.homeworks.forEach(row=>{const st=ensure(row.studentCode);if(st)st.homeworks.push(row);});
      records.attempts.forEach(row=>{const st=ensure(row.studentCode);if(st){st.examAttempts=st.examAttempts||[];st.examAttempts.push(row);}});
      normalized.forEach(st=>{st.gradeRecordsLoaded=true;st.gradeRecordsError=false;});
      normalized.forEach(st=>{st.attendance.sort((a,b)=>String(a.date||'').localeCompare(String(b.date||'')));st.grades.sort((a,b)=>String(a.date||a.submittedAt||'').localeCompare(String(b.date||b.submittedAt||'')));});
      return {...core,students:normalized,examAttempts:records.attempts,grades:records.grades,studentTransferRequests:records.studentTransferRequests||[]};
    }

    async function loadStaffCollections(options={}){const core=await loadStaffCoreCollections(options);if(options.fast===true)return core;return mergeStaffRecords(core,await loadStaffRecordCollections((core.students||[]).map(st=>st.studentCode)));}

    async function loadFromCollections(options={}){const profile=await getCurrentStaffProfile().catch(()=>null);return profile?.allowed?loadStaffCollections(options):loadPublicCollections();}

    async function createStudentAccessDirect(student){
      const profile=await getCurrentStaffProfile();if(!profile?.allowed)throw new Error('Not authorized');
      let studentCode='';
      for(let i=0;i<12&&!studentCode;i+=1){const code=randomNumericAccessCode();const [studentPortal,parentPortal,booking]=await Promise.all([db.collection('student_portal').doc(code).get(),db.collection('parent_portal').doc(code).get(),db.collection('bookings').doc(code).get()]);if(!studentPortal.exists&&!parentPortal.exists&&!booking.exists)studentCode=code;}
      if(!studentCode)throw new Error('تعذر إنشاء كود موحد جديد');
      const parentCode=studentCode;
      const source=normalizedStudent({...student,studentCode,code:studentCode,parentCode,active:student?.active!==false});
      const ops=[];pushStudentOps(ops,source);await commitOperations(ops);return {...studentProfile(source),studentCode,code:studentCode,parentCode};
    }

    async function upsertAttendance(record){
      if(!calls.recordAttendance)throw new Error('Secure attendance service unavailable');
      return calls.recordAttendance({studentCode:normalizeCode(record.studentId||record.studentCode),date:record.date,status:record.status,classSessionId:String(record.classSessionId||'')});
    }
    async function markLeaderboardDirty(reason='activity'){
      try{
        await db.collection('_system').doc('leaderboard').set({
          version:firebase.firestore.FieldValue.increment(1),
          reason:String(reason||'activity').slice(0,60),
          updatedAt:serverTime()
        },{merge:true});
        return true;
      }catch(error){
        console.warn('leaderboard-dirty-marker-failed',error);
        return false;
      }
    }
    async function recordClassProgressDirect(record){
      const profile=await getCurrentStaffProfile();
      if(!profile?.allowed)throw new Error('Not authorized');
      const type=record?.type==='recitation'?'recitation':(record?.type==='homework'?'homework':'');
      const studentCode=normalizeCode(record?.studentCode||'');
      const date=String(record?.date||'').trim();
      if(!type||!/^[A-Z0-9_-]{6,40}$/.test(studentCode)||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('بيانات متابعة الحصة غير مكتملة');
      const studentSnap=await db.collection('students').doc(cleanDocId(studentCode)).get();
      if(!studentSnap.exists||studentSnap.data()?.active===false)throw new Error('الطالب غير موجود أو غير نشط');
      const student=studentSnap.data()||{};
      const id=cleanDocId(`${studentCode}_${date}_class`);
      const ref=db.collection(type==='recitation'?'recitations':'homework_submissions').doc(id);
      if(record?.completed===false){
        await ref.delete();
        await markLeaderboardDirty(`${type}-removed`);
        return {id,type,studentCode,date,completed:false,removed:true};
      }
      const payload={
        id,type,studentCode,
        studentName:String(student.studentName||student.name||record?.studentName||'').slice(0,100),
        grade:String(student.grade||record?.grade||'').slice(0,80),
        group:String(student.group||record?.group||'').slice(0,100),
        academicYear:String(student.academicYear||record?.academicYear||'').slice(0,20),
        term:String(student.term||record?.term||'').slice(0,40),
        date,time:String(record?.time||'').slice(0,30),
        title:type==='recitation'?'تطبيق عملي الحصة':'واجب الحصة',
        status:type==='recitation'?'تم التطبيق العملي':'تم عمل الواجب',
        completed:true,approved:true,method:'teacher_class_check',
        checkedBy:profile.email||profile.uid,updatedAt:serverTime()
      };
      await ref.set(payload,{merge:true});
      await markLeaderboardDirty(type);
      return {...payload,updatedAt:nowIso()};
    }
    function downloadStudentDeletionBackup(payload,studentCode){
      if(typeof document==='undefined'||typeof Blob==='undefined'||typeof URL==='undefined')return false;
      const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json;charset=utf-8'});
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download=`student-${studentCode}-before-delete-${Date.now()}.json`;
      document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
      return true;
    }
    async function deleteStudentSafelyDirect(studentInput){
      const profile=await getCurrentStaffProfile();
      if(!profile?.allowed||profile.role!=='admin')throw new Error('Not authorized');
      const studentCode=normalizeCode(studentInput?.studentCode||studentInput?.code||studentInput?.id||'');
      if(!/^[A-Z0-9_-]{6,40}$/.test(studentCode))throw new Error('كود الطالب غير صالح');
      const studentRef=db.collection('students').doc(cleanDocId(studentCode));
      const studentSnap=await studentRef.get();
      const student=studentSnap.exists?studentSnap.data():normalizedStudent({...studentInput,studentCode});
      const relatedCollections=['attendance','grades','recitations','homework_submissions','exam_attempts','monthly_payments','payment_transactions'];
      const relatedSnaps=await Promise.all(relatedCollections.map(collection=>db.collection(collection).where('studentCode','==',studentCode).get()));
      const attemptsParent=db.collection('student_attempts').doc(cleanDocId(studentCode));
      const [attemptsSummary,attemptsChildren]=await Promise.all([attemptsParent.get(),attemptsParent.collection('attempts').get()]);
      const related={};
      relatedCollections.forEach((collection,index)=>{related[collection]=relatedSnaps[index].docs.map(doc=>({id:doc.id,data:doc.data()}));});
      const backup={
        schemaVersion:60,backupType:'student-before-delete',deletedAt:nowIso(),
        deletedBy:{uid:profile.uid,email:profile.email||'',role:profile.role},
        student:{id:studentCode,data:student},related,
        studentAttempts:{summary:attemptsSummary.exists?attemptsSummary.data():null,attempts:attemptsChildren.docs.map(doc=>({id:doc.id,data:doc.data()}))}
      };
      if(!downloadStudentDeletionBackup(backup,studentCode))throw new Error('تعذر إنشاء نسخة الاسترجاع على الجهاز');
      const parentCode=normalizeCode(student?.parentCode||studentCode);
      const refs=[studentRef,db.collection('student_portal').doc(cleanDocId(studentCode)),db.collection('payments').doc(cleanDocId(studentCode)),attemptsParent];
      refs.push(db.collection('parent_portal').doc(cleanDocId(studentCode)));
      if(parentCode&&parentCode!==studentCode)refs.push(db.collection('parent_portal').doc(cleanDocId(parentCode)));
      relatedSnaps.forEach(snap=>snap.docs.forEach(doc=>refs.push(doc.ref)));
      attemptsChildren.docs.forEach(doc=>refs.push(doc.ref));
      const unique=[...new Map(refs.map(ref=>[ref.path,ref])).values()];
      await commitOperations(unique.map(ref=>batch=>batch.delete(ref)));
      await db.collection('activityLog').add({action:'تم حذف طالب بعد تنزيل نسخة استرجاع',meta:{studentCode,backupMode:'browser'},actorUid:profile.uid,actorEmail:profile.email||'',actorRole:profile.role,createdAt:serverTime()}).catch(()=>{});
      await markLeaderboardDirty('student-deleted');
      return {ok:true,studentCode,backupMode:'browser'};
    }
    async function getAttendanceForDate(date,grade,group,options={}){
      const readDate=async collection=>{
        const snap=await db.collection(collection).where('date','==',date).limit(501).get({source:'server'});
        if(snap.size>500)throw new Error('سجلات اليوم تجاوزت حد العرض الآمن.');
        return snap.docs.map(doc=>({...doc.data(),id:doc.id}));
      };
      const rows=await readDate('attendance');
      if(options.workspace){
        const [recitations,homeworks,transfers]=await Promise.all([readDate('recitations'),readDate('homework_submissions'),options.transfersLoaded?Promise.resolve(null):db.collection('student_transfer_requests').limit(501).get({source:'server'}).then(snap=>{if(snap.size>500)throw new Error('سجل النقل تجاوز حد العرض الآمن.');return snap.docs.map(doc=>({...doc.data(),id:doc.id}));})]);
        return {attendance:rows,recitations,homeworks:homeworks.filter(row=>row.method==='teacher_class_check'),studentTransferRequests:transfers};
      }
      const same=(left,right)=>typeof globalThis.sameAcademicValueClient==='function'?globalThis.sameAcademicValueClient(left,right):String(left||'')===String(right||'');
      return rows.filter(row=>(!grade||grade==='all'||same(row.grade,grade))&&(!group||group==='all'||same(row.group,group)));
    }
    async function logActivity(action,meta){
      const profile=await getCurrentStaffProfile().catch(()=>null);if(!profile?.allowed)return;
      if(!calls.logStaffActivity)throw new Error('Secure activity service unavailable');
      await calls.logStaffActivity({action:String(action||'').slice(0,300),meta:meta&&typeof meta==='object'?meta:{}});
    }
    async function deleteCollectionDocs(ref,pageSize=300){
      while(true){const snap=await ref.limit(pageSize).get();if(snap.empty)break;const batch=db.batch();snap.docs.forEach(doc=>batch.delete(doc.ref));await batch.commit();if(snap.size<pageSize)break;}
    }
    async function deleteWhere(collection,field,value){
      const snap=await db.collection(collection).where(field,'==',value).get();const ops=[];snap.forEach(doc=>ops.push(batch=>batch.delete(doc.ref)));await commitOperations(ops);
    }

    window.MFCloud={
      getRequestTimingSamples:()=>requestTimingSamples.map(row=>({...row})),
      manageLearningTrackAdmin:payload=>calls.manageLearningTrackAdmin(payload),
      publishAccountNotificationAdmin:payload=>calls.publishAccountNotificationAdmin(payload),
      listAccountNotificationsAdmin:payload=>calls.listAccountNotificationsAdmin(payload||{}),
      getStudentAccountNotifications:async(code,options={})=>calls.getStudentAccountNotifications(await portalPayload(code,{studentCode:normalizeCode(code),cursor:options.cursor||null})),
      setStudentAccountNotificationRead:async(code,id,read)=>calls.setStudentAccountNotificationRead(await portalPayload(code,{studentCode:normalizeCode(code),id,read})),
      ready:true,app,auth,db,get storage(){return typeof firebase.storage==='function'?storageService():null;},functions,clearPortalSession:invalidatePortalSession,cleanDocId,normalizePhoneDigits:digits,currentUser:()=>auth.currentUser,
      signIn:(email,password)=>auth.signInWithEmailAndPassword(email,password),signOut:()=>auth.signOut(),
      sendPasswordReset:email=>auth.sendPasswordResetEmail(String(email||'').trim()),getCurrentStaffProfile,
      activateOwnerAccount:()=>calls.activateOwnerAccount?calls.activateOwnerAccount({}):Promise.reject(new Error('Owner activation service unavailable')),
      getPlatformHealth:()=>calls.getPlatformHealth?calls.getPlatformHealth({}):Promise.reject(new Error('Platform health service unavailable')),
      getCodeLanguages:()=>calls.getCodeLanguages?calls.getCodeLanguages({}):Promise.reject(new Error('Code runner service unavailable')),
      submitCodeExecution:payload=>calls.submitCodeExecution?calls.submitCodeExecution(payload):Promise.reject(new Error('Code runner service unavailable')),
      getCodeExecutionResult:runId=>calls.getCodeExecutionResult?calls.getCodeExecutionResult({runId}):Promise.reject(new Error('Code runner service unavailable')),
      prepareStaffShell:verifiedProfile=>{
        const uid=auth.currentUser?.uid;
        if(!uid)return undefined;
        const pending=loadStaffCoreCollections({shell:true}).then(data=>({data}),error=>({error}));
        // Run the existing permission recheck while the admin assets download.
        const proof=verifiedProfile&&verifiedStaffProfiles.get(verifiedProfile);
        const permission=proof&&proof.user===auth.currentUser&&Date.now()-proof.at<2000
          ?Promise.resolve(verifiedProfile):getCurrentStaffProfile().catch(()=>null);
        return async verifiedUid=>{
          if(verifiedUid!==uid||auth.currentUser?.uid!==uid)throw new Error('انتهت جلسة الإدارة قبل فتح اللوحة.');
          const profile=await permission;
          if(!profile?.allowed||profile.uid!==uid||auth.currentUser?.uid!==uid)throw new Error('تعذر تأكيد صلاحية حساب الإدارة.');
          const result=await pending;
          if(auth.currentUser?.uid!==uid)throw new Error('انتهت جلسة الإدارة قبل فتح اللوحة.');
          if('error' in result)throw result.error;
          return {profile,data:result.data};
        };
      },
      loadSiteData:async(options={},preparedShell)=>{
        const prepared=preparedShell&&options.fast&&options.shell
          ?await preparedShell(auth.currentUser?.uid):null;
        const profile=prepared?.profile||await getCurrentStaffProfile().catch(()=>null);
        if(preparedShell&&!profile?.allowed)throw new Error('تعذر تأكيد صلاحية حساب الإدارة.');
        const data=profile?.allowed
          ? await (prepared?prepared.data:loadStaffCollections(options))
          : await loadPublicCollections().catch(()=>null);
        const hasData=data&&['students','bookings','materials','questions','exams','reviews','groups','assignments'].some(key=>Array.isArray(data[key])&&data[key].length);
        if(profile?.allowed&&!hasData){
          const legacy=await legacySiteDoc.get().catch(()=>null);
          if(legacy?.exists&&legacy.data().payload){
            await syncPayloadToCollections(legacy.data().payload,{full:true});
            await db.collection('settings').doc('migration_v53').set({migratedAt:serverTime(),source:'settings/siteData',schemaVersion:53},{merge:true});
            await legacySiteDoc.delete().catch(()=>{});
            return loadStaffCollections(options);
          }
        }
        return data;
      },
      loadStaffContent:options=>loadStaffCoreCollections({deferredOnly:true,collections:options?.collections}),
      loadStaffRecords:async codes=>{const profile=await getCurrentStaffProfile();if(!profile?.allowed)throw new Error('Not authorized');return loadStaffRecordCollections(codes||[]);},
      saveSiteData:async(payload,options={})=>syncPayloadToCollections(payload,options),
      saveSiteMedia:async(id,value,expectedRevision=0)=>{
        const profile=await getCurrentStaffProfile();if(!profile?.allowed||profile.role!=='admin')throw new Error('غير مصرح بتغيير صور الموقع.');
        const contract=window.TMSiteMedia;if(!contract)throw new Error('تعذر تجهيز إدارة الصور. أعد فتح الإعدادات.');
        if(!Number.isInteger(expectedRevision)||expectedRevision<0)throw new Error('إصدار الصورة غير صحيح.');
        const clean=contract.normalize(id,value,cfg.storageBucket,localMode);
        return db.runTransaction(async transaction=>{const snapshot=await transaction.get(platformSettingsDoc),previous=snapshot.exists?snapshot.data()?.siteMedia?.[id]:null;if((Number(previous?.revision)||0)!==expectedRevision)throw new Error('الصورة اتغيرت من جلسة أخرى. حدّث الإعدادات قبل الحفظ.');const next={...clean,revision:expectedRevision+1};transaction.set(platformSettingsDoc,{siteMedia:{[id]:next},updatedAt:serverTime()},{merge:true});return next;});
      },
      saveSettings:async settings=>{const profile=await getCurrentStaffProfile();if(!profile?.allowed||profile.role!=='admin')throw new Error('Not authorized');await platformSettingsDoc.set({...generalSettingsForWrite(settings),schemaVersion:55,updatedAt:serverTime()},{merge:true});seedFingerprint('settings','platform',settings);},
      saveStudent:async student=>{const ops=[];pushStudentOps(ops,student);await commitOperations(ops);},
      saveContent:saveContentDocument,
      saveGroup:async group=>{
        const id=cleanDocId(group?.id||'');if(!id)throw new Error('Invalid group');
        if(calls.upsertGroupSchedule)return calls.upsertGroupSchedule({...group,id,grade:canonicalGrade(group.grade)});
        const profile=await getCurrentStaffProfile();if(!profile?.allowed||profile.role!=='admin')throw new Error('Not authorized');
        const payload={...group,id,grade:canonicalGrade(group.grade),updatedAt:serverTime()};await db.collection('groups').doc(id).set(payload,{merge:true});return payload;
      },
      deleteGroup:async id=>{const profile=await getCurrentStaffProfile();if(!profile?.allowed||profile.role!=='admin')throw new Error('Not authorized');await db.collection('groups').doc(cleanDocId(id)).delete();},
      createStudentAccess:async student=>{
        if(!calls.createStudentAccess)throw new Error('Secure student registration service unavailable');
        return retryTransient(()=>calls.createStudentAccess(student),1);
      },
      regenerateParentAccessCode:studentCode=>calls.regenerateParentAccessCode
        ? calls.regenerateParentAccessCode({studentCode:normalizeCode(studentCode)})
        : Promise.reject(new Error('Parent access code service unavailable')),
      unifyStudentAccessCodes:()=>calls.unifyStudentAccessCodes
        ? calls.unifyStudentAccessCodes({})
        : Promise.reject(new Error('Unified access migration service unavailable')),
      createBooking:async booking=>{
        if(!calls.createBooking)throw new Error('Secure booking service is unavailable');
        return publicCallable('/api/booking/create',booking,calls.createBooking,8000,0);
      },
      approveBooking:async code=>{
        if(!calls.approveBooking)throw new Error('Secure booking approval function is unavailable');
        return retryTransient(()=>calls.approveBooking({code:normalizeCode(code)}),1);
      },
      rejectBooking:async code=>{if(!calls.rejectBooking)throw new Error('Secure booking rejection function is unavailable');return calls.rejectBooking({code:normalizeCode(code)});},
      subscribeToBookings:handler=>db.collection('bookings').orderBy('createdAt','desc').limit(100).onSnapshot(snap=>handler(snap.docs.map(doc=>({id:doc.id,...doc.data()})),snap.docChanges()),error=>console.warn('booking-listener',error)),
      getGroupsAdmin:async()=>{const snap=await db.collection('groups').limit(250).get();return snap.docs.map(doc=>({id:doc.id,...doc.data()}));},
      subscribeToGroups:handler=>db.collection('groups').onSnapshot(snap=>handler(snap.docs.map(doc=>({id:doc.id,...doc.data()})),snap.docChanges()),error=>console.warn('group-listener',error)),
      subscribeToStudents:handler=>db.collection('students').orderBy('updatedAt','desc').limit(200).onSnapshot(snap=>handler(snap.docs.map(doc=>normalizedStudent({id:doc.id,...doc.data()})),snap.docChanges()),error=>console.warn('student-listener',error)),
      subscribeToStudentTransferRequests:handler=>db.collection('student_transfer_requests').limit(1000).onSnapshot(snap=>handler(snap.docs.map(doc=>({id:doc.id,...doc.data()})),snap.docChanges()),error=>console.warn('student-transfer-listener',error)),
      getPaymentDashboard:data=>calls.getPaymentDashboard(data),
      saveCoursePricesAdmin:data=>calls.saveCoursePricesAdmin(data),
      getCoursePricesSnapshot:async()=>{
        const snap=await platformSettingsDoc.get({source:'server'}),settings=snap.data()||{};
        const prices=settings.coursePrices??{},modes=settings.coursePriceModes??{};
        if(!prices||typeof prices!=='object'||Array.isArray(prices)||!modes||typeof modes!=='object'||Array.isArray(modes))throw new Error('Invalid pricing settings');
        return {coursePrices:prices,coursePriceModes:modes};
      },
      getPaymentHistory:data=>calls.getPaymentHistory(data),
      subscribeToHomeworkSubmissions:(handler,assignmentId='')=>{let query=db.collection('homework_submissions').orderBy('submittedAt','desc').limit(120);if(assignmentId)query=db.collection('homework_submissions').where('assignmentId','==',String(assignmentId)).orderBy('submittedAt','desc').limit(120);return query.onSnapshot(snap=>handler(snap.docs.map(doc=>({id:doc.id,...doc.data()})),snap.docChanges()),error=>handler(null,[],error));},
      subscribeToExamAttempts:(handler,examId='')=>{let query=db.collection('exam_attempts').orderBy('submittedAt','desc').limit(120);if(examId)query=db.collection('exam_attempts').where('examId','==',String(examId)).orderBy('submittedAt','desc').limit(120);return query.onSnapshot(snap=>handler(snap.docs.map(doc=>({id:doc.id,...doc.data()})),snap.docChanges()),error=>handler(null,[],error));},
      subscribeToMotivationTransactions:handler=>db.collection('motivation_transactions').orderBy('createdAt','desc').limit(120).onSnapshot(snap=>handler(snap.docs.map(doc=>({id:doc.id,...doc.data()})),snap.docChanges()),error=>handler(null,[],error)),
      getStudentPaymentHistory:async code=>{
        const normalized=normalizeCode(code);
        const [summaries,transactions]=await Promise.all([
          db.collection('monthly_payments').where('studentCode','==',normalized).limit(120).get(),
          db.collection('payment_transactions').where('studentCode','==',normalized).limit(250).get()
        ]);
        return {summaries:summaries.docs.map(doc=>({id:doc.id,...doc.data()})),transactions:transactions.docs.map(doc=>({id:doc.id,...doc.data()}))};
      },
      createPaymentTransaction:payload=>{if(!calls.createPaymentTransaction)throw new Error('Payment service unavailable');return calls.createPaymentTransaction(payload);},
      editPaymentTransaction:payload=>{if(!calls.editPaymentTransaction)throw new Error('Payment edit service unavailable');return calls.editPaymentTransaction(payload);},
      cancelPaymentTransaction:(transactionId,reason)=>{if(!calls.cancelPaymentTransaction)throw new Error('Payment cancellation service unavailable');return calls.cancelPaymentTransaction({transactionId,reason});},
      addStudentMotivationPoints:payload=>{if(!calls.addStudentMotivationPoints)throw new Error('Motivation service unavailable');return calls.addStudentMotivationPoints(payload||{});},
      getStudentMotivationAdmin:studentCode=>{if(!calls.getStudentMotivationAdmin)throw new Error('Motivation history service unavailable');return calls.getStudentMotivationAdmin({studentCode:normalizeCode(studentCode)});},
      reverseStudentMotivationTransaction:payload=>{if(!calls.reverseStudentMotivationTransaction)throw new Error('Motivation reversal service unavailable');return calls.reverseStudentMotivationTransaction(payload||{});},
      getMotivationLeaderboardAdmin:payload=>{if(!calls.getMotivationLeaderboardAdmin)throw new Error('Motivation leaderboard service unavailable');return calls.getMotivationLeaderboardAdmin(payload||{});},
      getMotivationSettingsAdmin:()=>{if(!calls.getMotivationSettingsAdmin)throw new Error('Motivation settings service unavailable');return calls.getMotivationSettingsAdmin({});},
      saveMotivationSettingsAdmin:payload=>{if(!calls.saveMotivationSettingsAdmin)throw new Error('Motivation settings service unavailable');return calls.saveMotivationSettingsAdmin(payload||{});},
      freezeLeaderboardMonthAdmin:payload=>{if(!calls.freezeLeaderboardMonthAdmin)throw new Error('Motivation archive service unavailable');return calls.freezeLeaderboardMonthAdmin(payload||{});},
      getStudentPaymentStatusesAdmin:callable('getStudentPaymentStatusesAdmin'),
      getStudentRosterRecordsAdmin:callable('getStudentRosterRecordsAdmin'),
      searchStudentsAdmin:payload=>{if(!calls.searchStudentsAdmin)throw new Error('Student search service unavailable');return calls.searchStudentsAdmin(payload||{});},
      getStudentAdminProfile:payload=>{if(!calls.getStudentAdminProfile)throw new Error('Student profile service unavailable');return calls.getStudentAdminProfile(payload||{});},
      getStudentMonthlyReportAdmin:payload=>{if(!calls.getStudentMonthlyReportAdmin)throw new Error('Monthly report service unavailable');return calls.getStudentMonthlyReportAdmin(payload||{});},
      getParentMonthlyReport:async(code,monthKey)=>{if(!calls.getParentMonthlyReport)throw new Error('Monthly parent report service unavailable');const normalized=normalizeCode(code),payload=await portalPayload(normalized,{studentCode:normalized,monthKey},'parent');return publicCallable('/api/parent/monthly-report',payload,calls.getParentMonthlyReport,8000,0);},
      recordParentReportDeliveryAdmin:payload=>{if(!calls.recordParentReportDeliveryAdmin)throw new Error('Parent report delivery log unavailable');return calls.recordParentReportDeliveryAdmin(payload||{});},
      saveStudentPrivateNote:payload=>{if(!calls.saveStudentPrivateNote)throw new Error('Student note service unavailable');return calls.saveStudentPrivateNote(payload||{});},
      getAdminOperationsDashboard:payload=>{if(!calls.getAdminOperationsDashboard)throw new Error('Operations dashboard service unavailable');return calls.getAdminOperationsDashboard(payload||{});},
      getAdminStudentMetricsBatch:payload=>{if(!calls.getAdminStudentMetricsBatch)throw new Error('Student metrics batch service unavailable');return calls.getAdminStudentMetricsBatch(payload||{});},
      finalizeExamAbsencesAdmin:()=>{if(!calls.finalizeExamAbsencesAdmin)throw new Error('Exam absence service unavailable');return calls.finalizeExamAbsencesAdmin({});},
      upsertClassSession:payload=>{if(!calls.upsertClassSession)throw new Error('Class session service unavailable');return calls.upsertClassSession(payload||{});},
      getClassSessionWorkspace:payload=>{if(!calls.getClassSessionWorkspace)throw new Error('Class session workspace unavailable');return calls.getClassSessionWorkspace(payload||{});},
      migrateLegacyPayments:()=>{if(!calls.migrateLegacyPayments)throw new Error('Payment migration service unavailable');return calls.migrateLegacyPayments({confirmation:'MIGRATE-PAYMENTS-V60.6'});},
      studentPushStatus:code=>{
        if(window.TM_LOCAL_PREVIEW===true)return 'local-preview';
        if(!('Notification' in window)||!('serviceWorker' in navigator)||!('PushManager' in window))return 'unsupported';
        if(Notification.permission==='denied')return 'denied';
        try{const b=JSON.parse(localStorage.getItem('tm-student-push-binding')||'null');if(Notification.permission==='granted'&&b?.code===normalizeCode(code))return 'enabled';}catch(_){}
        return 'available';
      },
      registerStudentPushToken:async(code,{restore=false}={})=>{
        if(window.TM_LOCAL_PREVIEW===true)throw new Error('إشعارات الموبايل تحتاج الإصدار المنشور؛ المحاكي لا يتصل بـFCM.');
        const normalized=normalizeCode(code);if(!readPortalSession(normalized,'student'))throw new Error('ادخل حساب الطالب أولًا.');
        if(!('Notification' in window)||!('serviceWorker' in navigator)||!('PushManager' in window)||!cfg.messagingVapidKey)throw new Error('إشعارات الموبايل غير متاحة في المتصفح أو الإعدادات الحالية.');
        if(restore&&Notification.permission!=='granted')return {registered:false};
        const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();if(permission!=='granted')throw new Error('لم يتم السماح بإشعارات الموبايل. تقدر تفعّلها من إعدادات المتصفح.');
        await loadFirebaseMessaging();const registration=await navigator.serviceWorker.register('/service-worker.js',{scope:'/',updateViaCache:'none'});await navigator.serviceWorker.ready;
        const token=await firebase.messaging().getToken({vapidKey:cfg.messagingVapidKey,serviceWorkerRegistration:registration});if(!token)throw new Error('تعذر تسجيل هذا الجهاز للإشعارات.');
        const result=await calls.registerStudentPushToken(await portalPayload(normalized,{studentCode:normalized,token}));
        localStorage.setItem('tm-student-push-binding',JSON.stringify({code:normalized,token}));(registration.active||navigator.serviceWorker.controller)?.postMessage({type:'TM_STUDENT_PUSH_ACCOUNT',studentCode:normalized});return result;
      },
      unregisterStudentPushToken:async code=>{
        let binding;try{binding=JSON.parse(localStorage.getItem('tm-student-push-binding')||'null');localStorage.removeItem('tm-student-push-binding');}catch(_){}
        if('serviceWorker' in navigator){const registration=await navigator.serviceWorker.getRegistration('/');(registration?.active||navigator.serviceWorker.controller)?.postMessage({type:'TM_STUDENT_PUSH_ACCOUNT',studentCode:null});}
        const normalized=normalizeCode(code),session=readPortalSession(normalized,'student');let result={unregistered:false};
        if(binding?.code===normalized&&session)try{result=await calls.unregisterStudentPushToken({studentCode:normalized,token:binding.token,portalSessionToken:session.token});}catch(_){}
        if(window.TM_LOCAL_PREVIEW!==true&&binding?.code===normalized){try{await loadFirebaseMessaging();await firebase.messaging().deleteToken();}catch(_){}}
        return result;
      },
      registerTeacherPushToken:async()=>{
        if(!cfg.messagingVapidKey||!calls.registerTeacherPushToken)throw new Error('VAPID_KEY_REQUIRED');
        if(!('serviceWorker' in navigator))throw new Error('SERVICE_WORKER_UNAVAILABLE');
        await loadFirebaseMessaging();
        const registration=await navigator.serviceWorker.register('/service-worker.js',{scope:'/',updateViaCache:'none'});
        await navigator.serviceWorker.ready;
        const token=await firebase.messaging().getToken({vapidKey:cfg.messagingVapidKey,serviceWorkerRegistration:registration});
        if(!token)throw new Error('TOKEN_UNAVAILABLE');
        const result=await calls.registerTeacherPushToken({token,userAgent:navigator.userAgent});
        if(result?.registered!==true)throw new Error('PUSH_REGISTRATION_FAILED');
        try{localStorage.setItem('tm-staff-fcm-token',token);}catch(_){}
        return result;
      },
      unregisterTeacherPushToken:async()=>{
        let token='';try{token=localStorage.getItem('tm-staff-fcm-token')||'';}catch(_){}
        if(token&&calls.unregisterTeacherPushToken)await calls.unregisterTeacherPushToken({token}).catch(()=>null);
        try{localStorage.removeItem('tm-staff-fcm-token');}catch(_){}
        return {unregistered:!!token};
      },
      getBookingStatus:async code=>{
        const normalized=normalizeCode(code);
        if(!calls.getBookingStatus)throw new Error('Secure booking status service is unavailable');
        return calls.getBookingStatus({code:normalized});
      },
      getApprovedReviewsPage,
      saveReview:async review=>{if(!calls.createReview)throw new Error('Secure review function is unavailable');return calls.createReview(review);},
      recordClassProgress:async record=>{
        if(!calls.recordClassProgress)throw new Error('Secure class progress service is unavailable');
        return retryTransient(()=>calls.recordClassProgress(record),1);
      },
      getExamDashboard:async studentCode=>{if(!calls.getExamDashboard)throw new Error('Secure exam dashboard function is unavailable');const normalized=normalizeCode(studentCode),payload=await portalPayload(normalized,{studentCode:normalized});return publicCallable('/api/exams/dashboard',payload,calls.getExamDashboard,6500,0);},
      startSecureExam:async(examId,studentCode)=>{if(!calls.startExam)throw new Error('Secure start exam function is unavailable');const normalized=normalizeCode(studentCode),payload=await portalPayload(normalized,{examId,studentCode:normalized});return publicCallable('/api/exams/start',payload,calls.startExam,6500,0);},
      saveSecureExamProgress:async(sessionId,studentCode,answers,current,revision)=>{if(!calls.saveExamProgress)throw new Error('Secure exam progress function is unavailable');const normalized=normalizeCode(studentCode),payload=await portalPayload(normalized,{sessionId,studentCode:normalized,answers,current,revision});return publicCallable('/api/exams/progress',payload,calls.saveExamProgress,5000,0);},
      submitSecureExam:async(sessionId,studentCode,answers)=>{if(!calls.submitExam)throw new Error('Secure submit exam function is unavailable');const normalized=normalizeCode(studentCode),payload=await portalPayload(normalized,{sessionId,studentCode:normalized,answers});return publicCallable('/api/exams/submit',payload,calls.submitExam,10000,0);},
      reviewExamAttempt:async payload=>{if(!calls.reviewExamAttempt)throw new Error('Secure exam correction service is unavailable');return calls.reviewExamAttempt(payload||{});},
      savePaperExamGradesAdmin:payload=>{if(!calls.savePaperExamGradesAdmin)throw new Error('Paper exam grades service is unavailable');return calls.savePaperExamGradesAdmin(payload||{});},
      upsertAttendance,getAttendanceForDate,
      correctAttendance: correction => calls.correctAttendance(correction),
      recordAttendanceByQr:(attendanceCode,date)=>{if(!calls.recordAttendance)throw new Error('Secure attendance service unavailable');return calls.recordAttendance({attendanceCode:String(attendanceCode||'').trim().toUpperCase(),date,status:'present'});},
      prepareOfflineAttendance:data=>calls.prepareOfflineAttendance(data),
      syncOfflineAttendance:events=>{if(!calls.syncOfflineAttendance)throw new Error('Offline attendance sync service unavailable');return calls.syncOfflineAttendance({events:Array.isArray(events)?events:[]});},
      bulkMarkAttendance:payload=>{if(!calls.bulkMarkAttendance)throw new Error('Bulk attendance service unavailable');return calls.bulkMarkAttendance(payload||{});},
      getStudentByCode:async(code,options={})=>{
        const normalized=normalizeCode(code),epoch=portalEpoch(normalized,'student');
        const current=()=>epoch===portalEpoch(normalized,'student')&&(!options.isCurrent||options.isCurrent());
        const assertCurrent=()=>{if(!current())throw Object.assign(new Error('Student request superseded'),{code:'portal-request-stale'});};
        assertCurrent();
        if(!options.background){try{const binding=JSON.parse(localStorage.getItem('tm-student-push-binding')||'null');if(binding?.code&&binding.code!==normalized)await window.MFCloud.unregisterStudentPushToken(binding.code);}catch(_){}}
        assertCurrent();
        const session=options.resumeOnly===false?null:readPortalSession(normalized,'student');
        if(options.resumeOnly===true&&!session)throw Object.assign(new Error('انتهت جلسة الطالب؛ ادخل بالكود مرة أخرى.'),{code:'unauthenticated'});
        let result;
        try{result=requireCompatibleBackend(await fetchPortalStudent({code:normalized,mode:'student',includeTransfers:options.includeTransfers===true,...(session?{resumeOnly:true,portalSessionToken:session.token}:{})}));}
        catch(error){
          if(current()&&session&&/unauthenticated|permission-denied/.test(String(error?.code||''))&&readPortalSession(normalized,'student')?.token===session.token)invalidatePortalSession(normalized,'student');
          throw error;
        }
        assertCurrent();
        // A concurrent successful request may have rotated the token already.
        const stored=readPortalSession(normalized,'student');
        if(!session||!stored||stored.token===session.token||stored.token===result?.portalSessionToken)savePortalSession(normalized,'student',result);
        return result;
      },
      getStudentResources:async code=>{
        const normalized=normalizeCode(code),payload=await portalPayload(normalized,{code:normalized});
        if(!calls.getStudentResources)throw new Error('Student resources service unavailable');
        return requireCompatibleBackend(await publicCallable('/api/resources/student',payload,calls.getStudentResources,8000,0));
      },
      getStudentCurriculum:async studentCode=>{const normalized=normalizeCode(studentCode);return calls.getStudentCurriculum(await portalPayload(normalized,{studentCode:normalized}));},
      setLessonSummaryImage:payload=>calls.setLessonSummaryImage(payload),
      getLessonSummaryImage:payload=>calls.getLessonSummaryImage(payload),
      getStudentLessonSummaryImage:async(studentCode,collection,id)=>calls.getLessonSummaryImage(await portalPayload(normalizeCode(studentCode),{studentCode:normalizeCode(studentCode),collection,id})),
      getLectureContent:async(studentCode,lectureId)=>{const normalized=normalizeCode(studentCode);return calls.getLectureContent(await portalPayload(normalized,{studentCode:normalized,lectureId}));},
      recordLectureProgress:async(studentCode,lectureId,percent,sourceCollection='lectures')=>{const normalized=normalizeCode(studentCode);return calls.recordLectureProgress(await portalPayload(normalized,{studentCode:normalized,lectureId,percent,sourceCollection}));},
      getTheoryLectureAnalytics:lectureId=>{if(!calls.getTheoryLectureAnalytics)throw new Error('Lecture analytics service unavailable');return calls.getTheoryLectureAnalytics({lectureId});},
      getCurriculumFileUrl:async(studentCode,collection,id)=>{const normalized=normalizeCode(studentCode);return calls.getCurriculumFileUrl(await portalPayload(normalized,{studentCode:normalized,collection,id}));},
      listCurriculumAdmin:payload=>calls.listCurriculumAdmin(payload||{}),
      upsertCurriculumEntity:payload=>calls.upsertCurriculumEntity(payload||{}),
      deleteCurriculumEntity:(collection,id)=>calls.deleteCurriculumEntity({collection,id}),
      createMonthlyExamPlan:(grade,academicYear)=>calls.createMonthlyExamPlan({grade,academicYear}),
      migrateCurriculumV61:apply=>calls.migrateCurriculumV61({apply:apply===true}),
      getPublicLeaderboard:grade=>calls.getPublicLeaderboard?calls.getPublicLeaderboard({grade:String(grade||'').trim()}):Promise.resolve([]),
      getStudentLeaderboardPosition:async studentCode=>{const normalized=normalizeCode(studentCode);if(!calls.getStudentLeaderboardPosition)throw new Error('Student leaderboard position service unavailable');return calls.getStudentLeaderboardPosition(await portalPayload(normalized,{studentCode:normalized}));},
      getParentStudent:async code=>{const normalized=normalizeCode(code),result=requireCompatibleBackend(await fetchPortalStudent({code:normalized,mode:'parent'}));savePortalSession(normalized,'parent',result);return result;},
      createStudentTransferRequest:async payload=>{if(!calls.createStudentTransferRequest)throw new Error('Student transfer service unavailable');const normalized=normalizeCode(payload?.studentCode);return calls.createStudentTransferRequest(await portalPayload(normalized,{...payload,studentCode:normalized}));},
      reviewStudentTransferRequest:payload=>{if(!calls.reviewStudentTransferRequest)throw new Error('Student transfer review service unavailable');return calls.reviewStudentTransferRequest(payload||{});},
      uploadHomework:async(file,studentCode)=>{const normalized=normalizeCode(studentCode);if(!calls.prepareHomeworkUpload||!calls.registerHomeworkSubmission)throw new Error('Secure homework function is unavailable');const permit=await calls.prepareHomeworkUpload(await portalPayload(normalized,{studentCode:normalized,fileName:file.name,size:file.size,contentType:file.type}));const uploaded=await upload(file,`homework/${cleanDocId(normalized)}/${permit.uploadId}`,permit.safeName,true);const registered=await calls.registerHomeworkSubmission(await portalPayload(normalized,{studentCode:normalized,uploadId:permit.uploadId,...uploaded,fileName:file.name}));return {...uploaded,url:registered.fileUrl,path:registered.path};},
      submitAssignmentFile:async(file,studentCode,assignmentId,state)=>{
        const code=normalizeCode(studentCode);
        const selectionVersion=state.selectionVersion||0;
        if(!calls.prepareHomeworkUpload||!calls.registerHomeworkSubmission)throw new Error('Secure homework function is unavailable');
        const payload=async data=>portalPayload(code,{studentCode:code,assignmentId,...data});
        const identity=()=>({uploadId:state.permit.uploadId,attemptNumber:state.permit.attemptNumber,path:state.permit.path});
        const register=async()=>{
          const result=await calls.registerHomeworkSubmission(await payload({...identity(),fileName:state.boundName}));
          return state.fileSelectionChanged?{...result,previousSubmission:true,previousFileName:state.boundName}:result;
        };
        const clear=()=>{state.permit=null;state.boundFile=null;state.boundName=null;state.fileSelectionChanged=false;};
        state.onStage?.('preparing');
        // Replacement must first settle or revoke the old grant atomically.
        // A failed/unknown response leaves the old binding intact for recovery.
        if(state.permit){
          if(state.fileSelectionChanged||!state.boundFile||Date.now()>state.expiresAt){
            if(!calls.abandonAssignmentHomeworkUpload)throw new Error('Secure replacement is unavailable');
            const resolution=await calls.abandonAssignmentHomeworkUpload(await payload(identity()));
            if(resolution.result){clear();return {...resolution.result,previousSubmission:true,previousFileName:resolution.fileName};}
            if(resolution.abandoned!==true)throw new Error('Upload status is uncertain');
            clear();
            if((state.selectionVersion||0)!==selectionVersion){state.fileSelectionChanged=true;throw new Error('File selection changed. Retry with the selected file.');}
          }else{
            // Retry only the file originally bound to this grant.
            try{return await register();}
            catch(error){if(!String(error.code||'').includes('not-found'))throw error;}
          }
        }
        if(!state.permit){
          state.fileSelectionChanged=false;state.onStage?.('preparing');
          state.permit=await calls.prepareHomeworkUpload(await payload({fileName:file.name,size:file.size,contentType:file.type}));
          state.boundFile=file;state.boundName=file.name;
          state.expiresAt=Date.now()+9*60*1000;
        }
        if(state.fileSelectionChanged)throw new Error('File selection changed. Retry to replace the previous upload safely.');
        state.controller=new AbortController();state.onStage?.('uploading');
        try{await upload(state.boundFile,`homework/${cleanDocId(code)}/${state.permit.uploadId}`,state.permit.safeName,true,null,state.controller.signal);}
        finally{state.controller=null;state.onStage?.('ready');}
        if(state.fileSelectionChanged)throw new Error('File selection changed. Retry to replace the previous upload safely.');
        state.onStage?.('finalizing');return register();
      },
      getAssignmentHomeworkFile:async(submissionId,studentCode='')=>calls.getAssignmentHomeworkFile(studentCode?await portalPayload(normalizeCode(studentCode),{submissionId,studentCode:normalizeCode(studentCode)}):{submissionId}),
      submitAssignmentAnswer:async payload=>{if(!calls.submitAssignmentAnswer)throw new Error('Assignment answer service unavailable');const normalized=normalizeCode(payload?.studentCode);return calls.submitAssignmentAnswer(await portalPayload(normalized,{...payload,studentCode:normalized}));},
      remindMissingHomeworkAdmin:payload=>calls.remindMissingHomeworkAdmin(payload),
      reviewHomeworkSubmission:async payload=>{if(!calls.reviewHomeworkSubmission){const error=new Error('خدمة تصحيح الواجبات غير متاحة. يجب نشر Firebase Functions المتوافقة.');error.code='BACKEND_VERSION_MISMATCH';throw error;}return retryTransient(()=>calls.reviewHomeworkSubmission(payload||{}),1);},
      grantHomeworkRetake:payload=>{if(!calls.grantHomeworkRetake)throw new Error('Homework retake service unavailable');return calls.grantHomeworkRetake(payload||{});},
      getHomeworkAdminWorkspace:payload=>{if(!calls.getHomeworkAdminWorkspace)throw new Error('Homework workspace service unavailable');return calls.getHomeworkAdminWorkspace(payload||{});},
      getAdminCollectionPage:payload=>{if(!calls.getAdminCollectionPage)throw new Error('Admin pagination service unavailable');return calls.getAdminCollectionPage(payload||{});},
      migratePlatformV63:apply=>{if(!calls.migratePlatformV63)throw new Error('V63 migration service unavailable');return calls.migratePlatformV63({apply:apply===true,confirmation:apply===true?'MIGRATE-PLATFORM-V63':''});},
      uploadAttachment:(file,folder,options={})=>upload(file,folder||'teacher-uploads',options.fileName||'',options.private===true,options.onProgress,options.signal),logActivity,
      reportClientError:payload=>calls.reportClientError?calls.reportClientError(payload):Promise.resolve(null),
      deleteDocument:async(collection,id)=>{
        if(!collection||!id)return;
        if(['assignments','exams','materials'].includes(collection)){
          if(!calls.archiveContentItem)throw new Error('Archive service unavailable');
          return calls.archiveContentItem({collection,id:cleanDocId(id),reason:'أرشفة من لوحة الإدارة'});
        }
        await db.collection(collection).doc(cleanDocId(id)).delete();
      },
      deleteStudentSafely:async student=>{
        if(!calls.deleteStudentSafely)throw new Error('Secure student archive service is unavailable');
        return calls.deleteStudentSafely({studentCode:normalizeCode(student?.studentCode||student?.code||student?.id)});
      },
      deleteStudentPortals:async student=>window.MFCloud.deleteStudentSafely(student),
      migrateStudentCode:async(oldCode,newCode,student)=>{
        if(!calls.migrateStudentCodeSafely)throw new Error('Secure student code migration service is unavailable');
        return calls.migrateStudentCodeSafely({oldCode:normalizeCode(oldCode),newCode:normalizeCode(newCode),student:student||{}});
      },
      getActivityLog:async(limit=50)=>{const snap=await db.collection('activityLog').orderBy('createdAt','desc').limit(Math.min(Number(limit)||50,200)).get();return snap.docs.map(doc=>({id:doc.id,...doc.data()}));},
      getClientErrors:async(limit=100)=>{const snap=await db.collection('client_errors').orderBy('createdAt','desc').limit(Math.min(Number(limit)||100,300)).get();return snap.docs.map(doc=>({id:doc.id,...doc.data()}));},
      deleteClientError:id=>db.collection('client_errors').doc(cleanDocId(id)).delete(),
      clearClientErrors:async()=>deleteCollectionDocs(db.collection('client_errors')),
      createBackupNow:()=>{if(!calls.createBackupNow)throw new Error('Backup function unavailable');return calls.createBackupNow({});},
      listAutomaticBackups:()=>{if(!calls.listAutomaticBackups)throw new Error('Backup function unavailable');return calls.listAutomaticBackups({});},
      getBackupDownloadUrl:name=>{if(!calls.getBackupDownloadUrl)throw new Error('Backup function unavailable');return calls.getBackupDownloadUrl({name});},
      previewAutomaticBackup:name=>calls.previewAutomaticBackup({name}),
      restoreAutomaticBackup:(name,planId)=>calls.restoreAutomaticBackup({name,planId,confirmation:'RESTORE-MERGE'}),
      deleteWhere
    };
  }catch(error){console.error(error);window.MFCloud={ready:false,error};}
})();
